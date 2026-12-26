![Helio · From power drop to inspection · Kanav Jeet Singh](docs/helio.jpg)

<p align="center">
  <a href="#run-the-demo"><strong>Run the demo</strong></a> &nbsp; · &nbsp;
  <a href="docs/Helio-Field-Guide.md">Field guide</a> &nbsp; · &nbsp;
  <a href="docs/ARCHITECTURE.md">Architecture</a> &nbsp; · &nbsp;
  <a href="docs/Helio-Evaluation.md">Evaluation</a> &nbsp; · &nbsp;
  <a href="docs/dashboard.png">Full-size screenshot</a>
</p>

The original alerts missed every 20% uniform drop in 153 controlled hours. A new read-only check flagged 143 of them.

**Ten inverters lose power at the same site. How many inspections should the operator request?** Helio groups overlapping drops into one review. Open a chart, check the weather and peer readings, then hand the evidence to a supervisor. The assistant uses the same OpenFoundry objects and links as the dashboard.

![Recorded dashboard walkthrough. Inspect the power curve, follow a linked object, ask for a timestamp and open the review.](docs/walkthrough.gif)

| Historical observations | Inverters | Review groups at 70% | Deterministic regression checks |
| :---: | :---: | :---: | :---: |
| **142,917** across 34 days | **44** across two plants | **65** for the full replay | **348** in the [test set](docs/acceptance.json) |

### What has actually been checked

- **Assistant correctness:** [Frozen 27-case operator-question regression](docs/PAIRED-EVALUATION.md) measures intent, units and exact evidence. Deterministic rules improved from 24/27 to 27/27 on this developer-authored packet; model benefit and human time savings are unproven.
- **Scale and recovery:** [Ledger/collector evidence](docs/OPERATIONS-EVIDENCE.md) exercises 12,001 synthetic decisions, signed simulated frames and a verified SQLite restore. Production operator labels and external recovery guarantees are not assumed.
- **Field validity:** historical generation and weather are real observations, but the source has no matched maintenance tickets. Screening flags are not confirmed failures; synthetic injections are not field precision or recall.

## The first decision

At **09:30 IST on 7 June 2020**, B-02 reports zero AC power in daylight. The shift operator can see a drop. Establishing persistence takes four samples. At **10:15**, ten inverters are below the threshold. Only eight have been low in all four samples.

![Plant B. B-02, 03, 04, 06, 12, 13, 14 and 20 qualify at 10:15. B-07 leaves the set while B-18 and B-19 enter later.](docs/intervals.svg)

The daily review can use the full day. The interval monitor can only use readings available at the selected time. This distinction changes when a team can reasonably act. The next step is to check the plant log for a shared constraint. The data alone cannot establish a cause.

## Run the demo

Use Node.js 24 and Python 3.12. The public build reads the checked-in [display statistics](tools/metrics.mjs). It needs no account, API key or separate dataset download.

```sh
npm ci --include=dev
npm run build
python -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open [the dashboard](http://127.0.0.1:8080). Choose **B-02** and select the 10:00 hour on its chart. Close the monitor, press **/** and ask **What happened at Plant B at 10:15?** Follow the citation to **14,145.56 kW**. Practice decisions stay in this tab and disappear on reload.

<details>
<summary><strong>Run the local backend with a persistent decision log</strong></summary>

## Rebuild the source snapshot and start

Use Node.js 24 or newer. The replay has no runtime npm dependencies. With Python 3.12, download and verify the licensed input once. The generated snapshot then works offline. From the extracted project directory run

```sh
python tools/ingest.py
npm run verify
npm start
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The default sandbox is loopback only. It writes inspection decisions to a local SQLite database. No model or API key is needed for the rule-based query path. To enable one local LLM, follow [model setup](docs/MODEL.md). The role switch is for demonstrations.

</details>

## Three-minute demo

1. Leave **7 Jun 2020** and **All plants** selected. The 16 flagged inverters form two site reviews. The chart highlights B-02's 09:30–15:15 interval.
2. Choose **Why this drop?** and follow the weather reference. Open **Evidence** to see the source rows. Ask “Why did B-02 drop and has it happened before?” to combine recurrence and interval evidence.
3. Click **Simulate** and select **50%**. The estimated gap moves from 64.69 to 62.85 MWh. Generation stays at 283.67 MWh. Restore the 70% policy. Provisional results cannot create work.
4. Open **Review case** and enter “Check common curtailment and telemetry logs.” Request inspection. Select **Supervisor** to approve with a reason, then **Technician B** to record an outcome. “Inconclusive” is appropriate without field evidence.
5. Open **Activity** to inspect the three decisions. Switch to **Viewer A**. The Plant B case, readings and notes are outside that scope. Open **Ontology** and export the visible graph.
6. Reload to clear the public practice session. For a fresh local demonstration, start a separate sandbox with a new `DB_FILE`. Retain existing ledgers for audit.

