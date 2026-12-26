"""Package the GitHub source and public display statistics without private replay files or state."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
INCLUDE = (
    ".github/workflows/*.yml", ".dockerignore", ".env.example", ".gitattributes", ".gitignore",
    "Dockerfile", "compose.yaml", "package.json", "package-lock.json", "vercel.json", "*.md", "docs/*.md",
    "src/*.mjs", "src/schema.sql", "web/app.js", "web/index.html", "web/style.css",
    "web/horizon.webp", "web/sun.svg", "web/preview.jpg", "web/metrics.json",
    "docs/helio.jpg", "docs/walkthrough.gif", "docs/intervals.svg", "tests/public_smoke.py",
    "web/inter.woff2", "web/inter-license.txt", "tests/*.test.mjs", "tests/test_ingest.py", "tests/test_pvdaq.py", "tests/browser_smoke.py", "docs/dashboard.png",
    "tools/*.py", "tools/*.mjs", "model/*.py", "model/requirements.txt",
    "vendor/openfoundry/*.ts", "vendor/openfoundry/engine.mjs", "vendor/openfoundry/LICENSE",
    "vendor/openfoundry/NOTICE.md", "vendor/openfoundry/SHA256SUMS",
    "tests/unit/*.mjs", "tests/test_ledger_query_work.py", "tests/paired-eval-cases.json", "tsconfig.json", "eslint.config.js",
    "tests/operator-cases.json", "tests/oracle.json", "docs/replay-report.json", "docs/evaluation.json",
    "docs/paraphrases.json", "docs/acceptance.json", "docs/acceptance-model.json", "docs/baseline.json",
    "docs/external.json", "docs/field-study.json", "docs/review-packet.json", "docs/stress.json",
    "docs/shadow.json", "docs/pvdaq.json",
    "docs/load.json", "docs/load-before.json"
)


def build(target):
    paths = sorted({f for pattern in INCLUDE for f in ROOT.glob(pattern)})
    with ZipFile(target, 'x', ZIP_DEFLATED, compresslevel=9) as archive:
        for f in paths:
            if not f.resolve().is_relative_to(ROOT) or f.is_symlink():
                raise ValueError(f"Untrusted product path {f}")
            name = f.relative_to(ROOT).as_posix()
            content = f.read_bytes()
            if name == "docs/Helio-Field-Guide.md":
                content = re.sub(rb"\[Open the private dashboard\]\([^)]+\) or run", b"Run", content)
            if name == ".gitignore" and b"/data/replay.json" not in content:
                content += b"\n/data/replay.json\n/data/monitor.json\n"
            if b".chatgpt" + b".site" in content or b"appg" + b"prj_" in content:
                raise ValueError(f"Remove private reference in {name}")
            archive.writestr(name, content)
    print(f"Created {target}. Review the source and third-party notices before publishing.")


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) == 2 else 'helio-public-source.zip')
