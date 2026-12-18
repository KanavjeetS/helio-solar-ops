// Optional adapter to the separate Rust OpenFoundry project. Never sync real decision notes.
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { TYPES, LINKS, graph, principal, check } from "../src/ontology.mjs";
import { digest } from "../src/ledger.mjs";
import data from "../data/replay.json" with { type: "json" };

export function plan(day, site) {
  const { objects, links } = graph(
    data,
    principal("export", "supervisor"),
    day,
    [],
    70,
    site,
  );
  const prefix = "Helio_" + day.replaceAll("-", "") + "_" + site + "_";
  const operations = [];
  const post = (key, path, body) => operations.push({ key, path, body });
  for (const type of TYPES)
    post("type/" + type, "/types", {
      name: prefix + type,
      display_name: type,
      primary_key_property: "helio_id",
    });
  for (const [name, [source, target]] of Object.entries(LINKS))
    post("link/" + name, "/links", {
      name: prefix + name,
      source_type_id: "$type/" + source,
      target_type_id: "$type/" + target,
      cardinality: "many_to_many",
    });
  for (const o of objects)
    post(o.primaryKey, "/types/{type/" + o.objectType + "}/objects", {
      properties: {
        helio_id: o.primaryKey,
        ...o.properties,
        markings: o.markings,
      },
    });
  for (const [i, e] of links.entries())
    post("edge/" + i, "/links/{link/" + e.type + "}/instances", {
      source_object_id: "$" + e.from,
      target_object_id: "$" + e.to,
      properties: { source: data.source },
    });
  return operations;
}

export async function execute(ops, env, file, send = fetch) {
  const url = new URL(env.OPENFOUNDRY_URL);
  check(
    url.protocol === "https:" || url.origin.startsWith("http://127.0.0.1:"),
    400,
    "HTTPS or loopback required",
  );
  check(
    url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      env.OPENFOUNDRY_TOKEN,
    400,
    "Invalid configuration",
  );
  const version = await digest(url.origin + JSON.stringify(ops));
  const receipt = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { version, ids: {} };
  check(
    receipt.version === version && !receipt.inflight,
    409,
    "Reconcile unfinished request or use a fresh workspace and receipt.",
  );
  const save = () =>
    writeFileSync(file, JSON.stringify(receipt, null, 2), { mode: 0o600 });
  const lookup = (key) => {
    check(Object.hasOwn(receipt.ids, key), 400, "Missing remote dependency");
    return receipt.ids[key];
  };
  for (const { key, path, body } of ops) {
    if (Object.hasOwn(receipt.ids, key)) continue;
    const target =
      url.origin +
      "/api/v1/ontology" +
      path.replace(/\{([^}]+)\}/g, (_, ref) => lookup(ref));
    const payload = JSON.stringify(body, (_, v) =>
      typeof v === "string" && v.startsWith("$") ? lookup(v.slice(1)) : v,
    );
    receipt.inflight = key;
    save();
    const response = await send(target, {
      method: "POST",
      headers: {
        authorization: "Bearer " + env.OPENFOUNDRY_TOKEN,
        "content-type": "application/json",
      },
      body: payload,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    check(
      response.ok,
      502,
      "Remote create failed. Reconcile the receipt before retry.",
    );
    const { id } = await response.json();
    check(
      typeof id === "string" && /^[a-fA-F0-9-]{36}$/.test(id),
      502,
      "Missing remote UUID",
    );
    receipt.ids[key] = id;
    delete receipt.inflight;
    save();
  }
  return Object.keys(receipt.ids).length;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const ops = plan(
    process.env.EXPORT_DAY ?? "2020-06-07",
    process.env.EXPORT_SITE ?? "B",
  );
  if (process.argv.includes("--apply"))
    console.log(
      await execute(ops, process.env, "openfoundry.receipt.json"),
      "operations acknowledged",
    );
  else console.log(JSON.stringify(ops, null, 2));
}
