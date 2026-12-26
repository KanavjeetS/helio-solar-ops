// Authentication, role enforcement, input validation and security headers of
// the shared fetch handler (src/api.mjs), with a synthetic replay.
import test from "node:test";
import assert from "node:assert/strict";
import { handle, securityHeaders, MAX_JSON_BYTES } from "../../src/api.mjs";
import { digest, storage } from "../../src/ledger.mjs";
import { sqlite } from "../../src/sqlite.mjs";
import { replay, episode, key, SOURCE } from "./fixtures.mjs";

const day = "2020-06-07";
const data = replay({ [day]: { B: { "B-02": { 70: [episode(36, 60)] } } } });
const review = `review/B/${day}/70/36`;
const tokens = {
  op: "op-token-0123456789abcdef0123456789",
  lead: "lead-token-0123456789abcdef01234567",
  viewer: "viewer-token-0123456789abcdef012345",
};
const principals = {
  [await digest(tokens.op)]: { id: "op", role: "operator", sites: ["A", "B"] },
  [await digest(tokens.lead)]: {
    id: "lead",
    role: "supervisor",
    sites: ["A", "B"],
  },
  [await digest(tokens.viewer)]: { id: "viewer", role: "viewer", sites: ["A"] },
};
const files = new Map([
  ["/", { content: "<!doctype html>", type: "text/html" }],
]);
const secureEnv = () => ({
  data,
  timeline: null,
  files,
  sandbox: false,
  principals,
  store: storage(sqlite()),
  feed: null,
  model: null,
});

/** @returns {Promise<Response>} */
function call(env, path, { method = "GET", token, body, headers = {} } = {}) {
  return handle(
    new Request("http://localhost" + path, {
      method,
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : typeof body === "string"
            ? body
            : JSON.stringify(body),
    }),
    env,
  );
}
const decision = (extra = {}) => ({
  review,
  day,
  action: "request",
  revision: 0,
  note: "Check the combiner box.",
  source: SOURCE,
  threshold: 70,
  idempotencyKey: key(),
  ...extra,
});

test("every response carries the security headers, including anti-framing", async () => {
  const env = secureEnv();
  const responses = [
    await call(env, "/"),
    await call(env, "/healthz"),
    await call(env, "/readyz"),
    await call(env, "/nope"),
    await call(env, "/api/view"),
    await call(env, "/api/view", { token: tokens.op }),
    await call(env, "/api/view", { method: "PUT", token: tokens.op }),
    await call(env, "/api/decide", {
      method: "POST",
      token: tokens.op,
      body: "{",
    }),
  ];
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200, 503, 404, 401, 200, 405, 400],
  );
  for (const r of responses) {
    for (const [name, value] of Object.entries(securityHeaders))
      assert.equal(r.headers.get(name), value, `${r.status} ${name}`);
  }
  assert.match(
    securityHeaders["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  assert.match(
    securityHeaders["content-security-policy"],
    /script-src 'self'(;|$)/,
  );
  assert.doesNotMatch(
    securityHeaders["content-security-policy"],
    /unsafe-(inline|eval)/,
  );
});

test("secure mode: every API route requires a valid bearer token", async () => {
  const env = secureEnv();
  const routes = [
    ["GET", "/api/view"],
    ["GET", "/api/graph"],
    ["GET", "/api/ledger"],
    ["GET", "/api/monitor?site=B"],
    ["POST", "/api/decide"],
    ["POST", "/api/ask"],
  ];
  for (const [method, path] of routes)
    for (const token of [undefined, "short", "x".repeat(40), tokens.op + "!"]) {
      const r = await call(env, path, {
        method,
        token,
        body: method === "POST" ? decision() : undefined,
        // A browser-selected demo role must never count in secure mode.
        headers: { "x-demo-role": "supervisor" },
      });
      assert.equal(r.status, 401, `${method} ${path} with ${token}`);
    }
  assert.equal((await env.store.rows("B")).length, 0);
});

