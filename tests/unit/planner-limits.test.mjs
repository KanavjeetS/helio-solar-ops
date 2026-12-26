import test from "node:test";
import assert from "node:assert/strict";
import { modelCall } from "../../src/assistant.mjs";

const config = { url: "http://127.0.0.1:11435/intent" };
const ok = () => Response.json({ tool: "history" });

test("planner handles a split JSON stream, rejects excess actual bytes and cancels a blocked producer", async () => {
  const valid = new TextEncoder().encode('{"tool":"history"}');
  assert.equal(
    await modelCall(
      config,
      "q",
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(valid.slice(0, 5));
              c.enqueue(valid.slice(5));
              c.close();
            },
          }),
        ),
    ),
    "history",
  );
  let canceled = 0,
    pulls = 0;
  await assert.rejects(
    modelCall(
      config,
      "q",
      async () =>
        new Response(
          new ReadableStream({
            pull(c) {
              pulls++;
              c.enqueue(new Uint8Array(8192).fill(65));
            },
            cancel() {
              canceled++;
            },
          }),
          { headers: { "content-length": "5" } },
        ),
    ),
  );
  assert.equal(canceled, 1);
  assert.ok(pulls <= 4);
  assert.equal(await modelCall(config, "q", async () => ok()), "history");
});

test("planner rejects an oversized advertised response, non-OK response and bad UTF-8 without leaving the transport active", async () => {
  for (const { status = 200, headers = {}, bytes } of [
    { headers: { "content-length": "100000000" } },
    { status: 503 },
    { bytes: new Uint8Array([0xff]) },
  ]) {
    let canceled = false;
    await assert.rejects(
      modelCall(
        config,
        "q",
        async () =>
          new Response(
            new ReadableStream({
              start(c) {
                if (bytes) c.enqueue(bytes);
              },
              cancel() {
                canceled = true;
              },
            }),
            { status, headers },
          ),
      ),
    );
    assert.equal(canceled, true);
  }
});

test("deadline covers a stalled body after headers and the expired slot is reused", async () => {
  let cancelCount = 0;
  // An in-process stream has no open network handle to keep the runtime awake.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(
      modelCall(
        { ...config, timeoutMs: 100 },
        "q",
        async () =>
          new Response(
            new ReadableStream({
              cancel() {
                cancelCount++;
              },
            }),
          ),
      ),
      { name: "TimeoutError" },
    );
  } finally {
    clearInterval(keepAlive);
  }
  assert.equal(cancelCount, 1);
  assert.equal(await modelCall(config, "q", async () => ok()), "history");
});

test("admission never queues and prior failures release capacity", async () => {
  const gates = [];
  const calls = Array.from({ length: 4 }, () =>
    modelCall(
      config,
      "q",
      async () => new Promise((resolve) => gates.push(resolve)),
    ),
  );
  let called = false;
  await assert.rejects(
    modelCall(config, "q", async () => {
      called = true;
      return ok();
    }),
  );
  assert.equal(called, false);
  assert.equal(gates.length, 4);
  gates.forEach((resolve) => resolve(ok()));
  assert.deepEqual(await Promise.all(calls), Array(4).fill("history"));
  assert.equal(await modelCall(config, "q", async () => ok()), "history");
  for (const timeoutMs of [0, "invalid", 15001]) {
    let attempted = false;
    await assert.rejects(
      modelCall({ ...config, timeoutMs }, "q", async () => {
        attempted = true;
        return ok();
      }),
    );
    assert.equal(attempted, false);
  }
});
