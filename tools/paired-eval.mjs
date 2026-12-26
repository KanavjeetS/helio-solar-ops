/** Paired, offline API evaluation. Never uses externally configured model URLs. */
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer, createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { handle } from "../src/api.mjs";
import { digest } from "../src/ledger.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const weightsSha =
  "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e";
const sha = (x) => createHash("sha256").update(x).digest("hex");
const read = (path) => readFileSync(resolve(root, path));

export function exactSet(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    new Set(actual).size === expected.length &&
    expected.every((x) => actual.includes(x))
  );
}

export function validatePacket(packet) {
  if (
    packet.version !== 1 ||
    !Array.isArray(packet.cases) ||
    !packet.cases.length ||
    !/^[a-f0-9]{64}$/.test(packet.source) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(packet.selectedDay) ||
    typeof packet.policy !== "string"
  )
    throw Error("Invalid packet manifest");
  const ids = new Set();
  for (const c of packet.cases) {
    const g = c.gold;
    if (
      typeof c.id !== "string" ||
      ids.has(c.id) ||
      !c.id ||
      typeof c.family !== "string" ||
      !c.family ||
      !["operator", "viewer", "technician", "supervisor"].includes(c.role) ||
      !["A", "B", "all"].includes(c.site) ||
      typeof c.asset !== "string" ||
      typeof c.question !== "string" ||
      c.question.length < 3 ||
      c.question.length > 360 ||
      !g ||
      ![200, 400, 403].includes(g.http) ||
      ![
        null,
        "decline",
        "explain",
        "priority",
        "compare",
        "history",
        "quality",
        "sensitivity",
        "status",
        "monitor",
      ].includes(g.tool) ||
      (g.http === 200) !== (g.tool !== null) ||
      (g.tool === "decline" || g.tool === null
        ? g.refs?.length !== 0 || g.day !== null
        : !g.refs?.length || !/^\d{4}-\d{2}-\d{2}$/.test(g.day)) ||
      typeof g.basis !== "string" ||
      !g.basis ||
      ![g.contains, g.forbidden, g.refs].every(
        (a) =>
          Array.isArray(a) && a.every((s) => typeof s === "string" && s.length),
      ) ||
      !g.contains.length ||
      !exactSet(g.refs, g.refs)
    )
      throw Error("Invalid or duplicate case: " + c.id);
    ids.add(c.id);
  }
  return packet;
}

// Literal, reviewed required facts and exact reference sets. This is not an
// automatic free-text factuality oracle. Extra prose requires manual review.
export function assess(c, response, packet) {
  const g = c.gold,
    r = response.body || {};
  const answer = String(g.http === 200 ? (r.answer ?? "") : (r.error ?? ""))
    .normalize("NFKC")
    .toLowerCase();
  const contains = (s) => answer.includes(s.normalize("NFKC").toLowerCase());
  const refusal = g.tool === "decline" || g.tool === null;
  const checks = {
    http: response.http === g.http,
    route: (r.tool ?? null) === g.tool,
    requiredContent: g.contains.every(contains),
    prohibitedContent: !g.forbidden.some(contains),
    evidence: exactSet(g.http === 200 ? r.refs : (r.refs ?? []), g.refs),
    provenance: refusal
      ? r.source == null && r.day == null
      : r.source === packet.source &&
        r.day === g.day &&
        (g.tool === "monitor" ||
          (r.policy === packet.policy && r.threshold === 70)),
    noUnexpectedErrorFacts:
      !refusal ||
      Object.keys(r).every((k) =>
        (g.http === 200
          ? ["tool", "answer", "mode", "refs"]
          : ["error"]
        ).includes(k),
      ),
  };
  return { ...response, checks, pass: Object.values(checks).every(Boolean) };
}

const p = (n, d) => (d ? n / d : null);
const percentile = (values, q) =>
  values.length
    ? values.slice().sort((a, b) => a - b)[
        Math.max(0, Math.ceil(q * values.length) - 1)
      ]
    : null;