test("state changes are role checked: viewer and out-of-scope users are refused", async () => {
  const env = secureEnv();
  const post = (token, body) =>
    call(env, "/api/decide", { method: "POST", token, body });
  assert.equal((await post(tokens.viewer, decision())).status, 403);
  assert.equal(
    (await post(tokens.lead, decision())).status,
    403,
    "supervisors do not request",
  );
  assert.equal(
    (await post(tokens.lead, decision({ action: "approve" }))).status,
    403,
  );
  assert.equal((await env.store.rows("B")).length, 0);
  const ok = await post(tokens.op, decision());
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).status, "pending");
  assert.equal(
    (await post(tokens.op, decision({ action: "approve", revision: 1 })))
      .status,
    403,
  );
  assert.equal(
    (await post(tokens.lead, decision({ action: "approve", revision: 1 })))
      .status,
    200,
  );
});

test("viewers read the ledger without authors or notes", async () => {
  const env = secureEnv();
  await call(env, "/api/decide", {
    method: "POST",
    token: tokens.op,
    body: decision(),
  });
  const all = await (
    await call(env, "/api/ledger", { token: tokens.op })
  ).json();
  assert.equal(all.rows.length, 1);
  assert.equal(all.rows[0].actor, "op");
  const viewer = await (
    await call(env, "/api/ledger", { token: tokens.viewer })
  ).json();
  assert.equal(viewer.rows.length, 0, "the viewer is scoped to plant A");
});

test("POST input validation: media type, JSON shape and unknown routes", async () => {
  const env = secureEnv();
  const post = (body, headers) =>
    call(env, "/api/decide", {
      method: "POST",
      token: tokens.op,
      body,
      headers,
    });
  assert.equal(
    (await post(decision(), { "content-type": "text/plain" })).status,
    415,
  );
  assert.equal(
    (
      await post(decision(), {
        "content-type": "application/x-www-form-urlencoded",
      })
    ).status,
    415,
  );
  assert.equal((await post("not json")).status, 400);
  assert.equal((await post("[1,2]")).status, 400);
  assert.equal((await post("null")).status, 400);
  assert.equal(
    (await post(decision(), { "content-length": "5000" })).status,
    413,
  );
  const unknown = await call(env, "/api/admin", {
    method: "POST",
    token: tokens.op,
    body: {},
  });
  assert.equal(unknown.status, 404);
  for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS"])
    assert.equal(
      (await call(env, "/api/decide", { method, token: tokens.op })).status,
      405,
    );
});

test("regression: the JSON body limit counts bytes, not characters", async () => {
  const env = secureEnv();
  // 3,000 'é' characters are under 4,096 characters but 6,000+ UTF-8 bytes.
  const body = JSON.stringify(decision({ note: "é".repeat(3000) }));
  assert.ok(body.length <= MAX_JSON_BYTES);
  assert.ok(Buffer.byteLength(body) > MAX_JSON_BYTES);
  // No content-length header, as with a chunked upload.
  const r = await call(env, "/api/decide", {
    method: "POST",
    token: tokens.op,
    body,
  });
  assert.equal(r.status, 413);
});

test("cross-site browser requests are refused before authentication", async () => {
  const env = secureEnv();
  const r = await call(env, "/api/decide", {
    method: "POST",
    token: tokens.op,
    body: decision(),
    headers: { "sec-fetch-site": "cross-site" },
  });
  assert.equal(r.status, 403);
  assert.equal((await env.store.rows("B")).length, 0);
});

test("ask validates its scope, date and scenario", async () => {
  const env = secureEnv();
  const ask = (token, body) =>
    call(env, "/api/ask", { method: "POST", token, body });
  const base = {
    question: "Why did output drop?",
    day,
    site: "all",
    threshold: 70,
  };
  assert.equal((await ask(tokens.op, { ...base, question: "hi" })).status, 400);
  assert.equal(
    (await ask(tokens.op, { ...base, question: "x".repeat(361) })).status,
    400,
  );
  assert.equal(
    (await ask(tokens.op, { ...base, day: "2019-01-01" })).status,
    400,
  );
  assert.equal((await ask(tokens.op, { ...base, threshold: 60 })).status, 400);
  assert.equal((await ask(tokens.viewer, { ...base, site: "B" })).status, 403);
});

