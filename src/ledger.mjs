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
    async rows(site) {
      return (
        await db
          .prepare("SELECT * FROM events WHERE site=? ORDER BY seq")
          .bind(site)
          .all()
      ).results;
    },
    async insert(row) {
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
  const log = await verified(store, site);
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
  const existing = log.find((e) => e.token === token);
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
    previous: log.at(-1)?.hash ?? "0".repeat(64),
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
    seq: log.length + 1,
    token,
    payload: JSON.stringify(event),
  };
  row.hash = await hashRow(row);
  try {
    await store.insert(row);
  } catch (error) {
    // Only one row can claim a plant sequence. A concurrent exact retry returns the first receipt.
    const now = await verified(store, site);
    const saved = now.find((e) => e.token === token);
    if (saved) return receipt(saved);
    if (now.length !== log.length)
      throw new DomainError(409, "Concurrent update. Reload and retry.");
    throw error;
  }
  return receipt({ ...event, ...row });
}
