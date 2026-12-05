import json
import tempfile
import unittest
from pathlib import Path
from app.model_assets import MODEL_RELEASES, verify_models, verify_ocr_models, sha256


class AssetTests(unittest.TestCase):
    def test_missing_ocr_weights_are_rejected_without_downloading(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "OCR_MODEL_CHECKSUM_MISMATCH"):
                verify_ocr_models(Path(directory))

    def test_missing_changed_and_wrong_release_models_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            files = {}
            for release in MODEL_RELEASES:
                for name in release["files"]:
                    relative = release["repo"].replace("/", "--") + "/" + name
                    file = root / relative
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(b"test fixture only")
                    files[relative] = sha256(file)
            manifest = root / "manifest.json"
            manifest.write_text(json.dumps({"releases": MODEL_RELEASES, "files": files}), encoding="utf-8")
            self.assertEqual(verify_models(root), root.resolve())
            file.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "MODEL_CHECKSUM_MISMATCH"):
                verify_models(root)
            manifest.write_text(json.dumps({"releases": [], "files": files}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "MODEL_RELEASE_MISMATCH"):
                verify_models(root)


if __name__ == "__main__":
    unittest.main()