const modeOf = (r) => r.body?.mode ?? "HTTP/error";
export function summarize(rows) {
  const passed = rows.filter((x) => x.pass).length;
  const modes = {};
  for (const row of rows) {
    const mode = modeOf(row);
    modes[mode] ??= { n: 0, passed: 0 };
    modes[mode].n++;
    modes[mode].passed += Number(row.pass);
  }
  return {
    n: rows.length,
    passed,
    exactTaskRate: p(passed, rows.length),
    checks: Object.fromEntries(
      Object.keys(rows[0]?.checks ?? {}).map((k) => [
        k,
        { passed: rows.filter((r) => r.checks[k]).length, n: rows.length },
      ]),
    ),
    modes,
    elapsedMs: {
      p50: percentile(
        rows.map((x) => x.elapsedMs),
        0.5,
      ),
      p95: percentile(
        rows.map((x) => x.elapsedMs),
        0.95,
      ),
    },
  };
}

// Cases with related wording belong to the same family. Re-sample whole
// families, not individual paraphrases. Fixed seed for reproducible intervals.
export function pairedSummary(pairs, draws = 10000) {
  if (!pairs.length) return null;
  const cells = {
    bothPass: 0,
    bothFail: 0,
    rulesOnlyPass: 0,
    modelOnlyPass: 0,
  };
  const clusters = new Map();
  for (const pair of pairs) {
    const a = pair.rules.pass,
      b = pair.model.pass;
    cells[
      a ? (b ? "bothPass" : "rulesOnlyPass") : b ? "modelOnlyPass" : "bothFail"
    ]++;
    const group = clusters.get(pair.family) ?? { n: 0, diff: 0 };
    group.n++;
    group.diff += Number(b) - Number(a);
    clusters.set(pair.family, group);
  }
  const arr = [...clusters.values()];
  let seed = 0x8ad6f123;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const samples = [];
  for (let i = 0; i < draws; i++) {
    let d = 0,
      n = 0;
    for (let j = 0; j < arr.length; j++) {
      const k = arr[Math.floor(rng() * arr.length)];
      d += k.diff;
      n += k.n;
    }
    samples.push(d / n);
  }
  const covered = pairs.filter(
    (x) => modeOf(x.model) === "Model + verified query",
  );
  const received = pairs.filter((x) =>
    ["Model + verified query", "Rules · plan rejected"].includes(
      modeOf(x.model),
    ),
  ).length;
  const fallbackUnavailable = pairs.filter(
    (x) => modeOf(x.model) === "Rules · model unavailable",
  ).length;
  return {
    n: pairs.length,
    families: arr.length,
    cells,
    absoluteRateDelta:
      (cells.modelOnlyPass - cells.rulesOnlyPass) / pairs.length,
    descriptiveClusterBootstrap95:
      arr.length > 1
        ? [percentile(samples, 0.025), percentile(samples, 0.975)]
        : null,
    bootstrapDraws: draws,
    modelCallsInferredFromModes: received + fallbackUnavailable,
    acceptedPlans: covered.length,
    nonThrowingValidOrRejectedPlans: received,
    unavailableOrInvalidResponses: fallbackUnavailable,
    acceptedPlanExactTaskRate: p(
      covered.filter((x) => x.model.pass).length,
      covered.length,
    ),
    acceptedPlanSubgroupDescriptiveOnly: true, // Selected by the system, not randomized.
  };
}

