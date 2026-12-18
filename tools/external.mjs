import { readFileSync } from "node:fs";
import { calibrate, persistence, siteCheck } from "../src/site-checks.mjs";
import assert from "node:assert/strict";
const { sha256, labels, sites } = JSON.parse(readFileSync(0, "utf8"));
const matrix = { tp: 0, fp: 0, tn: 0, fn: 0 };
let prev = null,
  lastLabel = false,
  lastTime = null,
  episode = null;
const events = [];
for (const [at, value, label] of labels) {
  if (lastTime !== null) assert.equal(at - lastTime, 900000);
  if (label && !lastLabel) {
    episode = { samples: 0, firstDetection: null };
    events.push(episode);
  }
  prev = persistence(prev, at, value);
  if (label) {
    if (prev.possibleFreeze && episode.firstDetection === null)
      episode.firstDetection = episode.samples * 15;
    episode.samples++;
  }
  matrix[prev.possibleFreeze ? (label ? "tp" : "fp") : label ? "fn" : "tn"]++;
  lastLabel = label;
  lastTime = at;
}
const { tp, fp, tn, fn } = matrix;
const score = (a, b) => (b === 0 ? null : +(a / b).toFixed(4));
const plantChecks = {};
for (const [name, rows] of Object.entries(sites)) {
  // Preserve native timestamps. Negative offsets are out of contract, never zero.
  const frames = rows.map(([, kw, sun]) => [
    kw < 0 ? null : kw,
    sun < 0 ? null : sun,
    kw < 0 ? 0 : 1,
    0,
    [],
    Number(kw === 0),
  ]);
  const slope = calibrate(frames.slice(0, 192), 1);
  assert.ok(slope > 0);
  const days = {};
  let prev;
  for (let i = 192; i < rows.length; i++) {
    const d = rows[i][0].slice(0, 10);
    if (!days[d]) {
      days[d] = { eligible: 0, flagged: 0, first: null };
      prev = null;
    }
    const report = days[d];
    const v = siteCheck(frames[i], 1, slope, prev);
    if (v.ratio !== null) report.eligible++;
    if (v.attention) {
      report.flagged++;
      report.first ??= rows[i][0];
    }
    prev = v;
  }
  plantChecks[name] = {
    rows: rows.length,
    fit: 192,
    forward: 288,
    slope,
    days,
  };
}
console.log(
  JSON.stringify(
    {
      source: "PVAnalytics 0.2.2",
      sha256,
      stale: {
        series: "PV Fleets 2173, inserted stale periods",
        rows: labels.length,
        missing: labels.filter((r) => r[1] === null).length,
        positives: tp + fn,
        confusion: matrix,
        precision: score(tp, tp + fp),
        recall: score(tp, tp + fn),
        f1: score(2 * tp, 2 * tp + fp + fn),
        specificity: score(tn, tn + fp),
        eventCount: events.length,
        eventsDetected: events.filter((e) => e.firstDetection !== null).length,
        events,
      },
      plantChecks,
    },
    null,
    2,
  ),
);
