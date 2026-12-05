
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

const publicDir = path.join(root, 'public', 'ocr');

const ortVersion = '1.24.3';

const ortRoot = path.join(
  root,
  'node_modules',
  'onnxruntime-web'
);

const installedVersion = JSON.parse(
  fs.readFileSync(
    path.join(ortRoot, 'package.json'),
    'utf8'
  )
).version;

if (installedVersion !== ortVersion) {
  throw new Error(
    `Expected ONNX Runtime ${ortVersion}, found ${installedVersion}`
  );
}

const ortSource = path.join(ortRoot, 'dist');

const ortTarget = path.join(
  publicDir,
  `ort-${ortVersion}`
);

fs.mkdirSync(ortTarget, {
  recursive: true
});

const runtimeFiles = fs.readdirSync(ortSource)
  .filter(name =>
    /^ort-wasm.*\.(wasm|mjs)$/.test(name)
  );

if (
  !runtimeFiles.includes('ort-wasm-simd-threaded.wasm') ||
  !runtimeFiles.includes('ort-wasm-simd-threaded.jsep.wasm')
) {
  throw new Error('Required OCR runtime assets are missing.');
}

let totalBytes = 0;

for (const name of runtimeFiles) {

  const source = path.join(ortSource, name);
  const destination = path.join(ortTarget, name);

  fs.copyFileSync(source, destination);

  totalBytes += fs.statSync(source).size;

  console.log(`[OCR Assets] Copied ${name}`);
}

// Copy the matching PDF.js worker.

const pdfWorker = path.join(
  root,
  'node_modules',
  'pdfjs-dist',
  'build',
  'pdf.worker.min.mjs'
);

fs.copyFileSync(
  pdfWorker,
  path.join(publicDir, 'pdf.worker.min.mjs')
);

console.log(
  `[OCR Assets] Runtime version: ${ortVersion}`
);

console.log(
  `[OCR Assets] Runtime size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`
);

console.log('[OCR Assets] Preparation completed.');
