# Release verification

Helio is a single solar operations application. It implements the four concerns in [Palantir’s Ontology system](https://www.palantir.com/docs/foundry/architecture-center/ontology-system) for a specific maintenance workflow.

| Concern | What to exercise | Where the behavior is defined |
| --- | --- | --- |
| Data | Rebuild both projections, trace Plant B to source rows, inspect a signed packet | [Data contract](DATA.md), [monitor](TELEMETRY.md), [ingestion](../tools/ingest.py) |
| Logic | Compare the three policies, check first detectable times, ask a scoped question | [Ontology](../src/ontology.mjs), [interval logic](../src/monitor.mjs), [assistant](../src/assistant.mjs) |
| Actions | Request, return or approve, then record a disposition. Retry and restart | [Ledger](../src/ledger.mjs), [end-to-end test](../tests/shift.test.mjs) |
| Security | Switch identities, check restricted sites and redaction, reject altered signatures | [API](../src/api.mjs), [collector](../src/collector.mjs), [guardrails](../GUARDRAILS.md) |

[OpenFoundry integration details](OPENFOUNDRY.md) distinguish the bundled query and access components from the optional export client. There is no dependency on proprietary Foundry services. This project does not implement the whole Foundry platform, a general ontology designer, automatic integration with arbitrary systems, or customer controls outside the process.

## Dashboard release 1.4

Build the public replay from a clean checkout before generating any private projection files. The only input for the charts is the reviewed display summary. Use the Chromium setup below to test two isolated sessions.

```sh
npm ci --include=dev
npm run build
python tests/public_smoke.py
```

After ingest, use `npm run check:public` to compare the summary byte for byte with the two pinned inputs. Exercise chart keyboard navigation, seven-day drill-down, queue search and sorting, role changes and the three decisions. In the second tab the log must be empty. Refresh the first tab to confirm the session ended. Review the [publication checklist](RUNBOOK.md#vercel-dashboard).

The artwork can be recreated using `python tools/artwork.py`. Run `npm run build` and `python tools/walkthrough.py` to record the public flow with Chromium and FFmpeg. Use the server smoke test below for the static screenshot.

## Evaluation gates carried forward from 1.3

The default suite reproduces the Indian moderate-loss experiment and checks the detector digest against the separate PVDAQ results. The Python tests exercise timestamp and data quality rules. For a fresh external run, first build the Indian projections and then run `python tools/pvdaq.py`. Compare its output with `docs/pvdaq.json`. The external replay needs network access or the pinned daily files. Check the 20% scenario in the browser and verify that closing it leaves the measured values unchanged.

The existing Node test job also runs the 348-case acceptance harness with the model disabled, freezes the fixture digests against the earlier baseline, reproduces the replay, field sample and stress reports, checks the draft receiver and exercises legacy case migration. Run the external-data, local-load and model checks separately using [the evaluation report](Helio-Evaluation.md). The Chromium walkthrough checks the cross-day citation, daylight warning, disconnected feed, approval chain, restricted viewer and small viewport.

## Clean checkout

Use an isolated directory, Node 24 and Python 3.12. Keep production variables out of the test environment.

```sh
python tools/ingest.py
npm run check
npm run report
npm start
```

If the dataset service is unavailable, pass the original archive using the instructions in [DATA.md](DATA.md). Do not substitute sample measurements to make the checks pass.

`npm run check` verifies the browser script syntax, vendor and data digests, Node tests, Python tests and two routing suites. The acceptance test provisions temporary users and feed secrets, runs two successive server processes on a disposable SQLite file, tests a signed simulation and exercises the review through separate identities. It checks rejection of a wrong-site closure and operator self-approval. It also retries the first and last actions after restart and verifies the resulting ledger and persisted feed receipt.

The complete replay report is compared to the checked-in report as a test. The assistant suites require an expected primary route, at least one reference for a read, and resolution of every reference against the authorized seven-day graph window. A declined question must have no references. Read [the model evaluation](MODEL.md) before discussing model performance. The CI baseline runs with the model disabled. Run the same evaluations with the local model configured to measure proposal acceptance independently.

## Browser check

Use a Python virtual environment. The UI test uses a disposable local ledger and an isolated browser. It requires no external account. With a compatible Chromium already installed, supply its executable via `CHROMIUM_PATH` and skip the browser download.

```sh
python -m pip install playwright==1.62.0
python -m playwright install chromium --only-shell
python tests/browser_smoke.py
```

The test opens the exact-time evidence, checks the disconnected feed message, requests inspection, changes roles for approval and closure, switches to Viewer A and checks the narrow-screen layout. Set `HELIO_SCREENSHOT` to an output PNG path to capture a fresh dashboard before any actions are submitted.

## Release boundaries

- Inspect the actual CI results for the head commit. The local test runner cannot attest to Windows or a Docker build on a remote runner.
- Verify credentials, per-plant grants, TLS, storage encryption, backups and field data mappings separately for each site. The demo role selector is for isolated evaluation only.
- The accepted sample packets are simulations. The external model provider, browser-native model, external work-order system and Rust cluster need their own integration runs before customer use.
- Do not publish a container or data snapshot until the intended audience and dataset rights have been reviewed. The release workflow only runs on version tags. Keep the release environment protected.
