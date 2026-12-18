"""Generate independent aggregate checks from the original ZIP. No Helio imports."""
import argparse
import csv
import hashlib
import io
import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_EVEN
from pathlib import Path
from zipfile import ZipFile

PIN = "fecbfdd22aca74bd5e89c56e7ef5de4a06a02e00bc5125e6fd64ff3855690c32"
CENT = Decimal("0.01")


def build(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != PIN:
        raise ValueError("Unexpected source")
    cases = []
    with ZipFile(path) as archive:
        for index, site in enumerate("AB", 1):
            days, frames = defaultdict(list), defaultdict(list)
            member = f"Plant_{index}_Generation_Data.csv"
            with archive.open(member) as f:
                for r in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                    d, t = r["DATE_TIME"].split()
                    if index == 1:
                        d = "-".join(reversed(d.split("-")))
                    kw = Decimal(r["AC_POWER"])
                    frames[d, t[:5]].append(kw)
                    days[d, r["SOURCE_KEY"]].append(kw)
            assets = sorted({k for _, k in days})
            assert len(assets) == 22 and sum(map(len, days.values())) == [68778, 67698][index-1]
            plant = "Plant " + site

            def energy(question, dates, alias=None):
                keys = [assets[alias-1]] if alias else assets
                cells = [days[d, k] for d in dates for k in keys]
                total = sum((sum(v, Decimal(0)) / 4).quantize(CENT, ROUND_HALF_EVEN) for v in cells)
                cases.append(dict(question=question, kind="week" if len(dates) > 1 else
                                  "device" if alias else "plant", site=site, days=dates,
                                  asset=f"{site}-{alias:02}" if alias else None,
                                  value=float(total) if any(cells) else None, observed=sum(map(len, cells)), possible=96*len(cells)))

            def interval(q, d, t, unit):
                values = frames[d, t]
                total = sum(values)/ (4 if unit == "kWh" else 1)
                cases.append(dict(question=q, kind=unit, site=site, days=[d], time=t,
                                  value=float(total) if values else None, observed=len(values)))

            for i, d in enumerate(sorted({d for d, k in days})):
                dt = date.fromisoformat(d)
                month = ("May" if dt.month == 5 else "June")
                when = [d, f"{month} {dt.day}", f"{dt.day} {month} 2020", f"{month} {dt.day}, 2020"][i % 4]
                energy(f"How much energy did {plant} generate on {when}?", [d])
                n = (i * 7 + index) % 22 + 1
                energy(f"On {when}, what was the production of {site}-{n:02}?", [d], n)
                t = ["10:15", "14:30", "00:00", "08:45", "11:00"][i % 5]
                interval(f"What happened at {plant} at {t} on {when}?", d, t, "kW")
                interval(f"How much energy did {plant} generate at noon on {when}?", d, "12:00", "kWh")
                if i >= 6 and i % 3 == 0:
                    span = [(dt - timedelta(days=j)).isoformat() for j in range(6, -1, -1)]
                    energy(f"Energy from {plant} in the last 7 days through {when}?", span)
            energy(f"How much energy did {site}-02 produce last week?",
                   [f"2020-05-{i}" for i in range(25, 32)], 2)
            energy(f"How much energy did {plant} generate on June 6?", ["2020-06-06"])
            interval(f"What happened at {plant} at 10:15 on June 6?", "2020-06-06", "10:15", "kW")
            interval(f"How much energy did {plant} generate at noon?", "2020-06-07", "12:00", "kWh")
    return dict(source=PIN, selected="2020-06-07", cases=cases)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("zip", type=Path)
    p.add_argument("--out", type=Path, default=Path("tests/oracle.json"))
    args = p.parse_args()
    args.out.write_bytes((json.dumps(build(args.zip), indent=2) + "\n").encode())
