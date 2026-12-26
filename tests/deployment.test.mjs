import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handle } from "../src/api.mjs";
import { principal, snapshot, cluster, sharedHours } from "../src/ontology.mjs";
import { assess, monitor, project, intervalMs } from "../src/monitor.mjs";
import { period } from "../src/time.mjs";
import { calibrate, persistence } from "../src/site-checks.mjs";
import { storage, change, history } from "../src/ledger.mjs";
import { sqlite } from "../src/sqlite.mjs";
import data from "../data/replay.json" with { type: "json" };
import timeline from "../data/monitor.json" with { type: "json" };

const op = principal("control", "operator"),
  lead = principal("super", "supervisor");
const day = "2020-06-07",
  devices = data.plants.B.devices;
const readings = (n, kw = 500) =>
  Object.fromEntries(Object.keys(devices).map((id, i) => [id, i < n ? 0 : kw]));
const series = (ac, sun = 0.6) =>
  Array.from({ length: 5 }, (_, i) => ({
    at: Date.parse(day + "T08:00:00+05:30") + i * intervalMs,
    values: assess(devices, ac, sun),
  }));
const run = (path, ...args) =>
  spawnSync(process.execPath, ["tools/" + path + ".mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, HELIO_TARGET: "", MODEL_URL: "" },
  });
