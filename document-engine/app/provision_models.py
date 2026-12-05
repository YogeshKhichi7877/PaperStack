"""Explicit setup command for pinned public models; never called during parsing."""
import argparse
import json
import urllib.request
import urllib.error
import time
from pathlib import Path
from app.model_assets import MODEL_RELEASES, sha256


def provision(root):
    root.mkdir(parents=True, exist_ok=True)
    hashes = {}
    manifest_path = root / "manifest.json"
    if manifest_path.exists():
        previous = json.loads(manifest_path.read_text(encoding="utf-8"))
        if previous.get("releases") == MODEL_RELEASES:
            hashes = previous.get("files", {})
    for release in MODEL_RELEASES:
        for name in release["files"]:
            relative = release["repo"].replace("/", "--") + "/" + name
            target = root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.is_file() and hashes.get(relative) == sha256(target):
                continue
            url = f"https://huggingface.co/{release['repo']}/resolve/{release['revision']}/{name}"
            print(f"Provisioning {relative}", flush=True)
            # Download to a sibling partial file: an interrupted setup cannot
            # replace a previously complete model with truncated bytes.
            partial = target.with_suffix(target.suffix + ".partial")
            for attempt in range(3):
                try:
                    with urllib.request.urlopen(url, timeout=120) as response, partial.open("wb") as stream:
                        size = 0
                        while chunk := response.read(1024 * 1024):
                            size += len(chunk)
                            if size > 512 * 1024 * 1024:
                                raise ValueError("MODEL_DOWNLOAD_LIMIT")
                            stream.write(chunk)
                    break
                except (urllib.error.URLError, TimeoutError):
                    if attempt == 2:
                        raise
                    time.sleep(attempt + 1)
            partial.replace(target)
            hashes[relative] = sha256(target)
            pending_manifest = root / "manifest.json.partial"
            pending_manifest.write_text(json.dumps({"releases": MODEL_RELEASES, "files": hashes}, indent=2), encoding="utf-8")
            pending_manifest.replace(manifest_path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    provision(parser.parse_args().directory.resolve())
