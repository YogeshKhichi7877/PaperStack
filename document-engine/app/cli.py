"""Private subprocess entry point. Paths are supplied by the trusted Node worker."""
import argparse
import json
from pathlib import Path
from app.preflight import inspect_pdf, PreflightError
from app.diagnostics import report_error


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--max-bytes", type=int, required=True)
    parser.add_argument("--max-pages", type=int, required=True)
    parser.add_argument("--mode", choices=["preflight", "parse"], default="preflight")
    parser.add_argument("--models", type=Path)
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--document-id")
    parser.add_argument("--run-id")
    arguments = parser.parse_args()
    try:
        if arguments.mode == "parse":
            if not all([arguments.models, arguments.artifacts, arguments.document_id, arguments.run_id]):
                raise ValueError("PARSER_CONFIGURATION_INVALID")
            from app.docling_parser import parse_pdf
            parsed = parse_pdf(arguments.input, arguments.artifacts, arguments.document_id, arguments.run_id,
                arguments.models, arguments.max_bytes, arguments.max_pages)
            result = {"ok": True, "parsed": parsed}
        else:
            inspection = inspect_pdf(arguments.input, arguments.max_bytes, arguments.max_pages)
            result = {"ok": True, "inspection": inspection.model_dump()}
    except PreflightError as error:
        result = {"ok": False, "code": error.code}
    # Do not return document contents or exception traces to the API.
    except Exception as error:
        result = {"ok": False, "code": report_error(error, arguments.mode)}
    arguments.output.write_text(json.dumps(result, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()
