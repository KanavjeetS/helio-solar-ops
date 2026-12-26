// Reproducible mixed-handler regression. No network/provider or user-supplied
// DB. Seed deterministic synthetic history; use real WAL, signed collector and
// the exact same operator queries/frames in both storage modes.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openFeed } from "../src/feed-storage.mjs";
import { signFrame } from "../src/collector.mjs";
import { sqlite } from "../src/sqlite.mjs";
import { handle } from "../src/api.mjs";
import { storage } from "../src/ledger.mjs";
import { principal } from "../src/ontology.mjs";
import { intervalMs } from "../src/monitor.mjs";
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };
const rows = 12001,
  frames = 16;
const sha = (s) => createHash("sha256").update(s).digest("hex");
function seed(db) {
  const statement = db.prepare("INSERT INTO events VALUES(?,?,?,?,?)");
  let previous = "0".repeat(64);
  db.exec("BEGIN");
  for (let seq = 1; seq <= rows; seq++) {
    const token = sha("mixed-b:" + seq),
      payload = JSON.stringify({
        previous,
        at: "2020-06-01T00:00:00.000Z",
        actor: "fixture",
        role: "operator",
        day: "2020-06-06",
        site: "B",
        review: "synthetic-archive",
        action: "request",
        status: "pending",
        note: "Synthetic load fixture",
        assets: [],
      });
    previous = sha(JSON.stringify(["B", seq, token, payload]));
    statement.run("B", seq, token, payload, previous);
  }
  db.exec("COMMIT");
}
const capture = (arr, start) => arr.push(performance.now() - start);
function stats(arr) {
  const s = arr.toSorted((a, b) => a - b);
  return {
    n: s.length,
    p50Ms: +s[Math.ceil(s.length * 0.5) - 1].toFixed(3),
    p95Ms: +s[Math.ceil(s.length * 0.95) - 1].toFixed(3),
  };
}
const home = mkdtempSync(join(tmpdir(), "helio-mixed-")),
  key = randomBytes(32).toString("hex"),
  human = randomBytes(32).toString("hex"),
  end = Math.floor(Date.now() / intervalMs) * intervalMs;
async function run(isolated) {
  const file = join(home, isolated ? "dedicated-ops.db" : "shared-ops.db"),
    conn = sqlite(file);
  let feed;
  try {
    seed(conn.db);
    feed = openFeed(
      conn.db,
      file,
      isolated ? join(home, "telemetry.db") : undefined,
      data,
      { B: { key, kind: "simulation" } },
    );
    const env = {
      data,
      timeline,
      store: storage(conn),
      feed: feed.feed,
      principals: { [sha(human)]: principal("tester", "operator", ["B"]) },
      files: new Map(),
      sandbox: false,
      requireSnapshotPair: true,
    };
    const read = async (path) => {
      const r = await handle(
        new Request("http://localhost/api/" + path, {
          headers: { authorization: "Bearer " + human },
        }),
        env,
      );
      assert.equal(r.status, 200);
      return r.json();
    };
    const page = () => read("ledger?site=B&limit=20"),
      graph = () => read("graph?day=2020-06-07&site=B");
    const p = [],
      g = [],
      w = [];
    const startCold = performance.now();
    assert.equal((await page()).rows[0].seq, rows);
    const coldMs = +(performance.now() - startCold).toFixed(3);
    for (let i = 0; i < frames; i++) {
      const at = end - (frames - 1 - i) * intervalMs;
      const raw = JSON.stringify({
        plantId: data.plants.B.id,
        at,
        ac: { "B-02": 360 + i },
        sun: 0.6,
      });
      const send = () =>
        handle(
          new Request("http://localhost/ingest/v1/interval", {
            method: "POST",
            headers: signFrame(key, "B", Date.now(), raw),
            body: raw,
          }),
          env,
        );
      let t = performance.now();
      assert.equal((await send()).status, 201);
      capture(w, t);
      t = performance.now();
      const pg = await page();
      capture(p, t);
      assert.equal(pg.rows.length, 20);
      assert.equal(pg.rows[19].seq, rows - 19);
      t = performance.now();
      assert.ok((await graph()).objects.length);
      capture(g, t);
      const repeat = await send();
      assert.equal(repeat.status, 200);
      assert.equal((await repeat.json()).duplicate, true);
    }
    const counts = conn.audit.stats();
    assert.equal(counts.verifiedRows, isolated ? rows : rows * (1 + frames));
    assert.equal(feed.feed.recent("B").length, frames);
    return {
      storage: isolated ? "dedicated" : "shared",
      coldPageMs: coldMs,
      afterInsertPage: stats(p),
      followingGraph: stats(g),
      acceptedFrame: stats(w),
      counts,
    };
  } finally {
    feed?.close();
    conn.db.close();
  }
}
try {
  console.log(
    JSON.stringify(
      {
        runtime: process.version,
        sqlite: process.versions.sqlite,
        profile:
          "Synthetic interleaved in-process secure HTTP handler, real local WAL; no network, model, contention or field traffic",
        seedRows: rows,
        frames,
        pageLimit: 20,
        stages: [await run(false), await run(true)],
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
