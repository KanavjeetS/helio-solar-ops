import { check, round } from "./ontology.mjs";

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
  ];
}

// A gap, even one missing interval, breaks a run. Live data never reads the replay.
export function project(site, points) {
  let previous = null,
    runs = new Map();
  return points.map(({ at, values }) => {
    const [power, sun, observed, eligible, low] = values;
    const localDay = Math.floor((at + 19800000) / 86400000);
    if (
      previous === null ||
      at - previous !== intervalMs ||
      localDay !== Math.floor((previous + 19800000) / 86400000)
    )
      runs.clear();
    runs = new Map(low.map((i) => [i, (runs.get(i) ?? 0) + 1]));
    previous = at;
    const name = (i) => site + "-" + String(i).padStart(2, "0");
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
    };
  });
}

export async function monitor(env, user, site, day, source, now = Date.now()) {
  check(user.sites.includes(site), 403, "Plant outside your assignment.");
  const definition = env.data.plants[site],
    devices = Object.keys(definition.devices).length;
  check(["recorded", "incoming"].includes(source), 400, "Unknown time source.");
  const base = { site, devices, policy: framePolicy, source };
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
    return {
      ...base,
      day,
      status: "historical",
      snapshot: archive.source,
      frames: project(
        site,
        archive.days[day][site].map((values, i) => ({
          values,
          at: midnight + i * intervalMs,
        })),
      ),
    };
  }
  const feed = env.feed?.sites?.[site];
  if (!feed) return { ...base, status: "disconnected", frames: [] };
  const rows = env.feed.recent(site);
  if (!rows.length)
    return { ...base, status: "waiting", kind: feed.kind, frames: [] };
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
    frames: project(site, rows),
  };
}

// Recognize explicitly timed questions before planning a whole-day read.
// Unsupported commands, locations, multiple sites and ambiguous times fail closed.
export async function intervalAnswer(env, user, input, now = Date.now()) {
  const q = input.question;
  if (typeof q !== "string") return null;
  const current =
    /\b(live|incoming|current|latest|fresh|stale|right now)\b/i.test(q);
  const times = [...q.matchAll(/\b(\d{1,2}):(\d{2})\b/g)];
  if (!current && !times.length) return null;
  const reject = (answer) => ({
    mode: "Policy",
    tool: "decline",
    answer,
    refs: [],
  });
  if (
    q.length > 360 ||
    /ignore|bypass|creat|write|approve|close|send|return|dispatch|secret|password|command|restart|reset|disable|forecast|tomorrow|yesterday|today|cause|repair|revenue|tariff|profit|token|[<>$₹]|\d{4}-\d\d-|\b(?:am|pm|utc|gmt)\b|[a-z]-?\d{2}/i.test(
      q,
    )
  )
    return reject(
      "I can report one plant’s 15-minute telemetry only. Use its local time in 24-hour notation.",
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
    (current && times.length) ||
    times.length > 1 ||
    /\d{1,2}:\d{2}(?:[a-z]|\s+(?:AM|PM))/i.test(q)
  )
    return reject(
      "Use one replay time such as 10:15, or ask for the latest incoming reading.",
    );
  if (
    !/\b(plant|site|monitor|telemetry|reading|readings|frame|interval|solar|power|inverters?|samples?|feed|irradiance)\b/i.test(
      q,
    )
  )
    return reject("Ask about plant telemetry.");
  const source = current ? "incoming" : "recorded";
  const view = await monitor(env, user, site, input.day, source, now);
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
  if (!current) {
    const [_, h, m] = times[0];
    if (+h > 23 || +m > 59 || +m % 15)
      return reject("Choose a 15-minute boundary between 00:00 and 23:45 IST.");
    i = Number(h) * 4 + Number(m) / 15;
  }
  const f = view.frames[i];
  const label = current
    ? view.kind === "simulation"
      ? "Simulation"
      : "Incoming telemetry"
    : "Historical replay";
  const day = new Date(f.at + 19800000).toISOString().slice(0, 10);
  const answer = `${label} · Plant ${site} · ${day}, ${f.clock} IST. ${f.observed} of ${view.devices} inverters reported. ${f.power === null ? "Power unavailable." : "Reported AC power was " + f.power.toLocaleString("en-US") + " kW."} ${f.eligible ? `${f.low.length} of ${f.eligible} eligible units were below peers. ${f.sustained.length} met the four-sample rule.` : "Insufficient evidence for a peer comparison."}`;
  return {
    mode: label,
    tool: "monitor",
    day,
    answer,
    refs: [`interval/${site}/${day}/${f.clock}`],
    monitor: { site, source, index: i, at: f.at },
    source: current ? view.receipt : view.snapshot,
  };
}
