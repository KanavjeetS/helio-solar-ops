# Architecture and decision records

## Data flow

```mermaid
flowchart TD
  A["Generation CSVs"] --> I["Validate and join"]
  B["Weather CSVs"] --> I
  I --> E["Peer windows"]
  E --> R["Versioned replay"]
  R --> O["OpenFoundry object sets"]
  U["Role and plant grants"] --> O
  O --> V["Scoped dashboard"]
  V --> Q["Question"]
  Q --> P["Optional LLM planner"]
  P --> T["Allowlisted reads"]
  Q --> T
  O --> T
  T --> C["Cited answer"]
  V --> X["Human action"]
  X --> G["Role and revision checks"]
  G --> L["Plant event ledger"]
  L --> O
```

Python validates the four CSVs and passes interval measurements to a Node subprocess. The historical timeline and signed collector share the same assessment and persistence rules. The separate batch calculation supplies complete review windows. The Node application receives compact, derived features instead of repeatedly opening the CSVs. The private Worker bundles the same snapshot, API, authorization, assistant, domain code and UI. The Worker has a separate request adapter and database driver. Signed input requires the secure Node service. The replay is immutable within a running version. Prepare an updated snapshot and restart or redeploy to change it.

## Ontology

| Object | Primary key pattern | Selected properties | Links |
| --- | --- | --- | --- |
| Plant | `plant/B` | source plant ID, site | hosts Inverter, observes WeatherDay |
| Inverter | `inverter/B-02` | asset alias, source fingerprint | records GenerationDay |
| WeatherDay | `weather/B/{day}` | irradiation curve, sample count, sensor fingerprint | corroborates Signal |
| GenerationDay | `generation/B-02/{day}` | integrated energy, hourly trace, reference, count | flags Signal |
| Signal | `signal/B-02/{day}/70/38` | start, exclusive end, source lines, kWh, minimum peer count | grouped under Review |
| Review | `review/B/{day}/70/38` | assets, estimate, status, allowed actions, revision | groups Signal, documents Decision |
| Decision | `decision/B/1` | action, role, outcome, wall time, evidence version, digest | belongs to Review |

A day and a threshold define a projection. Signals and unsplit reviews end in the starting quarter-hour measured from local midnight. Split reviews retain the original parent key plus `/shared/{commonStart}`. A recorded decision on a legacy parent preserves its original group, shown with an explicit warning and excluded from draft export. No episode crosses midnight. Object identifiers are strings. The authoritative type and link registry is in `src/ontology.mjs`. Every edge is checked against declared endpoint types for every date and threshold in tests.

The monitor exposes a time projection associated with the plant and its inverters. A replay reference such as `interval/B/2020-06-07/10:15` opens the corresponding point. This projection is kept separate from the seven object types in the daily graph. A signed interval is a read-only observation with no action privileges.

## State transitions

```mermaid
stateDiagram-v2
  [*] --> New
  New --> Pending: Operator requests
  Pending --> New: Supervisor returns
  Pending --> Approved: Supervisor approves
  Approved --> Closed: Assigned technician records outcome
  Closed --> [*]
```

A request must carry the day, review key, current archive digest, 70% policy, expected revision, action, a fresh idempotency key and a reason. Closing additionally requires a declared outcome. The service reprojects the review from the same data and validated plant history. A case is unique per group and day. Retries for the same actor and request return the original receipt. If a supervisor returns a case, the next request increments its revision.

**Atomicity.** Each plant stream has a primary key on plant and sequence and a second uniqueness constraint on plant and operation token. A writer calculates a proposed sequence from validated history. A competing writer can win only once. A lost race prompts a re-read and either replay of the same receipt or a 409 conflict. Contention on separate cases at the same plant can cause a conservative conflict. There is no multi-plant transaction.

