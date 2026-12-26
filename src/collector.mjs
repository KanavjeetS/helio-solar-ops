// @ts-check
// Local secure adapter only. No inbound samples are accepted by the hosted sandbox.
import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { check } from "./ontology.mjs";
import { assess, intervalMs } from "./monitor.mjs";

const signature = (key, site, sent, raw) =>
  createHmac("sha256", Buffer.from(key, "hex"))
    .update(
      "helio-v1\nPOST\n/ingest/v1/interval\n" + site + "\n" + sent + "\n" + raw,
    )
    .digest();
export function signFrame(key, site, sent, raw) {
  return {
    "x-helio-plant": site,
    "x-helio-sent": String(sent),
    "x-helio-signature": signature(key, site, sent, raw).toString("hex"),
    "content-type": "application/json",
  };
}

export function collector(db, data, sites) {
  check(
    sites &&
      typeof sites === "object" &&
      !Array.isArray(sites) &&
      Object.keys(sites).length,
    500,
    "Missing feed configuration",
  );
  const seen = new Set();
  for (const [site, config] of Object.entries(sites)) {
    check(
      Object.hasOwn(data.plants, site) &&
        /^[0-9a-f]{64}$/.test(config.key) &&
        !seen.has(config.key) &&
        (config.slope == null ||
          (Number.isFinite(config.slope) &&
            config.slope > 0 &&
            config.slope <= 10000)) &&
        (config.performanceCheck === undefined ||
          config.performanceCheck === false ||
          (config.performanceCheck === true && config.slope > 0)) &&
        ["simulation", "plant"].includes(config.kind),
      500,
      "Each known plant must have a unique key and explicit origin.",
    );
    seen.add(config.key);
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS intervals(site TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, received INTEGER NOT NULL, digest TEXT NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(site,kind,at)) STRICT",
  );
  const range = db.prepare(
    "SELECT at,digest,summary FROM intervals WHERE site=? AND kind=? ORDER BY at DESC LIMIT 96",
  );
  const previous = db.prepare(
    "SELECT digest FROM intervals WHERE site=? AND kind=? AND at=?",
  );
  const save = db.prepare("INSERT INTO intervals VALUES(?,?,?,?,?,?)");
  const prune = db.prepare(
    "DELETE FROM intervals WHERE site=? AND kind=? AND at<?",
  );
  function recent(site) {
    const kind = sites[site].kind;
    return range
      .all(site, kind)
      .reverse()
      .map((row) => ({
        at: row.at,
        digest: row.digest,
        values: JSON.parse(row.summary),
      }));
  }
  function receive(headers, raw, now = Date.now()) {
    const site = headers.get("x-helio-plant"),
      sent = headers.get("x-helio-sent"),
      proof = headers.get("x-helio-signature");
    check(
      Object.hasOwn(sites, site) &&
        /^\d{13}$/.test(sent) &&
        Math.abs(now - Number(sent)) <= 300000 &&
        /^[0-9a-f]{64}$/.test(proof),
      401,
      "Invalid or expired signature",
    );
    const { key, kind } = sites[site];
    check(
      timingSafeEqual(
        signature(key, site, sent, raw),
        Buffer.from(proof, "hex"),
      ),
      401,
      "Invalid or expired signature",
    );
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      check(false, 400, "Malformed JSON");
    }
    check(
      input &&
        Object.keys(input).sort().join(",") === "ac,at,plantId,sun" &&
        input.plantId === data.plants[site].id,
      422,
      "Wrong site or fields",
    );
    const { at, ac, sun } = input;
    check(
      Number.isSafeInteger(at) &&
        at % intervalMs === 0 &&
        at <= now &&
        now - at <= 86400000,
      422,
      "Provide a UTC quarter-hour in the past 24 hours",
    );
    const summary = assess(data.plants[site].devices, ac, sun);
    const digest = createHash("sha256").update(raw).digest("hex");
    db.exec("BEGIN IMMEDIATE");
    try {
      const existing = previous.get(site, kind, at);
      check(
        !existing || existing.digest === digest,
        409,
        "This interval already has a different payload",
      );
      if (!existing) {
        save.run(site, kind, at, now, digest, JSON.stringify(summary));
        prune.run(site, kind, now - 7 * 86400000);
      }
      db.exec("COMMIT");
      return { site, kind, at, digest, duplicate: Boolean(existing) };
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const probe = db.prepare("SELECT site FROM intervals LIMIT 1");
  return {
    ready: () => {
      probe.get();
    },
    receive,
    recent,
    sites: Object.fromEntries(
      Object.entries(sites).map(([s, c]) => [
        s,
        {
          kind: c.kind,
          slope: c.slope ?? null,
          performanceCheck: c.performanceCheck === true,
        },
      ]),
    ),
  };
}
