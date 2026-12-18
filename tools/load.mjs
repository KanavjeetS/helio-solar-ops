// Local, loopback-only load check against a child server and disposable pilot
// identities. No external URL, user ledger or inference credential is accepted.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqlite } from "../src/sqlite.mjs";
import { change, storage } from "../src/ledger.mjs";
import { principal, snapshot } from "../src/ontology.mjs";
import data from "../data/replay.json" with { type: "json" };

const home = mkdtempSync(join(tmpdir(), "helio-load-")),
  file = join(home, "db.sqlite"),
  manifest = join(home, "auth.json");
const token = randomBytes(32).toString("hex");
const sha = createHash("sha256").update(token).digest("hex");
const operator = principal("a", "operator"),
  lead = principal("b", "supervisor");
const routes = [
  "view?day=2020-06-07",
  "graph?day=2020-06-07",
  "monitor?site=B&day=2020-06-02",
  "ask",
];
const result = {
  runtime: process.version,
  model: "off",
  concurrency: 8,
  warmup: 12,
  requestCount: 160,
  routes,
  stages: [],
};
try {
  writeFileSync(manifest, JSON.stringify({ [sha]: operator }), { mode: 0o600 });
  for (const eventCount of [0, 120]) {
    if (eventCount) {
      const conn = sqlite(file);
      let n = 0;
      try {
        outer: for (const day of Object.keys(data.days).sort()) {
          for (const r of snapshot(data, operator, day, []).reviews) {
            for (const [revision, action, who] of [
              [0, "request", operator],
              [1, "approve", lead],
            ]) {
              await change(data, storage(conn), who, {
                review: r.key,
                revision,
                action,
                day,
                threshold: 70,
                source: data.source,
                note: "Load test fixture. No dispatch.",
                idempotencyKey: crypto.randomUUID(),
              });
              if (++n === eventCount) break outer;
            }
          }
        }
        assert.equal(n, eventCount);
      } finally {
        conn.db.close();
      }
    }
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = server.address().port;
    server.close();
    await once(server, "close");
    const child = spawn(process.execPath, ["src/server.mjs"], {
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        MODE: "secure",
        HOST: "127.0.0.1",
        PORT: String(port),
        IDENTITIES: manifest,
        DB_FILE: file,
        MODEL_URL: "",
        FEED_KEYS: "",
      },
    });
    const exited = once(child, "exit");
    try {
      assert.ok(
        await Promise.race([
          once(child.stdout, "data").then(() => true),
          exited.then(() => false),
        ]),
      );
      async function read(i) {
        const route = routes[i % routes.length];
        const start = performance.now();
        const r = await fetch("http://127.0.0.1:" + port + "/api/" + route, {
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          signal: AbortSignal.timeout(20000),
          ...(route === "ask"
            ? {
                method: "POST",
                body: JSON.stringify({
                  question: "How much energy did Plant B generate on June 6?",
                  site: "all",
                  day: "2020-06-07",
                  threshold: 70,
                }),
              }
            : {}),
        });
        assert.equal(r.status, 200);
        const v = await r.json();
        if (route === "ask") assert.equal(v.facts[0].value, 128782.96);
        if (route.startsWith("view")) assert.equal(v.reviews.length, 2);
        if (route.startsWith("monitor"))
          assert.equal(v.frames[50].plant.state, "all-zero");
        if (route.startsWith("graph"))
          assert.ok(v.objects.length && v.links.length);
        return performance.now() - start;
      }
      for (let i = 0; i < result.warmup; i++) await read(i);
      const times = [],
        began = performance.now();
      let i = 0;
      await Promise.all(
        Array.from({ length: result.concurrency }, async () => {
          while (i < result.requestCount) times.push(await read(i++));
        }),
      );
      const seconds = (performance.now() - began) / 1000;
      times.sort((a, b) => a - b);
      const p = (q) => +times[Math.ceil(times.length * q) - 1].toFixed(2);
      result.stages.push({
        eventCount,
        verified: times.length,
        p50Ms: p(0.5),
        p95Ms: p(0.95),
        p99Ms: p(0.99),
        requestsPerSec: +(times.length / seconds).toFixed(2),
      });
    } finally {
      child.kill();
      await exited;
    }
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  rmSync(home, { recursive: true, force: true });
}
