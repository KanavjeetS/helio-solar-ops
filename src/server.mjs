// @ts-check
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { checkSnapshotPair } from "./api.mjs";
import { listener } from "./http.mjs";
import { openFeed } from "./feed-storage.mjs";
import { sqlite } from "./sqlite.mjs";
import { storage } from "./ledger.mjs";
import { principal } from "./ontology.mjs";

/** @param {string} name */
const snapshotFile = (name) =>
  JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
const timeline = snapshotFile("monitor.json");
const data = snapshotFile("replay.json");
checkSnapshotPair(data, timeline);

const {
  MODE = "demo",
  HOST = "127.0.0.1",
  PORT = "8787",
  DB_FILE = "helio.sqlite",
  IDENTITIES,
  MODEL_URL,
  MODEL_TIMEOUT_MS,
  MODEL_API,
  MODEL_NAME,
  MODEL_KEY,
} = process.env;
const sandbox = MODE === "demo";
if (!["demo", "secure"].includes(MODE) || (sandbox && HOST !== "127.0.0.1"))
  throw Error("Demo must bind to 127.0.0.1");
if (!sandbox && !IDENTITIES)
  throw Error("Secure mode requires IDENTITIES (path to the principals file)");
/** @type {Record<string, { id: string, role: string, sites: string[] }>} */
const principals = sandbox
  ? {}
  : JSON.parse(readFileSync(/** @type {string} */ (IDENTITIES), "utf8"));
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
if (process.env.FEED_DB_FILE && !process.env.FEED_KEYS)
  throw Error("FEED_DB_FILE requires a configured secure collector");
if (sandbox && process.env.FEED_KEYS)
  throw Error("The collector requires secure mode");
const feed = process.env.FEED_KEYS
  ? openFeed(
      connection.db,
      DB_FILE,
      process.env.FEED_DB_FILE,
      data,
      JSON.parse(readFileSync(process.env.FEED_KEYS, "utf8")),
    ).feed
  : null;
const env = {
  data,
  timeline,
  files,
  sandbox,
  principals,
  requireSnapshotPair: true,
  store: storage(connection),
  feed,
  model: MODEL_URL
    ? {
        url: MODEL_URL,
        api: MODEL_API,
        model: MODEL_NAME,
        key: MODEL_KEY,
        timeoutMs: MODEL_TIMEOUT_MS,
      }
    : null,
};
const server = createServer(listener(env));
server.requestTimeout = 15000;
server.listen(Number(PORT), HOST, () =>
  console.log(`Helio • ${MODE} • http://${HOST}:${PORT}`),
);
