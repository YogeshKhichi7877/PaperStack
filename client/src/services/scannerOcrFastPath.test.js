import axios from 'axios';
import { analyzeContributionPdf } from './contributionApi';
import { registerScannerOcrSource } from './scannerOcrSource';
import { extractScannerHeader, extractBrowserMetadata } from './browserOcrService';

jest.mock('axios', () => ({ post: jest.fn() }));
jest.mock('../config/appConfig', () => ({ API_URL: 'https://example.invalid' }));
jest.mock('./authHeaders', () => ({ authHeader: () => ({}) }));
jest.mock('./browserOcrService', () => ({
  extractScannerHeader: jest.fn(), extractBrowserMetadata: jest.fn()
}));

const previousFlag = process.env.REACT_APP_BROWSER_OCR_ENABLED;
const fields = { subjectName: 'Computer Graphics', branch: 'CSE', semester: 5, year: 2026, examType: 'End-Sem' };
const result = (method = 'browser_ocr') => ({
  metadata: { ...fields }, confidence: { overall: 92, fields: Object.fromEntries(Object.keys(fields).map(k => [k, 92])) },
  extraction: { method, browserOcrRequired: false }, status: 'ready'
});
const reply = analysis => ({ data: { analysis } });
const file = () => new File(['%PDF-test'], 'scan.pdf', { type: 'application/pdf' });
const scan = () => { const f = file(); registerScannerOcrSource(f, new Blob(['image'])); return f; };
const header = { mode: 'header', text: 'Recognized examination metadata', timings: {} };

beforeEach(() => {
  process.env.REACT_APP_BROWSER_OCR_ENABLED = 'true';
  axios.post.mockReset();
  extractScannerHeader.mockReset();
  extractBrowserMetadata.mockReset();
});
afterEach(() => {
  if (previousFlag === undefined) delete process.env.REACT_APP_BROWSER_OCR_ENABLED;
  else process.env.REACT_APP_BROWSER_OCR_ENABLED = previousFlag;
});

test('clear scanner-generated PDF makes one analysis request with OCR text', async () => {
  extractScannerHeader.mockResolvedValue(header);
  axios.post.mockResolvedValue(reply(result()));
  await expect(analyzeContributionPdf(scan())).resolves.toEqual(result());
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.post.mock.calls[0][1].get('browserOcrText')).toBe(header.text);
  expect(extractBrowserMetadata).not.toHaveBeenCalled();
});

test('ordinary PDF keeps native-first path', async () => {
  axios.post.mockResolvedValue(reply(result('native')));
  await analyzeContributionPdf(file());
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.post.mock.calls[0][1].get('browserOcrText')).toBeNull();
  expect(extractScannerHeader).not.toHaveBeenCalled();
});

test('low confidence scanner header retains full-page fallback', async () => {
  extractScannerHeader.mockResolvedValue(header);
  extractBrowserMetadata.mockResolvedValue({ mode: 'full', text: 'Full page OCR' });
  const partial = result(); partial.metadata.subjectName = null; partial.confidence.overall = 50;
  axios.post.mockResolvedValueOnce(reply(partial)).mockResolvedValueOnce(reply(result()));
  await expect(analyzeContributionPdf(scan())).resolves.toEqual(result());
  expect(axios.post).toHaveBeenCalledTimes(2);
  expect(extractBrowserMetadata).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ mode: 'full' }));
});

test('failed direct OCR uses existing native-first fallback', async () => {
  extractScannerHeader.mockRejectedValue(new Error('test failure'));
  axios.post.mockResolvedValue(reply(result('native')));
  await expect(analyzeContributionPdf(scan())).resolves.toEqual(result('native'));
  expect(axios.post.mock.calls[0][1].get('browserOcrText')).toBeNull();
});

test('disabled browser OCR preserves feature-flag rollback', async () => {
  process.env.REACT_APP_BROWSER_OCR_ENABLED = 'false';
  axios.post.mockResolvedValue(reply(result('native')));
  await analyzeContributionPdf(scan());
  expect(extractScannerHeader).not.toHaveBeenCalled();
  expect(axios.post.mock.calls[0][1].get('deferLocalOcr')).toBeNull();
});
