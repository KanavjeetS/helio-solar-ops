// The node:http adapter: byte limits on streamed bodies, demo Host pinning,
// rate limiting and security headers on transport-level refusals.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { listener, toHeaders, MAX_BODY_BYTES } from "../../src/http.mjs";
import { securityHeaders } from "../../src/api.mjs";
import { storage } from "../../src/ledger.mjs";
import { sqlite } from "../../src/sqlite.mjs";
import { replay } from "./fixtures.mjs";

const files = new Map([
  ["/", { content: "<!doctype html>", type: "text/html" }],
]);
const env = (sandbox = true) => ({
  data: replay(),
  timeline: null,
  files,
  sandbox,
  principals: {},
  store: storage(sqlite()),
  feed: null,
  model: null,
});

async function serve(t, environment, options) {
  const server = createServer(listener(environment, options));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return /** @type {import("node:net").AddressInfo} */ (server.address()).port;
}

/** Raw request so tests control Host, chunking and the exact bytes sent. */
function send(
  port,
  { method = "GET", path = "/", headers = {}, chunks = [] } = {},
) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path, headers },
      (res) => {
        const parts = [];
        res.on("data", (c) => parts.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(parts).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    for (const c of chunks) req.write(c);
    req.end();
  });
}

const assertSecure = (res) => {
  for (const [name, value] of Object.entries(securityHeaders))
    assert.equal(res.headers[name], value, `${res.status} ${name}`);
};

test("demo mode answers only to a loopback Host (DNS rebinding guard)", async (t) => {
  const port = await serve(t, env(true));
  const ok = await send(port, { path: "/healthz" });
  assert.equal(ok.status, 200);
  assertSecure(ok);
  for (const host of [
    "evil.example",
    "127.0.0.1.evil.example",
    "localhost.evil:80",
    "[::1]",
  ]) {
    const res = await send(port, { path: "/healthz", headers: { host } });
    assert.equal(res.status, 403, host);
    assertSecure(res);
  }
});

test("secure mode does not pin the Host (it relies on bearer tokens)", async (t) => {
  const port = await serve(t, env(false));
  const res = await send(port, {
    path: "/healthz",
    headers: { host: "helio.internal" },
  });
  assert.equal(res.status, 200);
});

test("a chunked body over the byte limit is cut off with 413", async (t) => {
  const port = await serve(t, env(true));
  // Each chunk is 2,000 bytes of 2-byte characters; no content-length header.
  const chunk = "é".repeat(1000);
  const res = await send(port, {
    method: "POST",
    path: "/api/decide",
    headers: {
      "content-type": "application/json",
      "transfer-encoding": "chunked",
    },
    chunks: [chunk, chunk, chunk],
  });
  assert.equal(res.status, 413);
  assertSecure(res);
});

test("a declared content-length over the limit is refused before reading", async (t) => {
  const port = await serve(t, env(true));
  const body = "x".repeat(MAX_BODY_BYTES + 1);
  const res = await send(port, {
    method: "POST",
    path: "/api/decide",
    headers: {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    },
    chunks: [body],
  });
  assert.equal(res.status, 413);
});

test("a body at the limit reaches the handler", async (t) => {
  const port = await serve(t, env(true));
  const json = JSON.stringify({ question: "plant", pad: "" });
  const body = json.replace(
    '""',
    `"${"x".repeat(MAX_BODY_BYTES - json.length)}"`,
  );
  assert.equal(Buffer.byteLength(body), MAX_BODY_BYTES);
  const res = await send(port, {
    method: "POST",
    path: "/api/ask",
    headers: {
      "content-type": "application/json",
      "content-length": MAX_BODY_BYTES,
    },
    chunks: [body],
  });
  assert.equal(res.status, 400, "validation, not a size refusal");
  assert.match(res.body, /Unknown replay date/);
});

test("the per-address rate limit returns 429 with security headers", async (t) => {
  let clock = 0;
  const port = await serve(t, env(true), {
    limit: 3,
    windowMs: 1000,
    now: () => clock,
  });
  const codes = [];
  for (let i = 0; i < 5; i++)
    codes.push((await send(port, { path: "/healthz" })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  assertSecure(await send(port, { path: "/healthz" }));
  clock = 1001;
  assert.equal(
    (await send(port, { path: "/healthz" })).status,
    200,
    "the window resets",
  );
});

test("a GET with a body is a bad request, not a crash", async (t) => {
  const port = await serve(t, env(true));
  const res = await send(port, {
    path: "/api/view",
    headers: { "content-length": 2 },
    chunks: ["{}"],
  });
  assert.equal(res.status, 400);
  assertSecure(res);
  assert.equal(
    (await send(port, { path: "/healthz" })).status,
    200,
    "the server is still up",
  );
});

test("toHeaders keeps repeated header values", () => {
  const h = toHeaders({
    "x-one": "1",
    "set-cookie": ["a=1", "b=2"],
    "x-none": undefined,
  });
  assert.equal(h.get("x-one"), "1");
  assert.deepEqual(h.getSetCookie(), ["a=1", "b=2"]);
  assert.equal(h.has("x-none"), false);
});
