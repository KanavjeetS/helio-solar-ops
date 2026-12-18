// Paired, non-overlapping plant-hours. Fit on seven leading days, then
// freeze. A positive control is an injected change, never a claim of failure.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { policy, fitCurve, screening } from "../src/derating.mjs";
import { calibrate, siteCheck } from "../src/site-checks.mjs";
import timeline from "../data/monitor.json" with { type: "json" };
const external = process.argv.includes("--external");
const spec = external ? JSON.parse(readFileSync(0, "utf8")) : null;
const source = spec?.source ?? timeline.source;
const sites = external ? ["4902"] : ["A", "B"];
const devices = external ? 1 : 22;
const dates = Object.keys(spec?.days ?? timeline.days).sort();
const get = (site, d) =>
  external
    ? spec.days[d].map((row) =>
        row
          ? [...row, 1, 0, [], Number(row[0] === 0), []]
          : [null, null, 0, 0, [], null, null],
      )
    : timeline.days[d][site];
const fraction = (a, b) => (b ? +(a / b).toFixed(4) : null);

function trials(panel, site, day, slot, rows, curve, slope) {
  // All perturbations have the same starting point. Retain entire failures
  // to assess in the denominator, including unsupported irradiance cells.
  const start = Date.parse(day + "T00:00:00Z") + slot * 900000;
  function score(remaining, light = 1, oneOff = false) {
    const detector = screening(curve, devices, 0);
    let r,
      prior,
      legacy = false;
    rows.forEach((v, i) => {
      const values = [
        v[0] * (oneOff && i !== 1 ? 1 : remaining),
        v[1] * light,
        ...v.slice(2),
      ];
      r = detector(start + i * 900000, values);
      prior = siteCheck(values, devices, slope, prior);
      legacy ||= prior.attention;
    });
    return { r, legacy };
  }
  const control = score(1),
    trial = score(0.8);
  const newWatch = trial.r.watch && !control.r.watch;
  panel.push({
    site,
    day,
    hour: slot / 4,
    status: trial.r.status,
    baseline: control.r.watch,
    legacyControl: control.legacy,
    legacy: trial.legacy,
    watch: trial.r.watch,
    incremental: newWatch,
    fivePercent: score(0.95).r.watch,
    tenPercent: score(0.9).r.watch,
    lightBias: score(1, 1.25).r.watch,
    transient: score(0.2, 1, true).r.watch,
    gap: trial.r.watch ? null : (trial.r.ratio ?? trial.r.status),
  });
  assert.equal(
    trial.r.watch,
    control.r.simulation?.watch ?? false,
    "simulation disagrees with scaled power",
  );
}

// Resample entire site-days, preserving within-day correlation. Descriptive
// only: adjacent days, seasonality and repeated sites remain dependent.
function interval(rows) {
  const byDay = Object.values(Object.groupBy(rows, (x) => x.site + x.day));
  if (byDay.length < 8) return null;
  let seed = 5791;
  const next = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32;
  const sims = Array.from({ length: 2000 }, () => {
    let successes = 0,
      count = 0;
    for (let i = 0; i < byDay.length; i++) {
      const block = byDay[Math.floor(next() * byDay.length)];
      successes += block.filter((x) => x.incremental).length;
      count += block.length;
    }
    return fraction(successes, count);
  }).sort((a, b) => a - b);
  return [sims[49], sims[1949]];
}
function summary(rows) {
  const n = (key) => rows.filter((x) => x[key]).length;
  const evaluated = rows.filter((x) => x.status === "assessed");
  return {
    hours: rows.length,
    siteDays: new Set(rows.map((x) => x.site + x.day)).size,
    assessed: evaluated.length,
    legacyAt20: n("legacy"),
    baselineWatch: n("baseline"),
    watchAt20: n("watch"),
    newAt20: n("incremental"),
    newFraction: fraction(n("incremental"), rows.length),
    dayResample95: interval(rows),
    fivePercent: n("fivePercent"),
    tenPercent: n("tenPercent"),
    sunSensorPlus25: n("lightBias"),
    oneQuarterDrop: n("transient"),
    skips: Object.fromEntries(
      Object.entries(
        Object.groupBy(
          rows.filter((x) => x.status !== "assessed"),
          (x) => x.status,
        ),
      ).map(([k, v]) => [k, v.length]),
    ),
  };
}
const panel = [],
  calibration = {},
  runtime = {};
for (const site of sites) {
  const training = dates.slice(0, 7).map((d) => get(site, d));
  const curve = fitCurve(training, devices);
  const slope = calibrate(training.flat(), devices);
  assert.ok(slope && curve);
  calibration[site] = { curve, slope };
  let scored = 0,
    flags = 0,
    gaps = 0;
  for (const day of dates.slice(7)) {
    const rows = get(site, day);
    assert.equal(rows.length, 96);
    const detector = screening(curve, devices, 0);
    for (const [i, v] of rows.entries()) {
      if (v[0] == null || v[1] == null) gaps++;
      const r = detector(i * 900000, v);
      scored += Number(r.status === "assessed");
      flags += Number(r.watch);
    }
    for (let i = 0; i < 96; i += 4) {
      const part = rows.slice(i, i + 4);
      if (
        !part.every(
          ([p, s, n, , , z]) => p > 0 && s >= 0.35 && n === devices && z === 0,
        )
      )
        continue;
      // Match v1.2's 153 Indian stress blocks exactly. Match no power ratio
      // on external data. Retain measured AC and POA, never impute minutes.
      if (
        !external &&
        !part.every(
          ([p, s, n]) =>
            p / (n * s * slope) >= 0.7 && p / (n * s * slope) <= 1.3,
        )
      )
        continue;
      const shaped = external
        ? part
        : part.map(([p, s]) => [p, s, devices, devices, [], 0, []]);
      trials(panel, site, day, i, shaped, curve, slope);
    }
  }
  runtime[site] = {
    quarters: (dates.length - 7) * 96,
    missingOrExcluded: gaps,
    completeRollingWindows: scored,
    watches: flags,
  };
}
const totals = summary(panel);
if (!external) assert.equal(totals.hours, 153);
const report = {
  source,
  policy,
  codeHash: createHash("sha256")
    .update(
      readFileSync(
        new URL("../src/derating.mjs", import.meta.url),
        "utf8",
      ).replaceAll("\r\n", "\n"),
    )
    .digest("hex"),
  ...(external
    ? { sourceUrl: spec.base, records: spec.records, expectedMinutes: 43200 }
    : {}),
  fitThrough: dates[6],
  from: dates[7],
  through: dates.at(-1),
  calibration,
  runtime,
  totals,
  bySite: Object.fromEntries(
    sites.map((site) => [site, summary(panel.filter((r) => r.site === site))]),
  ),
  ...(external
    ? {}
    : {
        may: summary(panel.filter((r) => r.day < "2020-06-01")),
        june: summary(panel.filter((r) => r.day >= "2020-06-01")),
      }),
  exceptions: panel
    .filter((r) => !r.incremental || r.baseline)
    .map(({ site, day, hour, gap, baseline }) => ({
      site,
      day,
      hour,
      reason: baseline
        ? "already flagged"
        : typeof gap === "number"
          ? "threshold"
          : gap,
      ratio: typeof gap === "number" ? gap : null,
    })),
};
console.log(JSON.stringify(report, null, 2));
