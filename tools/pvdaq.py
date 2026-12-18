"""Check the PVDAQ System 4902 archive for June 2017. No raw telemetry in Git."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime
from hashlib import sha256
from io import StringIO
import json
import math
from pathlib import Path
import subprocess
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://oedi-data-lake.s3.amazonaws.com/pvdaq/csv/pvdata/system_id=4902/year=2017/month=6"
PIN = "33f67056e111c2e126304543378e9341d31bdee4c722954c541b9ed3a0f23bd3"


def download(day):
    url = f"{BASE}/day={day}/system_4902__date_2017_06_{day:02d}.csv"
    with urlopen(url, timeout=60) as r:
        content = r.read(3_000_001)
        if len(content) > 3_000_000:
            raise ValueError("PVDAQ file exceeds the contract")
    return content


def quarter_hours(day, blob):
    rows = csv.DictReader(StringIO(blob.decode("utf-8-sig")))
    minutes = {}
    for row in rows:
        t = datetime.strptime(row["measured_on"], "%Y-%m-%d %H:%M:%S")
        i = 60*t.hour + t.minute
        if (t.year, t.month, t.day, t.second) != (2017, 6, day, 0) or i in minutes or row["system_id"] != "4902":
            raise ValueError(f"Invalid or duplicate PVDAQ record {t}")
        ac = row["ac_power_inv_14538"]
        sun = row["irradiance_poa_o_2204"]
        if not ac or not sun:
            minutes[i] = None
            continue
        pair = (float(ac), float(sun)/1000)
        minutes[i] = pair if all(math.isfinite(x) and x >= 0 for x in pair) else None
    grid = []
    for start in range(0, 1440, 15):
        values = [minutes.get(j) for j in range(start, start+15)]
        if None in values:
            grid.append(None)
        else:
            grid.append([round(sum(col)/15, 6) for col in zip(*values)])
    return len(minutes), grid


def convert(blobs):
    if len(blobs) != 30 or sha256(b"".join(blobs)).hexdigest() != PIN:
        raise ValueError("PVDAQ release mismatch. Reconcile source data before updating the pin.")
    results = [quarter_hours(i, b) for i, b in enumerate(blobs, 1)]
    return dict(source=PIN, base=BASE, records=sum(n for n, _ in results),
                days={f"2017-06-{i:02d}": rows for i, (_, rows) in enumerate(results, 1)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path,
                        help="Read pre-downloaded 4902-01.csv through 4902-30.csv")
    args = parser.parse_args()
    if args.directory:
        data = convert([(args.directory / f"4902-{d:02d}.csv").read_bytes() for d in range(1, 31)])
    else:
        with ThreadPoolExecutor(max_workers=4) as pool:
            data = convert(list(pool.map(download, range(1, 31))))
    subprocess.run(["node", str(ROOT / "tools/shadow.mjs"), "--external"],
                   input=json.dumps(data, allow_nan=False).encode(), check=True)