**SQLite verification and cost.** On startup or after an unrecognized write, stream every row of each requested plant, verify its contiguous sequence, payload, predecessor and SHA-256, and remember only its sequence, digest and connection-local version tuple. The tuple uses SQLite’s `data_version` for commits by other connections, `total_changes()` for local writes, and `schema_version` for DDL. Verification and indexed projection share one read transaction. For app-owned writes, compare the observed verified tip under `BEGIN IMMEDIATE`, validate the new link, and check the stored row and one-change delta before publishing an incremental tip. Unrelated writes can conservatively trigger full re-verification. A known tip must still agree with the verified prefix after such a write. A restarted service has no trusted saved tip: use separately retained head digests when verifying recovery.

The activity API seeks by site, event time and sequence and returns a bounded page, newest first. Graph, view and workflow reads use indexed site/day selections, so their cost after verification depends on matching-day events, not lifetime history. An explicit full export still costs O(n); selected dense days can also be large. The browser sandbox and Worker, which lack trusted SQLite connection versions, continue to verify complete assigned plant chains for each request. They do not receive SQLite performance guarantees.

**Audit scope.** Each digest covers plant, sequence, hashed request key and exact serialized payload, including the preceding digest. Verify continuity before projecting any view. SQLite triggers reject ordinary edits and deletes. The Worker uses insert-only application paths. An administrator able to rewrite the database can rebuild the chain or truncate its tail. Archive signed checkpoints in separate storage for stronger guarantees.

## Interface

| Method and route | Input | Result |
| --- | --- | --- |
| GET `/healthz` | none | process liveness |
| GET `/readyz` | none | matching replay/timeline identity plus one indexed row probe per plant (not a full integrity audit) |
| GET `/api/monitor` | site, source (recorded or incoming), day for replay | permitted samples with counts, sustained flags and age for incoming data |
| POST `/ingest/v1/interval` | machine signature and JSON per [collector contract](TELEMETRY.md) | secure Node only, returns new or duplicate receipt |
| GET `/api/view` | day, site, threshold | scoped summary, seven-day series, curves, flags, reviews, privileges |
| GET `/api/graph` | same filters | object set with markings and typed edges |
| GET `/api/ledger` | site (default all assigned), limit 1–100 (default 50), optional opaque cursor | verified rows, next cursor or null; viewers never receive notes/actors; changed history returns 409 |
| POST `/api/ask` | JSON with day, site, threshold, question and optional asset, signal or slots | tool, mode, answer, evidence keys |
| POST `/api/decide` | JSON action envelope | sequence, review identifier, status and SHA-256 receipt |

```sh
curl 'http://127.0.0.1:8787/api/view?day=2020-06-07&site=B&threshold=70'
curl http://127.0.0.1:8787/api/ask -H 'Content-Type: application/json' \
  -d '{"day":"2020-06-07","site":"B","threshold":70,"asset":"B-02","question":"What should one crew inspect first?"}'
```

These examples use loopback demo mode. Secure mode requires an Authorization bearer header from the client. Errors return JSON with an error string. The service uses 401 for missing credentials, 403 for scope violations, 409 for stale writes, 422 for malformed decision evidence and 503 on a broken audit chain.

## Design choices

1. **Relational ledger and object projection.** A bounded graph of 44 inverters fits in memory. SQLite uses an indexed day projection and paged history. Validate dense days, cold verification, multiple writers and independent recovery checkpoints at expected site scale before commissioning.
2. **Leave-one-out reference.** This is easier for an operator to challenge than an unexplained anomaly score. Plant-wide failure, differing inverter ratings, curtailment and correlated missing data need separate handling. Add normalized rated capacity, settlement meters, weather forecasts and grid restrictions before inferring causes.
3. **Human approval.** Equipment commands and contractor dispatch are out of scope. A future integration needs an atomic outbox, remote idempotency, a reconciliation task and explicit site authorization.
4. **Bounded model.** The LLM interprets a question. Server code validates the tool and calculates facts. This trades broad conversation for auditability. Adding another tool requires data scope, units, citations, errors and negative examples.
5. **Free local baseline.** Core runtime dependencies are built into Node 24. Python ingestion uses the standard library. No model download occurs at startup. The private demo and secure local service have separate ledgers and trust boundaries.
