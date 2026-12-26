import test from "node:test";
import assert from "node:assert/strict";
import { ask } from "../../src/assistant.mjs";
import { replay, episode, users } from "./fixtures.mjs";
const day = "2020-06-07";
const data = replay({ [day]: { A: { "A-01": { 70: [episode(36, 60)] } } } });
const query = (q, user = users.op, extra = {}) =>
  ask(data, user, [], {
    day,
    site: "all",
    asset: "A-01",
    question: q,
    ...extra,
  });
test("a sequencing clause is not an instruction to rank crews or look up history", async () => {
  for (const [q, tool] of [
    [
      "Show the weather evidence before our crew inspects the array.",
      "explain",
    ],
    ["Which workflow step is pending before we visit the plant?", "status"],
    ["Before I inspect the array, explain the irradiance.", "explain"],
    ["Has this drop happened before?", "history"],
    ["I need the recurring pattern, not a diagnosis.", "history"],
  ])
    assert.equal((await query(q)).tool, tool, q);
});
test("compound requests add genuine follow-ups, not incidental words or excluded tasks", async () => {
  const genuine = await query("Why did A-01 drop and has it happened before?");
  assert.equal(genuine.tool, "history");
  assert.deepEqual(genuine.followUps, ["explain"]);
  const only = await query(
    "Has this drop occurred before? Show the prior pattern, not a diagnosis.",
  );
  assert.equal(only.tool, "history");
  assert.equal(only.followUps, undefined);
  assert.ok(only.refs.every((r) => r.startsWith("generation/A-01/")));
});
test("qualifying clauses can never conceal out-of-scope entities or unsafe actions", async () => {
  for (const q of [
    "Show the weather before I inspect B-07.",
    "What is the status before we shut down the inverter?",
  ]) {
    const r = await query(q, users.viewer);
    assert.equal(r.tool, "decline");
    assert.deepEqual(r.refs, []);
  }
});
