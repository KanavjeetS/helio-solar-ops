// Untrusted local ledgers, environment variables and file paths are never build inputs.
// Derive an anonymous set of display statistics strictly from the two pinned projections.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { strict as assert } from "node:assert";
function load(path, expected) {
  const raw = readFileSync(path);
  assert.equal(createHash("sha256").update(raw).digest("hex"), expected, path);
  return JSON.parse(raw);
}
export function metrics() {
  const a = load(
    "data/replay.json",
    "d572e7d651d48b0b46188363f7989cd3495e406b960a66f0e6c5fd900cc408bf",
  );
  const b = load(
    "data/monitor.json",
    "c42a63c26c55f779cc964eacac474c6e3359488213474f3b469e6c354b4f9fd4",
  );
  assert.equal(a.source, b.source);
  assert.equal(a.policy, b.policy);
  const { source, policy } = a;
  const plants = {};
  for (const site of ["A", "B"]) {
    const devices = Object.fromEntries(
      Object.keys(a.plants[site].devices).map((name) => [name, null]),
    );
    plants[site] = { devices, id: null, sensor: null };
  }
  // Each day contains hourly stats per alias, daily totals, aggregate episode
  // evidence and rounded site summaries. Never copy an original device series.
  return (
    JSON.stringify({
      data: { version: 1, source, policy, plants, days: a.days },
      timeline: { source, policy, days: b.days, calibration: b.calibration },
    }) + "\n"
  );
}
if (process.argv[2] === "--prepare-metrics")
  writeFileSync("web/metrics.json", metrics());
