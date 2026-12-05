import tempfile
import unittest
from pathlib import Path
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject
from app.preflight import inspect_pdf, PreflightError


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "synthetic.pdf"

    def write(self, pages=1, password=None, text=None, image=False):
        writer = PdfWriter()
        for _ in range(pages):
            page = writer.add_blank_page(width=595, height=842)
            if text:
                font = DictionaryObject({NameObject("/Type"): NameObject("/Font"),
                    NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
                page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
                content = DecodedStreamObject()
                content.set_data(f"BT /F1 12 Tf 20 800 Td ({text}) Tj ET".encode("ascii"))
                page[NameObject("/Contents")] = writer._add_object(content)
            if image:
                pixels = DecodedStreamObject()
                pixels.set_data(b"\x00\x00\x00")
                pixels.update({NameObject("/Type"): NameObject("/XObject"), NameObject("/Subtype"): NameObject("/Image"),
                    NameObject("/Width"): NumberObject(1), NameObject("/Height"): NumberObject(1),
                    NameObject("/BitsPerComponent"): NumberObject(8), NameObject("/ColorSpace"): NameObject("/DeviceRGB")})
                resources = page.get("/Resources", DictionaryObject())
                resources[NameObject("/XObject")] = DictionaryObject({NameObject("/Im1"): writer._add_object(pixels)})
                page[NameObject("/Resources")] = resources
        if password:
            writer.encrypt(password)
        writer.write(self.path)

    def test_empty_page_is_not_invented_text(self):
        self.write()
        result = inspect_pdf(self.path)
        self.assertEqual(result.pages[0].classification, "EMPTY")
        self.assertFalse(result.pages[0].needsOcr)

    def test_digital_text_avoids_ocr(self):
        self.write(text="Q1. Explain the advantages and disadvantages of memory management and compare the following methods in detail.")
        result = inspect_pdf(self.path)
        self.assertEqual(result.pages[0].classification, "DIGITAL_TEXT")
        self.assertFalse(result.pages[0].needsOcr)

    def test_limits_and_encryption_fail_closed(self):
        self.write(pages=2)
        with self.assertRaisesRegex(PreflightError, "PDF_PAGE_LIMIT"):
            inspect_pdf(self.path, max_pages=1)
        with self.assertRaisesRegex(PreflightError, "PDF_SIZE_LIMIT"):
            inspect_pdf(self.path, max_bytes=10)
        self.write(password="test-only")
        with self.assertRaisesRegex(PreflightError, "PDF_ENCRYPTED"):
            inspect_pdf(self.path)

    def test_image_only_page_requests_ocr_without_fake_confidence(self):
        self.write(image=True)
        page = inspect_pdf(self.path).pages[0]
        self.assertEqual(page.classification, "SCANNED_IMAGE")
        self.assertTrue(page.needsOcr)
        self.assertNotIn("confidence", page.model_dump())

    def test_mixed_page_preserves_native_text_and_flags_image_regions(self):
        self.write(image=True, text="Q1. Explain the diagram and discuss the advantages and disadvantages of the illustrated memory management methods.")
        page = inspect_pdf(self.path).pages[0]
        self.assertEqual(page.classification, "MIXED")
        self.assertTrue(page.needsOcr)
        self.assertGreater(page.nativeCharacters, 80)

    def test_invalid_and_zero_page_files(self):
        self.path.write_bytes(b"not a PDF")
        with self.assertRaisesRegex(PreflightError, "INVALID_PDF"):
            inspect_pdf(self.path)
        self.write(pages=0)
        with self.assertRaisesRegex(PreflightError, "PDF_EMPTY"):
            inspect_pdf(self.path)


if __name__ == "__main__":
    unittest.main()
