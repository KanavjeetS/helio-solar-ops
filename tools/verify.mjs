import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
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
const replaySha256 = sha(readFileSync("data/replay.json"));
const monitorSha256 = sha(readFileSync("data/monitor.json"));
assert.equal(replaySha256, expected, "Unexpected replay file");
assert.equal(
  monitorSha256,
  process.env.MONITOR_SHA256 ||
    "c42a63c26c55f779cc964eacac474c6e3359488213474f3b469e6c354b4f9fd4",
  "Unexpected timeline file",
);
const args = process.argv.slice(2);
const emit = args.length === 1 && args[0] === "--emit-checkpoint";
const compare =
  args.length === 2 && args[0] === "--expected-checkpoint" && !!args[1];
assert.ok(
  !args.length || ((emit || compare) && process.env.DB_FILE),
  "Specify DB_FILE and either --emit-checkpoint or --expected-checkpoint <trusted-file>.",
);
if (process.env.DB_FILE) {
  // A restore verifier must not initialize a missing DB or create migrations.
  const conn = new DatabaseSync(process.env.DB_FILE, { readOnly: true });
  const sites = Object.keys(data.plants).sort();
  const plants = Object.fromEntries(
    sites.map((site) => [site, { count: 0, head: null }]),
  );
  try {
    conn.exec("PRAGMA query_only=ON; BEGIN");
    for (const row of conn
      .prepare(
        "SELECT site,seq,token,payload,hash FROM events ORDER BY site,seq",
      )
      .iterate()) {
      assert.ok(
        typeof row.site === "string" && Object.hasOwn(plants, row.site),
        "Unexpected site in restored ledger",
      );
      const tip = plants[row.site];
      assert.ok(
        row.seq === tip.count + 1 &&
          typeof row.token === "string" &&
          typeof row.payload === "string" &&
          typeof row.hash === "string" &&
          sha(JSON.stringify([row.site, row.seq, row.token, row.payload])) ===
            row.hash,
        "Invalid restored audit row or sequence",
      );
      const event = JSON.parse(row.payload);
      assert.equal(
        event.previous,
        tip.head ?? "0".repeat(64),
        "Broken restored audit chain",
      );
      tip.count++;
      tip.head = row.hash;
    }
    conn.exec("COMMIT");
  } finally {
    conn.close();
  }
  const manifest = {
    schema: "helio.restore-checkpoint.v1",
    replaySha256,
    monitorSha256,
    policy: data.policy,
    plants,
  };
  if (compare) {
    assert.ok(
      statSync(args[1]).isFile() && statSync(args[1]).size <= 16384,
      "Invalid checkpoint file",
    );
    const raw = readFileSync(args[1], "utf8");
    // Accept only canonical output, with LF, CRLF, or no trailing newline.
    // Duplicate keys cannot silently replace a pinned field during JSON.parse.
    const canonical = JSON.stringify(manifest);
    assert.ok(
      raw === canonical ||
        raw === canonical + "\n" ||
        raw === canonical + "\r\n",
      "Restored data, policy, site set, counts or heads differ from the trusted checkpoint",
    );
  }
  if (emit) console.log(JSON.stringify(manifest));
  else
    console.log(
      JSON.stringify({
        events: sites.reduce((n, s) => n + plants[s].count, 0),
        heads: Object.fromEntries(sites.map((s) => [s, plants[s].head])),
      }),
    );
}
if (!emit)
  console.log(
    compare
      ? "Exact restore matched the supplied checkpoint, replay, timeline and vendor digests."
      : "Verified OpenFoundry artifacts, replay and timeline digests.",
  );
