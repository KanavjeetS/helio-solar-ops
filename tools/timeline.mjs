import { calibrate } from "../src/site-checks.mjs";
import { assess, framePolicy } from "../src/monitor.mjs";
import { readFileSync } from "node:fs";

const { source, plants, days } = JSON.parse(readFileSync(0, "utf8"));
for (const record of Object.values(days))
  for (const site of Object.keys(record)) {
    record[site] = record[site].map(([ac, sun]) =>
      assess(plants[site].devices, ac, sun),
    );
  }
const dates = Object.keys(days).sort(),
  calibration = { validFrom: dates[7] };
for (const [site, p] of Object.entries(plants))
  calibration[site] = calibrate(
    dates.slice(0, 7).flatMap((d) => days[d][site]),
    Object.keys(p.devices).length,
  );
process.stdout.write(
  JSON.stringify({ source, policy: framePolicy, calibration, days }),
);