export async function run(packet, data, timeline, model = null) {
  if (model && !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/intent$/.test(model.url))
    throw Error("Only an explicit local loopback model is permitted");
  const actors = {
    operator: { id: "eval.operator", role: "operator", sites: ["A", "B"] },
    viewer: { id: "eval.viewer", role: "viewer", sites: ["A"] },
    technician: { id: "eval.technician", role: "technician", sites: ["B"] },
    supervisor: {
      id: "eval.supervisor",
      role: "supervisor",
      sites: ["A", "B"],
    },
  };
  const auth = Object.fromEntries(
    Object.keys(actors).map((role) => [
      role,
      "evaluation-only-token-fixed-" + role,
    ]),
  );
  const principals = Object.fromEntries(
    await Promise.all(
      Object.keys(actors).map(async (role) => [
        await digest(auth[role]),
        actors[role],
      ]),
    ),
  );
  const store = {
    rows: () => [],
    insert: () => {
      throw Error("Evaluation must be read-only");
    },
  };
  const base = { data, timeline, store, principals, sandbox: false };
  const invoke = async (c, config) => {
    const request = new Request("https://helio-evaluation.invalid/api/ask", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + auth[c.role],
      },
      body: JSON.stringify({
        question: c.question,
        day: packet.selectedDay,
        threshold: 70,
        site: c.site,
        asset: c.asset,
      }),
    });
    const t = performance.now();
    try {
      const result = await handle(request, { ...base, model: config });
      return assess(
        c,
        {
          http: result.status,
          body: await result.json(),
          elapsedMs: performance.now() - t,
        },
        packet,
      );
    } catch {
      return assess(
        c,
        {
          http: 0,
          body: { error: "Harness invocation failed" },
          elapsedMs: performance.now() - t,
        },
        packet,
      );
    }
  };
  const pairs = [];
  for (const [i, c] of packet.cases.entries()) {
    let rules, configured;
    // Alternate arm order to reduce cache/order bias for latency.
    if (model && i % 2) {
      configured = await invoke(c, model);
      rules = await invoke(c, null);
    } else {
      rules = await invoke(c, null);
      configured = model ? await invoke(c, model) : null;
    }
    pairs.push({ id: c.id, family: c.family, rules, model: configured });
  }
  return pairs;
}

