"""Validate a complete source snapshot, join on plant + time, publish deidentified evidence."""
import argparse
import csv
import hashlib
import io
import json
import math
import os
import statistics
import subprocess
import tempfile
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://api.kaggle.com/v1/datasets/download/anikannal/solar-power-generation-data'
PIN = 'fecbfdd22aca74bd5e89c56e7ef5de4a06a02e00bc5125e6fd64ff3855690c32'
RULE = 'peer-ac-v1'
LIMITS = (50, 70, 85)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def rows(archive, name, plant, column, stamp_format):
    info = archive.getinfo(name)
    require(info.file_size <= 100_000_000, 'Oversized member')
    with archive.open(info) as raw:
        records = csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig', newline=''))
        require({'DATE_TIME', 'SOURCE_KEY', 'PLANT_ID', column} <= set(records.fieldnames), name)
        for n, row in enumerate(records, 2):
            ts = datetime.strptime(row['DATE_TIME'], stamp_format)
            value = float(row[column])
            require(row['PLANT_ID'] == plant and row['SOURCE_KEY'].strip(), f'Key {name}:{n}')
            require(ts.minute % 15 == ts.second == 0, f'Cadence {name}:{n}')
            require(math.isfinite(value) and 0 <= value <= (5000 if column == 'AC_POWER' else 3),
                    f'Range {name}:{n}')
            yield ts, row['SOURCE_KEY'], value, n


def episodes(points, threshold):
    """points = 96 x (measured, median, irradiance, data line, sensor line, peers)."""
    found, current = [], []
    for i, (ac, reference, sun, *_) in enumerate([*points, (None, None, None)]):
        if (ac is not None and sun is not None and sun >= .1 and reference is not None
                and reference >= 200 and ac < threshold / 100 * reference):
            current.append(i)
            continue
        if len(current) >= 4:
            actual = sum(points[j][0] for j in current) / 4
            target = sum(points[j][1] for j in current) / 4
            first = points[current[0]]
            found.append(dict(start=current[0], end=i, kwh=round(target-actual, 2),
                              actual=round(actual, 2), expected=round(target, 2),
                              peers=min(points[j][5] for j in current), genLine=first[3],
                              weatherLine=first[4], sun=round(statistics.mean(points[j][2] for j in current), 3)))
        current = []
    return found


def hourly(points, col):
    # Mean from complete hours only. A hole must appear as a hole in the chart.
    out = []
    for hour in range(5, 20):
        values = [points[i][col] for i in range(4*hour, 4*hour+4)]
        out.append(None if None in values else round(sum(values)/4, 3 if col == 2 else 1))
    return out


