"""Selective native/OCR conversion with one physical page per artifact."""
import json
import os
import sys
import tempfile
from pathlib import Path
from pypdf import PdfReader, PdfWriter
from app.preflight import inspect_pdf
from app.block_normalizer import normalize_page
from app.model_assets import LAYOUT_REVISION, verify_models, verify_ocr_models
from app.diagnostics import report_error

PARSER_VERSION = "paperstack-docling-v1"


def page_mode(page):
    if page.classification in {"DIGITAL_TEXT", "EMPTY"}:
        return "native"
    return "regions" if page.classification == "MIXED" else "full_ocr"


def converter_factory(models, mode):
    # Disable opportunistic network/model discovery. Missing models fail loudly.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.accelerator_options import AcceleratorOptions, AcceleratorDevice
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions, LayoutObjectDetectionOptions, OcrMode
    from docling.document_converter import DocumentConverter, PdfFormatOption
    import rapidocr
    ocr_root = Path(rapidocr.__file__).parent / "models"
    if mode != "native":
        verify_ocr_models(ocr_root)
    layout = LayoutObjectDetectionOptions.from_preset("layout_heron_default")
    layout.model_spec.revision = LAYOUT_REVISION
    options = PdfPipelineOptions(artifacts_path=models, do_ocr=mode != "native",
        accelerator_options=AcceleratorOptions(num_threads=2, device=AcceleratorDevice.CPU),
        do_table_structure=True, do_formula_enrichment=False, do_code_enrichment=False,
        generate_page_images=False, generate_picture_images=False, document_timeout=180,
        layout_options=layout,
        ocr_options=RapidOcrOptions(backend="onnxruntime", lang=["en"],
            mode=OcrMode.FULL_PAGE if mode == "full_ocr" else OcrMode.PDF_AWARE_LAYOUT_REGIONS,
            det_model_path=str(ocr_root / "PP-OCRv6_det_small.onnx"),
            rec_model_path=str(ocr_root / "PP-OCRv6_rec_small.onnx"),
            cls_model_path=str(ocr_root / "ch_ppocr_mobile_v2.0_cls_mobile.onnx")))
    return DocumentConverter(allowed_formats=[InputFormat.PDF], format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})


def write_json(path, value, limit=25 * 1024 * 1024):
    payload = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(payload) > limit:
        raise ValueError("PARSER_ARTIFACT_LIMIT")
    path.write_bytes(payload)


def parse_pdf(path, output_dir, document_id, run_id, models, max_bytes=30 * 1024 * 1024, max_pages=100, factory=None):
    inspection = inspect_pdf(path, max_bytes, max_pages)
    if factory is None:
        models = verify_models(Path(models))
        factory = converter_factory
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=False)
    blocks, provenance, page_reports = [], {}, []
    converters = {}
    total_artifact_bytes = 0
    # Open the original once. Each converter receives a one-page PDF, never
    # repeatedly opens/renders the whole original paper.
    with path.open("rb") as source, tempfile.TemporaryDirectory(prefix="paperstack-pages-", dir=output_dir.parent) as scratch:
        reader = PdfReader(source, strict=True)
        for page in inspection.pages:
            mode = page_mode(page)
            name = f"page-{page.pageNumber:03d}.json"
            report = {**page.model_dump(), "method": mode, "ocrStatus": "not_requested" if mode == "native" else "requested",
                "ocrLanguage": None if mode == "native" else "en", "artifact": None}
            writer = PdfWriter()
            writer.add_page(reader.pages[page.pageNumber - 1])
            single = Path(scratch) / "page.pdf"
            writer.write(single)
            # Dependency/model initialization errors affect the entire worker,
            # not just this page. Fail explicitly rather than saving empty pages.
            if mode not in converters:
                converters[mode] = factory(models, mode)
            try:
                converted = converters[mode].convert(single, raises_on_error=False, max_num_pages=1, max_file_size=max_bytes)
                status = getattr(converted.status, "value", converted.status)
                if status != "success":
                    report["warnings"].append("DOCLING_PARTIAL_OR_FAILED")
                    print(json.dumps({"event": "paperstack_parser_error", "stage": "page_conversion",
                        "page": page.pageNumber, "status": str(status), "code": "DOCLING_PARTIAL_OR_FAILED",
                        "errorCount": len(getattr(converted, "errors", []) or [])}), file=sys.stderr, flush=True)
                doc = converted.document
                raw = doc.export_to_dict()
                write_json(output_dir / name, raw)
                total_artifact_bytes += (output_dir / name).stat().st_size
                if total_artifact_bytes > 100 * 1024 * 1024:
                    raise ValueError("PARSER_ARTIFACT_LIMIT")
                items = []
                for element, _ in doc.iterate_items(traverse_pictures=True):
                    if not hasattr(element, "prov"):
                        continue  # Container groups are represented by ordered children.
                    item = element.model_dump(mode="json")
                    if item.get("label") == "table":
                        item["tableMarkdown"] = element.export_to_markdown(doc=doc)
                    items.append(item)
                # A one-page intermediate always maps local page 1 to this
                # original physical page. Use Docling dimensions for rotation.
                size = doc.pages[1].size
                mapped, refs, warnings = normalize_page(items, page.pageNumber, size.width, size.height, name, len(blocks))
                blocks.extend(mapped)
                if len(blocks) > 50000:
                    raise ValueError("PARSER_BLOCK_LIMIT")
                provenance.update(refs)
                report["artifact"] = name
                report["warnings"].extend(warnings)
                if not mapped and page.classification != "EMPTY":
                    report["warnings"].append("NO_BLOCKS_EXTRACTED")
                if mode != "native":
                    report["ocrStatus"] = "completed" if status == "success" else "incomplete"
            except (ValueError, MemoryError) as error:
                report_error(error, 'page_conversion', page.pageNumber)
                if str(error) in {"PARSER_ARTIFACT_LIMIT", "PARSER_BLOCK_LIMIT"} or isinstance(error, MemoryError):
                    raise
                report["warnings"].append("PAGE_CONVERSION_FAILED")
                report["ocrStatus"] = "failed" if mode != "native" else "not_requested"
            except Exception as error:
                report_error(error, 'page_conversion', page.pageNumber)
                report["warnings"].append("PAGE_CONVERSION_FAILED")
                report["ocrStatus"] = "failed" if mode != "native" else "not_requested"
            page_reports.append(report)
    document = {"documentId": document_id, "runId": run_id, "pageCount": inspection.pageCount, "blocks": blocks}
    result = {"parserVersion": PARSER_VERSION, "document": document, "provenance": provenance, "pages": page_reports,
        "requiresReview": True, "publishable": False}
    write_json(output_dir / "normalized.json", result)
    return result
