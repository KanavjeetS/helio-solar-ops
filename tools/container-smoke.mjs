// Local CI only. No registry credentials, pushed image, external network,
// production state or host tokens are used. The Docker image must already exist.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exercise } from "./container-contract.mjs";

const home = mkdtempSync(join(tmpdir(), "helio-container-ci-"));
const name = "helio-ci-" + randomBytes(8).toString("hex");
const tokens = Object.fromEntries(
  ["operator", "viewer"].map((role) => [role, randomBytes(32).toString("hex")]),
);
const key = randomBytes(32).toString("hex");
const sha = (token) => createHash("sha256").update(token).digest("hex");
function docker(args, input) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    input,
    timeout: 180000,
    maxBuffer: 1024 * 1024,
    stdio: ["pipe", "pipe", "inherit"],
  });
}
try {
  // Disposable fixture credentials are readable by the image's own non-root
  // user, without passing host identities or overriding its runtime USER.
  chmodSync(home, 0o755);
  for (const [filename, contents] of [
    [
      "principals.json",
      {
        [sha(tokens.operator)]: {
          id: "ci-control",
          role: "operator",
          sites: ["A", "B"],
        },
        [sha(tokens.viewer)]: { id: "ci-viewer", role: "viewer", sites: ["A"] },
      },
    ],
    ["feeds.json", { B: { key, kind: "simulation" } }],
  ]) {
    const path = join(home, filename);
    writeFileSync(path, JSON.stringify(contents), { mode: 0o600 });
    chmodSync(path, 0o444);
  }
  docker([
    "run",
    "-d",
    "--name",
    name,
    "--network",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    "128",
    "--memory",
    "512m",
    "--cpus",
    "2",
    "--mount",
    "type=bind,src=" + home + ",dst=/run/helio,readonly",
    "--env",
    "MODE=secure",
    "--env",
    "IDENTITIES=/run/helio/principals.json",
    "--env",
    "DB_FILE=/state/ops.sqlite",
    "--env",
    "FEED_KEYS=/run/helio/feeds.json",
    "--env",
    "FEED_DB_FILE=/state/feed.sqlite",
    "helio:ci",
  ]);
  const contract = (previous) =>
    JSON.parse(
      docker(
        ["exec", "-i", name, "node", "--input-type=module", "-"],
        'const assert=(await import("node:assert/strict")).default;\n' +
          'assert.ok(process.getuid()>0,"Image must run as non-root");\n' +
          "const exercise=" +
          exercise.toString() +
          ";\nconsole.log(JSON.stringify(await exercise(" +
          JSON.stringify({
            origin: "http://127.0.0.1:8787",
            tokens,
            key,
            previous,
          }) +
          ")));",
      ),
    );
  const first = contract();
  docker(["restart", "--timeout", "5", name]);
  const next = contract(first);
  assert.deepEqual(next, first);
  console.log(
    "PASS: isolated non-root image, readiness, authorization, real SQLite signed feed and governed decision; restart retained both stores and idempotent receipts. No image published.",
  );
} catch (err) {
  try {
    console.error(docker(["logs", "--tail", "50", name]));
  } catch {
    /* absent container */
  }
  throw err;
} finally {
  try {
    docker(["rm", "-f", "-v", name]);
  } catch {
    /* absent or already removed */
  }
  rmSync(home, { recursive: true, force: true });
}
