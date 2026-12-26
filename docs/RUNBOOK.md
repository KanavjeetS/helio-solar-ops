# Deployment, evidence retention and rollback

## Vercel dashboard

Import the repository at its root with Node 24. Use the project settings in [vercel.json](../vercel.json). Leave the framework preset on Other. The build installs locked development dependencies and writes a static site to `dist/`. No secrets or external APIs are required. The production hostname supplies the absolute social image URL. Keep the production domain public and check it while signed out.

1. Run `npm ci --include=dev` and `npm run build`. With Python Playwright and Chromium installed, run `python tests/public_smoke.py`. This launches two tabs against a disposable server.
2. On the deployed domain verify the social image at `/preview.jpg`, the B-02 chart, a 10:15 citation and an empty Activity view in a second tab. Refresh to clear decisions. A public deployment must never use the server sandbox.
3. To change the data, review distribution rights, rebuild both local projections, review the pinned hashes in [metrics.mjs](../tools/metrics.mjs), run `node tools/metrics.mjs --prepare-metrics` and inspect the complete output. Update the reviewed summary digest in [showcase.mjs](../tools/showcase.mjs) only after approval. Run `npm run check:public` and the full suite.
4. For a regression, restore the last verified production deployment in Vercel and revert the offending change in Git. Retest the production URL. Removing a file from a future build cannot retract copies already downloaded.

## Local modes

**Sandbox.** Run `npm start` with Node 24. It binds to 127.0.0.1 and writes to `helio.sqlite`. The browser can choose a demo role. Never expose it through a public tunnel. To start a fresh practice ledger without erasing history, run `DB_FILE=practice.sqlite npm start` in a POSIX shell.

**Authenticated pilot.** Use independent identities for operator, supervisor and technicians. The provisioner creates a new private directory and refuses existing or in-project paths. The files ending in `.token` contain credentials. Protect and distribute them using a secret manager. The identity manifest contains hashes and grants. The generated `simulation.json` contains private test signing keys. The collector stays off unless `FEED_KEYS` is configured. Follow the [signed input procedure](TELEMETRY.md). Keep it outside Git as well.

```sh
python tools/issue.py "$HOME/.helio-pilot"
export IDENTITIES="$HOME/.helio-pilot/principals.json"
export DB_FILE="$HOME/.helio-pilot/operations.sqlite"
MODE=secure npm start
```

In a private browser session use the assigned token in the sign-in form. The local secure browser keeps the token in memory. Refresh or sign out to discard it. Rotate credentials by replacing the relevant manifest hash and restarting the process. Keep principal IDs stable and unique to people. The local manifest is intended for testing role separation. For a customer environment, replace it with a verified identity-provider adapter that checks issuer, audience, expiry and revocation, and map server-side plant assignments.

**Configuration.** The service reads process environment variables. It does not automatically load a .env file. See [the example](../.env.example). `MODE=demo` refuses a non-loopback bind. `MODE=secure` requires a valid identity file. Use separate databases per mode, customer and environment. Connection details for one optional planner are in [MODEL.md](MODEL.md).

## Container

The image targets Node 24 as a non-root user with a writable state volume. Use a private identity manifest readable by container UID 1000. A mapping may be needed on rootless Docker or a different host UID. Grant access only to the intended service account. Do not mount the directory of plaintext tokens. After creating the pilot manifest, run

```sh
export IDENTITIES="$HOME/.helio-pilot/principals.json"
docker compose up --build -d
curl --fail http://127.0.0.1:8787/readyz
docker compose logs --tail=30 helio
```

The compose stack is host-local and rule-based. A loopback model running on the host is outside the container network. Supply a trusted endpoint for a container pilot. Terminate TLS upstream, limit inbound traffic and egress, assign a dedicated persistent disk and set conservative memory and request budgets. The image recipe and workflows are provided for validation on a Docker host. No Docker runtime was available in the original build environment.

## Private Worker

The owner-only demonstration uses the same API handler compiled as ESM, static assets embedded at build time, and an external D1 `DB` binding. For a separate deployment the owner must provision private access and apply the one-time database schema from `src/schema.sql` with the platform migration tool. Never expose the Worker adapter publicly because it includes persona switching.

To generate the portable ESM entry in a disposable copy, run `npm install --no-save --package-lock=false esbuild@0.25.10` and `node tools/bundle.mjs dist/index.js`. The source package contains no hosting account IDs or publish credentials. Do not share the Worker’s demonstration identity model with an authenticated installation.

## Validation and operations

| Symptom | Response |
| --- | --- |
| No process | Check the Node version, chosen database path, bound port and manifest readability. Probe `/healthz` for liveness and `/readyz` for matching snapshot metadata and database reads. Confirm access with an authenticated `/api/view`. |
| Repeated 401 or 403 | Check the assigned role and plant before rotating a token. Never add a default identity to bypass access. |
| 409 after submit | Read Activity, compare the decision, refresh the snapshot, and retry only an uncommitted operation. |
| Unverified history or 503 | Freeze writes. Preserve the database and WAL. Compare chain heads against an independently retained checkpoint. Investigate before restoring. |
| No recent feed | Confirm secure Node mode, site mapping, last signed receipt and UTC clock. Inspect the [collector contract](TELEMETRY.md). The hosted demo has no sender. |
| Low coverage | Check clock alignment, device registration and source completeness. Do not infer a fault from an absent interval. |
| Poor model result | Capture a sanitized prompt, role, date, proposed route and evidence IDs. Disable the endpoint and reproduce with the fallback. |
| Data refresh fails | Retain the last reviewed snapshot with its date visible. Quarantine the replacement and follow [the ingestion contract](DATA.md). |

