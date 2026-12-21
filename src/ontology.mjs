// @ts-check
import {
  MarkingEvaluator,
  ObjectSetQueryEngine,
  roleSatisfies,
} from "../vendor/openfoundry/engine.mjs";

export const engine = new ObjectSetQueryEngine();
export const ROLES = {
  operator: { access: "editor", sites: ["A", "B"] },
  supervisor: { access: "owner", sites: ["A", "B"] },
  technician: { access: "editor", sites: ["B"] },
  viewer: { access: "viewer", sites: ["A"] },
};
export const ACTIONS = {
  request: { from: "new", to: "pending", role: "operator", level: "editor" },
  approve: {
    from: "pending",
    to: "approved",
    role: "supervisor",
    level: "owner",
  },
  return: { from: "pending", to: "new", role: "supervisor", level: "owner" },
  close: {
    from: "approved",
    to: "closed",
    role: "technician",
    level: "editor",
  },
};
export const OUTCOMES = [
  "Shared constraint",
  "Telemetry issue",
  "Asset issue",
  "Inconclusive",
];
export const TYPES = [
  "Plant",
  "Inverter",
  "WeatherDay",
  "GenerationDay",
  "Signal",
  "Review",
  "Decision",
];
export const LINKS = {
  hosts: ["Plant", "Inverter"],
  observes: ["Plant", "WeatherDay"],
  records: ["Inverter", "GenerationDay"],
  flags: ["GenerationDay", "Signal"],
  corroborates: ["WeatherDay", "Signal"],
  groups: ["Review", "Signal"],
  documents: ["Review", "Decision"],
};
export class DomainError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function check(ok, status = 400, reason = "Invalid request") {
  if (!ok) throw new DomainError(status, reason);
}
export const round = (value) => Math.round(value * 100) / 100;
export const clock = (t) =>
  [Math.floor(t / 4), (t % 4) * 15]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export function principal(id, role, sites) {
  check(
    Object.hasOwn(ROLES, role) &&
      typeof id === "string" &&
      /^[\w.-]{1,50}$/.test(id),
    403,
    "Invalid principal",
  );
  sites = sites ?? ROLES[role].sites;
  check(
    Array.isArray(sites) &&
      sites.length > 0 &&
      sites.every((s) => ["A", "B"].includes(s)),
    403,
    "Invalid sites",
  );
  return { id, role, sites: [...new Set(sites)], access: ROLES[role].access };
}
export function select(objects, type, field, value) {
  check(
    TYPES.includes(type) &&
      (!field || ["site", "asset", "day", "status"].includes(field)),
  );
  const base = { type: "base", objectType: type };
  return engine.evaluate(
    objects,
    field
      ? { type: "filter", objectSet: base, where: { type: "eq", field, value } }
      : base,
  );
}
export function metrics(objects, type, fields, bySite = false) {
  return engine.aggregate(
    select(objects, type),
    fields.map((field) => ({ type: "sum", field, name: field })),
    bySite ? [{ type: "exact", field: "site" }] : [],
  );
}
export function acl(user) {
  const acl = new MarkingEvaluator();
  for (const site of ["A", "B"])
    acl.registerMarking({
      markingId: "plant:" + site,
      type: "MANDATORY",
      displayName: site,
      rid: "plant:" + site,
      category: "site",
    });
  acl.setUserMarkings(
    user.id,
    user.sites.map((s) => "plant:" + s),
  );
  return acl;
}
export function allowed(user, review, action) {
  if (!Object.hasOwn(ACTIONS, action)) return false;
  const a = ACTIONS[action];
  return (
    roleSatisfies(user.access, a.level) &&
    a.role === user.role &&
    review.status === a.from &&
    user.sites.includes(review.site) &&
    (!["approve", "return"].includes(action) || user.id !== review.requester)
  );
}

// Connected components of same-plant episodes sharing a full hour. A bridge
// between episodes is a review hint, not evidence of a common physical cause.
export function cluster(signals) {
  const remaining = new Set(signals),
    groups = [];
  for (const first of remaining) {
    remaining.delete(first);
    const group = [first];
    for (const item of group)
      for (const other of remaining) {
        if (
          item.site === other.site &&
          Math.min(item.end, other.end) - Math.max(item.start, other.start) >= 4
        ) {
          group.push(other);
          remaining.delete(other);
        }
      }
    groups.push(group);
  }
  return groups;
}

