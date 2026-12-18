import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { sqlite } from "../src/sqlite.mjs";
import { principal, snapshot } from "../src/ontology.mjs";
import { collector, signFrame } from "../src/collector.mjs";
import {
  monitor,
  assess,
  intervalMs,
  intervalAnswer,
  project,
} from "../src/monitor.mjs";
import { handle } from "../src/api.mjs";
import { ask } from "../src/assistant.mjs";
import { storage } from "../src/ledger.mjs";
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };

const day = "2020-06-07",
  latest = Date.parse("2026-12-18T10:15:00+05:30"),
  now = latest + 60000;
const op = principal("control", "operator"),
  tech = principal("field-a", "technician", ["A"]);
const env = { data, timeline },
  registry = data.plants.B.devices;
const keys = {
  B: { kind: "simulation", key: randomBytes(32).toString("hex") },
  A: { kind: "plant", key: randomBytes(32).toString("hex") },
};
const sensor = (i = 0, replace = {}) => ({
  plantId: "4136001",
  at: latest + i * intervalMs,
  ac: Object.fromEntries(
    Object.keys(registry).map((id, index) => [id, index < 4 ? 0 : 500]),
  ),
  sun: 0.75,
  ...replace,
});
const store = () => collector(sqlite().db, data, keys);
const post = (feed, value, signed = now, clock = now, site = "B") => {
  const body = JSON.stringify(value);
  return feed.receive(
    new Headers(signFrame(keys[site].key, site, signed, body)),
    body,
    clock,
  );
};
const code = (c) => (e) => e.status === c;
const prompt = (question) => ({
  question,
  site: "all",
  day,
  threshold: 70,
  asset: "B-02",
});
test("timeline agrees with all detector runs at first knowable timestamp", async () => {
  let expectedCount = 0,
    observedCount = 0;
  for (const day of Object.keys(data.days))
    for (const site of ["A", "B"]) {
      const { signals } = snapshot(data, op, day, [], 70, site);
      const view = await monitor(env, op, site, day, "recorded");
      assert.equal(view.frames.length, 96);
      for (const [i, f] of view.frames.entries()) {
        const expected = signals
          .filter((s) => s.start + 3 <= i && i < s.end)
          .map((s) => s.asset)
          .sort();
        assert.deepEqual(f.sustained, expected, site + day + f.clock);
        expectedCount += signals.filter((s) => s.start + 3 === i).length;
        observedCount += f.sustained.filter(
          (asset) => !view.frames[i - 1]?.sustained.includes(asset),
        ).length;
      }
    }
  assert.equal(expectedCount, 312);
  assert.equal(expectedCount, observedCount);
});
test("no look-ahead on the first three intervals", async () => {
  const { frames } = await monitor(env, op, "B", day, "recorded");
  assert.deepEqual(
    [38, 39, 40, 41, 44].map((i) => frames[i].sustained.length),
    [0, 0, 0, 8, 10],
  );
  assert.equal(frames[41].clock, "10:15");
  assert.equal(frames[41].power, 14145.56);
});
test("no matching source, site or date means no data", async () => {
  await assert.rejects(monitor(env, tech, "B", day, "recorded"), code(403));
  await assert.rejects(
    monitor(env, op, "A", "__proto__", "recorded"),
    code(400),
  );
  await assert.rejects(
    monitor(
      { ...env, timeline: { ...timeline, source: "wrong" } },
      op,
      "B",
      day,
      "recorded",
    ),
    code(503),
  );
  assert.equal(
    (await monitor(env, op, "A", day, "incoming")).status,
    "disconnected",
  );
});
test("payload changes, wrong keys and expired signatures are rejected", () => {
  const feed = store(),
    raw = JSON.stringify(sensor());
  const h = new Headers(signFrame(keys.B.key, "B", now, raw));
  assert.throws(() => feed.receive(h, raw + " ", now), code(401));
  assert.throws(() => feed.receive(h, raw, now + 300001), code(401));
  assert.throws(() => post(feed, sensor(), now, now, "A"), code(422));
  assert.throws(
    () =>
      feed.receive(new Headers(signFrame(keys.B.key, "A", now, raw)), raw, now),
    code(401),
  );
  assert.equal(feed.recent("B").length, 0);
});
test("unique feed identity and forced origins prevent simulation promotion", () => {
  assert.throws(
    () => collector(sqlite().db, data, { A: keys.B, B: keys.B }),
    code(500),
  );
  assert.throws(
    () => collector(sqlite().db, data, { A: { key: keys.A.key } }),
    code(500),
  );
  assert.throws(() => post(store(), sensor(0, { kind: "plant" })), code(422));
  const { db } = sqlite();
  post(collector(db, data, keys), sensor());
  assert.equal(
    collector(db, data, { B: { ...keys.B, kind: "plant" } }).recent("B").length,
    0,
  );
});
test("retries reuse the receipt, conflicting payloads never replace a sample", () => {
  const feed = store(),
    r = post(feed, sensor());
  assert.equal(r.duplicate, false);
  const retry = post(feed, sensor(), now + 10, now + 10);
  assert.ok(retry.duplicate);
  assert.equal(r.digest, retry.digest);
  assert.throws(() => post(feed, sensor(0, { sun: 0.65 })), code(409));
  assert.equal(feed.recent("B").length, 1);
});
test("reject unsupported clocks, outliers and mixed asset maps", () => {
  const feed = store();
  for (const values of [
    { at: latest + 1 },
    { at: latest + intervalMs },
    { at: latest - 86400000 },
    { sun: -0.03 },
    { ac: { "B-99": 2 } },
    { ac: { "A-01": 3 } },
    { ac: { "B-10": "0" } },
    { ac: { "B-10": -1 } },
  ])
    assert.throws(() => post(feed, sensor(0, values)), code(422));
});
test("unknown generation and a reported zero remain distinct", () => {
  assert.equal(assess(registry, {}, 0.5)[0], null);
  assert.deepEqual(
    assess(registry, { "B-01": 0 }, 0.5).slice(0, 4),
    [0, 0.5, 1, 0],
  );
  assert.equal(assess(registry, sensor().ac, null)[4].length, 0);
});
test("out-of-order arrival reconstructs a run without bridging missing times", async () => {
  const feed = store();
  for (const i of [-4, 0, -1, -3]) post(feed, sensor(i));
  let view = await monitor({ ...env, feed }, op, "B", day, "incoming", now);
  assert.equal(view.frames.at(-1).sustained.length, 0);
  post(feed, sensor(-2));
  view = await monitor({ ...env, feed }, op, "B", day, "incoming", now);
  assert.equal(view.status, "simulation");
  assert.equal(view.frames.at(-1).sustained.length, 4);
  assert.equal(
    (await monitor({ ...env, feed }, op, "B", day, "incoming", now + 1800000))
      .status,
    "stale",
  );
});
test("a local midnight ends the prior day's detector run", () => {
  const at = Date.parse("2026-12-18T00:00:00+05:30");
  const points = [-3, -2, -1, 0].map((i) => ({
    at: at + i * intervalMs,
    values: assess(registry, sensor().ac, 0.8),
  }));
  assert.deepEqual(project("B", points).at(-1).sustained, []);
});
test("assistant rejects absent or stale data, cross-site and ambiguous times", async () => {
  const feed = store();
  for (const q of [
    "Latest Plant B readings?",
    "Plant B at 10:13",
    "Plant B at 10:00 and 12:00",
    "Show Plant B at 10:00 UTC",
    "Current Plant B readings at 10:00",
  ]) {
    assert.equal(
      (await intervalAnswer(env, op, prompt(q), now)).tool,
      "decline",
    );
  }
  assert.equal(
    (await intervalAnswer(env, tech, prompt("Plant B at 10:00"), now)).tool,
    "decline",
  );
  post(feed, sensor());
  assert.match(
    (
      await intervalAnswer(
        { ...env, feed },
        op,
        prompt("Latest Plant B readings?"),
        now,
      )
    ).answer,
    /Simulation/,
  );
  assert.match(
    (
      await intervalAnswer(
        { ...env, feed },
        op,
        prompt("Latest Plant B readings?"),
        now + 1800000,
      )
    ).answer,
    /stale/,
  );
});
test("cited observation carries the same instant as the graph of samples", async () => {
  const answer = await intervalAnswer(
    env,
    op,
    prompt("What happened at Plant B at 10:15?"),
  );
  assert.match(answer.answer, /8 met the four-sample rule/);
  assert.match(answer.answer, /14,145.56/);
  assert.equal(answer.monitor.at, Date.parse(day + "T10:15:00+05:30"));
  assert.deepEqual(answer.refs, ["interval/B/2020-06-07/10:15"]);
});
test("client cannot suggest writes, arguments or a different query", async () => {
  for (const plan of [
    { tool: "explain", site: "A" },
    { tool: "close" },
    { tool: "priority" },
    ["explain"],
  ]) {
    const r = await ask(data, op, [], {
      ...prompt("Why did B-02 drop?"),
      clientPlan: plan,
    });
    assert.equal(r.mode, "Rules · client plan rejected");
    assert.equal(r.tool, "explain");
  }
  const r = await ask(data, op, [], {
    ...prompt("Why did B-02 drop?"),
    clientPlan: { tool: "explain" },
  });
  assert.match(r.mode, /On-device/);
});
test("secure interval HTTP contract and role boundary", async () => {
  const conn = sqlite(),
    feed = collector(conn.db, data, keys),
    store = storage(conn);
  const settings = { ...env, files: new Map(), sandbox: false, feed, store };
  const raw = JSON.stringify(
    sensor(0, { at: Math.floor(Date.now() / intervalMs) * intervalMs }),
  );
  const headers = signFrame(keys.B.key, "B", Date.now(), raw);
  const request = (attrs = {}) =>
    new Request("http://localhost/ingest/v1/interval", {
      method: "POST",
      body: raw,
      headers: { ...headers, ...attrs },
    });
  assert.equal(
    (await handle(request(), { ...settings, sandbox: true })).status,
    404,
  );
  assert.equal(
    (await handle(request({ origin: "https://outside.invalid" }), settings))
      .status,
    403,
  );
  assert.equal((await handle(request(), settings)).status, 201);
  assert.equal((await handle(request(), settings)).status, 200);
  assert.equal(
    (
      await handle(
        new Request("http://localhost/api/monitor?site=B&source=incoming"),
        settings,
      )
    ).status,
    401,
  );
  assert.equal(
    (await handle(new Request("http://localhost/readyz"), settings)).status,
    200,
  );
  assert.equal(
    (
      await handle(new Request("http://localhost/readyz"), {
        ...settings,
        timeline: null,
      })
    ).status,
    503,
  );
  assert.equal((await store.rows("B")).length, 0);
});
