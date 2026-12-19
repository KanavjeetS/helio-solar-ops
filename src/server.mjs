import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { handle } from "./api.mjs";
import { collector } from "./collector.mjs";
import { sqlite } from "./sqlite.mjs";
import { storage } from "./ledger.mjs";
import { principal } from "./ontology.mjs";
import timeline from "../data/monitor.json" with { type: "json" };
import data from "../data/replay.json" with { type: "json" };

const {
  MODE = "demo",
  HOST = "127.0.0.1",
  PORT = "8787",
  DB_FILE = "helio.sqlite",
  IDENTITIES,
  MODEL_URL,
  MODEL_API,
  MODEL_NAME,
  MODEL_KEY,
} = process.env;
const sandbox = MODE === "demo";
if (!["demo", "secure"].includes(MODE) || (sandbox && HOST !== "127.0.0.1"))
  throw Error("Demo must bind to 127.0.0.1");
const principals = sandbox ? {} : JSON.parse(readFileSync(IDENTITIES, "utf8"));
if (!sandbox && !Object.keys(principals).length)
  throw Error("Missing identities");
for (const [hash, p] of Object.entries(principals)) {
  if (!/^[a-f0-9]{64}$/.test(hash) || !Array.isArray(p.sites))
    throw Error("Bad identity file");
  principal(p.id, p.role, p.sites);
}
const files = new Map();
for (const [route, name, type] of [
  ["/", "web/index.html", "text/html; charset=utf-8"],
  ["/style.css", "web/style.css", "text/css"],
  ["/app.js", "web/app.js", "text/javascript"],
  ["/sun.svg", "web/sun.svg", "image/svg+xml"],
  ["/horizon.webp", "web/horizon.webp", "image/webp"],
  ["/inter.woff2", "web/inter.woff2", "font/woff2"],
  ["/font-license", "web/inter-license.txt", "text/plain"],
  ["/openfoundry-license", "vendor/openfoundry/LICENSE", "text/plain"],
]) {
  files.set(route, {
    content: readFileSync(new URL("../" + name, import.meta.url)),
    type,
  });
}
const connection = sqlite(DB_FILE);
if (sandbox && process.env.FEED_KEYS)
  throw Error("The collector requires secure mode");
const feed = process.env.FEED_KEYS
  ? collector(
      connection.db,
      data,
      JSON.parse(readFileSync(process.env.FEED_KEYS, "utf8")),
    )
  : null;
const env = {
  data,
  timeline,
  files,
  sandbox,
  principals,
  store: storage(connection),
  feed,
  model: MODEL_URL
    ? { url: MODEL_URL, api: MODEL_API, model: MODEL_NAME, key: MODEL_KEY }
    : null,
};
const rate = new Map();
const server = createServer(async (req, res) => {
  try {
    const key = req.socket.remoteAddress,
      now = Date.now();
    if (rate.size > 5000)
      for (const [id, limit] of rate) if (limit.until < now) rate.delete(id);
    if (!rate.has(key) || rate.get(key).until < now)
      rate.set(key, { until: now + 60000, count: 0 });
    if (++rate.get(key).count > 240) {
      res.writeHead(429).end();
      return;
    }
    if (
      sandbox &&
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)
    ) {
      res.writeHead(403).end();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) {
        res.writeHead(413).end();
        return;
      }
    }
    const result = await handle(
      new Request("http://localhost" + req.url, {
        method: req.method,
        headers: req.headers,
        body: body || undefined,
      }),
      env,
    );
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    res.writeHead(400).end();
  }
});
server.requestTimeout = 15000;
server.listen(Number(PORT), HOST, () =>
  console.log(`Helio • ${MODE} • http://${HOST}:${PORT}`),
);
