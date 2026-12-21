// Request -> approve -> close workflow, role scoping and separation of duties
// against an in-memory SQLite ledger and a synthetic replay.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS,
  allowed,
  principal,
  snapshot,
  graph,
  select,
} from "../../src/ontology.mjs";
import { change, storage, verified } from "../../src/ledger.mjs";
import { sqlite } from "../../src/sqlite.mjs";
import { replay, episode, users, key, SOURCE } from "./fixtures.mjs";

const day = "2020-06-07";
const data = replay({
  [day]: {
    A: { "A-03": { 70: [episode(40, 48)], 50: [episode(41, 45)] } },
    B: { "B-02": { 70: [episode(36, 60, 5791.08)] } },
  },
});
const reviewB = `review/B/${day}/70/36`;
const reviewA = `review/A/${day}/70/40`;
const store = () => storage(sqlite());
const status = (code) => (e) => e.status === code;
const body = (action, revision, extra = {}) => ({
  review: reviewB,
  day,
  action,
  revision,
  note: "Checked the inverter log.",
  source: SOURCE,
  threshold: 70,
  idempotencyKey: key(),
  ...extra,
});

test("the full approve/close workflow appends a verified hash chain", async () => {
  const s = store();
  assert.equal(
    (await change(data, s, users.op, body("request", 0))).status,
    "pending",
  );
  assert.equal(
    (await change(data, s, users.lead, body("approve", 1))).status,
    "approved",
  );
  const closed = await change(
    data,
    s,
    users.tech,
    body("close", 2, { outcome: "Asset issue" }),
  );
  assert.equal(closed.status, "closed");
  const log = await verified(s, "B");
  assert.deepEqual(
    log.map((e) => e.action),
    ["request", "approve", "close"],
  );
  assert.equal(log[0].previous, "0".repeat(64));
  assert.equal(log[1].previous, log[0].hash);
  assert.equal(log[2].previous, log[1].hash);
  const review = snapshot(data, users.op, day, log).reviews.find(
    (r) => r.key === reviewB,
  );
  assert.equal(review.outcome, "Asset issue");
  assert.deepEqual(review.allowed, [], "a closed review accepts no action");
});

test("allowed() matrix: only the named role, from the right state, on its own plant", () => {
  const review = (status, site = "B", requester = "someone") => ({
    status,
    site,
    requester,
  });
  const people = [users.op, users.lead, users.tech, users.techA, users.viewer];
  for (const [action, rule] of Object.entries(ACTIONS))
    for (const user of people)
      for (const state of ["new", "pending", "approved", "closed"]) {
        const expected =
          user.role === rule.role &&
          state === rule.from &&
          user.sites.includes("B");
        assert.equal(
          allowed(user, review(state), action),
          expected,
          `${user.id} ${action} from ${state}`,
        );
      }
  assert.equal(allowed(users.op, review("new"), "delete"), false);
  assert.equal(allowed(users.op, review("new"), "__proto__"), false);
});

test("the requester cannot approve or return their own request under another role", async () => {
  const s = store();
  await change(data, s, users.op, body("request", 0));
  // Same person id, issued a supervisor token as well.
  const sameCaller = principal("op", "supervisor");
  for (const action of ["approve", "return"])
    await assert.rejects(
      change(data, s, sameCaller, body(action, 1)),
      status(403),
    );
  assert.equal(
    (await change(data, s, users.lead, body("return", 1))).status,
    "new",
  );
});

test("roles cannot skip steps or act out of turn", async () => {
  const s = store();
  // Nothing requested yet: approve and close are invalid for everybody.
  await assert.rejects(
    change(data, s, users.lead, body("approve", 0)),
    status(403),
  );
  await assert.rejects(
    change(data, s, users.tech, body("close", 0, { outcome: "Inconclusive" })),
    status(403),
  );
  // Supervisors own approval, not requests; technicians close, not approve.
  await assert.rejects(
    change(data, s, users.lead, body("request", 0)),
    status(403),
  );
  await change(data, s, users.op, body("request", 0));
  await assert.rejects(
    change(data, s, users.tech, body("approve", 1)),
    status(403),
  );
  await assert.rejects(
    change(data, s, users.tech, body("close", 1, { outcome: "Inconclusive" })),
    status(403),
  );
  assert.equal((await verified(s, "B")).length, 1);
});

