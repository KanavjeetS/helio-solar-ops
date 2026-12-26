import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, renameSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqlite } from "../../src/sqlite.mjs";
import { openFeed } from "../../src/feed-storage.mjs";
import { signFrame } from "../../src/collector.mjs";
import { replay } from "./fixtures.mjs";
const data = replay(),
  key = "a".repeat(64),
  keys = { B: { key, kind: "simulation" } };
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "helio-feed-")),
    path = join(dir, "audit.db"),
    db = sqlite(path).db;
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db, path, feed: join(dir, "feed.db") };
}
function write(f) {
  const at = Date.parse("2025-01-01T12:00:00Z");
  const raw = JSON.stringify({
    plantId: data.plants.B.id,
    at,
    ac: { "B-02": 200 },
    sun: 1,
  });
  return f.receive(new Headers(signFrame(key, "B", at, raw)), raw, at);
}
test("dedicated collector has a durable single store, checks identity and does not mutate decision database on feed writes", (t) => {
  const { db, path, feed, dir } = setup(t);
  const first = openFeed(db, path, feed, data, keys);
  const changes = () => db.prepare("SELECT total_changes() AS n").get().n;
  const n = changes();
  assert.equal(write(first.feed).duplicate, false);
  assert.equal(changes(), n);
  first.close();
  const second = openFeed(db, path, feed, data, keys);
  assert.equal(write(second.feed).duplicate, true);
  assert.equal(second.feed.recent("B").length, 1);
  second.close();
  assert.throws(() => openFeed(db, path, null, data, keys), /specify its file/);
  const sibling = join(dir, "other.db"),
    other = sqlite(sibling);
  other.db.close();
  assert.throws(
    () => openFeed(db, path, sibling, data, keys),
    /identity does not match/,
  );
  const alias = join(dir, "ledger-link");
  linkSync(path, alias);
  assert.throws(() => openFeed(db, path, alias, data, keys), /distinct files/);
  renameSync(feed, feed + ".retained");
  assert.throws(() => openFeed(db, path, feed, data, keys), /missing/);
});
test("legacy shared telemetry cannot be abandoned; previously populated sibling cannot be adopted", (t) => {
  const { db, path, feed } = setup(t);
  assert.throws(() => openFeed(db, path, path, data, keys), /new dedicated/);
  const shared = openFeed(db, path, undefined, data, keys);
  write(shared.feed);
  assert.throws(
    () => openFeed(db, path, feed, data, keys),
    /Existing shared telemetry/,
  );
  assert.equal(
    write(openFeed(db, path, undefined, data, keys).feed).duplicate,
    true,
  );
});
