import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { history } from "../src/ledger.mjs";
import { principal } from "../src/ontology.mjs";
import { DatabaseSync } from "node:sqlite";
import data from "../data/replay.json" with { type: "json" };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const root = "vendor/openfoundry/";
for (const line of readFileSync(root + "SHA256SUMS", "utf8")
  .trim()
  .split(/\r?\n/)) {
  const [hash, file] = line.split(/\s+/);
  assert.equal(sha(readFileSync(root + file)), hash, file);
}
assert.equal(data.version, 1);
assert.equal(data.policy, "peer-ac-v1");
const expected =
  process.env.REPLAY_SHA256 ||
  "d572e7d651d48b0b46188363f7989cd3495e406b960a66f0e6c5fd900cc408bf";
assert.equal(
  sha(readFileSync("data/replay.json")),
  expected,
  "Unexpected replay file",
);
assert.equal(
  sha(readFileSync("data/monitor.json")),
  process.env.MONITOR_SHA256 ||
    "c42a63c26c55f779cc964eacac474c6e3359488213474f3b469e6c354b4f9fd4",
  "Unexpected timeline file",
);
if (process.env.DB_FILE) {
  // A mistyped recovery path must never initialize an empty ledger.
  const conn = new DatabaseSync(process.env.DB_FILE, { readOnly: true });
  conn.exec("BEGIN");
  const query = conn.prepare("SELECT * FROM events WHERE site=? ORDER BY seq");
  const events = await history(
    { rows: (site) => query.all(site) },
    principal("audit", "supervisor"),
  );
  console.log(
    JSON.stringify({
      events: events.length,
      heads: Object.fromEntries(
        ["A", "B"].map((s) => [
          s,
          events.findLast((e) => e.site === s)?.hash ?? null,
        ]),
      ),
    }),
  );
  conn.close();
}
console.log("Verified OpenFoundry artifacts, replay and timeline digests.");
