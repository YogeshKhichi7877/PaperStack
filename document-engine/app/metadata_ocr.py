"""Bounded, local OCR for upload metadata; no document layout pipeline."""
import argparse
import json
import os
import re
import sys
import time
from contextlib import redirect_stdout
from functools import lru_cache
from pathlib import Path



@lru_cache(maxsize=1)
def get_engine():
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'

    # Restrict CPU thread usage
    os.environ['OMP_NUM_THREADS'] = '1'
    os.environ['OPENBLAS_NUM_THREADS'] = '1'
    os.environ['MKL_NUM_THREADS'] = '1'
    os.environ['NUMEXPR_NUM_THREADS'] = '1'

    from app.model_assets import verify_ocr_models

    import cv2
    cv2.setNumThreads(1)

    import rapidocr
    from rapidocr import RapidOCR, EngineType

    root = Path(rapidocr.__file__).parent / 'models'
    verify_ocr_models(root)

    # Prevent runtime model downloads
    import requests

    def offline_request(*args, **kwargs):
        raise RuntimeError('METADATA_OCR_NETWORK_DISABLED')

    requests.sessions.Session.request = offline_request

    params = {
        'EngineConfig.onnxruntime.intra_op_num_threads': 1,
        'EngineConfig.onnxruntime.inter_op_num_threads': 1,
        'EngineConfig.onnxruntime.enable_cpu_mem_arena': False,
        'Global.max_side_len': 1800,
    }

    for stage, name in [
        ('Det', 'PP-OCRv6_det_small.onnx'),
        ('Rec', 'PP-OCRv6_rec_small.onnx'),
        ('Cls', 'ch_ppocr_mobile_v2.0_cls_mobile.onnx')
    ]:
        params[f'{stage}.engine_type'] = EngineType.ONNXRUNTIME
        params[f'{stage}.model_path'] = str(root / name)

    return RapidOCR(params=params)



def read_metadata(path):
    from app.preflight import inspect_pdf
    import pypdfium2 as pdfium
    started = time.perf_counter()
    inspect_pdf(path, 30 * 1024 * 1024, 100)
    validated = time.perf_counter()
    engine = get_engine()
    loaded = time.perf_counter()
    doc = pdfium.PdfDocument(path)
    texts = []
    try:
        for index in range(min(2, len(doc))):
            page = doc[index]
            try:
                width, height = page.get_size()
                if not (0 < width <= 20000 and 0 < height <= 20000):
                    raise ValueError('PDF_PAGE_DIMENSIONS')
                # Bound the raster even for unusual physical page sizes.
                bitmap = page.render(scale=min(3.0, 1800 / max(width, height)))
                try:
                    image = bitmap.to_pil().convert('RGB')
                    try:
                        result = engine(image)
                        lines = []
                        for value in (result.txts or ()):
                            line = str(value).strip()
                            if not line or re.search(r'scanned\s+with\s+paperstack|paperstack\.co\.in', line, re.I):
                                continue
                            lines.append(line)
                        texts.append('\n'.join(lines)[:12000])
                    finally:
                        image.close()
                finally:
                    bitmap.close()
            finally:
                page.close()
            # Most papers have their metadata on page one. Read page two
            # only if page one has little recognizable text.
            if len(texts[0]) >= 100 and len(re.findall(r'\w{2,}', texts[0])) >= 12:
                break
    finally:
        doc.close()
    return {'ok': True, 'text': '\n'.join(texts)[:24000], 'pagesRead': len(texts),
            'timings': {'validationMs': round((validated-started)*1000),
                        'modelMs': round((loaded-validated)*1000),
                        'ocrMs': round((time.perf_counter()-loaded)*1000)}}


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--input', type=Path)
    p.add_argument('--output', type=Path)
    p.add_argument('--worker', action='store_true')
    args = p.parse_args()
    if args.worker:
        run_worker()
        return
    if not args.input or not args.output:
        p.error('--input and --output are required unless --worker is used')
    try:
        result = read_metadata(args.input)
    except Exception as error:
        # No document content or exception paths in the API response.
        import sys
        print('Metadata OCR failed: ' + type(error).__name__, file=sys.stderr)
        result = {'ok': False, 'code': 'METADATA_OCR_FAILED'}
    args.output.write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')


def run_worker():
    # Only the parent API sends commands over this private pipe. Do not use stdout
    # for library logging or document text. EOF ends the process.
    for line in sys.stdin:
        try:
            request = json.loads(line)
            request_id = request['id']
            with redirect_stdout(sys.stderr):
                try:
                    result = read_metadata(Path(request['input']))
                except Exception as error:
                    print('Metadata OCR failed: ' + type(error).__name__, file=sys.stderr)
                    result = {'ok': False, 'code': 'METADATA_OCR_FAILED'}
                Path(request['output']).write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
            print(json.dumps({'id': request_id}), flush=True)
        except Exception:
            # Broken protocol or output path: exit so the API can restart cleanly.
            return


if __name__ == '__main__':
    main()
