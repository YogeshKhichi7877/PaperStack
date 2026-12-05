"""Read-only verification of the actual parser installation and pinned assets."""
import argparse
import importlib.metadata
import json
import platform
from pathlib import Path
from app.model_assets import verify_models, verify_ocr_models
from app.diagnostics import report_error

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--models', type=Path, required=True)
    args = parser.parse_args()
    try:
        import rapidocr
        import torch
        import onnxruntime
        from docling.document_converter import DocumentConverter
        from docling.datamodel.pipeline_options import RapidOcrOptions, OcrMode
        verify_models(args.models)
        verify_ocr_models(Path(rapidocr.__file__).parent / 'models')
        print(json.dumps({'ok': True, 'python': platform.python_version(), 'platform': platform.system(),
            'packages': {name: importlib.metadata.version(name) for name in ['docling', 'rapidocr', 'torch', 'onnxruntime', 'pypdf']},
            'modelsVerified': True, 'ocrModelsVerified': True, 'torchCpuOperation': (torch.ones(2) + 1).tolist(),
            'onnxProviders': onnxruntime.get_available_providers()}))
    except Exception as error:
        report_error(error, 'installation_check')
        raise SystemExit(1)

if __name__ == '__main__':
    main()
