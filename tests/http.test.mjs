import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import assert from "node:assert/strict";
import { signFrame } from "../src/collector.mjs";
import { digest } from "../src/ledger.mjs";
import { createServer } from "node:net";

test(
  "secure HTTP smoke with real socket, SQLite and per-user authorization",
  { timeout: 20000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "helio-smoke-")),
      file = join(dir, "principals.json");
    const feedKey = "a".repeat(64),
      feedManifest = join(dir, "feed.json");
    writeFileSync(
      feedManifest,
      JSON.stringify({ B: { key: feedKey, kind: "simulation" } }),
    );
    const keys = [crypto.randomUUID(), crypto.randomUUID()];
    writeFileSync(
      file,
      JSON.stringify({
        [await digest(keys[0])]: {
          id: "control",
          role: "operator",
          sites: ["A", "B"],
        },
        [await digest(keys[1])]: { id: "viewer", role: "viewer", sites: ["A"] },
      }),
    );
    const tmp = createServer().listen(0, "127.0.0.1");
    await once(tmp, "listening");
    const port = tmp.address().port;
    await new Promise((done) => tmp.close(done));
    const child = spawn(process.execPath, ["src/server.mjs"], {
      env: {
        ...process.env,
        MODE: "secure",
        HOST: "127.0.0.1",
        PORT: String(port),
        DB_FILE: join(dir, "smoke.sqlite"),
        IDENTITIES: file,
        MODEL_URL: "",
        FEED_KEYS: feedManifest,
        FEED_DB_FILE: join(dir, "feed.sqlite"),
      },
    });
    try {
      const ready = await Promise.race([
        once(child.stdout, "data").then(() => true),
        once(child, "exit").then(() => false),
      ]);
      assert.ok(ready);
      const api = (path, index = 0, body) =>
        fetch("http://127.0.0.1:" + port + path, {
          headers: {
            authorization: "Bearer " + keys[index],
            "content-type": "application/json",
            "x-demo-role": "supervisor",
          },
          method: body ? "POST" : "GET",
          body: body ? JSON.stringify(body) : undefined,
        });
      for (const path of [
        "/",
        "/app.js",
        "/style.css",
        "/inter.woff2",
        "/healthz",
      ])
        assert.equal((await api(path)).status, 200);
      assert.equal((await api("/data/replay.json")).status, 404);
      assert.equal((await api("/api/view", 2)).status, 401);
      const view = await (await api("/api/view")).json();
      assert.equal(view.user.role, "operator");
      const { day, source, threshold } = view;
      const at = Math.floor(Date.now() / 900000) * 900000;
      const raw = JSON.stringify({
        plantId: "4136001",
        at,
        ac: { "B-02": 400 },
        sun: 0.8,
      });
      const frame = () =>
        fetch("http://127.0.0.1:" + port + "/ingest/v1/interval", {
          method: "POST",
          headers: signFrame(feedKey, "B", Date.now(), raw),
          body: raw,
        });
      assert.equal((await frame()).status, 201);
      const duplicate = await frame();
      assert.equal(duplicate.status, 200);
      assert.equal((await duplicate.json()).duplicate, true);
      assert.equal((await api("/readyz")).status, 200);
      assert.equal((await (await api("/api/ledger")).json()).rows.length, 0);
      const question = await (
        await api("/api/ask", 0, {
          day,
          threshold,
          site: "all",
          asset: "B-02",
          question: "Why this drop?",
        })
      ).json();
      assert.equal(question.tool, "explain");
      const action = {
        day,
        source,
        threshold,
        revision: 0,
        review: view.reviews[0].key,
        note: "Verify the site logs.",
        action: "request",
        idempotencyKey: crypto.randomUUID(),
      };
      assert.equal((await api("/api/decide", 1, action)).status, 403);
      assert.equal((await api("/api/decide", 0, action)).status, 200);
      assert.equal((await (await api("/api/ledger")).json()).rows.length, 1);
      assert.equal((await (await api("/api/ledger", 1)).json()).rows.length, 0);
    } finally {
      if (child.exitCode === null) {
        child.kill();
        await once(child, "exit");
      }
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
