"""Bounded PDF inspection before the heavy document parser is invoked."""
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pypdf import PdfReader
from pypdf.errors import PdfReadError


class PreflightError(ValueError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class PageInspection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pageNumber: int = Field(ge=1)
    classification: Literal["DIGITAL_TEXT", "SCANNED_IMAGE", "MIXED", "LOW_TEXT", "EMPTY"]
    nativeCharacters: int = Field(ge=0)
    imageCount: int = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    needsOcr: bool
    warnings: list[str]


class Inspection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pageCount: int = Field(ge=1, le=300)
    pages: list[PageInspection]


def inspect_pdf(path: Path, max_bytes: int = 30 * 1024 * 1024, max_pages: int = 100) -> Inspection:
    if not 1 <= max_pages <= 300:
        raise ValueError("max_pages must be between 1 and 300")
    if path.stat().st_size > max_bytes:
        raise PreflightError("PDF_SIZE_LIMIT")
    with path.open("rb") as stream:
        if stream.read(5) != b"%PDF-":
            raise PreflightError("INVALID_PDF")
        stream.seek(0)
        try:
            reader = PdfReader(stream, strict=True)
            if reader.is_encrypted:
                raise PreflightError("PDF_ENCRYPTED")
            count = len(reader.pages)
            if not count:
                raise PreflightError("PDF_EMPTY")
            if count > max_pages:
                raise PreflightError("PDF_PAGE_LIMIT")
            pages = []
            for number, page in enumerate(reader.pages, 1):
                width, height = float(page.mediabox.width), float(page.mediabox.height)
                if min(width, height) <= 0 or max(width, height) > 14400:
                    raise PreflightError("PDF_PAGE_DIMENSIONS")
                # Inspect object metadata; do not decode image pixels here.
                resources = page.get("/Resources", {})
                resources = resources.get_object() if hasattr(resources, "get_object") else resources
                objects = resources.get("/XObject", {})
                objects = objects.get_object() if hasattr(objects, "get_object") else objects
                image_count = sum(obj.get_object().get("/Subtype") == "/Image" for obj in objects.values())
                warnings = []
                if any(obj.get_object().get("/Subtype") == "/Form" for obj in objects.values()):
                    warnings.append("NESTED_IMAGE_CONTENT_UNMEASURED")
                text = page.extract_text() or ""
                characters = len("".join(text.split()))
                replacement_ratio = text.count("\ufffd") / max(1, len(text))
                usable = characters >= 80 and replacement_ratio < 0.02
                if replacement_ratio >= 0.02:
                    warnings.append("NATIVE_TEXT_ENCODING_SUSPECT")
                classification = ("MIXED" if image_count else "DIGITAL_TEXT") if usable else (
                    "SCANNED_IMAGE" if image_count else "LOW_TEXT" if characters or warnings else "EMPTY")
                # These thresholds route work, not estimates of OCR accuracy.
                pages.append(PageInspection(pageNumber=number, classification=classification,
                    nativeCharacters=characters, imageCount=image_count, width=width, height=height,
                    needsOcr=classification in {"SCANNED_IMAGE", "MIXED", "LOW_TEXT"}, warnings=warnings))
            return Inspection(pageCount=count, pages=pages)
        except (PdfReadError, KeyError, TypeError, RecursionError) as error:
            raise PreflightError("PDF_CORRUPT") from error
