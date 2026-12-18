import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };
import {
  commissionedCurve,
  fitCurve,
  recordedCurve,
  screening,
} from "../src/derating.mjs";
import { monitor, project, intervalAnswer } from "../src/monitor.mjs";
import { collector, signFrame } from "../src/collector.mjs";
import { sqlite } from "../src/sqlite.mjs";
import { principal } from "../src/ontology.mjs";
import { handle } from "../src/api.mjs";
const env = { data, timeline },
  day = "2020-06-07",
  user = principal("field", "operator");
const reference = commissionedCurve("B", 22, 1000);
const at = Date.parse("2020-06-07T10:15:00+05:30");
const sample = (r = 0.8) => [22 * 600 * r, 0.6, 22, 22, [], 0, []];
const frames = (xs) =>
  xs.map((r, i) => ({ values: sample(r), at: at + i * 900000 }));
const check = (xs) => project("B", frames(xs), 22, 1000, reference);
test("first seven days estimate a plant-specific profile without future measurements", () => {
  const d = Object.keys(timeline.days).sort();
  const original = recordedCurve(timeline, "A", 22, day);
  assert.equal(recordedCurve(timeline, "A", 22, d[6]), null);
  assert.equal(original.through, d[6]);
  const altered = structuredClone(timeline);
  for (const k of d.slice(7)) altered.days[k].A.fill(sample(0.25));
  assert.deepEqual(recordedCurve(altered, "A", 22, day), original);
  assert.notDeepEqual(
    recordedCurve(timeline, "B", 22, day).factors,
    original.factors,
  );
  assert.equal(
    fitCurve(
      d.slice(0, 7).map(() => Array(96).fill([null, null, 0, 0, [], null])),
      22,
    ),
    null,
  );
  assert.throws(() => fitCurve([], 22));
});
test("no alert before the fourth reading, on a spike or for an unsupported band", () => {
  const a = check([0.8, 0.8, 0.8, 0.8]);
  assert.deepEqual(
    a.map((f) => f.performance.watch),
    [false, false, false, true],
  );
  assert.deepEqual(
    a.map((f) => f.plant.attention),
    [false, false, false, false],
  );
  assert.equal(a[3].performance.ratio, 0.8);
  assert.equal(a[3].performance.expectedKwh, 13200);
  assert.equal(a[3].performance.observedKwh, 10560);
  for (const path of [
    [1, 1, 0.2, 1],
    [0.6, 0.6, 1.1, 0.6],
    [0.97, 0.97, 0.97, 0.97],
    [0.91, 0.91, 0.91, 0.91],
  ]) {
    assert.equal(check(path).at(-1).performance.watch, false);
  }
  const s = screening({ ...reference, factors: Array(9).fill(null) }, 22);
  assert.equal(s(at, sample()).status, "unsupported-light-band");
});
test("out-of-scope calibration, midnight, time gaps and invalid data always break the run", () => {
  const run = frames([0.8, 0.8, 0.8, 0.8, 0.8]);
  assert.equal(
    project("A", run, 22, 1000, reference)[4].performance.status,
    "uncalibrated",
  );
  const midnight = Date.parse(day + "T23:30:00+05:30");
  for (const points of [
    run.filter((_, i) => i !== 2),
    run.map((r, i) => ({ ...r, at: midnight + i * 900000 })),
    [run[0], run[1], run[1], run[2], run[3]],
  ])
    assert.equal(
      project("B", points, 22, 1000, reference).at(-1).performance.watch,
      false,
    );
  for (const bad of [
    [null, 0.6, 0, 0, [], 0],
    [0, 0.6, 22, 0, [], 22],
    [100, null, 22, 0, [], 0],
    [120, 0.6, 21, 0, [], 0],
    [500, 0.6, 22, 22, [2], 0],
    [0, 0, 22, 0, [], 0],
  ]) {
    const next = screening(reference, 22);
    for (let i = 0; i < 5; i++)
      assert.equal(
        next(at + i * 900000, i === 2 ? bad : sample()).watch,
        false,
      );
  }
});
test("the simulation preserves every measured value and never invokes an action", async () => {
  let stored = false;
  const r = await handle(
    new Request("https://demo.invalid/api/monitor?site=A&day=" + day),
    {
      ...env,
      files: new Map(),
      sandbox: true,
      store: {
        insert() {
          stored = true;
        },
      },
    },
  );
  const v = await r.json(),
    f = v.frames[41];
  assert.equal(f.power, timeline.days[day].A[41][0]);
  assert.equal(f.performance.watch, false);
  assert.equal(f.performance.simulation.watch, true);
  assert.equal(f.performance.observedKwh, 14865.95);
  assert.equal(f.performance.simulation.observedKwh, 11892.76);
  assert.equal(stored, false);
  const denied = await handle(
    new Request("https://demo.invalid/api/monitor?site=B&day=" + day, {
      headers: { "x-demo-role": "viewer" },
    }),
    { ...env, files: new Map(), sandbox: true },
  );
  assert.equal(denied.status, 403);
  const answer = await intervalAnswer(env, user, {
    day,
    site: "A",
    question: "Plant A at 10:15",
  });
  assert.doesNotMatch(answer.answer, /11,892|11,893|20%|Simulation/);
});
test("signed incoming feeds require explicit commissioning, have no replay scenario, and refuse stale advice", async () => {
  const db = sqlite(),
    key = randomBytes(32).toString("hex"),
    config = { kind: "simulation", key };
  try {
    assert.throws(() =>
      collector(db.db, data, { B: { ...config, performanceCheck: true } }),
    );
    assert.throws(() =>
      collector(db.db, data, {
        B: { ...config, performanceCheck: "true", slope: 1000 },
      }),
    );
    const feed = collector(db.db, data, {
      B: { ...config, slope: 1000, performanceCheck: true },
    });
    const ac = Object.fromEntries(
      Object.keys(data.plants.B.devices).map((k) => [k, 480]),
    );
    for (let i = 0; i < 4; i++) {
      const body = JSON.stringify({
        plantId: data.plants.B.id,
        at: at - (3 - i) * 900000,
        ac,
        sun: 0.6,
      });
      feed.receive(new Headers(signFrame(key, "B", at, body)), body, at);
    }
    const off = collector(db.db, data, { B: { ...config, slope: 1000 } });
    const disabled = await monitor(
      { ...env, feed: off },
      user,
      "B",
      day,
      "incoming",
      at,
    );
    assert.equal(disabled.frames.at(-1).performance.status, "uncalibrated");
    const v = await monitor({ ...env, feed }, user, "B", day, "incoming", at);
    assert.equal(v.reference.type, "commissioned");
    assert.equal(v.frames.at(-1).performance.watch, true);
    assert.equal(v.frames.at(-1).performance.simulation, undefined);
    const q = { day, site: "B", question: "Latest Plant B readings?" };
    const now = await intervalAnswer({ ...env, feed }, user, q, at);
    assert.match(now.answer, /Simulation/);
    assert.match(now.answer, /80%/);
    const stale = await intervalAnswer({ ...env, feed }, user, q, at + 3600000);
    assert.equal(stale.tool, "decline");
    assert.equal(stale.refs.length, 0);
  } finally {
    db.db.close();
  }
});
test("fixed synthetic truth and a biased sensor cannot be distinguished from power alone", () => {
  const curve = commissionedCurve("B", 22, 1000);
  for (const [powerFactor, sunFactor, expected] of [
    [1, 1, false],
    [1, 1.05, false],
    [0.8, 1, true],
    [1, 1.25, true],
  ]) {
    const next = screening(curve, 22);
    const signal = Array.from({ length: 4 }, (_, i) =>
      next(at + i * 900000, [
        13200 * powerFactor,
        0.6 * sunFactor,
        22,
        22,
        [],
        0,
      ]),
    );
    assert.equal(signal[3].watch, expected);
  }
});
test("the original 153 matched windows reproduce and external metrics bind to the same policy", () => {
  const output = JSON.parse(
    execFileSync(process.execPath, ["tools/shadow.mjs"], { encoding: "utf8" }),
  );
  assert.deepEqual(output, JSON.parse(readFileSync("docs/shadow.json")));
  assert.equal(output.totals.legacyAt20, 0);
  assert.equal(output.totals.baselineWatch, 0);
  assert.ok(output.totals.newFraction >= 0.85);
  const external = JSON.parse(readFileSync("docs/pvdaq.json"));
  assert.equal(output.codeHash, external.codeHash);
  assert.equal(
    external.totals.newAt20,
    external.totals.watchAt20 - external.totals.baselineWatch,
  );
  assert.equal(external.totals.hours, 134);
});
