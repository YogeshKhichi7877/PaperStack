# Parser dependencies and model provenance

The exact resolved Python versions are in `requirements-parser.txt`. The wheel
metadata inventory and wheel SHA-256 values are in `dependency-inventory.json`.
Resolution and local testing target **Windows, Python 3.12**. Linux/Render wheel
resolution is a separate release gate; this is not a verified Linux lockfile.

## Selected models

| Purpose | Source | Revision / identity | Licence |
| --- | --- | --- | --- |
| Page layout | docling-project/docling-layout-heron | 8f39ad3c0b4c58e9c2d2c84a38465abf757272d8 | Apache-2.0 |
| Table structure, accurate | docling-project/docling-models | fc0f2d45e2218ea24bce5045f58a389aed16dc23 (v2.3.0) | CDLA-Permissive-2.0 |
| OCR detection/recognition/orientation | RapidOCR 3.10.0 wheel, bundled PP-OCRv6 small and legacy orientation ONNX files | Three explicit hashes in app/model_assets.py | Apache-2.0 |

Model licence evidence: [Heron model card](https://huggingface.co/docling-project/docling-layout-heron/blob/8f39ad3c0b4c58e9c2d2c84a38465abf757272d8/README.md),
[table model card](https://huggingface.co/docling-project/docling-models/blob/fc0f2d45e2218ea24bce5045f58a389aed16dc23/README.md),
[RapidOCR model notice](https://github.com/RapidAI/RapidOCR/blob/main/python/MODEL_LICENSES.md).
The OCR hashes were also checked against the actual pinned wheel before use.

Provisioning downloads only listed files from immutable model revisions. It
retains upstream model cards and records file hashes in a local manifest.
Inference verifies the manifest and requires local model artifacts, with Hugging
Face offline mode enabled. OCR uses explicit paths to bundled, hash-checked
weights. No formula-generation or picture-description model is enabled.

OCR is configured for English; this does not constitute language detection or
validated Hindi/other-script accuracy. Dictionaries stored inside the selected
ONNX weights are part of those artifacts. No external fonts or dictionary files
are downloaded by PaperStack. OCR visualization is not invoked.

## Redistribution notes

Docling, Docling Core, Docling Parse and IBM model runtime code declare MIT;
RapidOCR code declares Apache-2.0. Package licensing is separate from model
weight licensing. Keep copyright, licence and attribution files with distributed
packages/models, including their bundled third-party notices.

The resolved dependency inventory also contains MPL-2.0 files (certifi/tqdm),
binary dependency notices (for example PDFium and GEOS), and SciPy's GCC runtime
exception. SciPy's runtime notice is **GPL-3.0-or-later WITH GCC-exception-3.1**;
it must not be summarized as a blanket GPL licence for PaperStack. No vendored
package sources are modified. Review the actual Linux wheel notices again before
redistributing a production worker image. No PyMuPDF dependency was introduced.

Large wheels, model files, generated PDFs and local setup logs remain in ignored
`.cache` storage. Neither third-party models nor academic PDFs are added to Git.
