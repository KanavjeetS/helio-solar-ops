# Helio | Solar maintenance decision desk

**A forward-deployed engineering case study for Kanav Jeet Singh**

## Explore the dashboard

Open the replay on 7 June and select B-02. Choose a fleet metric to compare seven days. Search the review queue for B-14, then return to B-02. Select an hour on the chart to inspect its quarter-hour evidence. The peer line can be hidden to isolate actual output. Close the monitor, press **/** and ask **What happened at Plant B at 10:15?** Follow the citation, then open **Ontology** to inspect a linked record.

On the public dashboard each visitor can practice a request, approval and closure. Refreshing the page clears that visitor’s decisions. Enter only fictional notes. For a persistent history use the local backend. For a real access-control test use separate authenticated accounts.

## The decision

The proposed customer is an Indian solar operations contractor responsible for several plants. The control-room operator sees low output from a group of inverters. Opening one ticket per alarm can bury the shared event. Waiting can also hide a genuine equipment issue. The operator needs a quick way to decide which evidence to check and which cases deserve a supervisor’s attention.

The first product would be a read-only pilot on two sites with one decision workflow. The buyer is the operations head. The daily users are the control-room operator, the shift supervisor and the site technician. This is a proposed business, with no claim of a paying customer.

## What the public records show

Choose **7 Jun 2020**, **All plants**, then **B-02**.

| Observation | What it supports |
| --- | --- |
| The generation file records a zero at row 45,305 | The device reported no output at the first flagged timestamp. A zero could also reflect instrumentation. |
| Plant B weather row 2,243 aligns to 09:30 | The irradiance sensor was reporting sunlight. A single sensor cannot establish conditions at every panel. |
| The 23 consecutive quarter-hour samples extend to 15:15, exclusive | The selected interval spans 5 h 45 min. Each comparison uses at least 12 other producing inverters. |
| B-02 integrates to 0 kWh in the window. Its peer reference integrates to 5,791.08 kWh | A screening estimate under the assumed units. Recoverability is unknown. |
| Ten inverters link to the same review at Plant B | First obtain planned-work, meter and grid restriction records. A shared constraint is one hypothesis. |

The June 7 queue has a second group at Plant A involving six inverters. Filtering to that plant changes every chart, aggregate, assistant result and exported object set. The data covers 15 May through 17 June 2020. It does not report the actual cause of either event.

## Find the first moment an operator could act

In **Monitor**, choose **Plant B** and **Replay** on 7 June 2020. Move to 09:30 IST and start playback. Nine devices are already low. At 10:00 there are still no sustained flags. At 10:15 all 22 inverters report a combined 14,145.56 kW. Ten are low, and eight have remained low for the required four consecutive observations. At 11:00 ten have qualified.

Ask **What happened at Plant B at 10:15?**. Click through to the cited observation. This is the difference between a daily report backdating the start of an interval and a control-room operator knowing enough to open a review. The monitor always uses the operating rule.

Try **Latest Plant B readings?**. A disconnected sandbox declines the question. The local authenticated collector can accept signed updates in a separate stream and labels test packets as simulations. In the project, open `docs/TELEMETRY.md` for the eight-sample exercise.

## Walk the workflow

1. Select **Why this drop?** and open the weather and generation references. Use **Ontology** to follow the equipment, measurement, signal and review links.
2. Ask **Why did B-02 drop and has it happened before?** Check the dates on the referenced daily readings. The history window ends on the selected replay date.
3. Select **Simulate**. Move from the 70% operating threshold to 50%. The fleet estimate falls from 64.69 to 62.85 MWh with unchanged measured generation. Restore 70% to continue.
4. Open **Review case**. Record a reason as the operator. Select the supervisor role, verify the evidence and approve or return. A technician assigned to Plant B can close with a disposition. With these records alone, choose **Inconclusive**.
5. Inspect **Activity** and switch to **Viewer A**. Plant B disappears. Demo personas illustrate the workflow, while the secure server uses separate bearer credentials.

## Research translated into design

Palantir’s [Ontology system](https://www.palantir.com/docs/foundry/architecture-center/ontology-system) joins data, logic, actions and security around operational decisions. Its [Workshop tutorial](https://www.palantir.com/docs/foundry/workshop/getting-started) follows a flight alert inbox through triage and action. Its [action tutorial](https://www.palantir.com/docs/foundry/action-types/getting-started) separates changes to objects from simple display. The [engineer’s account of forward deployment](https://blog.palantir.com/a-day-in-the-life-of-a-palantir-forward-deployed-software-engineer-45ef2de257b1) describes working inside a customer problem and iterating with users.

| Pattern | Helio implementation |
| --- | --- |
| Semantic model | Plants own inverters. Measurements and weather support signals. Related signals share a review. |
| Business logic | Reject incomplete runs, compare working peers and calculate overlap before proposing work. |
| Actions | An operator requests review. A separate supervisor decides. A technician records an outcome. |
| Permissions | Mandatory plant labels are applied before aggregation and model retrieval. Viewers cannot see decision notes or actor IDs. |
| Learning loop | Record a disposition and compare policy versions. Changes require evaluation and human approval. |

The working implementation uses [Przyval/openfoundry](https://github.com/Przyval/openfoundry) for object queries, markings and permission ranking. A second [Rust OpenFoundry](https://github.com/u485349-coder/OpenFoundry) adapter exports a dependency-ordered plan. No Palantir account is required.

## Commercial pilot proposal

**Offer.** Charge a fixed integration fee per site followed by a subscription per monitored plant once the pilot demonstrates useful results. Start with CSV exports or a read-only historian connection. Keep work-order submission disabled during shadow operation. Agree the commercial terms only after measuring integration and support costs.

| Period | Work with the operator | Decision gate |
| --- | --- | --- |
| Week 1 | Observe both shifts, identify site IDs, check inverter ratings, time zones, units and meter ownership | Plant engineer signs the mapping and exclusions |
| Week 2 | Reconcile power estimates with a settlement meter and compare held-out alerts against the existing queue | Explain discrepancies before broadening access |
| Week 3 | Shadow the maintenance desk. Ask a second reviewer to label a random sample of flagged and unflagged intervals | Estimate false dispatch risk and missed independent faults |
| Week 4 | Review severe misses, handling time, evidence completeness and approval overrides | Continue, revise or stop using agreed operating thresholds |

**Suggested measures.** Track median minutes from alert to disposition, groups split by supervisors, accepted inspections per completed review, repeat incidents after closure, data gaps by sensor, and known faults missed on sampled shifts. Compare corresponding shifts on the same plants. A reduction in queue length alone is insufficient evidence of value.

**Hard stops.** Stop writeback if access checks fail, an asset maps to two physical devices, signatures or row counts disagree, time stamps drift, or a critical case is merged incorrectly. Keep a manual review path. Obtain local control-room approval before any operational change.

## Evidence to bring to an interview

- The batch replay produced 312 qualifying runs and 65 review groups at the selected 70% threshold. The monitor agreed with the batch calculation at all 6,528 plant-time positions when accounting for the four-sample delay. Agreement between two calculations cannot validate a real equipment fault.
- In 33 routing checks the local planner supplied 16 accepted proposals. Eight used fallback, two went directly to an energy query and seven were declined. The 348-case acceptance suite separately checks scope, dates, measurements and refusals. Only four of those 348 answers accepted a model proposal.
- On June 2 at 12:30, 22 zero readings left no comparison group. Open the daylight warning and explain why simultaneous zeros could mean a meter issue or a grid event. The project does not establish the cause.
- Signed simulation packets exercised the authenticated local service. Demonstrate the stale-reading and duplicate controls without implying access to customer telemetry. No physical site has been connected.

## Interview positioning

A defensible résumé line after you have run and can explain the project

> Developed an OpenFoundry-based solar maintenance pilot that linked 142,917 historical generation and weather records across 44 inverters, grouped 312 flagged intervals into 65 reviews, and enforced role-separated approvals with evidence-linked AI queries.

The strongest engineering tradeoff is excluding non-producing peers. This helps detect a silent inverter while neighbors are operating. It can overestimate expected output when productive devices are systematically different, and a plant-wide shutdown may leave too few peers. The independent daylight screen covers widespread zeros and severe output reductions. It missed all 153 uniform 20% reductions. A separate read-only check now catches 143 of those examples. Plant B accounts for just three trials, so broad claims about transfer would be premature.

### Demonstrate the limitation

Select 7 June and ask **Plant A at 10:15 on June 7**. Open the citation and expand **Simulate a 20% drop**. Every inverter can remain close to its peers while the whole plant falls below a local sunlight reference. Point out that the simulation leaves the recorded values and maintenance queue unchanged.

In the independent Maryland replay, 128 of 134 paired hours gained a signal after a 20% power reduction. Six were already flagged. A separate test increased measured sunlight by 25% while holding output fixed and raised 67 warnings. Request an independent meter, plant operating limits and curtailment records before attributing an equipment fault. See the [evaluation](Helio-Evaluation.md#moderate-loss-check) for the exact denominator.

Be precise about AI assistance. A small local model proposes a bounded read tool. The application computes quantities, verifies scope and supplies object references. The hosted sandbox uses deterministic routing by default. The local Qwen planner was tested separately. Describe which parts you reviewed, tested and changed yourself. Do not claim a field deployment, Palantir employment, recovered energy or a measured accuracy improvement.

[Primary dataset and usage terms](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data) · [Additional ontology learning material](https://www.palantir.com/docs/foundry/ontology/overview)
