// Send a single signed interval or a labelled simulation. Uses only Node built-ins.
import { readFileSync } from "node:fs";
import { signFrame } from "../src/collector.mjs";
import { intervalMs } from "../src/monitor.mjs";
import data from "../data/replay.json" with { type: "json" };

const [site, source] = process.argv.slice(2);
if (!Object.hasOwn(data.plants, site) || !source)
  throw Error("usage: node tools/frame.mjs B --simulate | file.json");
const settings = JSON.parse(readFileSync(process.env.FEED_KEYS, "utf8"))[site];
const endpoint = new URL(process.env.COLLECTOR_URL ?? "http://127.0.0.1:8787");
if (
  (endpoint.protocol !== "https:" &&
    !(endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1")) ||
  endpoint.username ||
  endpoint.password
)
  throw Error("Use HTTPS or IPv4 loopback.");
const packets = [];
if (source === "--simulate") {
  if (settings.kind !== "simulation")
    throw Error("Simulation packets require a simulation-only key.");
  const last = Math.floor(Date.now() / intervalMs) * intervalMs;
  for (let at = last - 7 * intervalMs; at <= last; at += intervalMs) {
    const ac = Object.fromEntries(
      Object.keys(data.plants[site].devices).map((name, i) => [
        name,
        i < 4 ? 0 : 640 + i * 3,
      ]),
    );
    packets.push({ plantId: data.plants[site].id, at, ac, sun: 0.8 });
  }
} else {
  packets.push(JSON.parse(readFileSync(source, "utf8")));
}
for (const packet of packets) {
  const body = JSON.stringify(packet);
  const response = await fetch(new URL("/ingest/v1/interval", endpoint), {
    method: "POST",
    body,
    headers: signFrame(settings.key, site, Date.now(), body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok)
    throw Error(
      "Collector HTTP " +
        response.status +
        " " +
        (await response.text()).slice(0, 180),
    );
  console.log(await response.json());
}
