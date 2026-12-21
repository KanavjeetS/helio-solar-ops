// Small synthetic replay for data-free unit tests. It mirrors the shape that
// tools/ingest.py writes (plants, days, per-asset cases by threshold) but every
// value is invented, so these tests run on a code-only checkout.
import { principal } from "../../src/ontology.mjs";

export const SOURCE = "f".repeat(64);
export const POLICY = "peer-ac-v1";
export const DEVICES = 22;
export const alias = (site, i) => `${site}-${String(i).padStart(2, "0")}`;

/** One episode in the ingest format. start/end are quarter-hour slots. */
export const episode = (start, end, kwh = 100) => ({
  start,
  end,
  kwh,
  actual: 10,
  expected: 10 + kwh,
  peers: 21,
  genLine: 2 + start,
  weatherLine: 2 + start,
  sun: 0.8,
});

/**
 * @param {Record<string, Record<string, Record<string, Record<string, object[]>>>>} cases
 *   cases[day][site][asset][threshold] = episodes
 * @param {{ days?: string[], readings?: number, energy?: number }} [opts]
 */
export function replay(cases = {}, opts = {}) {
  const days = opts.days ?? ["2020-06-06", "2020-06-07"];
  const plants = {};
  for (const site of ["A", "B"]) {
    const devices = {};
    for (let i = 1; i <= DEVICES; i++)
      devices[alias(site, i)] = `${site}${i}`.padEnd(16, "0");
    plants[site] = {
      id: site === "A" ? "4135001" : "4136001",
      devices,
      sensor: site.repeat(16),
    };
  }
  const out = { version: 1, policy: POLICY, source: SOURCE, plants, days: {} };
  for (const day of days) {
    out.days[day] = {};
    for (const site of ["A", "B"]) {
      const assets = {};
      for (let i = 1; i <= DEVICES; i++) {
        const asset = alias(site, i);
        assets[asset] = {
          readings: opts.readings ?? 96,
          energy: opts.energy ?? 1000,
          actual: [],
          baseline: [],
          cases: cases[day]?.[site]?.[asset] ?? {},
        };
      }
      out.days[day][site] = { sun: [], weatherCount: 96, assets };
    }
  }
  return out;
}

export const users = {
  op: principal("op", "operator"),
  lead: principal("lead", "supervisor"),
  tech: principal("tech", "technician"),
  techA: principal("techA", "technician", ["A"]),
  viewer: principal("viewer", "viewer"),
};

let counter = 0;
export const key = () => `test-key-${String(++counter).padStart(8, "0")}`;
