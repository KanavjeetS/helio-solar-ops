import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqlite } from "../src/sqlite.mjs";
import { change, storage } from "../src/ledger.mjs";
import { principal, snapshot } from "../src/ontology.mjs";
import { drafts, deliver } from "../src/handoff.mjs";
import data from "../data/replay.json" with { type: "json" };
const site = "B",
  day = "2020-06-07",
  key = randomBytes(32).toString("hex");
const op = principal("alex", "operator"),
  lead = principal("bob", "supervisor"),
  tech = principal("carol", "technician");
const review = snapshot(data, op, day, [], 70, site).reviews[0].key;
const transition = (conn, user, action, revision) =>
  change(data, storage(conn), user, {
    day,
    review,
    source: data.source,
    threshold: 70,
    revision,
    action,
    note: "Private escalation details",
    idempotencyKey: crypto.randomUUID(),
    ...(action === "close" ? { outcome: "Inconclusive" } : {}),
  });
test("local CMMS contract verifies the signed body, survives lost acknowledgement and restarts without double creation", async () => {
  const folder = mkdtempSync(join(tmpdir(), "helio-cmms-")),
    path = join(folder, "sample.db");
  let conn = sqlite(path),
    calls = 0;
  const received = new Map(),
    proofs = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const now = req.headers["x-helio-sent"],
      hash = req.headers["idempotency-key"];
    const expected = createHmac("sha256", Buffer.from(key, "hex"))
      .update("helio-draft-v1\n" + now + "\n" + body)
      .digest("hex");
    proofs.push(
      req.headers["x-helio-signature"] === expected &&
        hash === JSON.parse(body).approval,
    );
    received.set(hash, body);
    calls++;
    if (calls === 1) return res.destroy();
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ approval: hash, draft: "CMMS-102" }));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const config = {
      site,
      key,
      url: "http://127.0.0.1:" + server.address().port + "/drafts",
    };
    await transition(conn, op, "request", 0);
    assert.deepEqual(await drafts(conn.db, site), []);
    await transition(conn, lead, "approve", 1);
    assert.deepEqual(await drafts(conn.db, "A"), []);
    const now = Date.now();
    const attempt = async (ms) =>
      (await deliver(conn.db, config, fetch, now + ms))[0].status;
    assert.equal(await attempt(0), "retry");
    conn.db.close();
    conn = sqlite(path);
    assert.equal(await attempt(10000), "deferred");
    assert.equal(await attempt(61000), "acknowledged");
    assert.equal(await attempt(500000), "acknowledged");
    assert.equal(calls, 2);
    assert.deepEqual(proofs, [true, true]);
    assert.equal(received.size, 1);
    const [body] = received.values();
    assert.equal(JSON.parse(body).dispatch, false);
    assert.doesNotMatch(body, /Private escalation|alex|bob|token|note/);
    await transition(conn, tech, "close", 2);
    assert.deepEqual(await drafts(conn.db, site), []);
  } finally {
    server.close();
    conn.db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
test("destination, site and receipt binding are mandatory and repeated failures park the item", async () => {
  const conn = sqlite(),
    url = "https://cmms.example.invalid/drafts";
  try {
    await transition(conn, op, "request", 0);
    await transition(conn, lead, "approve", 1);
    for (const change of [
      { site: "C" },
      { key: "weak" },
      { url: "http://cmms.example.invalid" },
      { url: url + "?token=value" },
    ])
      await assert.rejects(
        deliver(conn.db, { url, key, site, ...change }, () =>
          assert.fail("network prohibited"),
        ),
      );
    let calls = 0;
    const send = async () => {
      calls++;
      return Response.json({ approval: "wrong", draft: "D" });
    };
    for (let i = 0; i < 7; i++) {
      const [out] = await deliver(
        conn.db,
        { url, key, site },
        send,
        Date.now() + i * 7200000,
      );
      assert.equal(out.status, i < 5 ? "retry" : "reconcile");
    }
    assert.equal(calls, 6);
  } finally {
    conn.db.close();
  }
});