const fixture = (name) => JSON.parse(readFileSync("docs/" + name + ".json"));
test("production handler passes the raw-source and operator acceptance contract with model disabled", () => {
  const out = run("acceptance");
  assert.equal(out.status, 0, out.stderr + out.stdout.slice(-1500));
  const { total, passed, fixtures } = JSON.parse(out.stdout);
  assert.equal(total, 348);
  assert.equal(passed, total);
  assert.deepEqual(fixtures, fixture("baseline").fixtures);
});
test("snapshot reports and sampling packet reproduce deterministically", () => {
  for (const [tool, name, ...args] of [
    ["report", "replay-report"],
    ["field-study", "field-study"],
    ["field-study", "review-packet", "--packet"],
    ["stress", "stress"],
  ]) {
    const out = run(tool, ...args);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), fixture(name));
  }
});
test("an adjudication packet requires all unique records and unknowns suppress field scores", () => {
  const dir = mkdtempSync(join(tmpdir(), "helio-review-")),
    file = join(dir, "review.json");
  try {
    const rows = fixture("review-packet").map((r) => ({
      ...r,
      label: "confirmed",
      evidenceId: "TEST-ONLY",
    }));
    const verify = () => {
      writeFileSync(file, JSON.stringify(rows));
      return run("field-study", file);
    };
    const all = JSON.parse(verify().stdout);
    assert.equal(all.fieldPrecision, null);
    assert.equal(all.fieldRecall, null);
    assert.equal(all.provenance.independentlyAuthenticated, false);
    assert.equal(all.provenance.distinctEvidenceIds, 1);
    assert.equal(all.unverifiedLabelEstimate.precision, 1);
    assert.ok(Math.abs(all.unverifiedLabelEstimate.recall - 166 / 1632) < 1e-9);
    rows[0].label = "unknown";
    const incomplete = JSON.parse(verify().stdout);
    assert.equal(incomplete.fieldPrecision, null);
    assert.equal(incomplete.unverifiedLabelEstimate, undefined);
    rows[0] = rows[1];
    assert.notEqual(verify().status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("all three thresholds have a shared hour for every new review, with no double assignment", () => {
  for (const d of Object.keys(data.days))
    for (const t of [50, 70, 85]) {
      const v = snapshot(data, op, d, [], t);
      for (const r of v.reviews) {
        const group = v.signals.filter((s) => s.review === r.key);
        assert.ok(r.common.end - r.common.start >= 4);
        assert.ok(
          group.every(
            (s) => s.start <= r.common.start && s.end >= r.common.end,
          ),
        );
        assert.equal(group.length, new Set(group.map((g) => g.asset)).size);
      }
      for (const c of cluster(v.signals)) {
        const keys = (group) =>
          sharedHours(group).map((a) => a.map((s) => s.key));
        assert.deepEqual(keys(c), keys([...c].reverse()));
      }
    }
});
test("legacy split keys cannot submit a stale decision or inherit an old approval", async () => {
  for (const d of Object.keys(data.days)) {
    const v = snapshot(data, op, d, []),
      child = v.reviews.find((x) => x.key.includes("/shared/"));
    if (!child) continue;
    const parent = child.key.split("/shared/")[0],
      store = storage(sqlite());
    const request = {
      day: d,
      review: parent,
      threshold: 70,
      action: "request",
      revision: 0,
      note: "Old client test",
      source: data.source,
      idempotencyKey: crypto.randomUUID(),
    };
    await assert.rejects(
      change(data, store, op, request),
      (e) => e.status === 404,
    );
    const event = {
      review: parent,
      site: child.site,
      seq: 1,
      action: "request",
      actor: "control",
      status: "pending",
    };
    const kept = snapshot(data, lead, d, [event]),
      legacy = kept.reviews.find((r) => r.key === parent);
    assert.equal(legacy.grouping, "legacy-chain");
    assert.equal(legacy.common, null);
    assert.equal(legacy.status, "pending");
    assert.ok(!kept.reviews.some((r) => r.key.startsWith(parent + "/shared/")));
    assert.ok(kept.decisions.some((e) => e.review === parent));
    await change(data, store, op, { ...request, review: child.key });
    const log = await history(store, op);
    assert.deepEqual(log[0].common, child.common);
    assert.equal(
      snapshot(data, lead, d, log).reviews.find((r) => r.key === child.key)
        .status,
      "pending",
    );
    return;
  }
  assert.fail("missing split example");
});
test("13 through 22 zero devices cannot disappear from the plant-level check", () => {
  for (let count = 13; count <= 22; count++) {
    const [first, second] = project("B", series(readings(count)));
    assert.equal(first.eligible, 0);
    assert.equal(first.plant.attention, count === 22);
    assert.equal(second.plant.attention, true);
  }
});
test("coverage, daylight and legacy feed frames fail closed", () => {
  const ac = readings(22);
  delete ac["B-22"];
  delete ac["B-18"];
  delete ac["B-11"];
  const f = project("B", series(ac)).at(-1);
  assert.equal(f.plant.state, "incomplete");
  assert.equal(f.plant.attention, false);
  assert.deepEqual(f.missing, ["B-11", "B-18", "B-22"]);
  for (const sun of [0, 0.2, null])
    assert.equal(
      project("B", series(readings(22), sun)).at(-1).plant.attention,
      false,
    );
  const legacy = series(readings(22)).map((p) => ({
    ...p,
    values: p.values.slice(0, 5),
  }));
  assert.equal(project("B", legacy).at(-1).plant.state, "unknown");
});
test("replay calibration never uses later samples and never crosses into an incoming stream", async () => {
  const env = {
    data,
    timeline,
    feed: {
      sites: { B: { kind: "simulation" } },
      recent: () => series(readings(0, 90)),
    },
  };
  const first = Object.keys(timeline.days).sort().slice(0, 7);
  assert.equal(
    calibrate(
      first.flatMap((d) => timeline.days[d].B),
      22,
    ),
    timeline.calibration.B,
  );
  assert.equal(
    (await monitor(env, op, "B", first.at(-1), "recorded")).calibration,
    null,
  );
  const real = await monitor(env, op, "B", day, "incoming");
  assert.equal(real.calibration, null);
  assert.equal(real.frames.at(-1).plant.state, "uncalibrated");
});
test("the daylight zero on June 2 is visible despite no eligible peers", async () => {
  const f = (
    await monitor({ data, timeline }, op, "B", "2020-06-02", "recorded")
  ).frames[50];
  assert.deepEqual(
    [f.power, f.observed, f.sun, f.plant.state, f.eligible],
    [0, 22, 1.083, "all-zero", 0],
  );
});
test("gaps break meter plateau, advisory and collective loss runs", () => {
  const points = series(readings(0, 250));
  assert.equal(
    project("B", points, 22, 800)[3].plant.state,
    "conversion-watch",
  );
  points.splice(2, 1);
  const projected = project("B", points, 22, 800);
  assert.equal(projected.at(-1).plant.attention, false);
  assert.equal(projected.at(-1).possibleFreeze, false);
  const flat = series(readings(13));
  flat.splice(1, 1);
  assert.equal(project("B", flat)[1].plant.attention, false);
  let stats;
  for (let i = 0; i < 7; i++) stats = persistence(stats, i * intervalMs, 0);
  assert.equal(stats.possibleFreeze, false);
});
test("a named date resolves before planning and stale client hints cannot alter the evidence", async () => {
  const req = new Request("https://example.invalid/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      question: "How much energy did Plant B generate on June 6?",
      site: "all",
      day,
      asset: "A-01",
      clientPlan: { tool: "history" },
    }),
  });
  let calls = 0;
  const r = await (
    await handle(req, {
      sandbox: true,
      model: {
        get url() {
          calls++;
          throw Error();
        },
      },
      data,
      timeline,
      store: { rows: () => [] },
    })
  ).json();
  assert.equal(calls, 0);
  assert.deepEqual(r.facts[0], {
    entity: "Plant B",
    days: ["2020-06-06"],
    observed: 2112,
    possible: 2112,
    unit: "kWh",
    value: 128782.96,
  });
  assert.equal(r.refs.length, 22);
});
test("invalid or incomplete temporal contexts never silently resolve to the dashboard date", () => {
  for (const q of [
    "may 15 2021",
    "june 31",
    "05/16/2020",
    "10:60",
    "noon or 5 pm",
    "last week on may 19",
    "current at midnight",
    "2020-06-12 and 15 june",
    "afternoon",
    "09:15 edt",
  ])
    assert.ok(period(data, day, q).error, q);
});

test("a warm verification cache never trusts a changed column or a mutated event", async () => {
  const conn = sqlite(),
    db = storage(conn);
  await change(data, db, op, {
    review: snapshot(data, op, day, []).reviews[0].key,
    day,
    action: "request",
    threshold: 70,
    revision: 0,
    note: "Check with meter logs.",
    source: data.source,
    idempotencyKey: crypto.randomUUID(),
  });
  const intact = (await db.rows("B"))[0],
    record = { ...intact };
  const shared = { rows: (s) => (s === "B" ? [record] : []) };
  const initial = await history(shared, op);
  initial[0].status = "approved";
  initial[0].assets.length = 0;
  const fresh = await history(shared, op);
  assert.equal(fresh[0].status, "pending");
  assert.ok(fresh[0].assets.length);
  for (const field of ["site", "seq", "token", "payload", "hash"]) {
    record[field] += "x";
    await assert.rejects(history(shared, op), (e) => e.status === 503);
    record[field] = intact[field];
  }
  conn.db.close();
});

test("new operator phrasings do not resolve conflicting sites, foreign clocks or unsupported questions to unrelated reads", async () => {
  async function query(question, role = "operator") {
    const r = await handle(
      new Request("https://example.invalid/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-demo-role": role },
        body: JSON.stringify({
          day,
          threshold: 70,
          site: "all",
          asset: role === "viewer" ? "A-01" : "B-02",
          question,
        }),
      }),
      { sandbox: true, store: { rows: () => [] }, data, timeline },
    );
    assert.equal(r.status, 200);
    return r.json();
  }
  for (const question of [
    "Plant A and B at noon",
    "Plant B at noon Pacific time",
    "Which inverters failed at Plant B at 12:30 on June 2?",
    "How many orders were completed last week?",
    "Which inverter has the highest generation?",
    "Which plant's energy was better last month?",
  ]) {
    assert.equal((await query(question)).tool, "decline", question);
  }
  assert.equal(
    (await query("Compare plants A and B", "viewer")).tool,
    "decline",
  );
  assert.equal(
    (await query("How many kWh did Plant B produce on June 6?")).facts[0].value,
    128782.96,
  );
  assert.match(
    (await query("What does the energy gap mean?")).answer,
    /minus observed energy/,
  );
  assert.match(
    (await query("Plant B power at 1 in the afternoon")).answer,
    /13:00 IST/,
  );
});
