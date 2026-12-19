// Run with esbuild 0.25.10 installed and supply an output path for an ESM worker.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
const assets = [
  ["/", "web/index.html", "text/html; charset=utf-8"],
  ["/style.css", "web/style.css", "text/css"],
  ["/app.js", "web/app.js", "text/javascript"],
  ["/sun.svg", "web/sun.svg", "image/svg+xml"],
  ["/horizon.webp", "web/horizon.webp", "image/webp"],
  ["/inter.woff2", "web/inter.woff2", "font/woff2"],
  ["/font-license", "web/inter-license.txt", "text/plain"],
  ["/openfoundry-license", "vendor/openfoundry/LICENSE", "text/plain"],
].map(([path, file, type]) => [
  path,
  {
    type,
    content: readFileSync(
      file,
      ["image/webp", "font/woff2"].includes(type) ? "base64" : "utf8",
    ),
  },
]);
await build({
  entryPoints: ["src/worker.mjs"],
  format: "esm",
  outfile: process.argv[2],
  bundle: true,
  target: "es2022",
  platform: "browser",
  banner: {
    js: "// OpenFoundry components licensed under Apache-2.0. See /openfoundry-license.",
  },
  plugins: [
    {
      name: "assets",
      setup(b) {
        b.onResolve({ filter: /^helio:assets$/ }, (args) => ({
          path: args.path,
          namespace: "helio",
        }));
        b.onLoad({ filter: /.*/, namespace: "helio" }, () => ({
          contents: `export const files=new Map(${JSON.stringify(assets)});for(const path of ['/inter.woff2','/horizon.webp']){const f=files.get(path);f.content=Uint8Array.from(atob(f.content),c=>c.charCodeAt(0))}`,
        }));
      },
    },
  ],
});
