// Peer threshold (assess), persistence of low runs (project) and plant-level
// screens (siteCheck, persistence) on synthetic readings.
import test from "node:test";
import assert from "node:assert/strict";
import { assess, project, intervalMs } from "../../src/monitor.mjs";
import { siteCheck, persistence } from "../../src/site-checks.mjs";
import { alias, DEVICES } from "./fixtures.mjs";

const registry = Object.fromEntries(
  Array.from({ length: DEVICES }, (_, i) => [alias("B", i + 1), "x"]),
);
/** 22 devices at `kw`, with per-device overrides. */
const plant = (kw = 500, overrides = {}) => ({
  ...Object.fromEntries(Object.keys(registry).map((id) => [id, kw])),
  ...overrides,
});
const low = (ac, sun = 0.8) => assess(registry, ac, sun)[4];
const eligible = (ac, sun = 0.8) => assess(registry, ac, sun)[3];

test("a reading is low only when strictly below 70% of the peer median", () => {
  assert.deepEqual(low(plant(500, { "B-03": 349.99 })), [3]);
  assert.deepEqual(
    low(plant(500, { "B-03": 350 })),
    [],
    "exactly 70% is not low",
  );
  assert.deepEqual(
    low(plant(500, { "B-03": 0 })),
    [3],
    "a reported zero is low",
  );
});

