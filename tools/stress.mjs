// Counterfactual injection on complete, bright hours. All examples are
// paired with the same unmodified source block. No imputed inverter traces.
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };
import { assess, project } from "../src/monitor.mjs";
import assert from "node:assert/strict";
const totals = {};
const run = (name, inputs, site, affected) => {
  const stats = (totals[name] ??= {
    windows: 0,
    peerOnly: 0,
    plantOnly: 0,
    urgent: 0,
    either: 0,
    firstCheckMinutes: {},
    expected: affected,
  });
  stats.windows++;
  const frames = project(site, inputs, 22, timeline.calibration[site]);
  stats.urgent += Number(frames.some((f) => f.plant.urgent));
  stats.peerOnly += Number(frames.some((f) => f.sustained.length));
  stats.plantOnly += Number(frames.some((f) => f.plant.attention));
  const i = frames.findIndex((f) => f.sustained.length || f.plant.attention);
  stats.either += Number(i !== -1);
  const delay = i === -1 ? "missed" : String(i * 15);
  stats.firstCheckMinutes[delay] = (stats.firstCheckMinutes[delay] || 0) + 1;
};
const sites = { A: 0, B: 0 };
for (const [day, record] of Object.entries(timeline.days)) {
  if (day < timeline.calibration.validFrom) continue;
  for (const [site, rows] of Object.entries(record)) {
    const slope = timeline.calibration[site],
      known = data.plants[site].devices,
      assets = Object.keys(known);
    for (let i = 0; i < 96; i += 4) {
      const part = rows.slice(i, i + 4);
      if (
        !part.every(
          ([kw, sun, n, , , zeros]) =>
            n === 22 &&
            sun >= 0.35 &&
            zeros === 0 &&
            kw / (n * sun * slope) >= 0.7 &&
            kw / (n * sun * slope) <= 1.3,
        )
      )
        continue;
      sites[site]++;
      const at = (j) => Date.parse(day + "T00:00:00+05:30") + (i + j) * 900000;
      run(
        "unaltered",
        part.map((values, j) => ({ at: at(j), values })),
        site,
        null,
      );
      function inject(name, affected, mutate) {
        const frames = part.map(([power, sun], j) => {
          const ctx = {
            sun,
            ac: Object.fromEntries(assets.map((a) => [a, power / 22])),
          };
          mutate(ctx, j);
          return { at: at(j), values: assess(known, ctx.ac, ctx.sun) };
        });
        run(name, frames, site, affected);
      }
      inject("equal-output control", false, () => {});
      for (const count of [1, 10, 12, 13, 18, 22])
        inject("zero " + count, true, ({ ac }) => {
          for (const a of assets.slice(0, count)) ac[a] = 0;
        });
      for (const fraction of [0.2, 0.5, 0.8])
        inject("uniform " + fraction * 100 + "% remaining", true, ({ ac }) => {
          for (const a of assets) ac[a] *= fraction;
        });
      inject("feed gap", false, (ctx) => {
        ctx.ac = {};
      });
      inject("missing sun", false, (ctx) => {
        ctx.sun = null;
      });
      inject("no sun", false, (ctx) => {
        ctx.sun = 0;
        for (const a of assets) ctx.ac[a] = 0;
      });
      inject("one low sample", false, ({ ac }, j) => {
        if (!j) ac[assets[0]] = 0;
      });
      inject("single site-wide zero", true, ({ ac }, j) => {
        if (!j) for (const a of assets) ac[a] = 0;
      });
    }
  }
}
for (const [k, v] of Object.entries(totals)) {
  if (v.expected === false) assert.equal(v.either, 0, k);
  if (/^zero |^uniform 20%|^single site/.test(k))
    assert.equal(v.either, v.windows, k);
}
assert.ok(sites.A && sites.B);
console.log(
  JSON.stringify(
    { source: data.source, fitThrough: "2020-05-21", sites, totals },
    null,
    2,
  ),
);
