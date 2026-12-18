"""Fetch an optional local model and verify it before atomic installation."""
import hashlib
import os
import tempfile
import urllib.request
from pathlib import Path

URL = ("https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/"
       "qwen2.5-1.5b-instruct-q4_k_m.gguf")
SHA = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e"
target = Path(__file__).parent / "qwen.gguf"
if __name__ == "__main__":
    digest = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as f:
        tmp = Path(f.name)
    try:
        with urllib.request.urlopen(URL, timeout=180) as response, tmp.open('wb') as out:
            while block := response.read(1024*1024):
                digest.update(block)
                out.write(block)
                if out.tell() > 1_117_320_736:
                    raise ValueError("Unexpected size")
        if digest.hexdigest() != SHA:
            raise ValueError("Check the model release digest before continuing")
        os.replace(tmp, target)
        print("Verified", target)
    finally:
        tmp.unlink(missing_ok=True)
