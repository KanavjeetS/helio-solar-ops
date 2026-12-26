// @ts-check
// Optional, separately retained collector SQLite file. Decisions never depend on
// live telemetry: there is no cross-file transaction or dual-written record.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, statSync } from "node:fs";
import { check } from "./ontology.mjs";
import { collector } from "./collector.mjs";

export function openFeed(operations, ledgerFile, feedFile, data, keys) {
  const table = (db, name) =>
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
      .get(name);
  const nonemptyShared = () =>
    table(operations, "intervals") &&
    operations.prepare("SELECT 1 FROM intervals LIMIT 1").get();
  let dedicated;
  operations.exec("BEGIN IMMEDIATE");
  try {
    const hasBinding = table(operations, "helio_feed_binding");
    const binding = hasBinding
      ? operations
          .prepare("SELECT store_id FROM helio_feed_binding WHERE singleton=1")
          .get()
      : null;
    check(
      !hasBinding ||
        (binding &&
          typeof binding.store_id === "string" &&
          binding.store_id.length === 36),
      503,
      "Invalid telemetry binding",
    );
    if (!feedFile) {
      check(
        !binding,
        503,
        "A dedicated telemetry store is bound; specify its file",
      );
      const feed = collector(operations, data, keys);
      operations.exec("COMMIT");
      return { feed, close: () => {} };
    }
    check(
      feedFile !== ":memory:" && ledgerFile !== ":memory:",
      503,
      "Dedicated feeds require durable files",
    );
    check(
      !nonemptyShared(),
      503,
      "Existing shared telemetry must be retained; online migration is not supported",
    );
    let id;
    if (binding) {
      check(
        existsSync(feedFile),
        503,
        "Expected dedicated telemetry store is missing",
      );
      const a = statSync(feedFile),
        b = statSync(ledgerFile);
      check(
        a.dev !== b.dev || a.ino !== b.ino,
        503,
        "Telemetry and operations must be distinct files",
      );
      dedicated = new DatabaseSync(feedFile);
      check(
        table(dedicated, "helio_feed_identity") &&
          table(dedicated, "intervals") &&
          dedicated
            .prepare(
              "SELECT store_id FROM helio_feed_identity WHERE singleton=1",
            )
            .get()?.store_id === binding.store_id,
        503,
        "Telemetry store identity does not match operations",
      );
    } else {
      // O_EXCL prevents adopting/truncating an existing database, including
      // a hard/symbolic link to the operations ledger or an unbound old feed.
      check(
        !existsSync(feedFile),
        503,
        "First use requires a new dedicated telemetry file",
      );
      closeSync(openSync(feedFile, "wx", 0o600));
      dedicated = new DatabaseSync(feedFile);
      id = randomUUID();
    }
    dedicated.exec(
      "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE",
    );
    const feed = collector(dedicated, data, keys);
    if (id) {
      dedicated.exec(
        "CREATE TABLE helio_feed_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),store_id TEXT NOT NULL) STRICT",
      );
      dedicated.prepare("INSERT INTO helio_feed_identity VALUES(1,?)").run(id);
      operations.exec(
        "CREATE TABLE helio_feed_binding(singleton INTEGER PRIMARY KEY CHECK(singleton=1),store_id TEXT NOT NULL) STRICT",
      );
      operations.prepare("INSERT INTO helio_feed_binding VALUES(1,?)").run(id);
    }
    dedicated.exec("COMMIT");
    operations.exec("COMMIT");
    const store = dedicated;
    return { feed, close: () => store.close() };
  } catch (err) {
    if (operations.isTransaction) operations.exec("ROLLBACK");
    if (dedicated?.isTransaction) dedicated.exec("ROLLBACK");
    dedicated?.close();
    throw err;
  }
}
