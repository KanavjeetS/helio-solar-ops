"""Verify the PVAnalytics wheel as data only, then pipe transient rows to Node."""
import argparse
import csv
import hashlib
import io
import json
import math
import subprocess
from datetime import datetime
from pathlib import Path
from zipfile import ZipFile

PIN = "4e5022f60aecb5948148d0ca72ca7bf849e5468c78da572e1af17bf944cf44f6"
ROOT = Path(__file__).resolve().parents[1]


def read(wheel):
    raw = wheel.read_bytes()
    if hashlib.sha256(raw).hexdigest() != PIN:
        raise ValueError("Unexpected PVAnalytics 0.2.2 wheel")
    with ZipFile(io.BytesIO(raw)) as z:
        def rows(name):
            text = z.read("pvanalytics/data/" + name + ".csv").decode()
            return list(csv.DictReader(io.StringIO(text)))

        samples = rows("ac_power_inv_2173_stale_data")
        labels = []
        for r in samples:
            assert r["stale_data_mask"] in ("True", "False")
            kw = float(r["value_normalized"]) if r["value_normalized"] else None
            assert kw is None or math.isfinite(kw)
            labels.append([int(datetime.fromisoformat(r["timestamp"]).timestamp()*1000),
                           kw, r["stale_data_mask"] == "True"])
        sites = {}
        for name, power, poa, factor, fmt in [
            ("nrel_RSF_II", "ac_power_kw_1137", "poa_irradiance__1055", 1, "%m/%d/%Y %H:%M"),
            ("serf_west_15min", "ac_power__773", "poa_irradiance__771", .001, "%Y-%m-%d %H:%M:%S"),
        ]:
            points = []
            for r in rows(name):
                at = datetime.strptime(r[""], fmt)
                value = float(r[power]) * factor
                sun = float(r[poa])/1000
                assert math.isfinite(value) and math.isfinite(sun)
                points.append([at.isoformat(), value, sun])
            assert len(points) == 480 and all(
                (datetime.fromisoformat(b[0])-datetime.fromisoformat(a[0])).total_seconds() == 900
                for a, b in zip(points, points[1:]))
            sites[name] = points
    return dict(sha256=PIN, labels=labels, sites=sites)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("wheel", type=Path)
    args = parser.parse_args()
    subprocess.run(["node", str(ROOT / "tools/external.mjs")],
                   input=json.dumps(read(args.wheel), allow_nan=False).encode(), check=True)
