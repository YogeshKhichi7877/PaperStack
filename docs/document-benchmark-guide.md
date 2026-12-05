# Offline document benchmark

This runner measures PDF parsing/OCR and rule segmentation against an independently
checked reference. It does not exercise AI refinement, Redis, MongoDB, Cloudinary,
admin review or publication. It does not read `.env` or contact the production API.

Keep PDFs, reference text and output outside Git (for example under `.cache`).
Use only papers you are authorized to process. Do not generate expected answers
from parser output: that would hide extraction mistakes. A person must compare
the expected question text, subparts and page references against the original PDF.

Create a manifest beside the PDFs, using this shape:

```json
{
  "version": 1,
  "kind": "authorized-real",
  "cases": [{
    "id": "paper-one",
    "pdf": "paper-one.pdf",
    "sha256": "REPLACE_WITH_THE_64_CHARACTER_LOWERCASE_SHA256",
    "permission": "Record the actual permission basis here",
    "verifiedBy": "Name of the person who checked the reference",
    "expected": [{
      "number": "1",
      "text": "Q1. Include the complete original question, all subparts and symbols.",
      "parts": ["Include an exact distinctive excerpt from each subpart"],
      "marks": null,
      "pages": [1],
      "alternativeTo": null
    }]
  }]
}
```

The example is a template, not a valid benchmark dataset. Include every main
question, not just easy questions. Numbers must be unique; use the pipeline's
section labels for papers that restart numbering. Preserve OR instructions in
the full text. `marks: null` means unmeasured, not correct. Pages and alternative
relationships can be omitted if genuinely unknown. A fully checked corpus should
include them. Include digital, scanned, mixed, multi-page, formula and diagram
cases; this tool does not visually score diagram fidelity.

Compute each PDF hash with `(Get-FileHash -Algorithm SHA256 -LiteralPath
'path-to-paper.pdf').Hash.ToLowerInvariant()` in PowerShell. Paths in the manifest
must be relative and stay inside its directory, including after resolving links.
The runner checks every hash before parsing and refuses existing output folders.

From the repository root, with the pinned parser and offline models installed:

```powershell
$env:DOCUMENT_PYTHON='D:\PaperStack\.cache\document-engine-venv\Scripts\python.exe'
$env:DOCUMENT_MODELS_DIR='D:\PaperStack\.cache\document-models'
npm.cmd run documents:benchmark --prefix server -- --manifest .cache/checked-corpus/manifest.json --output .cache/checked-corpus/run-001
```

The output includes the checked manifest, raw parser artifacts, candidate
structure and `report.json`. Treat these files as private document content. A
non-zero exit status indicates setup errors, parser failure or mismatched results.
Duplicate detected numbers are ambiguous failures rather than multiple correct
matches. Full text comparison ignores whitespace only: `²` and `2`, or `≤` and
`<`, are different. Missing/extra questions, subparts and known page/mark/OR
mismatches are reported. Unassigned substantive source blocks also fail a case.
The aggregate `realPaperAccuracy` stays null: a passing case set is not a
statistically established accuracy rate or permission to auto-publish questions.

For a reproducible synthetic smoke test, generate a new folder first:

```powershell
& $env:DOCUMENT_PYTHON document-engine/tests/generate_benchmark_fixture.py .cache/my-synthetic-benchmark
npm.cmd run documents:benchmark --prefix server -- --manifest .cache/my-synthetic-benchmark/manifest.json --output .cache/my-synthetic-benchmark/results
```

On 2026-11-29, this synthetic digital PDF passed through the actual parser: one
expected question, one complete text match, correct page and no extra questions.
The parser call took about 118 seconds on this local machine, including process
startup. This single measurement is not a production performance benchmark.
No authorized, manually verified real-paper corpus was available for this run.
