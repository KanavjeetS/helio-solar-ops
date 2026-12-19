# Sources and distribution

| Material | Source | Distribution |
| --- | --- | --- |
| OpenFoundry TypeScript engine | [Przyval/openfoundry](https://github.com/Przyval/openfoundry/tree/96ff1dea5df01a8f5a8c40ffd21efac2f7239ac1) | Five source files, ESM adaptation and [Apache-2.0 notice](vendor/openfoundry/NOTICE.md) |
| Inter variable font | [Inter](https://github.com/rsms/inter) | WOFF2 and the [SIL Open Font License](web/inter-license.txt) |
| Solar generation and weather | [Ani Kannal on Kaggle](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data) | Derived replay and interval statistics in the private bundle. The GitHub archive omits both full projections and the original CSVs. The public demo uses aggregate readings, aliases and derived evidence in [metrics.json](web/metrics.json). Author retains rights to the original files. No license to redistribute raw data is asserted. |
| Qwen language model | [Qwen2.5 1.5B Instruct GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) | Optional separate download by the operator. No weights are bundled. |
| llama-cpp-python | [Project](https://github.com/abetlen/llama-cpp-python) | Optional install through the pinned requirements file |
| Rust OpenFoundry service | [Source contract](https://github.com/u485349-coder/OpenFoundry/tree/37cf492b2cc8d2b5bb83c9a0d48979ecceb8ccda) | Independently implemented export client. No Rust source bundled. |
| Palantir architecture and training | [Ontology](https://www.palantir.com/docs/foundry/architecture-center/ontology-system) and [Workshop](https://www.palantir.com/docs/foundry/workshop/getting-started) | Design references only. No proprietary code, branding, accounts or access rights are included. |

The solar horizon is an AI-generated illustration. It does not depict either plant. The cover and link preview use that artwork. The walkthrough records the running dashboard. The [interval graphic](docs/intervals.svg) uses the Plant B threshold sets for the four quarter hours starting at 09:30 IST on 7 June 2020.

Helio is an independent portfolio implementation. No open-source license is selected on the owner’s behalf for original application code. Choose one deliberately before offering that code for reuse. Keep upstream licenses and attribution intact.

## Evaluation data

The optional evaluation imports three CSVs from [PVAnalytics 0.2.2](https://pypi.org/project/pvanalytics/0.2.2/) by the [PVAnalytics contributors](https://github.com/pvlib/pvanalytics). These include a normalized PV Fleets trace with inserted stale periods and NREL RSF II and SERF West examples. The script pins the wheel and reads the CSVs in memory. The wheel, library implementation and raw observations are excluded from this repository. Respect the original data owners' terms. Results and processing assumptions appear in [the evaluation](docs/Helio-Evaluation.md).

The moderate-loss evaluation uses June 2017 measurements from NIST Ground 1, system 4902, via [Photovoltaic Data Acquisition (PVDAQ) Public Datasets](https://data.openei.org/submissions/4568), Deline and colleagues, OEDI, [DOI 10.25984/1846021](https://doi.org/10.25984/1846021). See the [NIST array description](https://nvlpubs.nist.gov/nistpubs/jres/122/jres.122.040.pdf) for site context. The [retrieval script](tools/pvdaq.py) pins the 30 OEDI files together. Only aggregate results, experiment settings and exception timestamps are included. The source observations and model weights remain outside the distribution.