## Catch the first actionable reading

On 7 June 2020, ask **What happened at Plant B at 10:15?** Click the evidence and play the monitor from 09:30. At 10:15 ten inverters were below the peer threshold. Eight had been low for four consecutive samples. The earlier daily event start is useful for analysis, but the shift operator could only flag these eight on the fourth sample.

On the server, **Incoming** stays disconnected until a sender is configured. To run a signed eight-interval simulation with separate pilot credentials, follow the [collector walkthrough](docs/TELEMETRY.md). It cannot write to the historical review queue.

## See why a fleet can look healthy while losing power

With **7 Jun 2020** selected, ask **Plant A at 10:15 on June 7**. Open the interval citation and expand **Simulate a 20% drop**. The four readings imply 14,865.95 kWh against a sunlight-based reference of 14,346.68 kWh. The simulated 11,892.76 kWh would warrant a meter check. The scenario leaves the recorded series and work queue untouched.

The original alerts missed every 20% uniform drop in 153 controlled hours. A new read-only check flagged 143 of them and added 128 signals in 134 paired hours from a separate Maryland site. A biased sunlight sensor also produced warnings at unchanged power. See the [paired results and limitations](docs/Helio-Evaluation.md#moderate-loss-check) before interpreting these numbers.

## Test the two failure cases

- Keep June 7 selected and ask **How much energy did Plant B generate on June 6?** Helio should answer 128,782.96 kWh from 2,112 readings and link the 22 June 6 records.
- Select **2 Jun 2020**, expand the plant-wide checks and open 12:30. All 22 units reported zero with a sunlight reading of 1.083 kW/m². No eligible peers remained. The independent plant check surfaces that disagreement for investigation.

The [analysis](docs/Helio-Evaluation.md) covers the historical replay, 348 answer checks, four external PV time series, two sets of matched daylight hours, a blinded field-review sample and HTTP load tests. Actual maintenance outcomes remain unknown.

## What runs

| Component | Working implementation |
| --- | --- |
| Ingestion | Four CSVs, archive pin, schema and identity checks, event-time join, gap handling, paired versioned outputs |
| Monitoring | Quarter-hour replay, HMAC-authenticated machine input in secure mode, deduplication, age checks and time-specific citations |
| Operational ontology | Seven object types, seven link types, mandatory plant markings, object sets, scoped sums and graph traversal |
| Decision logic | Leave-one-out reference, persistence windows, common-hour grouping, plant-level screening, capacity-limited prioritization and three threshold scenarios |
| Assistant | One optional local or compatible model, seven planning choices for reads, direct interval lookups, checked plans, bounded follow-ups, calculated facts and clickable references |
| Actions | Request, approve, return and close with revision checks, duplicate protection, role checks and per-plant hash chains. An [optional adapter](docs/RUNBOOK.md#maintenance-drafts) sends approved drafts to a configured intake service |
| Delivery | Static Vercel build, Node HTTP and SQLite, an owner-only Worker adapter for D1, container recipe, pull-request tests and tagged image publication |

[OpenFoundry](docs/OPENFOUNDRY.md) · [Data contract](docs/DATA.md) · [Guardrails](GUARDRAILS.md) · [Deployment](docs/RUNBOOK.md) · [Model](docs/MODEL.md) · [Signed input](docs/TELEMETRY.md) · [Release checks](docs/RELEASE.md)

## Reproduce the results

After rebuilding the two local projections, run the full local suite with `npm run check`. The optional [Chromium walkthrough](docs/RELEASE.md#browser-check) exercises the interface. To inspect each part separately, run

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

Generation and sensor measurements come from [Ani Kannal’s Solar Power Generation Data](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data). The GitHub checkout contains derived display statistics and excludes both full replay files. The ingestion script regenerates them. The private offline archive includes the two derived projections. The source data remains subject to the authors’ terms. Do not upload raw records, local databases, secrets or model weights to a public repository. Follow the [publication checklist](docs/RUNBOOK.md#public-portfolio).

## Scope

The public experience uses historical summaries and simulated personnel. The server implementation adds persistent decisions and authenticated pilot mode. No site control system, customer tenant, maintenance vendor, production identity provider or commercial model is connected. Deployment hardening and validation with a plant operator remain before field use.

## Licence

Original Helio code is released under the MIT licence. See [LICENSE](LICENSE). The licence does not extend to the third-party material listed in [THIRD_PARTY.md](THIRD_PARTY.md), which keeps its own terms. The vendored OpenFoundry files remain under Apache-2.0 and the Inter font under the SIL Open Font License. The solar generation dataset and the evaluation data remain subject to their owners’ terms, and no licence to redistribute the raw data is asserted.
