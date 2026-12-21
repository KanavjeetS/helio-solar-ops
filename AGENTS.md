# Contributor instructions

Start with README.md, GUARDRAILS.md and docs/DATA.md. Keep policy and authentication in the service. Preserve the distinction between a historical observation, a model estimate and a human decision.

- Work from the root with Node 24 and Python 3.12. Core use and tests require no paid service. Read the licensed upstream code in vendor/openfoundry before changing query or marking behavior.
- Add a contract test for each object or link and a negative permission test for every new action. Keep scoped source IDs stable. Do not add a generic user-defined object-set, query string executor or model-controlled write tool.
- Keep one dashboard and one assistant. Show missing data as unknown, name the replay date, label scenarios read-only, and expose direct evidence. Escape rendered data. Preserve chart accessibility and small-screen behavior.
- Exercise replay and incoming telemetry separately. Keep simulations labelled. Verify both output files. A gap breaks a run and a fourth reading cannot create a retroactive notification.
- For data changes, record the input and output digests, review changed alerts and update fixtures explicitly. Never overwrite historical case evidence. Keep raw datasets, bearer tokens, notes, databases, model weights, external credentials and identity files out of Git.
- Before pushing, run `npm run lint`, `npm run format:check`, `npm run typecheck` and `npm run test:unit` (data-free; synthetic fixtures in tests/unit). Keep `// @ts-check` in src files and add JSDoc where inference is not enough. src/derating.mjs is the exception: docs/shadow.json and docs/pvdaq.json pin its SHA-256, so leave it byte-identical unless you rerun those evaluations.
- Run `npm run verify`, `npm test`, `python -m unittest discover -s tests`, `npm run evaluate`, `npm run evaluate:challenge` and `npm run report`. Compare report changes with docs/replay-report.json. A model-enabled run must separately report accepted plans and fallback use.
- Test both the full workflow and restricted viewer in the browser before publishing UI changes. Check the generated Worker for the same permission semantics. Use a disposable ledger.
- Never claim actual site savings, production deployments, perfect factuality, model accuracy or customer adoption from the replay. Keep release notes explicit about unexecuted checks.
