import { registerScannerOcrSource, getScannerOcrSource } from './scannerOcrSource';

test('only the exact scanner-generated file gets the original image', () => {
  const file = new File(['pdf'], 'scan.pdf', { type: 'application/pdf' });
  const sameName = new File(['pdf'], 'scan.pdf', { type: 'application/pdf' });
  const image = new Blob(['jpeg'], { type: 'image/jpeg' });
  registerScannerOcrSource(file, image);
  expect(getScannerOcrSource(file)).toBe(image);
  expect(getScannerOcrSource(sameName)).toBeNull();
});

test('missing or empty image leaves existing PDF path available', () => {
  const file = new File(['pdf'], 'scan.pdf');
  registerScannerOcrSource(file, null);
  expect(getScannerOcrSource(file)).toBeNull();
  registerScannerOcrSource(file, new Blob());
  expect(getScannerOcrSource(file)).toBeNull();
});
