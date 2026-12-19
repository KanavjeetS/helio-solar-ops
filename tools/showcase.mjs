// Vercel ships only this directory. No functions, feeds, cookies or shared database.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import {
  readFileSync as read,
  writeFileSync as write,
  copyFileSync as copy,
  mkdirSync,
  rmSync,
} from "node:fs";
import assert from "node:assert/strict";
import { metrics } from "./metrics.mjs";
const summary = read("web/metrics.json", "utf8").replace(/\r\n/g, "\n");
assert.equal(
  createHash("sha256").update(summary).digest("hex"),
  "48bca9c2f34bc3cf119325616cb50ac321853a14ac2fa5a49b62c7c389aeedec",
  "Unexpected public summary. Review changes before publishing.",
);
if (process.argv.includes("--check")) {
  assert.ok(
    metrics() === summary,
    "Public display metrics differ from the pinned local projections",
  );
}
const folder = "dist";
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder);
for (const file of [
  "sun.svg",
  "horizon.webp",
  "style.css",
  "inter.woff2",
  "preview.jpg",
]) {
  copy("web/" + file, folder + "/" + file);
}
copy("vendor/openfoundry/LICENSE", folder + "/openfoundry-license.txt");
copy("web/inter-license.txt", folder + "/font-license.txt");
copy("vendor/openfoundry/NOTICE.md", folder + "/notice.txt");
const host =
  process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
if (host && !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i.test(host))
  throw Error("Invalid production domain");
const base = host ? "https://" + host : "";
const meta = `<meta name="helio-mode" content="public" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="Helio · Solar fleet operations" />
    <meta property="og:description" content="Trace a power drop across 44 inverters, inspect the evidence and review a simulated inspection. An interactive OpenFoundry project by Kanav Jeet Singh." />
    <meta property="og:image" content="${base}/preview.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Helio solar fleet operations, with an orange sunrise over a solar array" />
    <meta name="author" content="Kanav Jeet Singh" />
    <meta name="twitter:card" content="summary_large_image" />
    ${base ? ' <meta property="og:url" content="' + base + '/" />' : ""}`;
write(
  "dist/index.html",
  read("web/index.html", "utf8").replace("<title>", meta + "\n    <title>"),
);
write(
  "dist/app.js",
  read("web/app.js", "utf8")
    .replaceAll('href="/font-license"', 'href="/font-license.txt"')
    .replaceAll(
      'href="/openfoundry-license"',
      'href="/openfoundry-license.txt"',
    ),
);
const result = await build({
  stdin: {
    contents: `import { session } from "./src/showcase.mjs";
 import snapshot from "./web/metrics.json";
 export const preview=session(snapshot);`,
    resolveDir: process.cwd(),
    loader: "js",
  },
  outfile: "dist/public.js",
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  metafile: true,
  minify: true,
  banner: {
    js: "// Helio. Includes OpenFoundry under Apache 2.0. See /openfoundry-license.txt and /notice.txt.",
  },
});
for (const key of Object.keys(result.metafile.inputs)) {
  assert.ok(
    /^(src\/[\w.-]+\.mjs|vendor\/openfoundry\/engine\.mjs|web\/metrics.json|<stdin>)$/.test(
      key,
    ),
    key,
  );
  assert.ok(!/collector|sqlite|handoff|worker|server/.test(key), key);
}
console.log("Static demo built. Public summary verified. No shared backend.");
