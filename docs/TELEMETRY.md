# Reading a plant over time

## Reproduce the incident

On **7 June 2020** choose **Monitor → Plant B → Replay**. Drag back to 09:30 IST and press **Play replay**. Look at the instant below-peer count and the sustained count separately.

| Plant B local time | Observation | Operator interpretation |
| --- | --- | --- |
| 09:30 | Nine inverters below the peer threshold | A first low reading is insufficient for a flag. |
| 10:00 | Zero sustained flags | The earliest affected devices have three observations. |
| 10:15 | 22 reporting, 14,145.56 kW measured in aggregate, ten low and eight sustained | The eight have reached four consecutive low observations. Inspect shared context before requesting work. |
| 11:00 | Ten sustained | Two additional inverters now pass the duration test. |

Ask **What happened at Plant B at 10:15?** on this date and click the reference. The monitor opens the cited sample. The daily review uses the complete day and can include later devices. Its start time records the beginning of the run, while the earliest possible detection occurs on the fourth observation. The monitor always uses the 70% operating policy. No replay time is interpreted as the current time.

## Test signed input without hardware

Use Node 24 and Python 3.12. In a code-only checkout, first rebuild the dataset per the README. Stop any other local instance on port 8787. The following POSIX commands use a new, private directory outside the repository. Choose another directory if it already exists.

```sh
python tools/issue.py "$HOME/.helio-demo-11"
export IDENTITIES="$HOME/.helio-demo-11/principals.json"
export FEED_KEYS="$HOME/.helio-demo-11/simulation.json"
export DB_FILE="$HOME/.helio-demo-11/operations.sqlite"
MODE=secure npm start
```

In another terminal, from the same repository, run

```sh
curl --fail http://127.0.0.1:8787/readyz
FEED_KEYS="$HOME/.helio-demo-11/simulation.json" node tools/frame.mjs B --simulate
```

