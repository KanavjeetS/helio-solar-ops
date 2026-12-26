// @ts-check
import {
  ROLES,
  OUTCOMES,
  check,
  DomainError,
  principal,
  graph,
  snapshot,
} from "./ontology.mjs";
import { dayHistory, ledgerPage, sitesFor, change, digest } from "./ledger.mjs";
import { monitor, intervalAnswer } from "./monitor.mjs";
import { ask } from "./assistant.mjs";

// Sent on every response, including errors. frame-ancestors and
// X-Frame-Options stop another page from framing the dashboard and tricking a
// signed-in reviewer into clicking approve or close (clickjacking).
export const securityHeaders = Object.freeze({
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'",
  "permissions-policy": "geolocation=(), microphone=(), camera=()",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
});
const headers = securityHeaders;
export const MAX_JSON_BYTES = 4096;
const bytes = (/** @type {string} */ text) =>
  new TextEncoder().encode(text).length;
/**
 * @param {unknown} v
 * @param {number} [status]
 */
const json = (v, status = 200) => Response.json(v, { status, headers });
export async function identify(request, env) {
  if (env.sandbox === true) {
    const role = request.headers.get("x-demo-role") ?? "operator";
    return principal(
      "demo." + role,
      role,
      role === "technician" && request.headers.get("x-demo-plant") === "A"
        ? ["A"]
        : undefined,
    );
  }
  const auth = request.headers.get("authorization") ?? "";
  check(
    /^Bearer [a-zA-Z0-9_.-]{32,200}$/.test(auth),
    401,
    "Sign in with your assigned access token.",
  );
  const key = await digest(auth.slice(7));
  const entry = env.principals?.[key];
  check(entry, 401, "Invalid or expired access token.");
  return principal(entry.id, entry.role, entry.sites);
}
export function checkSnapshotPair(data, timeline) {
  check(
    timeline &&
      data &&
      typeof data.source === "string" &&
      typeof data.policy === "string" &&
      timeline.source === data.source &&
      timeline.policy === data.policy,
    503,
    "Snapshot unavailable",
  );
}
export async function handle(request, env) {
  try {
    const url = new URL(request.url),
      path = url.pathname;
    if (request.method === "GET" && path === "/healthz")
      return json({ ok: true });
    if (env.requireSnapshotPair || env.timeline)
      checkSnapshotPair(env.data, env.timeline);
    if (request.method === "GET") {
      if (path === "/readyz") {
        check(
          env.timeline?.source === env.data.source &&
            env.timeline?.policy === env.data.policy,
          503,
          "Snapshot unavailable",
        );
        await Promise.all(
          Object.keys(env.data.plants).map((site) => env.store.ready(site)),
        );
        env.feed?.ready?.();
        return json({ ready: true });
      }
      const file = env.files.get(path);
      if (file)
        return new Response(file.content, {
          headers: { ...headers, "content-type": file.type },
        });
    }
    if (path === "/ingest/v1/interval") {
      check(env.sandbox === false && env.feed, 404, "Collector disabled");
      check(request.method === "POST", 405, "POST required");
      check(!request.headers.has("origin"), 403, "Machine endpoint only");
      check(
        request.headers.get("content-type")?.split(";")[0] ===
          "application/json",
        415,
        "JSON required",
      );
      const raw = await request.text();
      check(bytes(raw) <= MAX_JSON_BYTES, 413, "Request too large");
      const receipt = env.feed.receive(request.headers, raw);
      return json(receipt, receipt.duplicate ? 200 : 201);
    }
    check(path.startsWith("/api/"), 404, "Page not found");
    check(["GET", "POST"].includes(request.method), 405, "Method not allowed");
    check(
      request.headers.get("sec-fetch-site") !== "cross-site",
      403,
      "Cross-site request refused",
    );
    const user = await identify(request, env);
    const data = env.data,
      dates = Object.keys(data.days).sort(),
      q = url.searchParams;
    const day =
      q.get("day") ??
      (dates.includes("2020-06-07") ? "2020-06-07" : (dates.at(-1) ?? ""));
    const site = q.get("site") ?? "all",
      threshold = Number(q.get("threshold") ?? 70);
    if (request.method === "GET") {
      if (path === "/api/monitor")
        return json(
          await monitor(env, user, site, day, q.get("source") ?? "recorded"),
        );
      if (
        path !== "/api/view" &&
        path !== "/api/graph" &&
        path !== "/api/ledger"
      )
        throw new DomainError(404, "Unknown endpoint");
      sitesFor(user, site);
      if (path === "/api/ledger") {
        const { rows: page, next } = await ledgerPage(env.store, user, site, q);
        const rows = page.map(
          ({
            day,
            review,
            action,
            site,
            status,
            at,
            hash,
            seq,
            previous,
            role,
            outcome,
            note,
            actor,
            assets,
          }) => ({
            day,
            review,
            action,
            site,
            status,
            at,
            hash,
            seq,
            previous,
            role,
            outcome,
            assets,
            ...(user.role === "viewer" ? {} : { actor, note }),
          }),
        );
        return json({ verified: true, rows, next });
      }
      check(Object.hasOwn(data.days, day), 400, "Unknown replay date");
      check([50, 70, 85].includes(threshold), 400, "Unapproved scenario");
      const events = await dayHistory(env.store, user, site, day);
      if (path === "/api/graph")
        return json(graph(data, user, day, events, threshold, site));
      if (path === "/api/view") {
        const state = snapshot(data, user, day, events, threshold, site);
        const trend = dates
          .filter((d) => d <= day)
          .slice(-7)
          .map((d) => snapshot(data, user, d, [], threshold, site).summary);
        return json({
          ...state,
          siteChecks: env.timeline
            ? (
                await Promise.all(
                  state.weather.map(async (w) => {
                    const v = await monitor(env, user, w.site, day, "recorded");
                    return v.frames
                      .filter(
                        (f, i) =>
                          f.plant.attention &&
                          (!v.frames[i - 1]?.plant.attention ||
                            (f.plant.urgent && !v.frames[i - 1].plant.urgent)),
                      )
                      .map((f) => ({
                        site: v.site,
                        clock: f.clock,
                        at: f.at,
                        detail: f.detail,
                        state: f.plant.state,
                      }));
                  }),
                )
              )
                .flat()
                .sort((a, b) => a.at - b.at)
            : [],
          user,
          feeds: user.sites.filter((s) => env.feed?.sites?.[s]),
          dates,
          trend,
          outcomes: OUTCOMES,
          sandbox: env.sandbox === true,
          roles: env.sandbox === true ? Object.keys(ROLES) : [],
          model: env.model ? "Configured" : "Rules",
        });
      }
    } else {
      check(
        request.headers.get("content-type")?.split(";")[0] ===
          "application/json",
        415,
        "JSON required",
      );
      check(
        Number(request.headers.get("content-length") ?? 0) <= MAX_JSON_BYTES,
        413,
        "Request too large",
      );
      const raw = await request.text();
      // Bytes, not UTF-16 code units: 4096 three-byte characters are 12 KB.
      check(bytes(raw) <= MAX_JSON_BYTES, 413, "Request too large");
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new DomainError(400, "Malformed JSON");
      }
      check(body && typeof body === "object" && !Array.isArray(body));
      if (path === "/api/decide")
        return json(await change(data, env.store, user, body));
      if (path === "/api/ask") {
        check(
          typeof body.question === "string" &&
            body.question.trim().length >= 3 &&
            body.question.length <= 360,
          400,
          "Ask a question of 3–360 characters.",
        );
        check(
          typeof body.day === "string" && dates.includes(body.day),
          400,
          "Unknown replay date",
        );
        check(
          body.site == null ||
            body.site === "all" ||
            user.sites.includes(body.site),
          403,
          "Site outside your assignment",
        );
        check(
          [50, 70, 85].includes(body.threshold ?? 70),
          400,
          "Unapproved scenario",
        );
        const interval = await intervalAnswer(env, user, body);
        if (interval) return json(interval);
        return json(
          await ask(
            data,
            user,
            (resolvedDay) =>
              dayHistory(env.store, user, body.site ?? "all", resolvedDay),
            body,
            env.model,
          ),
        );
      }
    }
    throw new DomainError(404, "Unknown endpoint");
  } catch (e) {
    if (e instanceof DomainError) return json({ error: e.message }, e.status);
    console.error(
      "helio_request_failed",
      e instanceof Error ? e.name : "Unknown",
    );
    return json(
      { error: "Service unavailable. No change was confirmed." },
      503,
    );
  }
}
