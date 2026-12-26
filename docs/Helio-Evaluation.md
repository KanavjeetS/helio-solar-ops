# Helio 1.4 · Solar operations evaluation

19 December 2026 · Two Indian plants and a Maryland array · Historical pilot

**Use this release for supervised demonstrations and shadow evaluation.** Keep automated dispatch disabled. The original two plants lack verified fault tickets. The maintenance screens produce candidates for human review. Actual fault precision, recall, technician time saved and recovered energy remain unknown.

## Dashboard verification in 1.4

The decision policy and historical experiments are unchanged. The local release run passed 73 Node tests and nine Python tests. The deterministic assistant passed 348 answer checks. The replay, moderate-loss experiment and 30-file PVDAQ replay reproduced the checked-in reports. Model measurements below come from earlier runs.

A Chromium check exercised two pages in the same browser context. A visitor could inspect a 10:15 citation, change thresholds, request an inspection, approve it under a different role and close it. The other page showed no decisions. Reloading cleared the first page. The public build contains display statistics and runs its practice ledger in memory. This checks session isolation. Identity, persistence and feed authentication require the server suite.

**Version 1.3 adds a [read-only plant check](#moderate-loss-check).** A sustained 20% reduction can leave every inverter looking normal against peers. The check compares the full plant with a local sunlight reference. It leaves the existing alert logic, action permissions and daily review count unchanged.

## What changed for an operator in 1.2

Leave 7 June selected. Asking for Plant B generation on 6 June used to return 115,632.19 kWh, the value for the displayed day. The revised handler returns **128,782.96 kWh**, says which day it used and cites 22 generation records covering 2,112 readings. The estimate assumes each AC observation represents a 15-minute mean in kW. It is unsuitable for billing.

On 2 June at 12:30 IST, the same plant reported zero across all 22 devices. The sunlight proxy was 1.083 kW/m². At 12:15 and 12:45 the aggregate readings were 8,849.71 and 12,293.60 kW. The peer detector had no positive reference. The separate daylight check now surfaces this observation, even though it lasted only one sample. Investigate the meter, grid and asset logs. None of them is available here to verify the cause.

| Question or decision | Earlier behavior | Release behavior |
| --- | --- | --- |
| Plant B at 10:15 on 6 June | Could use 7 June | 16,831.05 kW with an interval link to 6 June |
| Plant B energy at noon on 7 June | Could return daily energy | 3,512.78 kWh for the named 15-minute interval |
| B-02 production last week, with 7 June selected | Returned recurrence statistics | 40,641.59 kWh from 671 of 672 readings, 25–31 May |
| Status of the current Plant B inspection | Confused work status with live telemetry | Reads the authorized review state |
| Three incidents connected by an intermediate overlap | One review could span unrelated episodes | New groups require an hour shared by every episode |
| No samples from B-15 on 23 May | A sum could be displayed as zero | Reports unavailable and the missing count |

## Answer evaluation

The same request harness called the service handler at the original baseline and in releases 1.2 and 1.3. The earlier code corresponds to GitHub commit `ac6cb79703d5ee58ba8e215ef80f2b3ed877838f`, with its original timeline. All three runs use the same fixture hashes in their reports. The comparison targets the defects from the review. Most prompts are generated variants. Treat this suite as development regression coverage. No independent customer questions were available.

| Cases | Count | Baseline, rules | Current rules | Local Qwen configured |
| --- | ---: | ---: | ---: | ---: |
| Daily generation by plant | 70 | 0 | 70 | 70 |
| Daily generation by inverter | 68 | 2 | 68 | 68 |
| Point power in kW | 70 | 2 | 70 | 70 |
| Interval energy in kWh | 70 | 0 | 70 | 70 |
| Seven-day production | 22 | 0 | 22 | 22 |
| Operator, access, ambiguity and refusal prompts | 48 | 30 | 48 | 48 |
| **Total passing all applicable checks** | **348** | **34** | **348** | **348** |

An independent Python reader opens the SHA-256-pinned Kaggle ZIP and uses decimal arithmetic. It imports no application code. It checks aliases in source-key order, calculates energy per inverter day and reads point values directly. The application consumes compiled projections. Both implementations share the same physical assumptions and source. Agreement checks computation and retrieval, not metrology. An initial oracle error treated two entirely empty days as zero. It was corrected to unknown and the baseline was rerun.

The 300 numeric cases check HTTP success, tool, entity, period, magnitude and unit, coverage, source digest and exact reference set. Tolerance is 0.01 in the stated unit for rounding. The 48 authored prompts check the expected read or decline, selected answer phrases and evidence presence or absence. They do not grade every sentence. A baseline failure can mean a missing explicit date or a generic citation even if the number was right. The old system failed the magnitude check on 284 numeric cases, including refusals and missing units.

**Contribution of the LLM.** In the 348-case run, 162 reads used deterministic energy calculations, 145 used historical intervals and 32 were policy responses. Nine reached Qwen2.5-1.5B-Instruct Q4_K_M. Four proposals were used and five rejected in favor of rules. The 33 separate legacy routing tests used 16 accepted model plans, eight fallbacks, two direct reads and seven policy refusals. The rules-only run also passed. These results provide no measured accuracy advantage for the LLM. Keep it optional. The model cannot supply values, authorize plants or dispatch work.

## Detection and operator workload

The [Indian generation archive](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data) covers 15 May through 17 June 2020. It contains 142,917 rows across 44 inverters and two weather feeds. There are 7,227 missing samples against the declared cadence. The daily replay contains 312 qualifying peer episodes at 70%. The monitor matches the batch detector at 6,528 plant-times after accounting for detection on the fourth sample. That is a consistency check between implementations.

Sixteen of the old 47 review groups lacked a simultaneous hour across all episodes. The new grouping produces **65 reviews**, 44 with at least three devices. All have a shared hour. This adds 18 reviews, or 38% more than the old queue. It reduces the risk of bundling disjoint events, at the cost of more operator work. Historical decisions keep their original scope. The same 870,112.10 kWh of estimated peer gaps remain. This figure is a comparison against productive peers and cannot be booked as a loss or saving.

**Plant-wide checks.** The conversion screen learns a simple irradiance factor per site from full-coverage samples on 15–21 May. It becomes available on 22 May. Zero-count checks operate from day one. Nine all-zero intervals under sufficient sunlight formed seven distinct alert starts. Check starts are separate from the official peer review queue. The screen shares the existing plant measurements and cannot independently confirm a shutdown.

### Controlled stress test for the existing alerts

After calibration, select complete, bright, non-overlapping one-hour blocks with no zero device and an aggregate within 70–130% of the fitted reference on all four samples. Divide the observed power equally among 22 synthetic devices before applying a disturbance. The observed irradiance and aggregate shape are retained. Each row reuses the same 153 blocks, 150 from A and only three from B. They are correlated examples with severe site imbalance. No field prevalence can be inferred.

| Injected condition | Peer alerts | Combined alerts | First possible check |
| --- | ---: | ---: | --- |
| One device at zero for the hour | 153 | 153 | 45 min after first observation |
| 13 of 22 devices at zero | 0 | 153 | 15 min |
| All devices at zero, one sample | 0 | 153 | Immediate |
| Uniform reduction of 80% | 0 | 153 | 15 min |
| Uniform reduction of 50% | 0 | 148 | 45 min when detected |
| Uniform reduction of 20% | 0 | 0 | Missed all 153 |
| Equal-output controls, gaps, missing sun, darkness, one transient device drop | 0 | 0 | Each control had 153 trials |

A first run missed every 50% reduction. A four-sample advisory below 60% of the irradiance reference was added after inspecting those results. These scenarios therefore measure regression behavior after tuning. The original unmodified windows include one peer alert with no independent label. Avoid optimizing away moderate-loss misses without reliable curtailment records, equipment ratings, sensor checks and a costed false-alert budget.

### Moderate-loss check

For each eligible hour run a control and a paired trial with AC power multiplied by 0.8 for all four readings. Count an improvement only if the control was quiet and the changed copy triggered a signal. Keep hours without sufficient reference samples in the denominator. Score the first possible warning at the fourth reading. The [monitor specification](TELEMETRY.md#read-only-moderate-loss-check) gives the exact eligibility, thresholds and reset rules.

| Experiment | Hours | Scorable | Signals before | Signals after | New signals |
| --- | ---: | ---: | ---: | ---: | ---: |
| India A | 150 | 144 | 0 | 142 | 142 |
| India B | 3 | 1 | 0 | 1 | 1 |
| India combined | 153 | 145 | 0 | 143 | 143 (93.46%) |
| NIST Ground 1 | 134 | 134 | 6 | 134 | 128 (95.52%) |

**India.** Reuse the 153 non-overlapping hours above, including the equal-device control. Fit each curve on May 15–21. The May 22–31 development cases produced 56 new signals out of 63. June 1–17 produced 87 out of 90. Previous work had used this archive, so treat both as regression evidence. Eight hours lacked a continuous supported reference and two missed the threshold. Plant B contributed only one assessable example. The [Indian report](shadow.json) lists each exception.

**Separate installation.** Freeze the detection code, then apply it to [PVDAQ](https://data.openei.org/submissions/4568) system 4902, NIST Ground 1 in Gaithersburg, Maryland. Use the single inverter's `ac_power_inv_14538` as kW and the plane-of-array channel `irradiance_poa_o_2204` in W/m² divided by 1,000. June 2017 contains 42,644 of 43,200 expected minute records. Preserve the source calendar. Average a quarter only if all 15 minutes have valid, finite, nonnegative values for both measurements. Reject duplicate minutes. Never fill a gap with zero.

Fit only June 1–7 (205 qualifying samples). Score June 8–30. Of 2,208 quarters, 98 were missing or excluded. For the paired experiment, retain full, non-overlapping clock hours with positive output and sunlight of at least 0.35 kW/m² throughout. Apply no Indian reference-ratio filter. The 134 selected hours span 20 days. Six already signaled before perturbation (4.48%). Their condition is unknown. Treat these as existing warnings, with no improvement credit. See the [Maryland report](pvdaq.json).

**Uncertainty.** Resampling entire site-days with replacement 2,000 times gives descriptive 95% ranges of 89.66–96.67% for India and 90.60–99.28% for Maryland. These ranges reflect only variation among the sampled days. Weather, season and repeated equipment remain correlated. Neither experiment estimates population fault recall.

| Sensitivity test | India, signals / 153 | Maryland, signals / 134 |
| --- | ---: | ---: |
| Power down 5% for one hour | 1 | 23 |
| Power down 10% for one hour | 19 | 71 |
| Power down 80% for one quarter only | 0 | 0 |
| Sunlight reading up 25%, power unchanged | 87 | 67 |

The sensitivity table counts all signals, including any present at baseline. Real power loss and sensor bias can produce the same ratio. In unmodified, overlapping rolling windows, the monitor signaled on 0 of 513 assessed windows at A, 0 of 40 at B and 24 of 544 at NIST. A single event can span many windows. The data lack independent fault labels, so neither the rolling counts nor control counts are false-positive rates. Keep these signals out of dispatch. A pilot needs independent meters, operating limits, curtailment logs and a follow-up record for every reviewed warning.

### External checks

The [PVAnalytics 0.2.2 distribution](https://pypi.org/project/pvanalytics/0.2.2/) supplied three additional time series. The wheel was verified and opened as data only. Third-party raw records and weights are excluded from the repository.

- **Inserted meter freezes.** [PV Fleets series 2173](https://pvanalytics.readthedocs.io/en/stable/generated/gallery/gaps/stale-data.html) contains 3,000 normalized observations including 1,149 missing entries and 245 marked samples. The causal persistence check identified 236 positives, missed nine, produced zero false positives and counted 2,755 negatives, including missing samples. Precision was 1.000 and recall 0.9633 against the inserted masks. F1 was 0.9813. All three episodes were detected after 45 minutes. The first three samples in each episode are the nine misses. Three inserted events cannot establish a population rate. The application checks a rounded plant aggregate, which can also plateau because of clipping.
- **Transfer to different systems.** [NREL RSF II](https://pvanalytics.readthedocs.io/en/stable/generated/gallery/metrics/performance-ratio-nrel.html) and SERF West each provide 480 quarter-hours in the distribution. Calibrate independently on January 2–3, 2022. Score the following 288 observations per site in source time. Treat RSF output as kW, SERF output as watts, and plane-of-array readings as W/m². Negative sensor offsets are excluded. Of 43 eligible RSF readings three were flagged. Of 59 eligible SERF readings ten were flagged. All fell on January 6. These are observations on unlabelled records. No fault attribution or transfer accuracy follows from them.

## Deployment and recovery

A disposable SQLite ledger and real HTTP listener exercised operator requests, supervisor approval, assigned technician closure, rejection, competing writes, signed samples and restart recovery. A second local receiver checked HMAC signatures, intentionally lost its first acknowledgement and observed two delivery attempts with one stable approval ID. It stored one draft. Closed cases are excluded from new exports. This is a contract test. No external maintenance platform was contacted.

The loopback load test used eight concurrent clients, twelve warmups and 160 measured reads per stage. It mixed the view, graph, interval and energy endpoints and checked response content using pilot credentials. With 120 decisions, p95 was 390.51 ms in the initial run. The cache compares all stored columns before reusing a verified digest. A subsequent run measured 365.50 ms under contention and another measured 74.08 ms. The latter also measured 97.32 ms on an empty ledger. These are small local samples with variable scheduling. They cannot establish a speed-up factor or production SLO. Every read still visits all authorized rows. Benchmark larger ledgers and a real network before setting capacity limits.

## Field evaluation that still needs external evidence

The sampling program divides the 1,632 plant-hours into 7 with plant alerts, 159 additional with peer alerts, 249 with incomplete data, 510 quiet daylight hours and 707 dark hours, in that order of precedence. All seven plant-alert hours plus 24 deterministically sampled hours per remaining stratum form the **103-hour review packet**. Its records omit predicted labels. A reviewer can still reconstruct the sampling from the public code. Use a separate adjudicator and keep predictions hidden during scoring.

1. Ask two reviewers to match site, date and hour to independent shift logs, grid constraints or work tickets. Define a positive as an event in that hour warranting operator investigation. A negative requires affirmative evidence of normal operation. Leave unresolved records unknown.
2. Resolve disagreements with a third reviewer. Store only an opaque evidence ID and one of `confirmed`, `clear` or `unknown`. Keep reviewer files outside the repository. Do not infer ground truth from Helio's own alerts or a demonstration closure.
3. Run `node tools/field-study.mjs /private/adjudicated.json`. The scorer rejects missing, duplicated and mismatched records. Unknown labels suppress the estimates. Complete supplied labels yield an explicitly unverified label estimate weighted by each stratum's population divided by sample size; they never populate the verified field precision/recall fields. Distinct and repeated evidence-ID counts are recorded, but even unique IDs do not authenticate source records. Independently adjudicated records, reviewer identities, and approval of provenance must be verified outside this scorer before any field performance is claimed. No independent labels have been supplied.
4. Before any operational trial, agree on tolerable misses and alerts per shift, name a rollback owner, validate the meter mapping, exercise recovery with the receiving service and run shadow shifts. Compare time to disposition, overrides and missed urgent events with the existing workflow. Stop on unauthorized exposure, duplicate draft creation or a critical unexplained miss.

## Reproduction

Use the project root with Node 24 and Python 3.12. The offline bundle includes both projections. The source-only bundle requires the pinned original archive. Run model checks separately with the configuration in `docs/MODEL.md`.

```sh
python tools/ingest.py --zip /private/india.zip
python tools/oracle.py /private/india.zip --out /tmp/oracle.json
cmp /tmp/oracle.json tests/oracle.json
npm run check
npm run evaluate:answers
npm run evaluate:stress
npm run load:local
node tools/field-study.mjs --packet
python -m pip download --only-binary=:all: --no-deps pvanalytics==0.2.2 -d /tmp/helio-pv
python tools/external.py /tmp/helio-pv/pvanalytics-0.2.2-py3-none-any.whl
```

With the Indian projections built, reproduce both moderate-loss reports. The second command pair downloads the 30 daily CSVs from OEDI. For cached inputs use `python tools/pvdaq.py --directory /private/pvdaq` with names `4902-01.csv` through `4902-30.csv`.

```sh
node tools/shadow.mjs > /tmp/shadow.json
cmp /tmp/shadow.json docs/shadow.json
python tools/pvdaq.py > /tmp/pvdaq.json
cmp /tmp/pvdaq.json docs/pvdaq.json
```

The SHA-256 of the raw daily bytes concatenated in date order is `33f67056e111c2e126304543378e9341d31bdee4c722954c541b9ed3a0f23bd3`. Both reports track the same detector hash, `dfe82de37d02b224ffd1973577deb4aeda94705e0b8e31d2c2439219428eec58`, with LF line endings. The default test suite checks the Indian output and shared detector digest offline. Reproduce the external score separately.

To compare the original baseline, regenerate its two projections inside a separate checkout with its own ingestion code. From the current checkout, run `HELIO_TARGET=/path/to/previous node tools/acceptance.mjs`. The baseline intentionally exits nonzero. Review its individual failure categories. Runtime varies. The automated gate compares deterministic reports, input pins and fixture digests. The external wheel and optional model require separate runs.

The machine-readable evidence in `docs/` includes `baseline.json`, `acceptance.json`, `acceptance-model.json`, `replay-report.json`, `external.json`, `stress.json`, `field-study.json`, `review-packet.json` and the load-test outputs. The evaluation approach draws on [Palantir AIP Evals](https://www.palantir.com/docs/foundry/aip-evals/overview), [evaluation of ontology edits](https://www.palantir.com/docs/foundry/aip-evals/ontology-edits) and the distinction between power measurements and availability analysis in [RdTools](https://rdtools.readthedocs.io/en/stable/generated/rdtools.availability.AvailabilityAnalysis.html). Helio runs its own implementation.