At [the local dashboard](http://127.0.0.1:8787), sign in with the contents of `field-b.token` from the private directory. Choose **Monitor → Incoming**. Expect eight quarter-hour samples marked as simulated. Ask **Latest Plant B readings?**. Open a separate private session as `viewer.token` and confirm that Plant B is unavailable. Sending the same eight bodies a second time within the same quarter-hour returns duplicate receipts.

The simulator sets four units to zero. The assumed radiation is artificial, even at night. Across local midnight the consecutive count resets, so the number of sustained flags depends on the time of the test. The private hosted demo and local role-switching sandbox cannot ingest data. Their disconnected state is intentional.

## Collector contract

The authenticated Node service reads `FEED_KEYS` at startup. It points to a protected JSON map keyed by site alias. Each value has a unique 32-byte random `key` encoded as 64 lowercase hexadecimal characters and an explicit `kind` of `simulation` or `plant`. A sender should have only its own key. Issue separate keys and use a separate database for any physical pilot. The sender cannot choose the origin label in a packet. Human tokens cannot substitute for feed keys.

- Send a machine request to `POST /ingest/v1/interval` with no `Origin` header, media type `application/json` and a UTF-8 body of at most 4,096 bytes. Use HTTPS outside a loopback test. The reference client supports `COLLECTOR_URL` and `node tools/frame.mjs B /private/reading.json`.
- Include exactly four body fields. The string `plantId` is `4135001` for A or `4136001` for B. The integer `at` is Unix milliseconds on a UTC 15-minute boundary in the past 24 hours. The object `ac` maps registered site aliases such as `B-02` to numeric readings from 0 through 5,000 kW. Omit missing devices. The number `sun` is the irradiance proxy from 0 through 3, or JSON null when missing.
- Set `x-helio-plant` to A or B and `x-helio-sent` to the sender’s 13-digit Unix milliseconds within five minutes of the receiver. For `x-helio-signature` use lowercase hex HMAC-SHA256 with the decoded key over the following fields joined by single LF bytes, with no additional newline after the body.

```text
helio-v1
POST
/ingest/v1/interval
<site>
<sent>
<exact JSON body>
```

| HTTP result | Sender action |
| --- | --- |
| 201 | Store the digest and timestamp as a new receipt. |
| 200 | Same body already recorded. Treat as success. |
| 401 | Check clock, site and key. Re-sign the identical body after resolving the issue. |
| 409 | Same site, origin and time with different bytes. Quarantine and reconcile at the source. |
| 413, 415 or 422 | Correct the size, media type or data contract before retrying. |
| 429 or transient server error | Back off and re-sign the original body. Stop when the event ages out. |

Retain the original serialized bytes for retries, since even changed whitespace changes the digest. An HMAC authenticates a key holder. It cannot prove sensor accuracy, time synchronization or the accuracy of the upstream equipment map.

## Operational boundaries

The collector stores derived measurements, the low-device list and a body digest in SQLite. Each successful new interval prunes entries older than seven days for that site and origin. Idle streams need a separate retention job for a hard deletion deadline. The reader takes the most recent 96 stored observations in time order. A gap or local date change breaks persistence. Late arrivals can change the reconstructed sequence. Values older than 30 minutes are marked stale. The unpinned incoming panel refreshes every 15 seconds. A cited sample stays pinned until the monitor is reopened.

Incoming telemetry is read-only. It cannot change the historical archive, approve a ticket or issue equipment commands. Any conversion to a work queue needs a separate evidence version, late-data policy, correction workflow and operator sign-off. Before a field connection, reconcile aliases, units and time zones against the site registry, test key rotation and outage recovery, and configure an isolated network endpoint with TLS and rate limits.

## Independent plant screening

A separate screen runs alongside the 70% peer detector. With at least 90% of registered devices reporting and irradiance of at least 0.30 kW/m², a measured zero from every registered device prompts an immediate check. At least half of all registered devices reporting zero for two successive samples also warrants review. A partial feed never becomes an all-zero plant. Legacy feed rows without a zero count return unknown.

For the replay, fit a per-device kW per kW/m² factor using the median positive ratio on full-coverage samples with irradiance ≥0.35 during May 15–21. The slope requires 20 samples and becomes available on May 22. Multiplying it by the current irradiance and reporting count produces a rough reference. Output below 40% for two consecutive intervals raises a check. Output below 60% for four consecutive intervals raises an advisory. Runs restart at gaps or local midnight. A continuing advisory after an urgent alert does not open a second notification. These indicators cannot distinguish curtailment, weather, communication failures, clipping or equipment faults.

A signed incoming source has no replay-derived slope. A site engineer can set a separately validated positive numeric `slope` in that plant’s private feed configuration. Its units follow the replay convention. Without it, widespread-zero checks still work. The dashboard also highlights repeated equal positive readings on a complete aggregate after four samples. Flat production can be legitimate. Verify the meter log before escalation. The external benchmark uses the same persistence function on one normalized trace. Its conditions differ from the rounded aggregate in the app.

## Read-only moderate-loss check

The replay estimates output per device at nine sunlight levels, 0.40 to 1.20 kW/m² in steps of 0.10. Only the first seven days contribute. Require at least 40 complete daylight samples across four days. For each level take the median of per-device power divided by irradiance from samples within ±0.15 kW/m², with at least 12 examples on three days. Exclude nighttime, gaps, zero devices and individual peer lows. Unsupported bands stay unavailable. Evaluate only after the calibration period.

Each plant keeps four consecutive 15-minute readings from one local day. Each must have full reporting, no zero or low devices and a supported sunlight value of 0.35–1.25 kW/m². Compute the ratio of summed power to summed local expectations. A watch requires a ratio of 60–86%, at least three readings at or below 90% and every reading between 50% and 100% of expectation. A gap, invalid observation or date boundary resets the window. In replay, **Simulate a 20% drop** scales power for comparison without changing the inputs. Watches cannot initiate cases, approve work or send maintenance drafts.

For a signed source the check defaults off. To commission it, validate the device count, metering and expected per-device output independently. Set `performanceCheck` to JSON `true` and provide a numeric `slope` above zero and at most 10,000 for that site inside `FEED_KEYS`. Restart the receiver. This uses the constant supplied slope for every supported level. It never reuses the historical curve. The [historical results](Helio-Evaluation.md#moderate-loss-check) do not validate that field configuration. Incoming readings have no simulation. Set the flag to `false` and restart to disable this check.

Verify readings with a separate meter and check curtailment instructions before interpreting any watch. A sunlight sensor reading 25% high can mimic the ratio of a 20% production loss.

### Separate the telemetry and decision databases (optional secure Node mode)

With no `FEED_DB_FILE`, an installation with no previous dedicated-store binding continues to use its original shared ledger. New collectors can set an absolute, **nonexistent** private file for `FEED_DB_FILE`; the server creates it exclusively (0600 on POSIX), initializes the intervals schema, and records a matching store ID in both WAL databases before it listens. Misconfigured, missing or mismatched stores fail closed. A preexisting shared store containing any telemetry is rejected rather than implicitly migrated; it can safely continue in shared mode. A previously bound installation cannot silently fall back to the shared file by dropping this setting. Existing file permissions must still be managed by the operator (including directory, WAL and backups). The store ID is an identity check, not a cryptographic attestation or a guarantee of backup freshness.

Signed receipts and retries use **only** the selected telemetry store; decisions and their audit heads use **only** the operations store. A failed feed insert cannot partially commit a decision. There is no distributed transaction or promise of a single cross-database instant. Isolating these independent writes avoids invalidating ledger verification on each telemetry insert; other writers to the operations database still trigger conservative re-verification. The hosted read-only demonstration is unaffected.

Back up the two files separately with SQLite's backup interfaces from a quiesced, known state; verify row counts, latest feed times, a signed duplicate receipt and the trusted operations checkpoint on restore. Do not copy active WAL database files piecemeal. Keep the operating mode, keys and binding with both backups. If interrupted between creation of a new telemetry file and operations binding, the code refuses to adopt or overwrite the orphan: preserve it for inspection, then use a fresh filename if the operations ledger is demonstrably unbound. To roll back a new cutover, stop writers, retain **both** stores and restore a previously verified matching pre-cutover application and backup set; this does not transfer newer telemetry or decisions. No automatic merge, switchback or in-place history migration is provided. For an existing populated shared collector, keep shared mode unless you have an independently reconciled offline migration.
