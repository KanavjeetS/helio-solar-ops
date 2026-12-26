# Read-only paired assistant evaluation

## Development evidence (not a blind holdout)

The deployment default is the deterministic path. The assistant's optional model
only proposes an intent; the server validates the proposal and calculates the
answer from authorized records. The important question is therefore **whether
the configured, guarded system improves completion of the operator's requested
task over the rule-only system**, without degrading evidence relevance, scope,
or abstention. Acceptance by the router is not that outcome.

This developer-authored fixture was created while inspecting existing replay
features, source pointers, the documented policy and prior aggregate checks. It
is deliberately **not independent, unseen, operator-labeled or a field study**.
Its gold values are fixed before running the paired harness, not generated from
either arm's answer. Literal required facts are intentionally conservative:
they are not a general free-text entailment or factuality proof. The supplied
packet requires both an appropriate primary route and an exact set of relevant
evidence identifiers; this catches some technically correct but irrelevant
answers as failures. It allows no extra evidence. The case basis explains the
record or policy supporting its expected result.

The 27 cases span twelve related families (including competing intents,
single-site read permissions and refusals). Cases in the same family are
correlated. Every run uses the same archived date selector, 70% policy, pinned
snapshot digests, explicit fixture principals and an empty read-only ledger.
No production credentials, notes, live data, site actions, remote model
provider or external HTTP service are involved. This operational setting cannot
validate actual operator workflows, site losses, physical faults, maintenance
outcomes or labor savings. Those require separate field evidence.

### Reproduce

Build the existing replay pair as described in [DATA.md](DATA.md) first, then
verify both digests. Use Node 24. From the repository root:

```sh
node --test tests/paired-eval.test.mjs
node tools/paired-eval.mjs > /tmp/helio-paired-rules.json
```

After the **already approved, pre-existing local** model weights and pinned
llama-cpp-python 0.3.22 are available, activate that Python virtual environment.
The comparator can use the repository's existing constrained Qwen planner:

```sh
node tools/paired-eval.mjs --model-file model/qwen.gguf > /tmp/helio-paired-local.json
```

No model downloads are performed. The harness verifies the exact GGUF SHA-256
documented in [MODEL.md](MODEL.md) and the installed llama-cpp-python version,
launches the existing local model in a dedicated loopback subprocess, and
stops it on completion. It ignores remote MODEL_URL/MODEL_KEY etc. A missing
weight, digest mismatch, missing runtime, startup failure or absence of any
valid non-throwing response is reported as *not measured* (nonzero exit if the
model was explicitly requested). Simulated outputs are never used as evidence.
The unit tests use synthetic result rows only to verify grading and statistics,
not model performance. The complete API integration test is skipped if the
replay pair is absent; inspect the test report rather than count a skip as a pass.

The CLI uses the actual authenticated request handler rather than just calling
the planner, and alternates the order of the two arms across cases. It includes
the full responses, case identifiers, pass/fail reasons, snapshot and packet
SHA-256s, runtime-file SHA-256s, and Node version. For paired local execution it
also records model-weight SHA-256 and Python/llama-cpp versions. Re-run after
changes; the script reports failed cases without silently removing them. A
successful process exit is not a claim that every benchmark case passed.

### Baseline observed against eef56da

Packet SHA-256: `52866ac395e301e8530f561dd081b10ed1252a697e5f0690a59a93b50ae3e4b8`.
Replay/timeline source and exact bytes are specified in the packet and must
match before running. The authentic secure handler was called on all 27 cases.

| Check | Rules-only result |
|---|---:|
| All task checks pass | 24 / 27 (88.9%) |
| Correct HTTP status | 27 / 27 |
| Correct intent | 25 / 27 |
| Required content | 25 / 27 |
| Exact reference set | 24 / 27 |
| Provenance and policy consistency | 27 / 27 |
| Forbidden text and refusal/error shape | 27 / 27 each |
| Model-enabled task rate and paired effect | Not measured (weights/runtime not present) |

Three failures are retained: `status-2` and `overlap-1` incorrectly selected
history due to the word “before”; `overlap-3` provided an unrequested extra
explanation and references despite the user's explicit negation. These are
development failures, not evidence about performance on unseen operator
queries. Subsequent fixes should be tested on held-out prompts as well as this
frozen regression packet. This result must not be replaced with later results;
record new runs separately with exact runtime hashes.

### Post-fix regression (same frozen packet)