**Audit and recovery.** Run `DB_FILE=/absolute/path/to/existing.sqlite npm run verify` against the correct existing ledger. Record sequence counts and head digests in a separately controlled, signed checkpoint store. Verification opens the ledger read-only and a missing database fails. Confirm the expected site heads and counts independently. SQLite uses WAL. Use a consistent online backup or stop writes before copying all state. Test restoration in isolation and compare head digests, object counts, one known review and its permission boundary. Keep the matching application version and dataset with every backup. Deploy the last compatible image and snapshot together and reconcile newer decisions before reopening writes.

**Exact restore rehearsal (offline).** From the source ledgers, run `DB_FILE=/path/source.sqlite node tools/verify.mjs --emit-checkpoint` and retain its canonical JSON on a separately controlled, authenticated system. Back up the ledger from that same write-quiesced state using SQLite online backup, or verify a consistent separately acquired snapshot and note its acquisition time. After restoring into isolation, run `DB_FILE=/path/restored.sqlite node tools/verify.mjs --expected-checkpoint /path/to/trusted-checkpoint.json`. This streams every row read-only in one transaction, validates the ordered hash chain, and requires exact site set, event count/head, pinned replay and timeline bytes and policy identity. A correct but older *or newer* restore fails; choose the intended point in time. Confirm normal application/permission behavior too. This CLI does not authenticate the checkpoint, prove authorship, encrypt anything or provide an external backup. Creating an expected checkpoint from the restore itself cannot detect a missing valid suffix. Keep production data, checkpoint storage and its access controls separate from this demo.

**Operating limits.** SQLite is single-writer. SQLite checks a complete chain on cold start or unrecognized database changes, then serves indexed projections and bounded pages. A busy collector or other writing process can invalidate its cached verification. Independently measure cold-start verification, concurrent commits, per-day density and recovery at the intended fleet size. Worker and browser fallback reads remain linear. On a stale activity cursor (409), reopen Activity to see the newest page; do not retry the same cursor. The local process limits requests by socket address, which can group users behind a proxy. Add distributed per-identity controls, provider cost limits, capacity tests, retained metrics and incident alerts for a production rollout. Monitor ingest rejection rate, age of last complete data, model fallback rate, scope denials, audit errors, 409s, review turnaround and disputed groupings.

## Public portfolio

The included code is suitable for a private repository and local evaluation. Before publishing any data, check the original authors’ usage terms. Run `python tools/portfolio.py` to produce a source archive with the public statistics and artwork. It removes the owner-private link and excludes both replay files, raw source, local state, weights and secrets. It includes aggregate reports, the browser summary and the data recipe. Check attribution, third-party terms, public suitability of the reports, and your own licensing choice before posting. Review changes to allowlisted source files for secrets.

On a fresh checkout, run `python tools/ingest.py` to rebuild the replay and timeline before starting. CI performs the pinned download when either file is missing. The upstream endpoint must be available. The container embeds derived features, so keep image releases private until authorized for redistribution.

The checks workflow exercises Node on Linux and Windows, Python ingestion and a container smoke test. The release workflow is triggered by version tags, uses the release environment, and publishes an image to GHCR with package-write scope. Enable required reviewers in that environment before pushing release tags. No repository creation, tag or registry publication is performed by the source package itself.

## Maintenance drafts

The optional Node command reads a verified local SQLite ledger, selects a single site, excludes closed and ambiguous legacy cases, and emits minimal draft records. It requires a separate supervisor approval and matching source, asset list and estimate. Check pending output without sending anything.

```sh
DB_FILE=/private/helio.sqlite HANDOFF_SITE=B npm run drafts
```

For an approved integration, supply those variables plus `HANDOFF_URL` and `HANDOFF_KEY` through a secret manager and run `node src/handoff.mjs --deliver` on a schedule. Use an independent 32-byte key encoded as 64 lowercase hex characters. Only HTTPS and local IPv4 loopback are allowed. Credentials in URLs and redirects are rejected. No destination is set by default.

The receiver must validate an HMAC-SHA256 hex signature in `x-helio-signature` over the UTF-8 bytes of `helio-draft-v1\n{sent}\n{body}`. Verify `x-helio-sent` in Unix milliseconds against a short clock-skew window. Require `idempotency-key` to equal the approved event hash and atomically deduplicate on that value. Return 2xx JSON with fields `approval` equal to that hash and `draft` containing a stable 1–80 character identifier from letters, digits, underscores and hyphens. A retry must receive the original ID. Payloads omit people, notes, tokens and commands. Every request sets `dispatch` to false.

A network failure, timeout, invalid receipt or lost response leaves the same ID retryable. One invocation performs at most one attempt per item. Retry delays double from 60 seconds. Six attempts park an item for manual reconciliation. Monitor nonzero exits and the destination-specific `handoff_receipts` table. Compare the receiver’s ledger before resolving any uncertain delivery. Recheck open status in the receiving application before anyone acts. An in-flight draft can race with closure. External cancellations, retries after closure and work scheduling are outside this adapter. Verify reader permissions and never point a replay or test ledger at an operational system.
