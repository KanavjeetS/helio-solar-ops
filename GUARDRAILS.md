# Operating rules and guardrails

## Public replay

Everything served from `dist/` is public. Demo roles illustrate the workflow. Anyone can inspect the bundled summaries across both sites. Never bundle customer data, credentials, private logs, model weights or a production endpoint. The browser builds a fresh practice ledger in memory for each page. Closing or refreshing the tab discards it. A demo approval cannot authorize maintenance, dispatch a technician or create an auditable work record. Only server deployments can enforce identity boundaries and retain a ledger.

## What the assistant may do

Read authorized records through the seven planning tools in [the model contract](docs/MODEL.md) or the time-specific [monitor](docs/TELEMETRY.md). Use the selected day unless the operator names a supported archive date. A named day never expands site or role scope. Return a complete period label and dated references for energy reads. Report zero samples as unavailable. The monitor always applies the 70% rule and checks site grants independently. Incoming readings are separate from the historical date selector. Decline current-condition requests on stale or disconnected streams and identify simulations. Distinguish generation, estimated peer gap and missing readings. Keep fact values and object identifiers under server control. Say when the cause is unknown. Redirect requests for equipment commands, unverified cost or repair instructions to a human process.

All source text, user input and model output are untrusted. The keyword layer is a convenience filter. The primary containment controls are a closed tool list, scoped object projection, exact schema validation, no arbitrary SQL or user-specified endpoints, application-generated factual text and no mutation tool. Show the fallback path. A user can ask an out-of-domain question containing a domain term and get an irrelevant answer. Report such cases as defects.

## Business authority

| Role | Default demonstration scope | Permitted mutation |
| --- | --- | --- |
| Operator | A and B | Request inspection on a new review |
| Supervisor | A and B | Approve or return a pending request from another actor |
| Technician | A or B | Close an approved case on the assigned plant |
| Viewer | A | None. Hide notes and actor identifiers |

Actual assignments come from the secure identity manifest. Every resource carries a mandatory plant marking. Check authority before aggregation, graph display, export, assistant execution and ledger display. Recheck at mutation time. The browser must never set its own permissions in secure mode.

The simulation intentionally allows switching personas. It does not establish human identity. The owner-only sandbox must contain demonstration data only. No automatic dispatch, contractor messages, switchgear commands, diagnosis, revenue calculation or confirmed fault count is authorized.

## Operational boundaries

- A plant-level advisory is evidence for review. It cannot create a diagnosis, work order or retrospective alert. Keep missing data separate from measured zero output.
- A draft handoff requires an approved current review, a separate supervisor, an independently provisioned destination and a receiver that deduplicates requests. Never transmit notes, user identifiers or dispatch instructions. The browser and model have no handoff tool.
- Preserve all legacy evidence. Never silently apply an old approval to a newly split group. Require a common hour for every new review.
- Keep customer adjudication packets private. Release field metrics only after independent review of evidence and sampling. Never convert an unknown disposition to a negative example.

## Evidence and changes

- Keep feed signing keys distinct from human credentials. Reject unsigned, expired and conflicting readings. Never use incoming monitor data to authorize a decision on a historical review.
- A valid window needs four consecutive observations and sufficient functioning peers. Missing data interrupts the window. Report the threshold and source version.
- A group is a hypothesis. Confirm whether the events share a cause and escalate separately if the grouping masks independent issues. If operators need to split groups, record that need and use the existing manual process during the pilot.
- Require an 8–400 character reason. Never enter personal data, credentials or confidential incident details. Record an explicit outcome on closure.
- Reject a stale digest or revision. Reconcile uncertain writes by reading the ledger and retrying the original idempotency key. Never resubmit an uncertain request under a new key without checking.
- A changed historical observation, plant membership change or clock mismatch needs a reviewed migration. Preserve prior evidence. Keep source snapshots outside mutable application state.

## Stop conditions and gaps

Fail closed on unknown roles, missing or incorrect bearer credentials, unsupported scenarios and corrupted history. Model failure may degrade to marked rule-based reads. A failed model must never unlock a new action. When a user reports a dangerous or unsupported recommendation, retain the case key and model version, remove sensitive text, disable the model integration and repeat the scenario on the fallback.

Before production, integrate the customer identity provider and audit service, constrain outbound hosts, encrypt durable storage, introduce secret rotation, rate controls by user, backup and restore drills, independently signed audit checkpoints and continuous telemetry quality monitoring. See [the runbook](docs/RUNBOOK.md).