// Each valid hour for a signal starts in [start, end-4]. Pick the earliest
// closing window and take all windows that contain its last valid start.
// Any cover must hit that first window, and moving its hit right to this
// endpoint cannot uncover a later-ending window. Repeat on remaining windows.
export function sharedHours(component) {
  let rest = [...component].sort(
    (a, b) => a.end - b.end || a.start - b.start || a.key.localeCompare(b.key),
  );
  const groups = [];
  while (rest.length) {
    const pivot = rest[0].end - 4;
    groups.push(rest.filter((s) => s.start <= pivot));
    rest = rest.filter((s) => s.start > pivot);
  }
  return groups;
}
export function graph(
  data,
  user,
  day,
  events = [],
  threshold = 70,
  site = "all",
) {
  check(
    typeof day === "string" && Object.hasOwn(data.days, day),
    400,
    "Unknown replay date",
  );
  check([50, 70, 85].includes(threshold), 400, "Unapproved scenario");
  check(
    site === "all" || user.sites.includes(site),
    403,
    "Site outside your assignment",
  );
  check(roleSatisfies(user.access, "viewer"), 403);
  const policy = acl(user),
    objects = [],
    links = [];
  /**
   * @param {string} objectType
   * @param {string} primaryKey
   * @param {string} site
   * @param {Record<string, any>} [properties]
   * @returns {Record<string, any>}
   */
  const add = (objectType, primaryKey, site, properties = {}) => {
    const obj = {
      objectType,
      primaryKey,
      properties: { site, ...properties },
      markings: ["plant:" + site],
    };
    if (policy.filterAccessible(user.id, [obj]).length) objects.push(obj);
    return obj.properties;
  };
  const edge = (type, from, to) => links.push({ type, from, to });
  for (const [s, p] of Object.entries(data.days[day])) {
    if (
      !policy.canAccess(user.id, ["plant:" + s]) ||
      (site !== "all" && site !== s)
    )
      continue;
    const weather = `weather/${s}/${day}`,
      plant = "plant/" + s,
      meta = data.plants[s];
    add("Plant", plant, s, { sourceId: meta.id });
    add("WeatherDay", weather, s, {
      day,
      sensor: meta.sensor,
      readings: p.weatherCount,
      sun: p.sun,
    });
    edge("observes", plant, weather);
    for (const [asset, reading] of Object.entries(p.assets)) {
      const inv = "inverter/" + asset,
        id = `generation/${asset}/${day}`;
      add("Inverter", inv, s, { asset, fingerprint: meta.devices[asset] });
      edge("hosts", plant, inv);
      const { cases, ...stats } = reading;
      add("GenerationDay", id, s, { day, asset, ...stats });
      edge("records", inv, id);
      for (const episode of cases[threshold] ?? []) {
        const key = `signal/${asset}/${day}/${threshold}/${episode.start}`;
        add("Signal", key, s, { key, day, asset, threshold, ...episode });
        edge("flags", id, key);
        edge("corroborates", weather, key);
      }
    }
  }
  const groups = cluster(select(objects, "Signal").map((o) => o.properties));
  for (const component of groups) {
    const s = component[0].site;
    const parent = `review/${s}/${day}/${threshold}/${Math.min(...component.map((x) => x.start))}`;
    const partitions = sharedHours(component);
    // Once a v1 action exists, retain the original bounds and key. Splitting
    // only new queues also prevents two actionable versions of the same case.
    const legacy =
      partitions.length > 1 &&
      events.some((e) => e.site === s && e.review === parent);
    for (const group of legacy ? [component] : partitions) {
      const start = Math.min(...group.map((g) => g.start)),
        end = Math.max(...group.map((g) => g.end));
      const commonStart = Math.max(...group.map((g) => g.start)),
        commonEnd = Math.min(...group.map((g) => g.end));
      const key =
        legacy || partitions.length === 1
          ? parent
          : parent + "/shared/" + commonStart;
      const actions = events.filter((e) => e.site === s && e.review === key);
      const latest = actions.at(-1);
      const assets = [...new Set(group.map((x) => x.asset))].sort();
      const review = add("Review", key, s, {
        key,
        day,
        start,
        end,
        assets,
        kwh: round(group.reduce((a, b) => a + b.kwh, 0)),
        status: latest?.status ?? "new",
        outcome: latest?.outcome ?? null,
        requester: actions.findLast((x) => x.action === "request")?.actor,
        revision: actions.length,
        grouping: legacy ? "legacy-chain" : "shared-hour",
        common: legacy ? null : { start: commonStart, end: commonEnd },
        shared: !legacy && assets.length >= 3,
      });
      review.allowed =
        threshold === 70
          ? Object.keys(ACTIONS).filter((a) => allowed(user, review, a))
          : [];
      for (const item of group) {
        item.review = key;
        edge("groups", key, item.key);
      }
      for (const e of actions) {
        const ref = `decision/${s}/${e.seq}`;
        const {
          seq,
          action,
          status,
          at,
          actor,
          role,
          hash,
          outcome,
          note,
          source,
          rule,
        } = e;
        add("Decision", ref, s, {
          seq,
          action,
          status,
          at,
          role,
          hash,
          outcome,
          review: key,
          source,
          rule,
          ...(user.role === "viewer" ? {} : { actor, note }),
        });
        edge("documents", key, ref);
      }
      delete review.requester;
    }
  }
  return { objects, links };
}

export function snapshot(
  data,
  user,
  day,
  events,
  threshold = 70,
  site = "all",
) {
  const g = graph(data, user, day, events, threshold, site),
    { objects } = g;
  const readings = select(objects, "GenerationDay").map((x) => x.properties);
  const weather = select(objects, "WeatherDay").map((x) => x.properties);
  const totals = metrics(objects, "GenerationDay", ["energy", "readings"])[0]
    .metrics;
  const gap = metrics(objects, "Signal", ["kwh"])[0].metrics.kwh;
  const signals = select(objects, "Signal")
    .map((x) => x.properties)
    .sort((a, b) => b.kwh - a.kwh || a.asset.localeCompare(b.asset));
  const reviews = select(objects, "Review")
    .map((x) => x.properties)
    .sort((a, b) => b.kwh - a.kwh);
  const possible = 96 * (readings.length + weather.length);
  const observed =
    totals.readings + weather.reduce((a, b) => a + b.readings, 0);
  const decisions = select(objects, "Decision").map((o) => o.properties);
  const summary = {
    energy: round(totals.energy),
    gap: round(gap),
    devices: readings.length,
    flags: new Set(signals.map((s) => s.asset)).size,
    coverage: round((100 * observed) / possible),
    missing: possible - observed,
    possible,
  };
  return {
    day,
    site,
    threshold,
    signals,
    reviews,
    decisions,
    readings,
    weather,
    summary,
    source: data.source,
    policy: data.policy,
  };
}
