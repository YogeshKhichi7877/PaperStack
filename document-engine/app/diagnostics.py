"""Bounded diagnostics without source-document text or environment values."""
import json
import sys
import traceback

KNOWN = {"MODEL_RELEASE_MISMATCH", "MODEL_MANIFEST_INCOMPLETE", "MODEL_CHECKSUM_MISMATCH",
         "OCR_MODEL_CHECKSUM_MISMATCH", "PARSER_ARTIFACT_LIMIT", "PARSER_BLOCK_LIMIT"}

def report_error(error, stage, page=None):
    code = str(error) if str(error) in KNOWN else "PARSER_FAILED"
    if isinstance(error, MemoryError):
        code = "PARSER_MEMORY_LIMIT"
    elif isinstance(error, (ImportError, ModuleNotFoundError)):
        code = "PARSER_DEPENDENCY_FAILED"
    detail = {"event": "paperstack_parser_error", "stage": stage, "page": page,
              "code": code, "exception": type(error).__name__,
              "frames": [{"file": frame.filename.replace('\\', '/').split('/')[-1],
                          "line": frame.lineno, "function": frame.name}
                         for frame in traceback.extract_tb(error.__traceback__)[-12:]]}
    # Import names help identify missing packages, but never print exception
    # messages which can contain an uploaded document's text or credentials.
    if isinstance(error, ImportError):
        detail["module"] = getattr(error, "name", None)
    print(json.dumps(detail), file=sys.stderr, flush=True)
    return code
