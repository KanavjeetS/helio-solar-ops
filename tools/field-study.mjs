// Pre-register sampling independent of later reviewer labels. The sampling
// frame is the entire 34-day archive. The score is over plant-hours, not devices.
import { monitor } from "../src/monitor.mjs";
import { principal, cluster, snapshot } from "../src/ontology.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };
const user = principal("study", "supervisor"),
  env = { data, timeline };
const strata = { plant: [], peers: [], quiet: [], incomplete: [], dark: [] };
let chains = 0,
  bridges = 0,
  newCount = 0;
const alerts = [],
  states = {};
for (const day of Object.keys(data.days).sort())
  for (const site of ["A", "B"]) {
    const { frames } = await monitor(env, user, site, day, "recorded");
    const v = snapshot(data, user, day, [], 70, site);
    const old = cluster(v.signals);
    chains += old.length;
    bridges += old.filter(
      (g) =>
        Math.min(...g.map((s) => s.end)) - Math.max(...g.map((s) => s.start)) <
        4,
    ).length;
    newCount += v.reviews.length;
    for (const [i, f] of frames.entries()) {
      states[f.plant.state] = (states[f.plant.state] || 0) + 1;
      if (
        f.plant.attention &&
        (!frames[i - 1]?.plant.attention ||
          (f.plant.urgent && !frames[i - 1].plant.urgent))
      )
        alerts.push({
          site,
          day,
          clock: f.clock,
          kind: f.plant.state,
          observed: f.observed,
          zero: f.plant.zeros,
          kW: f.power,
          sun: f.sun,
          peerEligible: f.eligible,
        });
    }
    for (let h = 0; h < 24; h++) {
      const hour = frames.slice(h * 4, h * 4 + 4);
      const key = site + "/" + day + "/" + hour[0].clock;
      const id = createHash("sha256")
        .update(data.source + "|field-v1|" + key)
        .digest("hex")
        .slice(0, 16);
      const stratum = hour.some((f) => f.plant.attention)
        ? "plant"
        : hour.some((f) => f.sustained.length)
          ? "peers"
          : hour.some((f) => f.observed < 22 || f.sun == null)
            ? "incomplete"
            : hour.some((f) => f.sun >= 0.1)
              ? "quiet"
              : "dark";
      strata[stratum].push({ id, site, day, clock: hour[0].clock, stratum });
    }
  }
const sample = Object.values(strata)
  .flatMap((rows) => rows.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 24))
  .sort((a, b) => a.id.localeCompare(b.id));
const report = {
  source: data.source,
  policy: "field-v1",
  unit: "plant-hour, IST, half-open",
  grouping: { chains, bridges, newCount },
  states,
  plantAlerts: alerts,
  population: Object.fromEntries(
    Object.entries(strata).map(([k, v]) => [k, v.length]),
  ),
  sample: sample.length,
  adjudication: "pending",
  fieldPrecision: null,
  fieldRecall: null,
};
const flag = (x) => ["plant", "peers"].includes(x.stratum);
const arg = process.argv[2];
if (arg === "--packet") {
  console.log(
    JSON.stringify(
      sample.map(({ id, site, day, clock }) => ({
        id,
        site,
        day,
        clock,
        label: null,
        evidenceId: null,
      })),
      null,
      2,
    ),
  );
} else {
  if (arg) {
    const rows = JSON.parse(readFileSync(arg));
    if (
      !Array.isArray(rows) ||
      rows.length !== sample.length ||
      new Set(rows.map((r) => r.id)).size !== rows.length
    )
      throw Error("All unique sampled hours required");
    const weighted = { tp: 0, fp: 0, fn: 0, tn: 0 };
    const tally = { confirmed: 0, clear: 0, unknown: 0 };
    for (const item of sample) {
      const r = rows.find((x) => x.id === item.id);
      if (
        !r ||
        r.site !== item.site ||
        r.day !== item.day ||
        r.clock !== item.clock ||
        !Object.hasOwn(tally, r.label) ||
        !/^[a-z0-9._-]{3,80}$/i.test(r.evidenceId ?? "")
      )
        throw Error("Missing label or mismatched evidence for " + item.id);
      tally[r.label]++;
      if (r.label === "unknown") continue;
      const hit = r.label === "confirmed";
      const key = flag(item) ? (hit ? "tp" : "fp") : hit ? "fn" : "tn";
      weighted[key] +=
        strata[item.stratum].length / Math.min(strata[item.stratum].length, 24);
    }
    const distinctEvidenceIds = new Set(rows.map((r) => r.evidenceId)).size;
    report.provenance = {
      independentlyAuthenticated: false,
      distinctEvidenceIds,
      repeatedReferences: rows.length - distinctEvidenceIds,
      scope: "Identifiers supplied by caller; no underlying records inspected.",
    };
    report.tally = tally;
    report.adjudication = tally.unknown
      ? "incomplete"
      : "labels supplied, provenance needs audit";
    // Syntactic evidence IDs cannot establish record existence, identity,
    // reviewer independence or that a clear label has affirmative evidence.
    // Keep these estimates separate from verified field performance, even
    // when a caller supplies a complete label packet.
    if (!tally.unknown) {
      const { tp, fp, fn } = weighted;
      report.weightedCounts = weighted;
      report.unverifiedLabelEstimate = {
        precision: tp + fp ? tp / (tp + fp) : null,
        recall: tp + fn ? tp / (tp + fn) : null,
        provenance: "not independently authenticated",
      };
    }
  }
  console.log(JSON.stringify(report, null, 2));
}
