import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from pypdf import PdfWriter
from pypdf import PdfReader
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from app.docling_parser import parse_pdf, page_mode
from app.preflight import PageInspection


class ParserTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_page_modes_never_force_ocr_on_native_text(self):
        for classification, expected in [("DIGITAL_TEXT", "native"), ("EMPTY", "native"), ("MIXED", "regions"), ("SCANNED_IMAGE", "full_ocr"), ("LOW_TEXT", "full_ocr")]:
            page = PageInspection(pageNumber=1, classification=classification, nativeCharacters=0, imageCount=0, width=100, height=100, needsOcr=False, warnings=[])
            self.assertEqual(page_mode(page), expected)

    def test_one_failed_page_preserves_other_pages_and_raw_artifact(self):
        writer = PdfWriter()
        writer.add_blank_page(width=100, height=100)
        writer.add_blank_page(width=100, height=100)
        source = self.root / "input.pdf"
        writer.write(source)
        raw = {"label": "text", "text": "Q2(i) Explain x².", "self_ref": "#/texts/0", "prov": []}
        element = SimpleNamespace(prov=[], model_dump=lambda **kwargs: raw)
        doc = SimpleNamespace(export_to_dict=lambda: {"texts": [raw]}, iterate_items=lambda **kwargs: [(element, 0)], pages={1: SimpleNamespace(size=SimpleNamespace(width=100, height=100))})
        calls = []
        class Converter:
            def convert(self, path, **kwargs):
                calls.append(path)
                if len(calls) == 1:
                    raise RuntimeError("sensitive parser detail")
                return SimpleNamespace(status="success", document=doc)
        output = self.root / "artifacts"
        result = parse_pdf(source, output, "paper", "run", None, factory=lambda *args: Converter())
        self.assertIn("PAGE_CONVERSION_FAILED", result["pages"][0]["warnings"])
        self.assertEqual(result["document"]["blocks"][0]["pageNumber"], 2)
        self.assertEqual(result["document"]["blocks"][0]["text"], raw["text"])
        self.assertTrue((output / "page-002.json").exists())
        self.assertNotIn("sensitive", json.dumps(result))
        self.assertFalse(result["publishable"])
        self.assertFalse(calls[0].exists())


@unittest.skipUnless(os.environ.get("PAPERSTACK_RUN_DOCLING_TESTS") == "1", "Set PAPERSTACK_RUN_DOCLING_TESTS=1 with DOCUMENT_MODELS_DIR for actual model tests")
class ActualModelTests(unittest.TestCase):
    def test_scanned_pdf_uses_local_ocr_and_retains_questions(self):
        from PIL import Image, ImageDraw, ImageFont
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            canvas = Image.new("RGB", (1600, 1000), "white")
            draw = ImageDraw.Draw(canvas)
            font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 38)
            draw.text((80, 120), "Q2(i) Explain memory paging.", font=font, fill="black")
            draw.text((80, 220), "Q2(ii) Compare paging with segmentation.", font=font, fill="black")
            source = root / "scan.pdf"
            canvas.save(source, "PDF", resolution=144)
            result = parse_pdf(source, root / "artifacts", "synthetic", "scan-run", Path(os.environ["DOCUMENT_MODELS_DIR"]))
            self.assertEqual(result["pages"][0]["method"], "full_ocr")
            self.assertEqual(result["pages"][0]["ocrStatus"], "completed", result["pages"])
            text = "\n".join(block["text"] for block in result["document"]["blocks"])
            self.assertIn("memory paging", text)
            self.assertIn("segmentation", text)
            self.assertTrue(all(block["bbox"] for block in result["document"]["blocks"]))
            self.assertTrue((root / "artifacts" / "page-001.json").exists())

    def test_mixed_pdf_keeps_native_text_and_ocr_image_text(self):
        from PIL import Image, ImageDraw, ImageFont
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            canvas = Image.new("RGB", (1600, 1000), "white")
            draw = ImageDraw.Draw(canvas)
            font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 38)
            draw.text((80, 420), "Q2. Explain database normalization.", font=font, fill="black")
            image_pdf = root / "image.pdf"
            canvas.save(image_pdf, "PDF", resolution=144)
            writer = PdfWriter()
            page = writer.add_blank_page(width=800, height=500)
            font_obj = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
            page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font_obj)})})
            content = DecodedStreamObject()
            content.set_data(b"BT /F1 12 Tf 40 420 Td (Q1. Explain native memory allocation and address translation. Compare the advantages of paging and segmentation.) Tj ET")
            page[NameObject("/Contents")] = writer._add_object(content)
            page.merge_page(PdfReader(image_pdf).pages[0], over=False)
            source = root / "mixed.pdf"
            writer.write(source)
            result = parse_pdf(source, root / "artifacts", "synthetic", "mixed-run", Path(os.environ["DOCUMENT_MODELS_DIR"]))
            self.assertEqual(result["pages"][0]["method"], "regions")
            self.assertEqual(result["pages"][0]["ocrStatus"], "completed", result["pages"])
            text = "\n".join(block["text"] for block in result["document"]["blocks"])
            self.assertIn("native memory allocation", text)
            self.assertIn("database normalization", text)
            self.assertEqual(text.count("native memory allocation"), 1)


if __name__ == "__main__":
    unittest.main()