test("query parameters are validated on read routes", async () => {
  const env = secureEnv();
  const get = (path, token = tokens.op) => call(env, path, { token });
  assert.equal((await get("/api/view?day=2019-01-01")).status, 400);
  assert.equal((await get("/api/view?threshold=60")).status, 400);
  assert.equal((await get("/api/view?site=B", tokens.viewer)).status, 403);
  assert.equal((await get("/api/graph?site=Z")).status, 403);
  assert.equal((await get("/api/monitor?site=B", tokens.viewer)).status, 403);
  assert.equal((await get("/api/monitor?site=B&source=other")).status, 400);
});

test("the machine ingest endpoint is closed unless a collector is configured", async () => {
  const env = secureEnv();
  const r = await call(env, "/ingest/v1/interval", {
    method: "POST",
    body: {},
  });
  assert.equal(r.status, 404);
  const demo = await call({ ...env, sandbox: true }, "/ingest/v1/interval", {
    method: "POST",
    body: {},
  });
  assert.equal(demo.status, 404);
});

test("demo mode only accepts known roles and scopes the technician", async () => {
  const env = { ...secureEnv(), sandbox: true, principals: undefined };
  const view = (headers) => call(env, "/api/view", { headers });
  assert.equal((await view({ "x-demo-role": "admin" })).status, 403);
  assert.equal((await view({ "x-demo-role": "__proto__" })).status, 403);
  const tech = await (
    await view({ "x-demo-role": "technician", "x-demo-plant": "A" })
  ).json();
  assert.deepEqual(tech.user.sites, ["A"]);
  const viewer = await (await view({ "x-demo-role": "viewer" })).json();
  assert.deepEqual(viewer.user.sites, ["A"]);
});

test("independent negative-imperative probes do not return excluded queries or citations", async () => {
  const env = secureEnv();
  const request = async (question, token = tokens.op) => {
    const res = await call(env, "/api/ask", {
      method: "POST",
      token,
      body: {
        day,
        site: "all",
        asset: token === tokens.viewer ? "A-01" : "B-02",
        threshold: 70,
        question,
      },
    });
    assert.equal(res.status, 200, question);
    return res.json();
  };
  for (const [question, tool] of [
    ["Don't explain the inverter drop; just show data coverage.", "quality"],
    ["Do not summarize generation; just show missing samples.", "quality"],
    [
      "Not interested in the past; which inspection should my crew check first?",
      "priority",
    ],
    [
      "Please do not diagnose the equipment, just show data coverage.",
      "quality",
    ],
    ["No need to explain weather. What is pending?", "status"],
    ["Never explain the inverter drop.", "decline"],
    [
      "Do not explain the drop and summarize generation; just show coverage.",
      "quality",
    ],
    ["Don't explain and compare the plants.", "decline"],
    [
      "Please do not define the energy gap; just show data coverage.",
      "quality",
    ],
    ["I don't want generation; show coverage instead.", "quality"],
    ["I’m not asking about generation, just show coverage.", "quality"],
    ["Show coverage and not the cause of the inverter drop.", "quality"],
    [
      "We're not interested in earlier trends; what is the pending workflow step?",
      "status",
    ],
    ["Just don't rank inspections; show sensor coverage.", "quality"],
    [
      "Show the current workflow and not the past incidents and weather.",
      "status",
    ],
    ["Not the inverter drop.", "decline"],
  ]) {
    const r = await request(question);
    assert.equal(r.tool, tool, question);
    assert.equal(r.followUps, undefined, question);
    if (tool === "decline") assert.deepEqual(r.refs, []);
    if (tool === "quality")
      assert.ok(
        r.refs.every(
          (x) => x.startsWith("generation/") || x.startsWith("weather/"),
        ),
      );
  }
  const forbidden = await request(
    "Don't explain the B-02 drop; just show coverage.",
    tokens.viewer,
  );
  assert.equal(forbidden.tool, "decline");
  assert.deepEqual(forbidden.refs, []);
});
