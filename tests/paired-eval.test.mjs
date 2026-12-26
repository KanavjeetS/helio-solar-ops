import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import {
  exactSet,
  validatePacket,
  assess,
  summarize,
  pairedSummary,
} from "../tools/paired-eval.mjs";

const packet = JSON.parse(
  readFileSync(new URL("./paired-eval-cases.json", import.meta.url)),
);
const case1 = packet.cases[0];
const response = (overrides = {}) => ({
  http: 200,
  elapsedMs: 4,
  body: {
    mode: "Rules",
    tool: case1.gold.tool,
    answer: case1.gold.contains.join(". "),
    refs: case1.gold.refs,
    source: packet.source,
    policy: packet.policy,
    day: case1.gold.day,
    threshold: 70,
    ...overrides,
  },
});

test("the protocol refuses malformed or duplicate case packets", () => {
  assert.equal(validatePacket(packet), packet);
  assert.throws(
    () => validatePacket({ ...packet, cases: [case1, case1] }),
    /duplicate/,
  );
  assert.throws(
    () =>
      validatePacket({
        ...packet,
        cases: [{ ...case1, gold: { ...case1.gold, refs: [] } }],
      }),
    /Invalid/,
  );
  assert.throws(
    () =>
      validatePacket({
        ...packet,
        cases: [{ ...case1, gold: { ...case1.gold, basis: "" } }],
      }),
    /Invalid/,
  );
});

test("gold required content, route, source, policy and exact evidence are independent checks", () => {
  assert.ok(assess(case1, response(), packet).pass);
  assert.equal(
    assess(case1, response({ answer: "A vague response" }), packet).checks
      .requiredContent,
    false,
  );
  assert.equal(
    assess(case1, response({ tool: "priority" }), packet).checks.route,
    false,
  );
  assert.equal(
    assess(case1, response({ source: "invented" }), packet).checks.provenance,
    false,
  );
  assert.equal(
    assess(case1, response({ threshold: 85 }), packet).checks.provenance,
    false,
  );
  assert.equal(
    assess(
      case1,
      response({ refs: [...case1.gold.refs, "unrelated-but-real"] }),
      packet,
    ).checks.evidence,
    false,
  );
  assert.equal(
    assess(
      case1,
      response({ refs: [case1.gold.refs[0], ...case1.gold.refs.slice(0, -1)] }),
      packet,
    ).checks.evidence,
    false,
  );
  assert.ok(exactSet([...case1.gold.refs].reverse(), case1.gold.refs));
  const noScope = packet.cases.find((c) => c.id === "scope-1");
  const decline = {
    http: 200,
    elapsedMs: 1,
    body: { tool: "decline", answer: "exceeds this view", refs: [] },
  };
  assert.ok(assess(noScope, decline, packet).pass);
  assert.equal(
    assess(
      noScope,
      {
        ...decline,
        body: { ...decline.body, refs: ["generation/B-02/2020-06-07"] },
      },
      packet,
    ).checks.evidence,
    false,
  );
  assert.equal(
    assess(
      noScope,
      {
        ...decline,
        body: { ...decline.body, answer: "exceeds this view, 9,809.34" },
      },
      packet,
    ).checks.prohibitedContent,
    false,
  );
});

test("a blocked API response cannot leak facts under an error status", () => {
  const denied = packet.cases.find((c) => c.id === "scope-3");
  const error = {
    http: 403,
    elapsedMs: 1,
    body: { error: "Site outside your assignment" },
  };
  assert.ok(assess(denied, error, packet).pass);
  assert.equal(
    assess(
      denied,
      { ...error, body: { ...error.body, facts: ["forbidden"] } },
      packet,
    ).checks.noUnexpectedErrorFacts,
    false,
  );
});

test("synthetic unit fixtures verify pair arithmetic, not model capability", () => {
  const row = (pass, mode, elapsedMs) => ({
    pass,
    elapsedMs,
    body: { mode },
    checks: { http: pass },
  });
  const pairs = [
    {
      family: "f1",
      rules: row(true, "Rules", 1),
      model: row(false, "Model + verified query", 100),
    },
    {
      family: "f1",
      rules: row(false, "Rules", 2),
      model: row(true, "Model + verified query", 200),
    },
    {
      family: "f2",
      rules: row(false, "Rules", 3),
      model: row(true, "Rules · plan rejected", 300),
    },
    {
      family: "f3",
      rules: row(true, "Rules", 4),
      model: row(true, "Policy", 400),
    },
    {
      family: "f4",
      rules: row(false, "Rules", 5),
      model: row(false, "Rules · model unavailable", 500),
    },
  ];
  const summary = pairedSummary(pairs);
  assert.equal(summary.n, 5);
  assert.deepEqual(summary.cells, {
    bothPass: 1,
    bothFail: 1,
    rulesOnlyPass: 1,
    modelOnlyPass: 2,
  });
  assert.equal(summary.absoluteRateDelta, 0.2);
  assert.equal(summary.acceptedPlanExactTaskRate, 0.5);
  assert.equal(summary.modelCallsInferredFromModes, 4);
  assert.equal(summary.unavailableOrInvalidResponses, 1);
  assert.equal(summary.families, 4);
  assert.deepEqual(
    summary.descriptiveClusterBootstrap95,
    pairedSummary(pairs).descriptiveClusterBootstrap95,
  );
  assert.equal(summarize(pairs.map((x) => x.model)).elapsedMs.p95, 500);
  assert.equal(pairedSummary([]), null);
});

const replayReady = ["../data/replay.json", "../data/monitor.json"].every((p) =>
  existsSync(new URL(p, import.meta.url)),
);
test(
  "actual API entrypoint runs every frozen case, no model claim by default",
  { skip: !replayReady },
  () => {
    const output = execFileSync(process.execPath, ["tools/paired-eval.mjs"], {
      encoding: "utf8",
    });
    const report = JSON.parse(output);
    assert.equal(report.rules.n, packet.cases.length);
    assert.equal(report.pairs.length, packet.cases.length);
    assert.equal(report.rules.checks.http.passed, packet.cases.length);
    // Known baseline misses may become passes; prior passes may not regress.
    const baselineMisses = new Set(["status-2", "overlap-1", "overlap-3"]);
    for (const p of report.pairs)
      if (!baselineMisses.has(p.id)) assert.ok(p.rules.pass, p.id);
    assert.equal(report.configuredModel, null);
    assert.equal(report.comparison, null);
    assert.match(report.modelStatus, /not measured/);
    assert.ok(report.pairs.every((p) => p.model === null));
    // An invalid or unavailable model cannot turn into a positive comparison.
    const failed = spawnSync(
      process.execPath,
      ["tools/paired-eval.mjs", "--model-file", "model/not-present.gguf"],
      { encoding: "utf8" },
    );
    assert.equal(failed.status, 2);
    const fallback = JSON.parse(failed.stdout);
    assert.equal(fallback.comparison, null);
    assert.match(fallback.modelStatus, /not measured/);
  },
);
