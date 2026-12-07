const scannerSources = new WeakMap();

export function registerScannerOcrSource(file, firstImage) {
  if (file && firstImage instanceof Blob && firstImage.size > 0) {
    scannerSources.set(file, firstImage);
  }
}

export function getScannerOcrSource(file) {
  return scannerSources.get(file) || null;
}
