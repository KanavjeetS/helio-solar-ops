// Acceptance test against the real Node listener, credential manifest, HTTP routes
// and SQLite file. Every run uses a disposable directory and random identities.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test(
  "a signed reading and a three-person review survive a process restart",
  { timeout: 45000 },
  async (t) => {
    const tmp = mkdtempSync(join(tmpdir(), "helio-accept-"));
    const secret = join(tmp, "keys");
    const python = process.env.PYTHON || "python";
    let child;
    async function stop() {
      if (child && child.exitCode === null && child.signalCode === null) {
        const done = once(child, "exit");
        child.kill();
        await done;
      }
      child = null;
    }
    t.after(async () => {
      await stop();
      rmSync(tmp, { recursive: true, force: true });
    });
    execFileSync(python, ["tools/issue.py", secret]);
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    const env = {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      MODE: "secure",
      FEED_KEYS: join(secret, "simulation.json"),
      IDENTITIES: join(secret, "principals.json"),
      DB_FILE: join(tmp, "ops.sqlite"),
      COLLECTOR_URL: origin,
      MODEL_URL: "",
    };
    async function start() {
      child = spawn(process.execPath, ["src/server.mjs"], {
        env,
        stdio: ["ignore", "pipe", "inherit"],
      });
      const ok = await Promise.race([
        once(child.stdout, "data").then(() => true),
        once(child, "exit").then(() => false),
      ]);
      assert.ok(ok, "missing startup message");
      assert.equal((await fetch(origin + "/readyz")).status, 200);
    }
    async function request(who, route, body, expected = 200) {
      const token = readFileSync(join(secret, who + ".token"), "utf8").trim();
      const res = await fetch(origin + "/api/" + route, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000),
      });
      const answer = await res.json();
      assert.equal(
        res.status,
        expected,
        route + " " + JSON.stringify(answer).slice(0, 160),
      );
      return answer;
    }
    await start();
    // Use a separate process for the sender. Do not block the listener.
    const sender = spawn(
      process.execPath,
      ["tools/frame.mjs", "B", "--simulate"],
      { env, stdio: ["ignore", "ignore", "inherit"] },
    );
    assert.equal((await once(sender, "exit"))[0], 0);
    const m = await request("field-b", "monitor?site=B&source=incoming");
    assert.equal(m.frames.length, 8);
    assert.equal(m.kind, "simulation");
    await request("viewer", "monitor?site=B&source=incoming", null, 403);
    const answer = await request("control", "ask", {
      day: "2020-06-07",
      site: "all",
      threshold: 70,
      question: "What happened at Plant B at 10:15?",
    });
    assert.equal(answer.tool, "monitor");
    assert.match(answer.answer, /14,145\.56 kW/);
    assert.deepEqual(answer.refs, ["interval/B/2020-06-07/10:15"]);
    const view = await request("control", "view?day=2020-06-07&site=B");
    const review = view.reviews.find((x) => x.assets.includes("B-02")).key;
    const action = (name, revision) => ({
      review,
      day: view.day,
      threshold: 70,
      source: view.source,
      action: name,
      revision,
      note: "Check common grid constraints.",
      idempotencyKey: crypto.randomUUID(),
    });
    const submit = action("request", 0);
    const receipt = await request("control", "decide", submit);
    assert.equal(receipt.status, "pending");
    await request("control", "decide", action("approve", 1), 403);
    assert.equal(
      (await request("lead", "decide", action("approve", 1))).status,
      "approved",
    );
    const close = { ...action("close", 2), outcome: "Inconclusive" };
    await request("field-a", "decide", close, 403);
    const final = await request("field-b", "decide", close);
    assert.equal(final.status, "closed");
    await stop();
    await start();
    assert.deepEqual(await request("control", "decide", submit), receipt);
    assert.deepEqual(await request("field-b", "decide", close), final);
    const history = await request("lead", "ledger");
    assert.equal(history.verified, true);
    assert.deepEqual(history.rows.map((r) => r.seq).sort(), [1, 2, 3]);
    assert.equal(history.rows.find((r) => r.seq === 3).hash, final.hash);
    assert.equal((await request("viewer", "ledger")).rows.length, 0);
    const restored = await request("field-b", "view?day=2020-06-07&site=B");
    assert.equal(
      restored.reviews.find((x) => x.key === review).outcome,
      "Inconclusive",
    );
    assert.equal(
      (await request("field-b", "monitor?site=B&source=incoming")).receipt,
      m.receipt,
    );
  },
);
