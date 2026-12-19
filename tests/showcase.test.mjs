import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { session } from "../src/showcase.mjs";
import { metrics } from "../tools/metrics.mjs";
import stats from "../web/metrics.json" with { type: "json" };
const day = "2020-06-07",
  source = stats.data.source;
async function call(client, path, body, role = "operator", status = 200) {
  const result = await client("/api/" + path, {
    headers: { "content-type": "application/json", "x-demo-role": role },
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
  });
  const data = await result.json();
  assert.equal(result.status, status, data.error || path);
  return data;
}
test("public statistics agree with both pinned projections and omit private identifiers", () => {
  assert.ok(
    metrics() ===
      readFileSync("web/metrics.json", "utf8").replaceAll("\r\n", "\n"),
  );
  for (const p of Object.values(stats.data.plants)) {
    assert.equal(p.id, null);
    assert.equal(p.sensor, null);
    assert.deepEqual(Object.values(p.devices), Array(22).fill(null));
  }
});
test("public requests stay isolated between visitors, with checked roles and no dispatch", async () => {
  const a = session(stats),
    b = session(stats);
  const { signals, summary } = await call(a, "view");
  assert.equal(summary.flags, 16);
  const request = {
    day,
    source,
    review: signals[0].review,
    threshold: 70,
    revision: 0,
    action: "request",
    note: "Check the meter and the site log",
    idempotencyKey: "public-request-001",
  };
  await call(a, "decide", request, "viewer", 403);
  await call(a, "decide", { ...request, threshold: 50 }, "operator", 409);
  assert.equal((await call(a, "decide", request)).status, "pending");
  await call(a, "decide", request);
  assert.equal((await call(a, "ledger")).rows.length, 1);
  assert.equal((await call(a, "ledger", undefined, "viewer")).rows.length, 0);
  assert.equal((await call(b, "ledger")).rows.length, 0);
  const approval = {
    ...request,
    idempotencyKey: "public-approval-001",
    action: "approve",
    revision: 1,
  };
  await call(a, "decide", approval, "operator", 403);
  await call(b, "decide", approval, "supervisor", 409);
  assert.equal(
    (await call(a, "decide", approval, "supervisor")).status,
    "approved",
  );
  assert.equal(
    (await call(a, "monitor?site=B&source=incoming")).status,
    "disconnected",
  );
  assert.throws(() => a("/ingest/v1/interval"), /Unavailable/);
  assert.throws(() => a("https://invalid.invalid/api/view"), /Unavailable/);
});
test("public replay retains citations and scopes source records to the demo role", async () => {
  const client = session(stats);
  const result = await call(client, "ask", {
    day,
    site: "all",
    threshold: 70,
    question: "What happened at Plant B at 10:15?",
  });
  assert.ok(result.refs.includes("interval/B/2020-06-07/10:15"));
  assert.match(result.answer, /14,145.56 kW/);
  const graph = await call(client, "graph", undefined, "viewer");
  assert.ok(graph.objects.every((x) => x.properties.site === "A"));
  await call(
    client,
    "monitor?site=B&source=recorded",
    undefined,
    "viewer",
    403,
  );
});
