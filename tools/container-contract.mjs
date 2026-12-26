// A self-contained HTTP contract invoked inside a network-isolated container;
// it can also run against the ordinary local Node service during unit smoke.
export async function exercise({ origin, tokens, key, previous }) {
  const assert = (await import("node:assert/strict")).default;
  const { createHmac, randomUUID } = await import("node:crypto");
  const api = (path, role, body, extra = {}) =>
    fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(role ? { authorization: "Bearer " + tokens[role] } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      ...(body !== undefined
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    });
  for (let tries = 0; ; tries++) {
    try {
      assert.equal((await api("/readyz")).status, 200);
      break;
    } catch {
      if (tries === 29) throw Error("Service did not become ready");
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  assert.equal((await api("/healthz")).status, 200);
  assert.equal((await api("/api/view")).status, 401);
  assert.equal((await api("/data/replay.json")).status, 404);
  assert.equal((await api("/", "operator")).status, 200);
  const res = await api("/api/view?site=B&day=2020-06-07", "operator");
  assert.equal(res.status, 200);
  const view = await res.json();
  assert.equal(view.user.role, "operator");
  assert.ok(view.reviews.length);
  const ask = await api("/api/ask", "operator", {
    question: "Why did B-02 drop?",
    day: view.day,
    site: "B",
    threshold: 70,
    asset: "B-02",
  });
  assert.equal(ask.status, 200);
  const answer = await ask.json();
  assert.equal(answer.tool, "explain");
  assert.ok(answer.refs.length);
  const action = previous?.action ?? {
    day: view.day,
    source: view.source,
    threshold: 70,
    revision: 0,
    review: view.reviews[0].key,
    action: "request",
    note: "Disposable container smoke.",
    idempotencyKey: randomUUID(),
  };
  assert.equal((await api("/api/decide", "viewer", action)).status, 403);
  const write = await api("/api/decide", "operator", action);
  assert.equal(write.status, 200);
  const receipt = await write.json();
  if (previous) assert.deepEqual(receipt, previous.receipt);
  const retried = await api("/api/decide", "operator", action);
  assert.equal(retried.status, 200);
  assert.deepEqual(await retried.json(), receipt);
  const ledger = await (await api("/api/ledger?site=B", "operator")).json();
  assert.equal(ledger.rows.length, 1);
  assert.equal(ledger.rows[0].note, action.note);
  assert.equal((await api("/api/ledger?site=B", "viewer")).status, 403);
  assert.equal(
    (await (await api("/api/ledger", "viewer")).json()).rows.length,
    0,
  );
  const raw =
    previous?.raw ??
    JSON.stringify({
      plantId: "4136001",
      at: Math.floor(Date.now() / 900000) * 900000,
      ac: { "B-02": 400 },
      sun: 0.8,
    });
  const feed = () => {
    const sent = String(Date.now());
    const signature = createHmac("sha256", Buffer.from(key, "hex"))
      .update(
        ["helio-v1", "POST", "/ingest/v1/interval", "B", sent, raw].join("\n"),
      )
      .digest("hex");
    return api("/ingest/v1/interval", undefined, raw, {
      "x-helio-plant": "B",
      "x-helio-sent": sent,
      "x-helio-signature": signature,
    });
  };
  const first = await feed();
  assert.equal(first.status, previous ? 200 : 201);
  assert.equal((await first.json()).duplicate, !!previous);
  const duplicate = await feed();
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  return { action, receipt, raw };
}
