# Helio

**A solar maintenance dashboard built with OpenFoundry**

At 09:30 on 7 June 2020, inverter B-02 reported zero AC power while its working peers were producing power. Nine other inverters at the same plant had overlapping drops. Should the maintenance desk open ten separate inspections?

Helio gives the operator one review of the shared event. It links the measurements to weather and other inverters, shows the uncertainty behind the estimate, and requires a second person to approve work. A technician records the outcome. The assistant reads the same scoped objects as the interface.

![Helio dashboard with the Plant B inverter anomaly, measured power and peer estimate](docs/dashboard.png)

[Evaluation report](docs/Helio-Evaluation.md) · [Release checks](docs/RELEASE.md) · [Field guide](docs/Helio-Field-Guide.md) · [Architecture](docs/ARCHITECTURE.md) · [Data contract](docs/DATA.md) · [Guardrails](GUARDRAILS.md) · [Deployment](docs/RUNBOOK.md) · [Model evaluation](docs/MODEL.md) · [Plant monitor and signed input](docs/TELEMETRY.md)

## Rebuild the source snapshot and start

Use Node.js 24 or newer. The replay has no runtime npm dependencies. With Python 3.12, download and verify the licensed input once. The generated snapshot then works offline. From the extracted project directory run

```sh
python tools/ingest.py
npm run verify
npm start
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The default sandbox is loopback only. It writes inspection decisions to a local SQLite database. No model or API key is needed for the rule-based query path. To enable one local LLM, follow [model setup](docs/MODEL.md). The role switch is for demonstrations.

## Catch the first actionable reading

On 7 June 2020, ask **What happened at Plant B at 10:15?** Click the evidence and play the monitor from 09:30. At 10:15 ten inverters were below the peer threshold. Eight had been low for four consecutive samples. The earlier daily event start is useful for analysis, but the shift operator could only flag these eight on the fourth sample.

**Incoming** stays disconnected until a sender is configured. To run a signed eight-interval simulation with separate pilot credentials, follow the [collector walkthrough](docs/TELEMETRY.md). It cannot write to the historical review queue.

## See why a fleet can look healthy while losing power

With **7 Jun 2020** selected, ask **Plant A at 10:15 on June 7**. Open the interval citation and expand **Simulate a 20% drop**. The four readings imply 14,865.95 kWh against a sunlight-based reference of 14,346.68 kWh. The simulated 11,892.76 kWh would warrant a meter check. The scenario leaves the recorded series and work queue untouched.

The original alerts missed every 20% uniform drop in 153 controlled hours. A new read-only check flagged 143 of them and added 128 signals in 134 paired hours from a separate Maryland site. A biased sunlight sensor also produced warnings at unchanged power. See the [paired results and limitations](docs/Helio-Evaluation.md#moderate-loss-check) before interpreting these numbers.

## Test the two failure cases

- Keep June 7 selected and ask **How much energy did Plant B generate on June 6?** Helio should answer 128,782.96 kWh from 2,112 readings and link the 22 June 6 records.
- Select **2 Jun 2020**, expand the plant-wide checks and open 12:30. All 22 units reported zero with a sunlight reading of 1.083 kW/m². No eligible peers remained. The independent plant check surfaces that disagreement for investigation.

The [analysis](docs/Helio-Evaluation.md) covers the previous release, 348 answer checks, four external PV time series, two sets of matched daylight hours, a blinded field-review sample and HTTP load tests. Actual maintenance outcomes remain unknown.

## Three-minute demo

1. Leave **7 Jun 2020** and **All plants** selected. The 16 flagged inverters form two site reviews. The chart highlights B-02's 09:30–15:15 interval.
2. Choose **Why this drop?** and follow the weather reference. Open **Evidence** to see the source rows. Ask “Why did B-02 drop and has it happened before?” to combine recurrence and interval evidence.
3. Click **Simulate** and select **50%**. The estimated gap moves from 64.69 to 62.85 MWh. Generation stays at 283.67 MWh. Restore the 70% policy. Provisional results cannot create work.
4. Open **Review case** and enter “Check common curtailment and telemetry logs.” Request inspection. Select **Supervisor** to approve with a reason, then **Technician B** to record an outcome. “Inconclusive” is appropriate without field evidence.
5. Open **Activity** to inspect the three decisions. Switch to **Viewer A**. The Plant B case, readings and notes are outside that scope. Open **Ontology** and export the visible graph.
6. For a fresh demonstration, start a separate sandbox with a new `DB_FILE`. Retain existing ledgers for audit.

## What runs

| Component | Working implementation |
| --- | --- |
| Ingestion | Four CSVs, archive pin, schema and identity checks, event-time join, gap handling, paired versioned outputs |
| Monitoring | Quarter-hour replay, HMAC-authenticated machine input in secure mode, deduplication, age checks and time-specific citations |
| Operational ontology | Seven object types, seven link types, mandatory plant markings, object sets, scoped sums and graph traversal |
| Decision logic | Leave-one-out reference, persistence windows, common-hour grouping, plant-level screening, capacity-limited prioritization and three threshold scenarios |
| Assistant | One optional local or compatible model, seven planning choices for reads, direct interval lookups, checked plans, bounded follow-ups, calculated facts and clickable references |
| Actions | Request, approve, return and close with revision checks, duplicate protection, role checks and per-plant hash chains. An [optional adapter](docs/RUNBOOK.md#maintenance-drafts) sends approved drafts to a configured intake service |
| Delivery | Node HTTP and SQLite, an owner-only Worker adapter for D1, container recipe, pull-request tests and tagged image publication |

## Reproduce the results

Run the full local suite with `npm run check`. The optional [Chromium walkthrough](docs/RELEASE.md#browser-check) exercises the interface. To inspect each part separately, run

```sh
npm run verify
npm test
python -m unittest discover -s tests
npm run evaluate
npm run evaluate:challenge
npm run evaluate:answers
npm run evaluate:stress
npm run evaluate:shadow
# Optional. Downloads 30 public daily files for a separate evaluation.
npm run evaluate:pvdaq
npm run study
npm run load:local
npm run report
```

Python 3.12 is the tested ingestion runtime. The first command verifies both derived data files and the pinned vendor files. The report runs the full replay. Two evaluation suites check the selected tool and resolve each citation against objects visible to the caller. With the local Qwen model, 16 of 24 planner calls produced accepted proposals, eight fell back to rules, two reads ran as deterministic energy queries and seven prompts were declined. See the [recorded results and limitations](docs/MODEL.md#measured-result).

| Trigger relative to peers | Qualifying intervals | Review groups | Groups with ≥3 inverters |
| --- | ---: | ---: | ---: |
| 50% | 297 | 59 | 42 |
| **70% operating policy** | **312** | **65** | **44** |
| 85% | 373 | 105 | 47 |

These counts come from [the replay report](docs/replay-report.json). The sample contains 142,917 observations over 34 days and has no work-order ground truth. A review group can contain unrelated events. Avoid translating grouping into labor savings, accuracy or recovered energy.

## Provenance

Helio is an independent project inspired by [Palantir’s Ontology architecture](https://www.palantir.com/docs/foundry/architecture-center/ontology-system). It embeds specific Apache-licensed components of [Przyval/openfoundry](https://github.com/Przyval/openfoundry) and includes a separate, optional Rust OpenFoundry export adapter. See [integration notes](docs/OPENFOUNDRY.md) and [third-party notices](THIRD_PARTY.md).

Generation and sensor measurements come from [Ani Kannal’s Solar Power Generation Data](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data). The GitHub checkout excludes both data files and includes code to regenerate them. The private offline archive includes the two derived projections. The source data remains subject to the authors’ terms. Do not upload raw records, local databases, secrets or model weights to a public repository. Follow the [publication checklist](docs/RUNBOOK.md#public-portfolio).

## Scope

This is an operational pilot using historical data, simulated personnel and real persistence. No site control system, customer tenant, maintenance vendor, production identity provider or commercial model is connected. Deployment hardening and validation with a plant operator remain before field use.
