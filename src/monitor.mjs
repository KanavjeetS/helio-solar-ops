// @ts-check
import { check, round } from "./ontology.mjs";

import { period, canonical } from "./time.mjs";
import { unsafe } from "./assistant.mjs";
import { siteCheck, persistence, interpretation } from "./site-checks.mjs";
import {
  recordedCurve,
  commissionedCurve,
  screening,
  describeScreen,
  policy as watchPolicy,
} from "./derating.mjs";
export const intervalMs = 900_000;
export const freshMs = 2 * intervalMs;
export const framePolicy = "peer-ac-v1";
export const shortClock = (n) =>
  String(Math.floor(n / 4)).padStart(2, "0") +
  ":" +
  String((n % 4) * 15).padStart(2, "0");

// Called both by the offline timeline compiler and the authenticated collector.
// Persist only aggregates and pseudonymous device ordinals, never the raw envelope.
export function assess(known, ac, sun) {
  check(
    ac && typeof ac === "object" && !Array.isArray(ac),
    422,
    "Expected a device map.",
  );
  check(
    sun === null || (Number.isFinite(sun) && sun >= 0 && sun <= 3),
    422,
    "Irradiance outside the contract.",
  );
  const entries = Object.entries(ac);
  check(
    entries.every(
      ([id, kw]) =>
        Object.hasOwn(known, id) &&
        Number.isFinite(kw) &&
        kw >= 0 &&
        kw <= 5000,
    ),
    422,
    "Unknown asset or invalid AC reading.",
  );
  const active = entries.filter(([, kw]) => kw > 0);
  const low = [];
  let eligible = 0;
  for (const [asset, kw] of entries) {
    if (sun === null || sun < 0.1) continue;
    const peers = active
      .filter(([other]) => other !== asset)
      .map(([, v]) => v)
      .sort((a, b) => a - b);
    if (peers.length < 10) continue;
    const ref =
      (peers[Math.floor(peers.length / 2)] +
        peers[Math.floor((peers.length - 1) / 2)]) /
      2;
    if (ref < 200) continue;
    eligible++;
    if (kw < 0.7 * ref) low.push(Number(asset.slice(2)));
  }
  return [
    entries.length ? round(entries.reduce((s, [, kw]) => s + kw, 0)) : null,
    sun === null ? null : Math.round(sun * 1000) / 1000,
    entries.length,
    eligible,
    low.sort((a, b) => a - b),
    entries.length - active.length,
    Object.keys(known)
      .filter((k) => !Object.hasOwn(ac, k))
      .map((k) => Number(k.slice(2)))
      .sort((a, b) => a - b),
  ];
}

// A gap, even one missing interval, breaks a run. Live data never reads the replay.
/**
 * @param {string} site
 * @param {{ at: number, values: any[] }[]} points
 * @param {number} [devices]
 * @param {number | null} [slope]
 * @param {any} [curve] replay or commissioned reference curve
 */
export function project(
  site,
  points,
  devices = 22,
  slope = null,
  curve = null,
) {
  // src/derating.mjs is hash-pinned by docs/shadow.json, so it carries no
  // JSDoc of its own; describe the screen's result here.
  const checkOutput = /** @type {(at: number, values: any[]) => any} */ (
    screening(curve?.site === site ? curve : null, devices)
  );
  /** @type {any} */
  let plant = null;
  /** @type {any} */
  let stats = null;
  /** @type {number | null} */
  let previous = null;
  /** @type {Map<number, number>} */
  let runs = new Map();
  return points.map(({ at, values }) => {
    const [power, sun, observed, eligible, low] = values;
    const localDay = Math.floor((at + 19800000) / 86400000);
    if (
      previous === null ||
      at - previous !== intervalMs ||
      localDay !== Math.floor((previous + 19800000) / 86400000)
    ) {
      runs.clear();
      plant = null;
      stats = null;
    }
    plant = siteCheck(values, devices, slope, plant);
    stats = persistence(stats, at, observed === devices ? power : null);
    runs = new Map(low.map((i) => [i, (runs.get(i) ?? 0) + 1]));
    previous = at;
    const performance = checkOutput(at, values);
    if (curve?.commissioned) delete performance.simulation;
    const name = (/** @type {number} */ i) =>
      site + "-" + String(i).padStart(2, "0");
    const sustained = [...runs]
      .filter(([, count]) => count >= 4)
      .map(([id]) => name(id));
    return {
      at,
      clock: shortClock(Math.floor((at + 19800000) / intervalMs) % 96),
      power,
      sun,
      observed,
      eligible,
      low: low.map(name),
      sustained,
      plant,
      performance,
      possibleFreeze: stats.possibleFreeze,
      missing: values[6]?.map(name) ?? null,
      detail: interpretation(
        { plant, possibleFreeze: stats.possibleFreeze },
        devices,
      ),
    };
  });
}

/**
 * @param {any} env
 * @param {{ sites: string[] }} user
 * @param {string} site
 * @param {string} day
 * @param {string} source "recorded" or "incoming"
 * @param {number} [now]
 * @returns {Promise<any>}
 */
