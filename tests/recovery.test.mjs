import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const inspect = (path) =>
  spawnSync(process.execPath, ["tools/verify.mjs"], {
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
