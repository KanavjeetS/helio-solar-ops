import { assess, framePolicy } from "../src/monitor.mjs";
import { readFileSync } from "node:fs";

const { source, plants, days } = JSON.parse(readFileSync(0, "utf8"));
for (const record of Object.values(days))
  for (const site of Object.keys(record)) {
    record[site] = record[site].map(([ac, sun]) =>
      assess(plants[site].devices, ac, sun),
    );
  }
process.stdout.write(JSON.stringify({ source, policy: framePolicy, days }));