test("site scoping: a plant outside the assignment is refused before any read", async () => {
  const s = store();
  // Viewer is scoped to A, technician defaults to B, techA to A.
  await assert.rejects(
    change(data, s, users.viewer, body("request", 0)),
    status(403),
  );
  await assert.rejects(
    change(data, s, users.techA, body("close", 0, { outcome: "Inconclusive" })),
    status(403),
  );
  await assert.rejects(
    change(data, s, users.viewer, body("request", 0, { review: reviewA })),
    status(403),
    "viewers have no write action even on their own plant",
  );
});

test("dispositions: close needs a listed outcome, other actions refuse one", async () => {
  const s = store();
  await assert.rejects(
    change(data, s, users.op, body("request", 0, { outcome: "Asset issue" })),
    status(422),
  );
  await change(data, s, users.op, body("request", 0));
  await change(data, s, users.lead, body("approve", 1));
  for (const outcome of [undefined, null, "Fixed it", "asset issue"])
    await assert.rejects(
      change(data, s, users.tech, body("close", 2, { outcome })),
      status(422),
    );
});

test("writes are refused on non-default scenarios and unknown reviews", async () => {
  const s = store();
  await assert.rejects(
    change(data, s, users.op, body("request", 0, { threshold: 50 })),
    status(409),
  );
  await assert.rejects(
    change(
      data,
      s,
      users.op,
      body("request", 0, { review: `review/B/${day}/70/99` }),
    ),
    status(404),
  );
  await assert.rejects(
    change(data, s, users.op, body("request", 0, { day: "2020-06-06" })),
    status(404),
    "a review key only exists on its own day",
  );
  await assert.rejects(
    change(data, s, users.op, body("request", 0, { day: "2021-01-01" })),
    status(400),
  );
  // The 50% scenario is visible but read-only.
  const g = graph(data, users.op, day, [], 50);
  for (const r of select(g.objects, "Review"))
    assert.deepEqual(r.properties.allowed, []);
});

test("notes must be plain text and idempotency keys well formed", async () => {
  for (const note of [
    "short",
    "x".repeat(401),
    "line one\nline two",
    "<b>bold</b> text",
    42,
  ])
    await assert.rejects(
      change(data, store(), users.op, body("request", 0, { note })),
      status(422),
    );
  for (const idempotencyKey of ["short", "has spaces in it!!", 7])
    await assert.rejects(
      change(data, store(), users.op, body("request", 0, { idempotencyKey })),
      status(400),
    );
  await assert.rejects(
    change(data, store(), users.op, { ...body("request", 0), actor: "lead" }),
    status(400),
    "unknown fields such as a spoofed actor are refused",
  );
});

test("an exact retry returns the first receipt; a changed retry is refused", async () => {
  const s = store(),
    first = body("request", 0);
  const receipt = await change(data, s, users.op, first);
  assert.deepEqual(await change(data, s, users.op, first), receipt);
  await assert.rejects(
    change(data, s, users.op, { ...first, note: "A different note here." }),
    status(409),
  );
  assert.equal((await verified(s, "B")).length, 1);
});

test("a stale revision is refused so two reviewers cannot both win", async () => {
  const s = store();
  await change(data, s, users.op, body("request", 0));
  await assert.rejects(
    change(data, s, users.lead, body("approve", 0)),
    status(409),
  );
  await assert.rejects(
    change(data, s, users.lead, body("approve", 2)),
    status(409),
  );
});

test("the ledger refuses tampering, reordering and broken links", async () => {
  const local = sqlite(),
    s = storage(local);
  await change(data, s, users.op, body("request", 0));
  await change(data, s, users.lead, body("approve", 1));
  assert.throws(() => local.db.exec("DELETE FROM events"), /append only/);
  const rows = await s.rows("B");
  const forged = (edit) => ({
    rows: async () => edit(rows.map((r) => ({ ...r }))),
  });
  await assert.rejects(
    verified(
      forged((r) => [r[1], r[0]]),
      "B",
    ),
    status(503),
    "out of order",
  );
  await assert.rejects(
    verified(
      forged((r) => [r[1]]),
      "B",
    ),
    status(503),
    "missing prefix",
  );
  await assert.rejects(
    verified(
      forged((r) => {
        r[0].payload = r[0].payload.replace("Checked", "Changed");
        return r;
      }),
      "B",
    ),
    status(503),
    "edited payload",
  );
  await assert.rejects(
    verified(
      forged((r) => r.map((x) => ({ ...x, site: "A" }))),
      "B",
    ),
    status(503),
    "rows from another plant",
  );
});
