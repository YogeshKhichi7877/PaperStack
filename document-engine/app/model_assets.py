"""Pinned, local-only model selection. Inference never provisions models."""
import hashlib
import json
from pathlib import Path

LAYOUT_REVISION = "8f39ad3c0b4c58e9c2d2c84a38465abf757272d8"
TABLE_REVISION = "fc0f2d45e2218ea24bce5045f58a389aed16dc23"
MODEL_RELEASES = [
    {"repo": "docling-project/docling-layout-heron", "revision": LAYOUT_REVISION, "license": "Apache-2.0",
     "files": ["README.md", "config.json", "preprocessor_config.json", "model.safetensors"]},
    {"repo": "docling-project/docling-models", "revision": TABLE_REVISION, "license": "CDLA-Permissive-2.0",
     "files": ["README.md", "model_artifacts/tableformer/accurate/tm_config.json", "model_artifacts/tableformer/accurate/tableformer_accurate.safetensors"]},
]
OCR_HASHES = {
    "PP-OCRv6_det_small.onnx": "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
    "PP-OCRv6_rec_small.onnx": "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884",
    "ch_ppocr_mobile_v2.0_cls_mobile.onnx": "e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c",
}


def verify_ocr_models(root):
    for name, digest in OCR_HASHES.items():
        file = root / name
        if not file.is_file() or sha256(file) != digest:
            raise ValueError("OCR_MODEL_CHECKSUM_MISMATCH")


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_models(root: Path):
    root = root.resolve()
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("releases") != MODEL_RELEASES:
        raise ValueError("MODEL_RELEASE_MISMATCH")
    required = {release["repo"].replace("/", "--") + "/" + name for release in MODEL_RELEASES for name in release["files"]}
    if set(manifest.get("files", {})) != required:
        raise ValueError("MODEL_MANIFEST_INCOMPLETE")
    for name, digest in manifest["files"].items():
        file = (root / name).resolve()
        if not file.is_relative_to(root) or not file.is_file() or sha256(file) != digest:
            raise ValueError("MODEL_CHECKSUM_MISMATCH")
    return root
