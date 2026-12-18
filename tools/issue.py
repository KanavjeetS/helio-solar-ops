"""Provision random pilot identities into a brand new private directory. No tokens on stdout."""
import hashlib
import json
import os
import secrets
import sys
from pathlib import Path


def issue(directory):
    if directory.resolve().is_relative_to(Path(__file__).resolve().parents[1]):
        raise SystemExit("Choose a private directory outside this repository.")
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    identities = {}
    for name, role, sites in [('control', 'operator', 'AB'), ('lead', 'supervisor', 'AB'),
                              ('field-a', 'technician', 'A'), ('field-b', 'technician', 'B'),
                              ('viewer', 'viewer', 'A')]:
        token = secrets.token_urlsafe(36)
        identities[hashlib.sha256(token.encode()).hexdigest()] = dict(id=name, role=role, sites=list(sites))
        with (directory / (name+'.token')).open('x') as f:
            f.write(token+'\n')
    feeds = {s: dict(key=secrets.token_hex(32), kind="simulation") for s in "AB"}
    (directory / 'simulation.json').write_text(json.dumps(feeds, indent=2)+'\n')
    (directory / 'principals.json').write_text(json.dumps(identities, indent=2)+'\n')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/issue.py /private/new-directory")
    os.umask(0o077)
    issue(Path(sys.argv[1]))