export async function monitor(env, user, site, day, source, now = Date.now()) {
  check(user.sites.includes(site), 403, "Plant outside your assignment.");
  const definition = env.data.plants[site],
    devices = Object.keys(definition.devices).length;
  check(["recorded", "incoming"].includes(source), 400, "Unknown time source.");
  const base = { site, devices, policy: framePolicy, source, watchPolicy };
  if (source === "recorded") {
    const archive = env.timeline;
    check(
      archive?.source === env.data.source &&
        archive?.policy === env.data.policy,
      503,
      "Timeline and source disagree.",
    );
    check(
      typeof day === "string" && Object.hasOwn(archive.days, day),
      400,
      "Unknown replay date.",
    );
    const midnight = Date.parse(day + "T00:00:00+05:30");
    const curve = recordedCurve(archive, site, devices, day);
    return {
      ...base,
      day,
      calibration:
        day >= archive.calibration?.validFrom
          ? archive.calibration[site]
          : null,
      reference: curve
        ? {
            type: "replay",
            through: curve.through,
            fitSamples: curve.fitSamples,
          }
        : null,
      status: "historical",
      snapshot: archive.source,
      frames: project(
        site,
        archive.days[day][site].map((values, i) => ({
          values,
          at: midnight + i * intervalMs,
        })),
        devices,
        day >= archive.calibration?.validFrom
          ? archive.calibration[site]
          : null,
        curve,
      ),
    };
  }
  const feed = env.feed?.sites?.[site];
  if (!feed) return { ...base, status: "disconnected", frames: [] };
  const rows = env.feed.recent(site);
  if (!rows.length)
    return { ...base, status: "waiting", kind: feed.kind, frames: [] };
  const curve =
    feed.performanceCheck === true
      ? commissionedCurve(site, devices, feed.slope)
      : null;
  const last = rows.at(-1);
  const age = now - last.at;
  const stale = age > freshMs || age < 0;
  return {
    ...base,
    kind: feed.kind,
    status: stale
      ? "stale"
      : feed.kind === "simulation"
        ? "simulation"
        : "current",
    lastAt: last.at,
    receipt: last.digest,
    ageMinutes: Math.floor(age / 60000),
    frames: project(site, rows, devices, feed.slope, curve),
    reference: curve ? { type: "commissioned" } : null,
    calibration: feed.slope ?? null,
  };
}

// Recognize explicitly timed questions before planning a whole-day read.
// Unsupported commands, locations, multiple sites and ambiguous times fail closed.
export async function intervalAnswer(env, user, input, now = Date.now()) {
  if (typeof input.question !== "string") return null;
  const q = canonical(input.question);
  const reject = (answer) => ({
    mode: "Policy",
    tool: "decline",
    answer,
    refs: [],
  });
  const {
    error,
    current,
    day: requested,
    clock,
    text,
  } = period(env.data, input.day, q);
  if (error) return reject(error);
  if (!current && !clock) return null;
  if (
    q.length > 360 ||
    unsafe(q) ||
    /\b(cause|diagnose|repair|fault|failed|failure|broken|inspection|review|median|average|maximum|peak|cumulative|daily|mwh|mw|compare|difference|threshold|gap)\b/.test(
      q,
    ) ||
    /\b[a-z][- ]\d{1,3}\b/.test(text)
  )
    return reject(
      "I can report observed telemetry for one plant and interval.",
    );
  const names = [...q.toUpperCase().matchAll(/\b(?:PLANT|SITE)\s+([A-Z])\b/g)];
  const scope = input.site ?? "all";
  const site =
    names[0]?.[1] ??
    (scope === "all"
      ? user.sites.length === 1
        ? user.sites[0]
        : null
      : scope);
  if (
    names.length > 1 ||
    !user.sites.includes(site) ||
    (scope !== "all" && scope !== site) ||
    /\b(both|all plants)\b/i.test(q)
  )
    return reject("Choose one plant within your current view.");
  if (
    !/\b(plant|site|monitor|telemetry|reading|readings|frame|interval|solar|power|inverters?|samples?|feed|irradiance|energy|generation)\b/.test(
      q,
    )
  )
    return reject("Ask about plant telemetry.");
  const source = current ? "incoming" : "recorded";
  const view = await monitor(env, user, site, requested, source, now);
  if (!view.frames.length)
    return reject(
      "Plant " +
        site +
        " has no incoming readings. Historical data cannot answer a live question.",
    );
  if (view.status === "stale")
    return reject(
      "Plant " +
        site +
        " readings are stale (" +
        view.ageMinutes +
        " min old). I can’t describe the present condition.",
    );
  let i = view.frames.length - 1;
  if (!current) i = view.frames.findIndex((f) => f.clock === clock);
  if (i < 0) return reject("That interval is unavailable.");
  const f = view.frames[i];
  const label = current
    ? view.kind === "simulation"
      ? "Simulation"
      : "Incoming telemetry"
    : "Historical replay";
  const day = new Date(f.at + 19800000).toISOString().slice(0, 10);
  const energy =
    /\b(energy|kwh|production|generate|generated|produce|produced)\b/.test(q);
  const extra = [
    f.sun == null ? "Irradiance unavailable." : `Irradiance ${f.sun} kW/m².`,
    energy
      ? f.power === null
        ? "Interval energy unavailable."
        : `Estimated energy for this 15-minute interval was ${round(f.power / 4).toLocaleString("en-US")} kWh.${f.observed < view.devices ? " Incomplete coverage." : ""}`
      : "",
    f.detail,
    describeScreen(f.performance),
    f.sustained.length
      ? "Sustained units include " + f.sustained.join(", ") + "."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const answer = `${label} · Plant ${site} · ${day}, ${f.clock} IST. ${f.observed} of ${view.devices} inverters reported. ${f.power === null ? "Power unavailable." : "Reported AC power was " + f.power.toLocaleString("en-US") + " kW."} ${f.eligible ? `${f.low.length} of ${f.eligible} eligible units were below peers. ${f.sustained.length} met the four-sample rule.` : "Insufficient evidence for a peer comparison."}`;
  return {
    mode: label,
    tool: "monitor",
    day,
    answer: answer + " " + extra,
    refs: [`interval/${site}/${day}/${f.clock}`],
    monitor: { site, source, index: i, at: f.at },
    source: current ? view.receipt : view.snapshot,
  };
}