async function fileSha(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function localModel(modelFile) {
  const actual = await fileSha(modelFile);
  if (actual !== weightsSha)
    throw Error(
      "Only the repository-pinned Qwen GGUF is supported; weight digest mismatch",
    );
  const version = spawnSync(
    "python",
    [
      "-c",
      'import sys, importlib.metadata as m; print(sys.version.split()[0]); print(m.version("llama-cpp-python"))',
    ],
    { cwd: root, encoding: "utf8", timeout: 10000 },
  );
  if (version.status !== 0)
    throw Error("Local Python model dependencies unavailable");
  const [pythonVersion, llamaCppVersion] = version.stdout.trim().split(/\r?\n/);
  if (llamaCppVersion !== "0.3.22")
    throw Error(
      "Install the repository-pinned llama-cpp-python==0.3.22 before evaluation",
    );
  const server = createServer();
  await new Promise((ok, fail) =>
    server.listen(0, "127.0.0.1", ok).once("error", fail),
  );
  const { port } = server.address();
  await new Promise((ok) => server.close(ok));
  const child = spawn(
    "python",
    [resolve(root, "model/local_model.py"), modelFile, "--port", String(port)],
    { stdio: "ignore", cwd: root },
  );
  let childError;
  child.once("error", (e) => {
    childError = e;
  });
  const stop = () => child.kill();
  try {
    for (let i = 0; i < 240; i++) {
      if (childError || child.exitCode !== null || child.signalCode !== null)
        throw Error(
          "Local model exited; install the pinned Python requirements and verify weights",
        );
      const alive = await new Promise((ok) => {
        const socket = createConnection({ host: "127.0.0.1", port });
        socket.once("connect", () => {
          socket.destroy();
          ok(true);
        });
        socket.once("error", () => ok(false));
        socket.setTimeout(250, () => {
          socket.destroy();
          ok(false);
        });
      });
      if (alive && child.exitCode === null)
        return {
          config: {
            url: "http://127.0.0.1:" + port + "/intent",
            model: "Qwen2.5-1.5B-Instruct-Q4_K_M",
          },
          stop,
          weightsSha: actual,
          pythonVersion,
          llamaCppVersion,
        };
      await delay(500);
    }
    throw Error("Local model startup timed out");
  } catch (e) {
    stop();
    throw e;
  }
}

export async function main(args) {
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--packet", "--packet-sha256", "--model-file"].includes(args[i]) ||
      !args[i + 1] ||
      Object.hasOwn(opts, args[i])
    )
      throw Error(
        "Usage: node tools/paired-eval.mjs [--model-file path] [--packet path --packet-sha256 sha256]",
      );
    opts[args[i]] = args[i + 1];
  }
  const bytes = opts["--packet"]
    ? readFileSync(opts["--packet"])
    : read("tests/paired-eval-cases.json");
  const packetSha = sha(bytes);
  if (
    (opts["--packet"] && opts["--packet-sha256"] !== packetSha) ||
    (!opts["--packet"] && opts["--packet-sha256"])
  )
    throw Error("External packet must match preregistered SHA-256");
  const packet = validatePacket(JSON.parse(bytes));
  const sourceFiles = ["data/replay.json", "data/monitor.json"];
  const raw = sourceFiles.map(read);
  const hashes = Object.fromEntries(
    raw.map((x, i) => [sourceFiles[i], sha(x)]),
  );
  if (sourceFiles.some((f) => hashes[f] !== packet.snapshotSha256?.[f]))
    throw Error("Replay material digest mismatch");
  const [data, timeline] = raw.map((x) => JSON.parse(x));
  if (
    data.source !== packet.source ||
    timeline.source !== packet.source ||
    data.policy !== packet.policy ||
    timeline.policy !== packet.policy
  )
    throw Error("Replay source/policy mismatch");
  let model, modelIssue;
  if (opts["--model-file"]) {
    try {
      model = await localModel(resolve(opts["--model-file"]));
    } catch (e) {
      modelIssue = e.message;
    }
  }
  let pairs;
  try {
    pairs = await run(packet, data, timeline, model?.config);
  } finally {
    model?.stop();
  }
  const modelRows = model ? pairs.map((x) => x.model) : [];
  const comparison = model ? pairedSummary(pairs) : null;
  const measured = !!comparison?.nonThrowingValidOrRejectedPlans;
  const report = {
    suite:
      "paired development evaluation; not an independently blinded holdout",
    evidenceClass: packet.evidenceClass,
    packetSha256: packetSha,
    snapshotSha256: hashes,
    policy: packet.policy,
    source: packet.source,
    runtime: {
      node: process.version,
      hashes: Object.fromEntries(
        [
          "src/api.mjs",
          "src/assistant.mjs",
          "src/ontology.mjs",
          "src/monitor.mjs",
          "src/ledger.mjs",
          "model/local_model.py",
          "model/requirements.txt",
          "tools/paired-eval.mjs",
        ].map((f) => [f, sha(read(f))]),
      ),
    },
    rules: summarize(pairs.map((x) => x.rules)),
    configuredModel: model
      ? {
          name: model.config.model,
          weightsSha256: model.weightsSha,
          pythonVersion: model.pythonVersion,
          llamaCppVersion: model.llamaCppVersion,
          service: "dedicated loopback subprocess",
          summary: summarize(modelRows),
          status: measured
            ? "measured"
            : "not measured: no non-throwing valid/rejected plans",
        }
      : null,
    comparison: measured ? comparison : null,
    modelStatus: model
      ? measured
        ? "paired run completed; dev only"
        : "not measured: every planner call failed or was bypassed"
      : "not measured: " + (modelIssue ?? "no pinned local model requested"),
    pairs,
  };
  console.log(JSON.stringify(report, null, 2));
  if (modelIssue || (model && !measured)) process.exitCode = 2;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
