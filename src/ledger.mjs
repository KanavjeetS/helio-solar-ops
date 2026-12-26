// @ts-check
import {
  graph,
  select,
  check,
  ACTIONS,
  OUTCOMES,
  DomainError,
} from "./ontology.mjs";
const encode = new TextEncoder();
export async function digest(text) {
  const buffer = await crypto.subtle.digest("SHA-256", encode.encode(text));
  return Array.from(new Uint8Array(buffer), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
const hashRow = ({ site, seq, token, payload }) =>
  digest(JSON.stringify([site, seq, token, payload]));
export function storage(db) {
  return {
    audit: db.audit,
    async ready(site) {
      await db
        .prepare(
          "SELECT site,seq,token,payload,hash FROM events WHERE site=? ORDER BY seq DESC LIMIT 1",
        )
        .bind(site)
        .all();
    },
    async rows(site) {
      return (
        await db
          .prepare("SELECT * FROM events WHERE site=? ORDER BY seq")
          .bind(site)
          .all()
      ).results;
    },
    async insert(row, observed = undefined) {
      if (db.audit && observed) return db.audit.append(row, observed);
      const { site, seq, token, payload, hash } = row;
      return db
        .prepare(
          "INSERT INTO events (site,seq,token,payload,hash) VALUES(?,?,?,?,?)",
        )
        .bind(site, seq, token, payload, hash)
        .run();
    },
  };
}
// The last verified tuple at each position can avoid a redundant digest.
// Always reload the authoritative rows, compare all five fields, verify order
// and chain links, and parse fresh copies. No shared mutable events or grants.
const checked = new WeakMap();
export async function verified(store, site) {
  if (store.audit) return store.audit.read([site], (q) => q.all(site));
  const raw = await store.rows(site);
  const cache = checked.get(store) ?? new Map(),
    saved = cache.get(site) ?? [];
  const entries = [];
  let previous = "0".repeat(64);
  const log = [];
  for (const record of raw) {
    const {
      site: plant,
      seq: n,
      token: tokenHash,
      payload: json,
      hash: signature,
    } = record;
    const row = {
      site: plant,
      seq: n,
      token: tokenHash,
      payload: json,
      hash: signature,
    };
    const old = saved[log.length];
    const same =
      old &&
      old.site === plant &&
      old.seq === n &&
      old.token === tokenHash &&
      old.payload === json &&
      old.hash === signature;
    check(
      row.site === site &&
        row.seq === log.length + 1 &&
        (same || row.hash === (await hashRow(row))),
      503,
      "Audit verification failed",
    );
    const { payload, hash, seq, token } = row;
    const event = JSON.parse(payload);
    check(event.previous === previous, 503, "Audit chain broken");
    log.push({ ...event, site, seq, token, hash });
    previous = hash;
    entries.push(same ? old : row);
  }
  if (entries.length <= 10000) {
    cache.set(site, entries);
    checked.set(store, cache);
  } else cache.delete(site);
  return log;
}
export const history = async (store, user) =>
  (await Promise.all(user.sites.map((site) => verified(store, site)))).flat();

export function sitesFor(user, site) {
  if (site === "all") return [...user.sites].sort();
  check(user.sites.includes(site), 403, "Site outside your assignment");
  return [site];
}
export async function dayHistory(store, user, site, day) {
  const sites = sitesFor(user, site);
  if (store.audit)
    return store.audit.read(sites, (q) => sites.flatMap((s) => q.day(s, day)));
  return (await history(store, { sites })).filter((r) => r.day === day);
}
const order = (a, b) =>
  (a.at < b.at ? 1 : a.at > b.at ? -1 : 0) ||
  (a.site < b.site ? -1 : a.site > b.site ? 1 : 0) ||
  b.seq - a.seq;
const tipId = (sites, tips) =>
  sites
    .map((s) => s + ":" + tips.get(s).seq + ":" + tips.get(s).hash)
    .join(",");
export async function ledgerPage(store, user, site, params) {
  const sites = sitesFor(user, site);
  const size = params.get("limit") ?? "50";
  check(
    /^(?:[1-9]|[1-9][0-9]|100)$/.test(size),
    400,
    "Page size must be 1–100",
  );
  const limit = Number(size);
  /** @type {{at:string, site:string, seq:number, heads:string} | null} */
  let cursor = null;
  if (params.has("cursor")) {
    const raw = params.get("cursor");
    check(raw && raw.length < 512, 400, "Invalid activity cursor");
    try {
      cursor = JSON.parse(raw);
    } catch {
      throw new DomainError(400, "Invalid activity cursor");
    }
    check(
      cursor &&
        typeof cursor === "object" &&
        sites.includes(cursor.site) &&
        Number.isSafeInteger(cursor.seq) &&
        cursor.seq > 0 &&
        typeof cursor.at === "string" &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(cursor.at) &&
        typeof cursor.heads === "string",
      400,
      "Invalid activity cursor",
    );
  }
  function page(tips, selectPage) {
    const heads = tipId(sites, tips);
    check(
      !cursor || cursor.heads === heads,
      409,
      "Activity changed. Reopen the newest page.",
    );
    const all = sites.flatMap((s) => selectPage(s)).sort(order);
    const rows = all.slice(0, limit);
    const last = rows.at(-1);
    return {
      rows,
      next:
        all.length > limit
          ? JSON.stringify({
              site: last.site,
              seq: last.seq,
              at: last.at,
              heads,
            })
          : null,
    };
  }
  if (store.audit)
    return store.audit.read(sites, (q, tips) =>
      page(tips, (s) => q.page(s, cursor, limit + 1)),
    );
  const bySite = new Map(
    await Promise.all(
      sites.map(
        async (s) => /** @type {const} */ ([s, await verified(store, s)]),
      ),
    ),
  );
  const tips = new Map();
  for (const [s, log] of bySite)
    tips.set(s, { seq: log.length, hash: log.at(-1)?.hash ?? "0".repeat(64) });
  return page(tips, (s) =>
    (bySite.get(s) ?? [])
      .filter((e) => !cursor || order(e, cursor) > 0)
      .sort(order)
      .slice(0, limit + 1),
  );
}

export async function change(data, store, user, body) {
  const { review, day, action, revision, idempotencyKey, note, outcome } = body;
  check(
    Object.keys(body).every((k) =>
      [
        "review",
        "day",
        "action",
        "revision",
        "idempotencyKey",
        "note",
        "outcome",
        "source",
        "threshold",
      ].includes(k),
    ),
  );
  check(
    body.threshold === 70 && body.source === data.source,
    409,
    "The snapshot or policy changed. Reload the official view.",
  );
  check(
    typeof review === "string" &&
      review.length < 100 &&
      Number.isSafeInteger(revision) &&
      revision >= 0 &&
      typeof idempotencyKey === "string" &&
      /^[a-zA-Z0-9_-]{16,100}$/.test(idempotencyKey) &&
      typeof action === "string" &&
      Object.hasOwn(ACTIONS, action),
  );
  check(
    typeof note === "string" &&
      note.trim().length >= 8 &&
      note.length <= 400 &&
      // Control characters are rejected on purpose: notes are plain text.
      // eslint-disable-next-line no-control-regex
      !/[\x00-\x1f<>]/.test(note),
    422,
    "Use a plain-text note with 8–400 characters.",
  );
  check(
    action === "close" ? OUTCOMES.includes(outcome) : outcome == null,
    422,
    "Check the disposition.",
  );
  const site = review.split("/")[1];
  check(user.sites.includes(site), 403, "Site outside your assignment");
  const token = await digest(user.id + "|" + idempotencyKey);
  const intent = await digest(
    JSON.stringify([
      review,
      day,
      action,
      revision,
      note,
      outcome ?? null,
      body.source,
      user.role,
    ]),
  );
  async function read() {
    if (store.audit)
      return store.audit.read([site], (q, tips) => ({
        log: q.day(site, day),
        tip: tips.get(site),
        existing: q.token(site, token),
      }));
    const log = await verified(store, site);
    return {
      log,
      tip: { seq: log.length, hash: log.at(-1)?.hash ?? "0".repeat(64) },
      existing: log.find((e) => e.token === token),
    };
  }
  const { log, tip, existing } = await read();
  const receipt = (e) => {
    check(e.intent === intent, 409, "Request key was already used.");
    return { seq: e.seq, hash: e.hash, status: e.status, review: e.review };
  };
  if (existing) return receipt(existing);
  const g = graph(data, user, day, log, 70, site);
  const target = select(g.objects, "Review").find(
    (x) => x.primaryKey === review,
  )?.properties;
  check(target, 404, "No matching review.");
  check(
    revision === target.revision,
    409,
    "A colleague changed this review. Refresh before continuing.",
  );
  check(
    target.allowed.includes(action),
    403,
    "This role cannot perform that action.",
  );
  const event = {
    previous: tip.hash,
    intent,
    actor: user.id,
    role: user.role,
    at: new Date().toISOString(),
    source: data.source,
    rule: data.policy,
    day,
    action,
    review,
    revision,
    status: ACTIONS[action].to,
    note: note.trim(),
    outcome: outcome ?? null,
    assets: target.assets,
    grouping: target.grouping,
    common: target.common,
    estimatedGap: target.kwh,
  };
  const row = {
    site,
    seq: tip.seq + 1,
    token,
    payload: JSON.stringify(event),
  };
  row.hash = await hashRow(row);
  try {
    await store.insert(row, tip);
  } catch (error) {
    // Only one row can claim a plant sequence. A concurrent exact retry returns the first receipt.
    const now = await read();
    const saved = now.existing;
    if (saved) return receipt(saved);
    if (now.tip.seq !== tip.seq)
      throw new DomainError(409, "Concurrent update. Reload and retry.");
    throw error;
  }
  return receipt({ ...event, ...row });
}
