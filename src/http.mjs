// @ts-check
// Node HTTP adapter for the local and container server. Kept separate from
// src/server.mjs so the transport rules (rate limit, Host pinning, byte limit,
// security headers on every response) can be tested without the replay files.
import { handle, securityHeaders } from "./api.mjs";

export const MAX_BODY_BYTES = 4096;
const DEMO_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

/**
 * Convert Node's header record into a fetch Headers object. Node folds most
 * repeated headers into one string but keeps a few (set-cookie) as arrays.
 * @param {import("node:http").IncomingHttpHeaders} raw
 */
export function toHeaders(raw) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value])
      headers.append(name, item);
  }
  return headers;
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {number} status
 */
function refuse(res, status) {
  res.writeHead(status, { ...securityHeaders, connection: "close" }).end();
}

/**
 * Build a `node:http` request listener around the shared fetch handler.
 * @param {any} env Handler environment (data, timeline, store, principals...).
 * @param {{ limit?: number, windowMs?: number, maxBodyBytes?: number, now?: () => number }} [options]
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
export function listener(env, options = {}) {
  const {
    limit = 240,
    windowMs = 60_000,
    maxBodyBytes = MAX_BODY_BYTES,
    now = Date.now,
  } = options;
  /** @type {Map<string, { until: number, count: number }>} */
  const rate = new Map();
  return async (req, res) => {
    try {
      const key = req.socket.remoteAddress ?? "unknown",
        at = now();
      if (rate.size > 5000)
        for (const [id, entry] of rate) if (entry.until < at) rate.delete(id);
      let entry = rate.get(key);
      if (!entry || entry.until < at) {
        entry = { until: at + windowMs, count: 0 };
        rate.set(key, entry);
      }
      if (++entry.count > limit) return refuse(res, 429);
      // The demo trusts a browser-selected role, so it must only answer to a
      // loopback Host. This blocks DNS-rebinding pages from reaching it.
      if (env.sandbox === true && !DEMO_HOST.test(req.headers.host ?? ""))
        return refuse(res, 403);
      const declared = Number(req.headers["content-length"] ?? 0);
      if (!(declared <= maxBodyBytes)) return refuse(res, 413);
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        // Count bytes, not UTF-16 code units, so multi-byte text cannot
        // exceed the limit and chunked bodies are bounded the same way.
        if (size > maxBodyBytes) return refuse(res, 413);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const result = await handle(
        new Request("http://localhost" + req.url, {
          method: req.method,
          headers: toHeaders(req.headers),
          body: body || undefined,
        }),
        env,
      );
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      if (!res.headersSent) refuse(res, 400);
      else res.destroy();
    }
  };
}
