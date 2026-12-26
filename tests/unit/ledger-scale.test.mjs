// Deterministic work counts, not timing thresholds. Exercise the same HTTP
// entry point as the UI; every stored row has a real, valid predecessor.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { sqlite } from "../../src/sqlite.mjs";
import { storage } from "../../src/ledger.mjs";
import { handle } from "../../src/api.mjs";
import { replay, episode } from "./fixtures.mjs";
const day = "2020-06-07";
const data = replay({ [day]: { B: { "B-02": { 70: [episode(36, 60)] } } } });
const timeline = { source: data.source, policy: data.policy };
function setup(t, file = false) {
  const dir = file && mkdtempSync(join(tmpdir(), "helio-audit-"));
  const path = dir ? join(dir, "events.sqlite") : ":memory:";
  const conn = sqlite(path);
  t.after(() => {
    conn.db.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const store = storage(conn);
  const env = { data, timeline, store, files: new Map(), sandbox: true };
  return { conn, store, env, path };
}
const hash = (s) => createHash("sha256").update(s).digest("hex");
function seed(db, site, count) {
  const insert = db.prepare("INSERT INTO events VALUES (?,?,?,?,?)");
  let previous = "0".repeat(64);
  db.exec("BEGIN");
  for (let seq = 1; seq <= count; seq++) {
    const token = hash(site + ":" + seq);
    const payload = JSON.stringify({
      previous,
      at: "2020-06-01T00:00:00.000Z",
      role: "operator",
      actor: "seed",
      day: "2020-06-06",
      site,
      review: "seed",
      action: "request",
      status: "pending",
      note: "Synthetic load entry",
      assets: [],
    });
    const digest = hash(JSON.stringify([site, seq, token, payload]));
    insert.run(site, seq, token, payload, digest);
    previous = digest;
  }
  db.exec("COMMIT");
}
function call(env, path, body, role = "operator") {
  return handle(
    new Request("http://localhost" + path, {
      headers: { "x-demo-role": role, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
}
const decision = (extra = {}) => ({
  day,
  review: "review/B/2020-06-07/70/36",
  source: data.source,
  threshold: 70,
  revision: 0,
  idempotencyKey: "test-idempotency-01",
  note: "Synthetic service note",
  action: "request",
  ...extra,
});
test("at 10,001 rows, warm pages seek; scoped views, probes, and ordinary appends never replay the prefix", async (t) => {
  const { conn, env, path } = setup(t, true);
  seed(conn.db, "B", 10001);
  const results = () => conn.audit.stats();
  const readPage = async (q = "") => {
    const r = await call(env, "/api/ledger?site=B&limit=3" + q);
    assert.equal(r.status, 200);
    return r.json();
  };
  const first = await readPage();
  assert.deepEqual(
    first.rows.map((r) => r.seq),
    [10001, 10000, 9999],
  );
  assert.equal(results().verifiedRows, 10001);
  assert.equal(results().selectedRows, 4);
  const second = await readPage("&cursor=" + encodeURIComponent(first.next));
  assert.deepEqual(
    second.rows.map((r) => r.seq),
    [9998, 9997, 9996],
  );
  assert.equal(results().verifiedRows, 10001);
  assert.equal(results().selectedRows, 8);
  assert.equal(
    (await call(env, "/api/graph?day=" + day + "&site=B")).status,
    200,
  );
  assert.equal(results().selectedRows, 8, "no matching-day rows");
  const stats = results();
  for (const endpoint of ["/api/unknown", "/api/ledger?site=Z", "/readyz"])
    await call(env, endpoint);
  assert.deepEqual(
    results(),
    stats,
    "no audit materialization on invalid routes or readiness",
  );
  const posted = await call(env, "/api/decide", decision());
  assert.equal(posted.status, 200);
  const retry = await call(env, "/api/decide", decision());
  assert.deepEqual(await retry.json(), await posted.json());
  assert.equal(results().incrementalAppends, 1);
  assert.equal(results().verifiedRows, 10001);
  assert.equal(
    (
      await call(
        env,
        "/api/ledger?site=B&cursor=" + encodeURIComponent(first.next),
      )
    ).status,
    409,
  );
  const newest = await readPage();
  assert.equal(newest.rows[0].seq, 10002);
  assert.equal(results().verifiedRows, 10001);
  // PRAGMA data_version must observe writes from another connection even
  // if they touch an old row outside the requested result page.
  const other = new DatabaseSync(path);
  other.exec(
    "DROP TRIGGER no_edit; UPDATE events SET token='changed-out-of-band' WHERE site='B' AND seq=2",
  );
  other.close();
  assert.equal((await call(env, "/api/ledger?site=B&limit=1")).status, 503);
  assert.equal(
    (
      await call(
        env,
        "/api/decide",
        decision({ idempotencyKey: "different-write-01" }),
      )
    ).status,
    503,
  );
  assert.equal(conn.db.prepare("SELECT count(*) n FROM events").get().n, 10002);
});
test("multi-plant keyset resolves identical timestamps without duplicates; cursors do not grant scope", async (t) => {
  const { conn, env } = setup(t);
  seed(conn.db, "A", 3);
  seed(conn.db, "B", 4);
  let cursor = null;
  const seen = [];
  do {
    const p = new URLSearchParams({ limit: "2" });
    if (cursor) p.set("cursor", cursor);
    const r = await call(env, "/api/ledger?" + p);
    assert.equal(r.status, 200);
    const page = await r.json();
    seen.push(...page.rows.map((e) => e.site + e.seq));
    cursor = page.next;
    if (cursor)
      assert.equal(
        (
          await call(
            env,
            "/api/ledger?site=B&cursor=" + encodeURIComponent(cursor),
            undefined,
            "viewer",
          )
        ).status,
        403,
      );
  } while (cursor);
  assert.deepEqual(seen, ["A3", "A2", "A1", "B4", "B3", "B2", "B1"]);
  const single = await (await call(env, "/api/ledger?site=A&limit=10")).json();
  assert.equal(single.rows.length, 3);
  assert.ok(single.rows.every((r) => r.site === "A"));
  const redacted = await (
    await call(env, "/api/ledger?site=A&limit=10", undefined, "viewer")
  ).json();
  assert.ok(redacted.rows.every((r) => !("actor" in r) && !("note" in r)));
  for (const q of [
    "limit=0",
    "limit=101",
    "limit=1.5",
    "cursor=garbage",
    "cursor=null",
  ])
    assert.equal((await call(env, "/api/ledger?" + q)).status, 400);
});
test("never accept truncated history, a same-connection edit or uncommitted state as a verified tip", async (t) => {
  for (const kind of ["truncate", "local", "transaction"]) {
    const { env, conn } = setup(t);
    seed(conn.db, "A", 5);
    await call(env, "/api/ledger?site=A");
    if (kind === "truncate")
      conn.db.exec(
        "DROP TRIGGER no_remove; DELETE FROM events WHERE site='A' AND seq=5",
      );
    if (kind === "local")
      conn.db.exec(
        "DROP TRIGGER no_edit; UPDATE events SET hash='bad' WHERE site='A' AND seq=1",
      );
    if (kind === "transaction") conn.db.exec("BEGIN");
    assert.equal((await call(env, "/api/ledger?site=A")).status, 503);
    if (kind === "transaction") {
      conn.db.exec("ROLLBACK");
      assert.equal((await call(env, "/api/ledger?site=A")).status, 200);
    }
  }
});
test("mixed snapshot pairs fail before projections and never commit review decisions", async (t) => {
  const { env, conn } = setup(t);
  for (const field of ["source", "policy", "absent"]) {
    const broken = {
      ...env,
      requireSnapshotPair: true,
      timeline: field === "absent" ? null : { ...timeline, [field]: "other" },
    };
    for (const path of ["/readyz", "/api/graph", "/api/view", "/api/ledger"])
      assert.equal((await call(broken, path)).status, 503, path);
    assert.equal((await call(broken, "/api/decide", decision())).status, 503);
    assert.equal(conn.db.prepare("SELECT count(*) n FROM events").get().n, 0);
  }
});
