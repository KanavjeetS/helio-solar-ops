// @ts-check
// SQLite-specific acceleration. Generic/D1 adapters keep full verification.
// No persistent trust marker: the first read on each connection checks every
// row. Never use this shortcut on an object store or a stateless SQL proxy.
import { createHash } from "node:crypto";
import { check } from "./ontology.mjs";

const genesis = "0".repeat(64);
const at = "json_extract(payload,'$.at')";
const day = "json_extract(payload,'$.day')";
const fields = "site,seq,token,payload,hash";
const unpack = ({ site, seq, token, payload, hash }) => ({
  ...JSON.parse(payload),
  site,
  seq,
  token,
  hash,
});

// Split the lexicographic cursor into two index seeks. SQLite can otherwise
// scan every tied timestamp before the cursor for a row-value inequality
// involving an expression index, even when LIMIT is very small.
export const activityQueries = Object.freeze({
  first: `SELECT ${fields} FROM events WHERE site=? ORDER BY ${at} DESC,seq DESC LIMIT ?`,
  ties: `SELECT ${fields} FROM events WHERE site=? AND ${at}=? AND seq<? ORDER BY seq DESC LIMIT ?`,
  before: `SELECT ${fields} FROM events WHERE site=? AND ${at}<? ORDER BY ${at} DESC,seq DESC LIMIT ?`,
});

export function sqliteAudit(db) {
  // Existing ledgers migrate without rewriting any historical event.
  db.exec(`CREATE INDEX IF NOT EXISTS events_day_seq ON events(site,${day},seq);
    CREATE INDEX IF NOT EXISTS events_clock_seq ON events(site,${at} DESC,seq DESC)`);
  const scan = db.prepare(
    `SELECT ${fields} FROM events WHERE site=? ORDER BY seq`,
  );
  const byDay = db.prepare(
    `SELECT ${fields} FROM events WHERE site=? AND ${day}=? ORDER BY seq`,
  );
  const byToken = db.prepare(
    `SELECT ${fields} FROM events WHERE site=? AND token=?`,
  );
  const recent = db.prepare(activityQueries.first);
  const ties = db.prepare(activityQueries.ties);
  const beforeClock = db.prepare(activityQueries.before);
  const epoch = db.prepare(
    "SELECT total_changes() AS local, (SELECT data_version FROM pragma_data_version) AS external, (SELECT schema_version FROM pragma_schema_version) AS schema",
  );
  const tips = new Map();
  // Only bounded, aggregate work counters; no data or identities recorded.
  const counters = {
    verifiedRows: 0,
    selectedRows: 0,
    snapshots: 0,
    incrementalAppends: 0,
  };
  const map = (rs) => {
    counters.selectedRows += rs.length;
    return rs.map(unpack);
  };
  const query = {
    all: (site) => map(scan.all(site)),
    day: (site, date) => map(byDay.all(site, date)),
    token: (site, key) => {
      const row = byToken.get(site, key);
      return row ? map([row])[0] : null;
    },
    page(site, cursor, limit) {
      if (!cursor) return map(recent.all(site, limit));
      const cutoff =
        site === cursor.site
          ? cursor.seq
          : site < cursor.site
            ? 0
            : Number.MAX_SAFE_INTEGER;
      const matched =
        cutoff > 0 ? ties.all(site, cursor.at, cutoff, limit) : [];
      if (matched.length < limit)
        matched.push(
          ...beforeClock.all(site, cursor.at, limit - matched.length),
        );
      return map(matched);
    },
  };
  const stampOf = ({ local, external, schema }) =>
    JSON.stringify([local, external, schema]);
  const insert = db.prepare(
    "INSERT INTO events(site,seq,token,payload,hash) VALUES(?,?,?,?,?)",
  );
  const fetchOne = db.prepare(
    "SELECT site,seq,token,payload,hash FROM events WHERE site=? AND seq=?",
  );
  return {
    append(row, observed) {
      check(!db.isTransaction, 503, "Ledger snapshot unavailable");
      db.exec("BEGIN IMMEDIATE");
      try {
        const before = epoch.get(),
          stamp = stampOf(before);
        const tip = tips.get(row.site);
        check(
          tip &&
            stamp === observed.stamp &&
            tip.stamp === stamp &&
            tip.seq === observed.seq &&
            tip.hash === observed.hash,
          409,
          "Ledger changed. Reload and retry.",
        );
        check(
          row.seq === tip.seq + 1 &&
            JSON.parse(row.payload).previous === tip.hash &&
            createHash("sha256")
              .update(
                JSON.stringify([row.site, row.seq, row.token, row.payload]),
              )
              .digest("hex") === row.hash,
          503,
          "Invalid append",
        );
        insert.run(row.site, row.seq, row.token, row.payload, row.hash);
        const after = epoch.get(),
          stored = fetchOne.get(row.site, row.seq);
        check(
          after.local === before.local + 1 &&
            after.external === before.external &&
            after.schema === before.schema &&
            stored &&
            Object.keys(row).every((k) => stored[k] === row[k]),
          503,
          "Unexpected ledger write",
        );
        db.exec("COMMIT");
        // Use epoch observed under the writer lock; an external transaction
        // just after COMMIT must cause a miss, not be blessed by this writer.
        const next = stampOf(after);
        for (const [s, entry] of tips)
          if (entry.stamp === stamp)
            tips.set(
              s,
              s === row.site
                ? { stamp: next, seq: row.seq, hash: row.hash }
                : { ...entry, stamp: next },
            );
        counters.incrementalAppends++;
      } catch (err) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw err;
      }
    },
    stats: () => ({ ...counters }),
    read(sites, project) {
      // Do not let an ambient transaction cache state it could later roll back.
      check(!db.isTransaction, 503, "Ledger snapshot unavailable");
      db.exec("BEGIN");
      try {
        // Establish one read transaction before checking the version or
        // selecting data. Concurrent WAL writers cannot mix epochs in a read.
        db.prepare("SELECT name FROM sqlite_schema WHERE name='events'").get();
        const stamp = stampOf(epoch.get());
        const verified = new Map();
        for (const site of sites) {
          const prior = tips.get(site);
          if (prior?.stamp === stamp) {
            verified.set(site, prior);
            continue;
          }
          let seq = 0,
            hash = genesis;
          for (const row of scan.iterate(site)) {
            counters.verifiedRows++;
            const payload = JSON.parse(row.payload);
            const expected = createHash("sha256")
              .update(JSON.stringify([site, row.seq, row.token, row.payload]))
              .digest("hex");
            check(
              row.site === site &&
                row.seq === ++seq &&
                row.hash === expected &&
                payload.previous === hash,
              503,
              "Audit verification failed",
            );
            hash = expected;
            if (prior && seq === prior.seq)
              check(hash === prior.hash, 503, "Verified history changed");
          }
          check(!prior || seq >= prior.seq, 503, "Verified history truncated");
          verified.set(site, { stamp, seq, hash });
        }
        const result = project(query, verified);
        db.exec("COMMIT");
        // Only a fully verified, committed snapshot is cached; no raw rows.
        for (const [site, tip] of verified) tips.set(site, tip);
        counters.snapshots++;
        return result;
      } catch (err) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
