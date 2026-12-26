import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { sqlite } from "../src/sqlite.mjs";
import { storage, change } from "../src/ledger.mjs";
import { principal, snapshot } from "../src/ontology.mjs";
import data from "../data/replay.json" with { type: "json" };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "helio-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "restored.sqlite");
}
const inspect = (path, ...args) =>
  spawnSync(process.execPath, ["tools/verify.mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, DB_FILE: path },
  });

test("a missing restore target fails verification without creating a ledger", (t) => {
  const path = fixture(t);
  const result = inspect(path);
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path), false);
});

test("read-only verification reproduces both heads without changing the ledger", async (t) => {
  const path = fixture(t);
  const db = sqlite(path);
  const op = principal("recovery", "operator");
  const day = "2020-06-07";
  const heads = {};
  try {
    for (const site of ["A", "B"]) {
      const review = snapshot(data, op, day, [], 70, site).reviews[0];
      const receipt = await change(data, storage(db), op, {
        review: review.key,
        day,
        threshold: 70,
        revision: 0,
        source: data.source,
        idempotencyKey: crypto.randomUUID(),
        note: "Check reference readings.",
        action: "request",
      });
      heads[site] = receipt.hash;
    }
  } finally {
    db.db.close();
  }
  const before = readFileSync(path);
  const result = inspect(path);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.split("\n")[0]), {
    events: 2,
    heads,
  });
  assert.deepEqual(readFileSync(path), before);
});

test("the complete replay reproduces the published three-policy report", () => {
  const result = spawnSync(process.execPath, ["tools/report.mjs"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(result.stdout),
    JSON.parse(readFileSync("docs/replay-report.json", "utf8")),
  );
});

test("operator checkpoint detects a valid but wrong restore and a missing or unexpected site", async (t) => {
  const original = fixture(t),
    copy = fixture(t),
    expected = join(
      mkdtempSync(join(tmpdir(), "helio-check-")),
      "checkpoint.json",
    );
  t.after(() => rmSync(join(expected, ".."), { recursive: true, force: true }));
  const src = sqlite(original),
    day = "2020-06-07",
    op = principal("test", "operator");
  try {
    const review = snapshot(data, op, day, [], 70, "B").reviews[0];
    await change(data, storage(src), op, {
      review: review.key,
      day,
      threshold: 70,
      revision: 0,
      source: data.source,
      idempotencyKey: crypto.randomUUID(),
      note: "Inspect the reference records.",
      action: "request",
    });
    // SQLite's native snapshot backup; no copying a live WAL database file.
    src.db.prepare("VACUUM INTO ?").run(copy);
  } finally {
    src.db.close();
  }
  const emit = inspect(original, "--emit-checkpoint");
  assert.equal(emit.status, 0, emit.stderr);
  const m = JSON.parse(emit.stdout);
  assert.equal(m.plants.B.count, 1);
  assert.deepEqual(m.plants.A, { count: 0, head: null });
  writeFileSync(expected, emit.stdout);
  const bytes = readFileSync(copy);
  assert.equal(inspect(copy, "--expected-checkpoint", expected).status, 0);
  assert.deepEqual(readFileSync(copy), bytes);
  for (const bad of [
    { ...m, plants: { B: m.plants.B } },
    { ...m, plants: { ...m.plants, C: m.plants.A } },
    { ...m, policy: "different" },
    { ...m, replaySha256: "f".repeat(64) },
  ]) {
    writeFileSync(expected, JSON.stringify(bad));
    assert.notEqual(inspect(copy, "--expected-checkpoint", expected).status, 0);
  }
  writeFileSync(expected, emit.stdout);
  const restored = sqlite(copy);
  restored.db.exec("DROP TRIGGER no_remove; DELETE FROM events");
  restored.db.close();
  assert.equal(
    inspect(copy).status,
    0,
    "an empty ledger is internally consistent",
  );
  assert.notEqual(
    inspect(copy, "--expected-checkpoint", expected).status,
    0,
    "externally retained original head catches valid truncation",
  );
  const c = sqlite(copy);
  c.db.exec("INSERT INTO events VALUES ('C',1,'x','{}','x')");
  c.db.close();
  assert.notEqual(
    inspect(copy).status,
    0,
    "full scan cannot silently skip unrecognized plants",
  );
});