test("the peer median excludes the device itself and uses the true median", () => {
  // 21 peers for B-01: ten at 300, eleven at 1000 -> median 1000.
  const ac = plant(1000);
  for (let i = 2; i <= 11; i++) ac[alias("B", i)] = 300;
  ac["B-01"] = 690;
  assert.deepEqual(low(ac).includes(1), true, "690 < 0.7 * 1000");
  // With B-01 itself at 1000 its 21 peers have median 1000, so 300s are low.
  assert.deepEqual(
    low({ ...ac, "B-01": 1000 }),
    [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  );
  // Even number of peers (B-22 missing): median averages the two middle values.
  const even = plant(400);
  delete even["B-22"];
  for (let i = 12; i <= 21; i++) even[alias("B", i)] = 600;
  // For B-01: 10 at 400 and 10 at 600 -> median 500, 349 < 350.
  even["B-01"] = 349;
  assert.ok(low(even).includes(1));
  assert.ok(!low({ ...even, "B-01": 351 }).includes(1));
});

test("ten positive peers are required; zeros are not peers", () => {
  // B-01 plus ten positive peers: eligible. Remaining 11 report zero.
  const ac = plant(0);
  for (let i = 2; i <= 11; i++) ac[alias("B", i)] = 500;
  ac["B-01"] = 100;
  assert.ok(low(ac).includes(1));
  // B-01 now has only nine positive peers, so it is not compared at all.
  // The twelve zero devices still have ten positive peers and are flagged.
  ac["B-11"] = 0;
  assert.ok(!low(ac).includes(1));
  assert.equal(eligible(ac), 12);
  assert.deepEqual(low(ac), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
  // Two positive devices left: nobody has ten peers.
  assert.equal(eligible(plant(0, { "B-01": 500, "B-02": 500 })), 0);
});

test("an all-zero plant is never a peer flag but is counted as zeros", () => {
  const [power, sun, reporting, elig, flagged, zeros, missing] = assess(
    registry,
    plant(0),
    0.9,
  );
  assert.equal(power, 0);
  assert.equal(sun, 0.9);
  assert.equal(reporting, DEVICES);
  assert.equal(elig, 0);
  assert.deepEqual(flagged, []);
  assert.equal(zeros, DEVICES);
  assert.deepEqual(missing, []);
});

test("night, missing irradiance and a weak reference disable the comparison", () => {
  const ac = plant(500, { "B-03": 0 });
  assert.equal(eligible(ac, 0.099), 0);
  assert.equal(eligible(ac, null), 0);
  assert.equal(eligible(ac, 0.1), DEVICES, "0.1 kW/m² is the inclusive floor");
  assert.equal(eligible(plant(199, { "B-03": 0 })), 0, "median below 200 kW");
});

test("missing samples are listed, never filled", () => {
  const ac = plant(500);
  delete ac["B-07"];
  delete ac["B-22"];
  const [power, , reporting, , , , missing] = assess(registry, ac, 0.8);
  assert.equal(reporting, 20);
  assert.equal(power, 20 * 500);
  assert.deepEqual(missing, [7, 22]);
  assert.equal(
    assess(registry, {}, 0.8)[0],
    null,
    "no readings is unknown, not zero",
  );
});

test("unknown assets and out-of-contract values are rejected", () => {
  const status = (fn) => {
    try {
      fn();
    } catch (e) {
      return e.status;
    }
  };
  assert.equal(
    status(() => assess(registry, { ...plant(), "A-01": 5 }, 0.5)),
    422,
  );
  assert.equal(
    status(() => assess(registry, JSON.parse('{"__proto__": 5}'), 0.5)),
    422,
  );
  assert.equal(
    status(() => assess(registry, plant(5001), 0.5)),
    422,
  );
  assert.equal(
    status(() => assess(registry, plant(-1), 0.5)),
    422,
  );
  assert.equal(
    status(() => assess(registry, plant(Number.NaN), 0.5)),
    422,
  );
  assert.equal(
    status(() => assess(registry, plant(), 3.01)),
    422,
  );
  assert.equal(
    status(() => assess(registry, [], 0.5)),
    422,
  );
});

// project() turns per-interval summaries into frames with sustained runs.
const frame = (at, flagged = [3]) => ({
  at,
  values: [10000, 0.8, DEVICES, DEVICES, flagged, 0, []],
});
const run = (start, count, step = intervalMs, flagged) =>
  Array.from({ length: count }, (_, i) => frame(start + i * step, flagged));
const noonIST = Date.parse("2020-06-07T12:00:00+05:30");

test("a run is sustained from its fourth consecutive low sample, not before", () => {
  const frames = project("B", run(noonIST, 5));
  assert.deepEqual(
    frames.map((f) => f.sustained),
    [[], [], [], ["B-03"], ["B-03"]],
  );
  assert.deepEqual(frames[0].low, ["B-03"]);
});

test("one missing interval breaks the run; out-of-order input does too", () => {
  const points = [...run(noonIST, 3), ...run(noonIST + 4 * intervalMs, 3)];
  assert.ok(project("B", points).every((f) => f.sustained.length === 0));
  const shuffled = run(noonIST, 5);
  [shuffled[3], shuffled[4]] = [shuffled[4], shuffled[3]];
  assert.ok(project("B", shuffled).every((f) => f.sustained.length === 0));
});

test("a device leaving the low list resets only its own count", () => {
  const points = run(noonIST, 6, intervalMs, [3, 4]);
  points[2].values[4] = [4];
  const out = project("B", points).map((f) => f.sustained);
  assert.deepEqual(out.at(-1), ["B-04"]);
  assert.deepEqual(out[3], ["B-04"]);
});

test("IST midnight ends a run, UTC midnight (05:30 IST) does not", () => {
  // India has no DST: the civil day always starts at 18:30 UTC.
  const istMidnight = Date.parse("2020-06-07T00:00:00+05:30");
  const across = project("B", run(istMidnight - 2 * intervalMs, 4));
  assert.deepEqual(across.at(-1).sustained, []);
  assert.deepEqual(
    across.map((f) => f.clock),
    ["23:30", "23:45", "00:00", "00:15"],
  );
  const utcMidnight = Date.parse("2020-06-07T00:00:00Z");
  const through = project("B", run(utcMidnight - 2 * intervalMs, 4));
  assert.deepEqual(through.at(-1).sustained, ["B-03"]);
  assert.equal(through[2].clock, "05:30");
});

test("frames carry missing devices and stay null-safe without a missing list", () => {
  const points = run(noonIST, 2);
  points[0].values[6] = [7];
  points[1].values = points[1].values.slice(0, 6);
  const [a, b] = project("B", points);
  assert.deepEqual(a.missing, ["B-07"]);
  assert.equal(b.missing, null);
});

test("an all-zero plant in daylight is urgent at once; many zeros need two samples", () => {
  const values = (zeros, n = DEVICES, sun = 0.8) => [0, sun, n, 0, [], zeros];
  const all = siteCheck(values(DEVICES), DEVICES, null, null);
  assert.equal(all.state, "all-zero");
  assert.equal(all.urgent, true);
  const first = siteCheck(values(11), DEVICES, null, null);
  assert.equal(first.state, "many-zero");
  assert.equal(first.urgent, false);
  assert.equal(siteCheck(values(11), DEVICES, null, first).urgent, true);
  assert.equal(
    siteCheck(values(DEVICES, DEVICES, 0.2), DEVICES, null, null).state,
    "low-sun",
  );
  assert.equal(
    siteCheck(values(19, 19), DEVICES, null, null).state,
    "incomplete",
  );
  assert.equal(
    siteCheck([0, null, DEVICES, 0, [], 0], DEVICES, null, null).state,
    "unknown",
  );
});

test("a frozen meter is flagged on the fourth identical positive sample only", () => {
  let state = null;
  const seen = [];
  for (let i = 0; i < 5; i++) {
    state = persistence(state, i * intervalMs, 812.5);
    seen.push(state.possibleFreeze);
  }
  assert.deepEqual(seen, [false, false, false, true, true]);
  // Zero output is a different condition, and a gap restarts the count.
  assert.equal(persistence(state, 5 * intervalMs, 0).length, 0);
  assert.equal(persistence(state, 7 * intervalMs, 812.5).length, 1);
  assert.equal(persistence(state, 5 * intervalMs, null).possibleFreeze, false);
});
