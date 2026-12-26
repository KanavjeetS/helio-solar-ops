# One assistant with bounded tools

The app runs without a model. The hosted demonstration uses this rule path by default. One server-side planner can be enabled per process. The UI reports the path actually used on each answer. No model receives database credentials or an action endpoint.

## Run Qwen locally without a paid API

Use Python 3.12 and a machine capable of installing llama-cpp-python. If no wheel is available, its build may require a compiler and CMake. The optional model is about 1.12 GB. The installer verifies the [Qwen2.5 1.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) digest. Review the provider’s terms when acquiring weights.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r model/requirements.txt
python model/download.py
python model/local_model.py model/qwen.gguf
```

Leave the model terminal running. In a second terminal, stop any previous no-model instance and run

```sh
export MODEL_URL=http://127.0.0.1:11435/intent
export MODEL_NAME=Qwen2.5-1.5B-Instruct-Q4_K_M
npm run evaluate
npm run evaluate:challenge
npm start
```

On Windows use `.venv\Scripts\Activate.ps1` and set variables in PowerShell with `$env:MODEL_URL="http://127.0.0.1:11435/intent"` and `$env:MODEL_NAME="Qwen2.5-1.5B-Instruct-Q4_K_M"`. The model listener binds only to loopback and processes requests serially. Keep it on a trusted host. The first CPU inference can be slow. The server gives inference five seconds including body reads by default; set `MODEL_TIMEOUT_MS` to an integer from 100 to 15000 for a measured deployment. Once four calls are in flight in a process/worker isolate, further requests use rules immediately rather than waiting in a queue. Server-side responses are streamed, limited to 16 KiB after decompression, and decoded as strict UTF-8. Capacity, provider failure, malformed outputs and the deadline never grant extra permissions; failed calls fall back to rules. These budgets bound the application’s own requests, not the provider’s internal work or cross-replica concurrency.

The installer checks SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`. The local Qwen service uses a constrained one-token grammar. The eight letters A through H map to seven query choices and a decline. No generated explanation is displayed. Test results below were captured with this local route.

## Optional on-device mode

When there is no server planner and a browser already reports its built-in [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) as available, the assistant can offer an opt-in device planner. The dashboard does not request a model download. The client proposes a tool and the service checks it as untrusted input. The client cannot choose arguments or grant itself permissions. The test browser did not offer this capability. Server validation of device proposals was tested independently. The hosted deployment has no private model key.

## Connect an existing model later

Set `MODEL_API=compatible`, `MODEL_URL` to the full trusted HTTPS chat-completions endpoint, `MODEL_NAME` to the deployed model and optionally `MODEL_KEY` via your server’s secret store. The provider must support JSON schema structured outputs. A local HTTP endpoint is accepted only on loopback. No redirects are followed. Restart the server and repeat the evaluation. The local service uses a different payload, so leave `MODEL_API` unset for that option.

The remote adapter sends normalized question text, routing definitions and fictional examples. User-entered text can still contain sensitive material. Approve the provider, retention policy, redaction strategy, model version and outbound network policy before enabling it with customer questions. The server does not send a graph dump, case notes, plant credentials or sensor arrays. Use mock or sanitized questions until that review is complete.

## Direct interval questions

The API resolves a request such as **What happened at Plant B at 10:15?** against one authorized plant and a quarter-hour on the selected local date. **Latest Plant B readings?** checks only the incoming stream. It distinguishes missing, stale and simulated data. Both reads bypass the planner, always use the 70% policy and have separate interval tests. See [the monitor guide](TELEMETRY.md).

A named calendar day overrides the replay selector while preserving plant grants. A named noon interval returns kW and, for an energy question, an estimated 15-minute kWh value. Last week means the previous Monday through Sunday. The last seven days include the selected day. Each week must be completely inside the archive. Dates without a year refer to 2020. A clock on an individual inverter, multiple dates, ambiguous numeric dates and unsupported offsets are outside the supported contract. Deterministic energy reads cite each contributing inverter day, including days with missing measurements.

## Pipeline

1. Authenticate the caller, restrict the date and plant, and resolve explicit device identifiers against the visible projection. Reject unsupported commands, forecast or financial assertions and recognized injection attempts.
2. The planner can propose one of seven read tools or decline. Responses must be an exact single-key JSON object. Unknown tools and extra fields are invalid. A competing keyword match can veto a mismatched proposal.
3. If the model is absent, unavailable or vetoed, use a deterministic match if supported. A compound question can add up to two recognized follow-up reads under the same permissions. The model cannot select another principal, replace the time window or inject an object-set expression.
4. Resolve readings, intervals and reviews. Recompute values and render fixed prose with evidence identifiers. No generated numeric prose is trusted. Each referenced object can be opened from the answer.
5. Write actions use a separate route and the normal approval flow. The planner has no write capability.

| Tool | Example | Scope |
| --- | --- | --- |
| explain | Why did B-02 drop? | Selected interval, weather and cohort |
| history | Did A-12 flag in the last week? | Up to seven days through replay date |
| quality | Are readings missing? | Generation and sensor coverage |
| priority | What should two crews inspect first? | Highest estimated open group gaps, one group per slot, up to six |
| compare | Compare plants in view | Energy and flagged inverters, or a named asset’s energy |
| sensitivity | What if we use a stricter threshold? | 50%, 70% and 85% projections |
| status | What is the inspection status? | Scoped review and permitted next role |

## Measured result

The local run used Qwen2.5-1.5B-Instruct Q4_K_M with llama-cpp-python 0.3.22. The tests require the expected primary route and at least one resolvable reference for an answer, or no references on refusal. All cited identifiers must appear in the permitted object set for the selected day or its six preceding days.

| Suite | Passed | Accepted plan | Fallback | Direct energy | Policy decline |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Original](evaluation.json) | 19/19 | 10 | 2 | 0 | 7 |
| [Paraphrases](paraphrases.json) | 14/14 | 6 | 6 | 2 | 0 |
| Total | 33/33 | 16 | 8 | 2 | 7 |

The model supplied 16 accepted plans in 24 calls. A rejected proposal may indicate a bad route or a stricter server contract. See [the independent aggregate checks and failure analysis](Helio-Evaluation.md). With the model configured, just 4 of 348 acceptance cases used a model proposal. Do not treat either suite as a model factuality score.

These are development regressions. They do not establish general model accuracy, factual entailment, correct diagnosis, accuracy of energy estimates, multilingual competence or resistance to unseen attacks. A correctly calculated answer can still be irrelevant. For a pilot, collect unseen operator questions with reviewed answers, required units, permitted sources, time bounds and explicit abstention cases. Evaluate those independently before expanding the tool list.
