// @ts-check
// Optional Node integration. Only approved reviews become non-executable drafts.
// The verified event log is the durable source. Receipts are per destination.
// After a lost response the receiver must deduplicate on the approval hash.
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { digest, verified } from "./ledger.mjs";
import { check, snapshot, principal } from "./ontology.mjs";

/** @type {any} */
const data = JSON.parse(
  readFileSync(new URL("../data/replay.json", import.meta.url), "utf8"),
);

export async function drafts(db, site) {
  check(Object.hasOwn(data.plants, site), 400, "Choose one plant.");
  const events = await verified(
    {
      rows: (s) =>
        db.prepare("SELECT * FROM events WHERE site=? ORDER BY seq").all(s),
    },
    site,
  );
  const latest = new Map(events.map((e) => [e.review, e]));
  const out = [];
  for (const e of latest.values()) {
    if (e.action !== "approve" || e.status !== "approved") continue;
    const request = events.findLast(
      (x) => x.review === e.review && x.seq < e.seq,
    );
    check(
      e.source === data.source &&
        e.rule === data.policy &&
        e.role === "supervisor" &&
        request?.action === "request" &&
        request.status === "pending" &&
        request.role === "operator" &&
        request.source === e.source &&
        request.actor !== e.actor,
      409,
      "Cannot verify approval.",
    );
    const v = snapshot(
      data,
      principal("handoff", "supervisor", [site]),
      e.day,
      events,
      70,
      site,
    );
    const review = v.reviews.find((r) => r.key === e.review);
    check(
      review &&
        review.revision === e.revision + 1 &&
        review.kwh === e.estimatedGap &&
        JSON.stringify(review.assets) === JSON.stringify(e.assets),
      409,
      "Snapshot drift. Reconcile first.",
    );
    if (!review.common) continue;
    out.push({
      schema: "helio.inspection-draft.v1",
      site,
      review: e.review,
      day: e.day,
      assets: e.assets,
      approval: e.hash,
      source: e.source,
      policy: e.rule,
      dispatch: false,
    });
  }
  return out;
}
export async function deliver(
  db,
  { site, url, key },
  send = fetch,
  now = Date.now(),
) {
  const endpoint = new URL(url);
  check(
    (endpoint.protocol === "https:" ||
      (endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1")) &&
      !endpoint.username &&
      !endpoint.password &&
      !endpoint.search &&
      !endpoint.hash &&
      /^[a-f0-9]{64}$/.test(key),
    400,
    "Use a trusted HTTPS destination and independent 32-byte hex key.",
  );
  const dest = await digest(endpoint.href);
  const items = await drafts(db, site);
  db.exec(
    "CREATE TABLE IF NOT EXISTS handoff_receipts(destination TEXT, approval TEXT, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, external_id TEXT, PRIMARY KEY(destination,approval)) STRICT",
  );
  const claim = db.prepare(`INSERT INTO handoff_receipts VALUES(?,?,1,?,NULL)
 ON CONFLICT(destination,approval) DO UPDATE SET attempts=attempts+1,next_at=excluded.next_at
 WHERE external_id IS NULL AND next_at<=? AND attempts<6 RETURNING attempts`);
  const receipt = db.prepare(
    "SELECT * FROM handoff_receipts WHERE destination=? AND approval=?",
  );
  const result = [];
  for (const row of items) {
    const id = row.approval;
    const attempt = claim.get(dest, id, now + 60000, now);
    if (!attempt) {
      const r = receipt.get(dest, id);
      result.push({
        approval: id,
        status: r.external_id
          ? "acknowledged"
          : r.attempts >= 6
            ? "reconcile"
            : "deferred",
      });
      continue;
    }
    const body = JSON.stringify(row);
    const signature = createHmac("sha256", Buffer.from(key, "hex"))
      .update("helio-draft-v1\n" + now + "\n" + body)
      .digest("hex");
    let ack = null;
    try {
      const res = await send(endpoint, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(5000),
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "idempotency-key": id,
          "x-helio-sent": String(now),
          "x-helio-signature": signature,
        },
      });
      if (
        res.ok &&
        res.headers.get("content-type")?.split(";")[0] === "application/json"
      ) {
        const parsed = await res.json();
        if (
          parsed.approval === id &&
          typeof parsed.draft === "string" &&
          /^[a-zA-Z0-9_-]{1,80}$/.test(parsed.draft)
        )
          ack = parsed.draft;
      }
    } catch {
      /* Response lost or malformed. Retain the same idempotency key. */
    }
    const wait = 60000 * 2 ** (attempt.attempts - 1);
    db.prepare(
      "UPDATE handoff_receipts SET external_id=?,next_at=? WHERE destination=? AND approval=? AND attempts=? AND external_id IS NULL",
    ).run(ack, now + wait, dest, id, attempt.attempts);
    result.push({
      approval: id,
      status: ack
        ? "acknowledged"
        : attempt.attempts === 6
          ? "reconcile"
          : "retry",
    });
  }
  return result;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const {
    DB_FILE,
    HANDOFF_SITE: site,
    HANDOFF_URL: url,
    HANDOFF_KEY: key,
  } = process.env;
  const mode = process.argv[2] ?? "--plan";
  check(
    ["--plan", "--deliver"].includes(mode) && DB_FILE && existsSync(DB_FILE),
    400,
    "Specify an existing ledger and --plan or --deliver.",
  );
  const db = new DatabaseSync(/** @type {string} */ (DB_FILE), {
    readOnly: mode === "--plan",
  });
  try {
    const results =
      mode === "--plan"
        ? await drafts(db, site)
        : await deliver(db, { site, url, key });
    console.log(JSON.stringify(results, null, 2));
    if (
      mode === "--deliver" &&
      results.some((x) => x.status !== "acknowledged")
    )
      process.exitCode = 1;
  } finally {
    db.close();
  }
}
