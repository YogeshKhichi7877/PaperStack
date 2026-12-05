"""Generate an authored synthetic benchmark, never a real-paper accuracy dataset."""
import hashlib
import json
import sys
from pathlib import Path
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject


def generate(destination):
    root = Path(destination)
    root.mkdir(parents=False, exist_ok=False)
    lines = ["Q1. Explain memory paging and segmentation.",
             "Compare their advantages and describe address translation.",
             "Give one example of each method and explain your reasoning."]
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
    stream = DecodedStreamObject()
    stream.set_data(("BT /F1 12 Tf 40 700 Td " + " 0 -20 Td ".join(f"({line}) Tj" for line in lines) + " ET").encode("ascii"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    pdf = root / "native.pdf"
    writer.write(pdf)
    manifest = {"version": 1, "kind": "synthetic", "cases": [{
        "id": "native", "pdf": "native.pdf", "sha256": hashlib.sha256(pdf.read_bytes()).hexdigest(),
        "permission": "Generated synthetic fixture; no third-party paper.",
        "verifiedBy": "Authored fixture definition, not a real-paper labeler",
        "expected": [{"number": "1", "text": "\n".join(lines), "parts": [], "marks": None, "pages": [1], "alternativeTo": None}],
    }]}
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


if __name__ == "__main__":
    generate(sys.argv[1])
