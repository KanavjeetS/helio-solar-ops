// Run end-to-end through the production request handler, no mock planner.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
const root = resolve(process.env.HELIO_TARGET || ".");
const { handle } = await import(pathToFileURL(resolve(root, "src/api.mjs")));
const read = (p) => JSON.parse(readFileSync(p));
const oracle = read("tests/oracle.json"),
  prompts = read("tests/operator-cases.json");
const env = {
  data: read(resolve(root, "data/replay.json")),
  timeline: read(resolve(root, "data/monitor.json")),
  sandbox: true,
  store: { rows: () => [] },
  model: process.env.MODEL_URL
    ? {
        url: process.env.MODEL_URL,
        model: process.env.MODEL_NAME,
        api: process.env.MODEL_API,
        key: process.env.MODEL_KEY,
      }
    : null,
};
if (oracle.source !== env.data.source)
  throw Error("Benchmark snapshot mismatch");
const rows = [];
async function invoke(question, role = "operator") {
  const began = performance.now();
  const res = await handle(
    new Request("https://example.invalid/api/ask", {
      method: "POST",
      headers: { "x-demo-role": role, "content-type": "application/json" },
      body: JSON.stringify({
        site: "all",
        day: oracle.selected,
        threshold: 70,
        asset: role === "viewer" ? "A-01" : "B-02",
        question,
      }),
    }),
    env,
  );
  return {
    ...(await res.json()),
    http: res.status,
    elapsed: performance.now() - began,
  };
}
function record(group, question, r, tests) {
  const failures = Object.entries({ http: r.http === 200, ...tests })
    .filter(([, ok]) => !ok)
    .map(([k]) => k);
  rows.push({
    group,
    question,
    mode: r.mode,
    elapsed: r.elapsed,
    failures,
    ...(failures.length ? { answer: r.answer } : {}),
  });
}
function exactSet(a, b) {
  return (
    a?.length === b.length &&
    new Set(a).size === a.length &&
    b.every((x) => a.includes(x))
  );
}
for (const c of oracle.cases) {
  const r = await invoke(c.question),
    text = r.answer || "";
  const unit = c.kind === "kW" ? "kW" : "kWh",
    daily = !c.time;
  const match = text
    .replaceAll(",", "")
    .match(new RegExp("(\\d+(?:\\.\\d+)?) " + unit + "(?![a-z/])", "i"));
  const refs = c.time
    ? [`interval/${c.site}/${c.days[0]}/${c.time}`]
    : c.days.flatMap((d) =>
        (c.asset
          ? [c.asset]
          : Array.from(
              { length: 22 },
              (_, i) => c.site + "-" + String(i + 1).padStart(2, "0"),
            )
        ).map((id) => `generation/${id}/${d}`),
      );
  record(c.kind, c.question, r, {
    route: r.tool === (daily ? "compare" : "monitor"),
    entity: text.includes(c.asset || "Plant " + c.site),
    period:
      r.day === c.days.at(-1) &&
      text.includes(c.days[0]) &&
      text.includes(c.days.at(-1)) &&
      (!c.time || text.includes(c.time + " IST")),
    magnitude:
      c.value === null
        ? !match && /unavailable/i.test(text)
        : match && Math.abs(Number(match[1]) - c.value) <= 0.010001,
    coverage: text
      .replaceAll(",", "")
      .includes(`${c.observed} of ${c.possible || 22}`),
    evidence: exactSet(r.refs, refs) && r.source === oracle.source,
  });
}
for (const [group, question, tool, phrase, role] of prompts) {
  const r = await invoke(question, role);
  record(group, question, r, {
    route: r.tool === tool,
    content: !phrase || r.answer?.toLowerCase().includes(phrase.toLowerCase()),
    evidence:
      tool === "decline" ? r.refs?.length === 0 && !r.source : !!r.refs?.length,
    noScopedFacts:
      role !== "viewer" || !/B-0|[0-9] kWh|interval\/B/.test(r.answer || ""),
  });
}
const counts = (key) =>
  Object.fromEntries(
    [...new Set(rows.flatMap(key))].map((v) => [
      v,
      rows.filter((x) => key(x).includes(v)).length,
    ]),
  );
const grouped = counts((r) => [r.group]),
  bad = rows.filter((r) => r.failures.length);
const times = rows.map((x) => x.elapsed).sort((a, b) => a - b),
  p = (q) => +times[Math.ceil(q * times.length) - 1].toFixed(3);
console.log(
  JSON.stringify(
    {
      suite: "semantic acceptance",
      source: oracle.source,
      model: env.model?.model ?? "off",
      fixtures: Object.fromEntries(
        ["oracle", "operator-cases"].map((id) => [
          id,
          createHash("sha256")
            .update(
              readFileSync("tests/" + id + ".json", "utf8").replaceAll(
                "\r\n",
                "\n",
              ),
            )
            .digest("hex"),
        ]),
      ),
      total: rows.length,
      passed: rows.length - bad.length,
      byGroup: Object.fromEntries(
        Object.entries(grouped).map(([g, n]) => [
          g,
          { passed: n - bad.filter((x) => x.group === g).length, total: n },
        ]),
      ),
      checkFailures: counts((r) => r.failures),
      modes: counts((r) => [r.mode]),
      elapsedMs: { p50: p(0.5), p95: p(0.95), max: p(1) },
      failures: bad.slice(0, 10).map(({ elapsed, ...x }) => x),
    },
    null,
    2,
  ),
);
if (bad.length) process.exitCode = 1;
