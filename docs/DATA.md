# Data contract and replay

## Pinned source

[Ani Kannal, Solar Power Generation Data](https://www.kaggle.com/datasets/anikannal/solar-power-generation-data), two Indian plants, May 15 through June 17, 2020. This is a static public dataset. The author retains rights to the source files. The full package contains hourly statistics, event windows, source pointers and a quarter-hour timeline. The code-only archive regenerates both outputs. Source CSVs and the original archive are excluded.

| Site | Source plant | Inverters | Generation rows | Weather rows |
| --- | ---: | ---: | ---: | ---: |
| A | 4135001 | 22 | 68,778 | 3,182 |
| B | 4136001 | 22 | 67,698 | 3,259 |

The archive SHA-256 is `fecbfdd22aca74bd5e89c56e7ef5de4a06a02e00bc5125e6fd64ff3855690c32`. The replay JSON SHA-256 is `d572e7d651d48b0b46188363f7989cd3495e406b960a66f0e6c5fd900cc408bf`. The timeline SHA-256 is `501f03a2d12e0e91629136053c9eded6985ec6147f09ad86799221212a74d0d7`. Python computes the batch features. Node processes validated measurements on stdin to derive the timeline with the same detector used by the signed collector. Both round at published aggregation boundaries.

## Event time and detection time

For each of 6,528 plant-time combinations, the [monitor](TELEMETRY.md) tracks reporting count, aggregate AC output, irradiance, eligible count and low-device ordinals. A run first becomes detectable on sample four. Tests compare the sustained device list at every time with the daily batch windows shifted by three slots, including days with missing measurements. Agreement measures implementation consistency. Fault labels are unavailable.

## Rebuild

```sh
python tools/ingest.py
npm run verify
npm run report
```

If the endpoint requires a browser session, obtain the dataset from the linked author page and pass the original downloaded ZIP with `python tools/ingest.py --zip /path/to/archive.zip`. A mismatch must be investigated. Repacking identical CSVs changes the archive hash. Keep the original evidence version for every saved decision.

## Source and output contract

- Filenames use `Plant_{1,2}_Generation_Data.csv` and `Plant_{1,2}_Weather_Sensor_Data.csv` at the archive root. Plant 1 generation uses day-month-year and minute precision. The other three use year-month-day and seconds. Interpret naive timestamps as India local time for this replay. Confirm device clocks and interval conventions before commissioning.
- The composite key is plant, source key and 15-minute timestamp. Only one weather station is permitted per plant. Reject duplicate times, missing keys, off-grid timestamps, non-finite or out-of-range values, unexpected plants, asset identity drift or inconsistent date ranges.
- Aliases use the sorted source-key order within a plant. SHA-256 prefixes check asset stability. The fingerprints are pseudonyms. They do not provide anonymity against parties with the source.
- Use `AC_POWER` for comparisons and assume kW, with each sample representing a 15-minute average. Assume `IRRADIATION` is a kW/m² proxy. These engineering assumptions require meter validation. DC quantities and cumulative yield fields do not enter the calculation. The two plants' DC scales differ. No missing values are filled.
- For each device, exclude itself and take the median of at least ten positive other outputs at the same time and plant. Require median ≥200 kW and irradiance ≥0.1. A reading must be strictly below the selected fraction of that median. At least four consecutive eligible readings form a half-open interval. Night, missing weather, missing output and insufficient peers terminate a run.
- Estimated interval gap in kWh equals 0.25 times the sum of peer reference minus measured AC power within that interval. Generation integrates all present readings. Curves show complete hourly means for 05:00 through 19:59, plotted at hour midpoints. A missing segment is unknown. Coverage counts all expected readings, including nighttime and weather.
- Intervals at the same plant sharing at least four consecutive slots form an undirected edge. Connected components become reviews. The group window is the union span and can be longer than an individual overlap. Groups with three or more distinct devices receive a shared-event prompt. A bridge can combine two distinct physical causes.
- The 70% threshold is the only writable policy. The 50% and 85% variants are independently recomputed during ingestion. The thresholds are engineering hypotheses. No fault labels or technician notes were available to calibrate them.

## Spot-check a claim

The first sighting of B-02 on the featured interval is line 45,305 of Plant 2 generation. Line 2,243 of Plant 2 weather has the same time, 7 June at 09:30. Include the header as line 1. Check 23 slots through 15:00 inclusive, excluding B-02 from each median. The mean irradiance rounds to 0.800. The measured energy is zero and the estimated reference is 5,791.08 kWh. The application returns these row positions with the source hash.

## Updates

A new approved full ZIP can be staged by copying both current JSON files into a staging directory and running `python tools/ingest.py --zip new.zip --sha256 REVIEWED_DIGEST --out staging/replay.json`. Old days and identities must remain identical. The parser permits up to 370 calendar days and the existing two-plant inventory. Changed history requires an explicit reconciliation and a separate release. Do not delete the old snapshot to bypass validation.

Each file is replaced individually. Keep the pair in staging until both are validated. Compare row counts, hashes, time windows, detector outputs and open reviews. Retain the prior snapshot, update expected digests and fixtures through review, then restart or rebuild the serving process. Old clients receive a 409 when saving against an outdated digest. The secure Node collector is a separate read-only path. A physical connector still needs site mapping, clock checks, correction rules and retention approval.