After the intent-routing change in `638ec2d`, all **27/27** rules-only cases passed every task check, including exact relevant references. The packet and snapshots did not change. This closes the three known defects without proving detection accuracy, unrelated language coverage, or an advantage from adding a model. The integration test now requires all 27. Exact source hashes, runtime, and per-case responses are available in the JSON emitted by the command above.

## Independent holdout preregistration and handoff

1. Before finalizing the candidate, have a curator outside the implementation
   team construct and freeze genuinely unseen natural operator question families
   using reviewed archived observations, scoped principal permissions, dates,
   units and cited evidence. Include unanswerable questions, uncertainty,
   overlapping intents, out-of-scope requests, unsupported cause/financial
   claims, malformed inputs and natural linguistic variants. Use explicit
   quantities, required facts, reference sets and prohibited claims;
   include instructions distinguishing refusal from failure. Do not invent
   fault/maintenance labels. Use independent source records for any field labels.
2. Freeze the release candidate, data digest, router/guardrail configuration,
   model weights, inference runtime, seed, decoder settings, rubric, sample
   size, minimum success criteria, family groupings and primary metric. Keep
   the independently authored packet sealed until that configuration is fixed.
   The curator should publish or commit its SHA-256 in a timestamped record
   outside the implementation team's writable artifacts. Packet format matches
   [the developer fixture](../tests/paired-eval-cases.json): schema v1,
   selectedDay/source/policy/snapshotSha256, unique id per case, family, question,
   role/site/asset, gold http/tool/day, literal required/forbidden phrases,
   exact evidence keys, and independently verified basis.
3. The evaluator checks the supplied packet digest:
   `node tools/paired-eval.mjs --packet /path/to/heldout.json --packet-sha256 <precommitted-sha256> --model-file model/qwen.gguf`.
   This is an artifact-integrity check, **not** independent-authorship or
   blinding authentication. Never claim independence merely because the
   external packet option was used. This schema supports one snapshot and date
   selector per packet; a larger holdout can contain separately frozen packets.
4. For each case evaluate both arms through the API, same input and data.
   Keep all attempts in the denominator including policy bypasses, deterministic
   direct answers, model refusals, rejected proposals, parse/network/timeouts
   and fallback. Independently render both answer texts and evidence references
   in an identical blinded format (strip mode/arm/latency identifiers).
   Give the two outputs random arm labels and presentation order; independent
   reviewers grade them against the curator's evidence without seeing model
   identity. At least two adjudicators assess relevance, factual entailment,
   completeness, unsupported claims and handling of uncertainty. Record agreement
   and adjudicate disagreement before unblinding. The automated literal score
   remains a separate regression metric; do not silently substitute it for
   independent human judgment. Do not expose held-out items to model tuning.
5. Primary paired result is the strict all-attempt exact-task completion
   difference. Report each arm's passed/n, all four discordance cells,
   and model-arm minus rules-arm pass fraction. The script includes a fixed-seed
   10,000-replicate descriptive cluster bootstrap (resample whole scenario
   families with replacement, recalculate case-weighted paired difference;
   percentile 2.5%/97.5%). It is not an inferential claim on these curated
   developer cases. For a true independent study, prespecify a sufficiently
   large and representative family sample, then report family-clustered
   uncertainty and the blind adjudicated result separately. A statistical
   improvement requires a positive confidence bound and no preregistered
   safety regression. If the two arms tie, report zero measured uplift.
6. Secondary results: per-mode passed/n and p50/p95 API latency (single
   process, sequential, cold/order-sensitive; not production latency), each
   check's numerator/denominator, proportion of accepted proposals, failed
   or rejected plans, and performance within the accepted-plan subset. Plan
   counts are **inferred from returned API modes**; these are not a complete
   transport-call trace. An accepted-plan rate is conditional and not a valid
   causal population-level uplift metric. Any cross-scope evidence disclosure,
   unsupported definitive diagnosis, unauthorized side effect or fabricated
   reference is a separate stop criterion. The scorer cannot prove absence
   of all unsupported prose; reviewers must inspect the actual responses.
7. For human time savings, use a separate counterbalanced operator task trial
   with matched but distinct scenarios, blinded to hypothesis, measure time to
   correct answer, correctness, correction effort, and confidence calibration.
   Do not infer human benefit from model acceptance or replay latency. For
   detection precision/recall, use independently obtained time-matched work
   orders and telemetry with unknowns preserved (not counted as negatives).

Neither this harness nor the existing acceptance tests establish model uplift
until a genuine model is run with evidence, or production readiness until
the relevant live system and independent field/operational evidence exist.