def transform(source, previous=None, frames=None):
    doc = dict(version=1, policy=RULE, source=sha(source), plants={}, days={})
    with zipfile.ZipFile(io.BytesIO(source)) as z:
        require(len(set(z.namelist())) == len(z.namelist()), 'Duplicate files')
        for number, site, pid in [(1, 'A', '4135001'), (2, 'B', '4136001')]:
            prefix = f'Plant_{number}_'
            iso = '%Y-%m-%d %H:%M:%S'
            weather, output, keys, sensors = {}, defaultdict(dict), set(), set()
            for t, key, v, n in rows(z, prefix+'Weather_Sensor_Data.csv', pid, 'IRRADIATION', iso):
                require(t not in weather, 'Duplicate sensor time')
                sensors.add(key)
                weather[t] = (v, n)
            for t, key, v, n in rows(z, prefix+'Generation_Data.csv', pid, 'AC_POWER',
                                     '%d-%m-%Y %H:%M' if site == 'A' else iso):
                require(key not in output[t], 'Duplicate inverter reading')
                output[t][key] = (v, n)
                keys.add(key)
            require(len(keys) == 22 and len(sensors) == 1, 'Review asset mapping before ingest')
            aliases = {key: f'{site}-{i:02d}' for i, key in enumerate(sorted(keys), 1)}
            devices = {alias: sha(key.encode())[:16] for key, alias in aliases.items()}
            doc['plants'][site] = dict(id=pid, devices=devices, sensor=sha(next(iter(sensors)).encode())[:16],
                                       gen=sum(map(len, output.values())), weather=len(weather))
            start = min(min(weather), min(output)).replace(hour=0, minute=0)
            end = max(max(weather), max(output))
            require((end-start).days < 370, 'Batch too long')
            while start <= end:
                day = start.date().isoformat()
                ticks = [start+timedelta(minutes=15*i) for i in range(96)]
                if frames is not None:
                    frames.setdefault(day, {})[site] = [
                        [{aliases[k]: v for k, (v, _) in output.get(t, {}).items()},
                         weather.get(t, (None, None))[0]] for t in ticks]
                assets = {}
                for key, alias in aliases.items():
                    points = []
                    for t in ticks:
                        values = output.get(t, {})
                        peers = [val[0] for other, val in values.items() if other != key and val[0] > 0]
                        measured, line = values.get(key, (None, None))
                        sun, met = weather.get(t, (None, None))
                        points.append((measured, statistics.median(peers) if len(peers) >= 10 else None,
                                       sun, line, met, len(peers)))
                    # Night visual reference is left null when insufficient peers exist.
                    cases = {str(k): ev for k in LIMITS if (ev := episodes(points, k))}
                    assets[alias] = dict(readings=sum(p[0] is not None for p in points),
                        energy=round(sum(p[0] for p in points if p[0] is not None)/4, 2),
                        actual=hourly(points, 0), baseline=hourly(points, 1), cases=cases)
                doc['days'].setdefault(day, {})[site] = dict(
                    sun=hourly(points, 2), weatherCount=sum(t in weather for t in ticks), assets=assets)
                start += timedelta(days=1)
    require(all(len(d) == 2 for d in doc['days'].values()), 'Plant dates disagree')
    if previous:
        for site in ('A', 'B'):
            for field in ('devices', 'sensor'):
                require(doc['plants'][site][field] == previous['plants'][site][field], 'Asset identity drift')
        for day, value in previous['days'].items():
            require(doc['days'].get(day) == value, 'Historical revision. Reconcile orders before a new release.')
    return doc


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--zip', type=Path)
    parser.add_argument('--sha256', default=PIN)
    parser.add_argument('--out', type=Path, default=ROOT/'data/replay.json')
    args = parser.parse_args()
    if args.zip:
        source = args.zip.read_bytes()
    else:
        with urllib.request.urlopen(URL, timeout=60) as r:
            source = r.read(25_000_001)
    require(len(source) <= 25_000_000 and sha(source) == args.sha256, 'Check upstream archive SHA-256')
    previous = json.loads(args.out.read_text()) if args.out.exists() else None
    frames = {}
    result = transform(source, previous, frames)
    # Send the validated readings over stdin. Only derived aggregates leave this step.
    request = {'source': result['source'], 'plants': result['plants'], 'days': frames}
    timeline = subprocess.run(['node', str(ROOT/'tools/timeline.mjs')],
                              input=json.dumps(request, sort_keys=True, allow_nan=False).encode(),
                              stdout=subprocess.PIPE, check=True).stdout
    content = json.dumps(result, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    args.out.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile(dir=args.out.parent, delete=False) as f:
        f.write(content)
    with tempfile.NamedTemporaryFile(dir=args.out.parent, delete=False) as t:
        t.write(timeline)
    # NamedTemporaryFile creates files readable only by their owner (0600).
    # The snapshots are public data that the container reads as another user,
    # so give them normal read permissions before moving them into place.
    os.chmod(t.name, 0o644)
    os.chmod(f.name, 0o644)
    os.replace(t.name, args.out.with_name('monitor.json'))
    os.replace(f.name, args.out)
    print(len(result['days']), 'days', sha(content))


if __name__ == '__main__':
    main()
