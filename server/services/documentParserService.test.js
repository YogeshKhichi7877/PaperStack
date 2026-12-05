const test = require('node:test');
const assert = require('node:assert/strict');
const { preflightDocument, inspectionSchema, parseDocument, parsedSchema } = require('./documentParserService');
const { syntheticPdf } = require('../testFixtures/pdf');
const fs = require('node:fs/promises');
const path = require('node:path');

test('preflight bridge rejects invalid content and configuration before starting a process', async () => {
  await assert.rejects(preflightDocument(Buffer.from('bad'), { python: '' }), { code: 'DOCUMENT_PYTHON_NOT_CONFIGURED' });
  await assert.rejects(preflightDocument(Buffer.from('bad'), { python: __filename }), { code: 'INVALID_PDF' });
  await assert.rejects(preflightDocument(Buffer.from('%PDF-xxx'), { python: __filename, maxPages: 301 }), { code: 'PARSER_LIMITS_INVALID' });
});
test('preflight schema rejects inconsistent page counts', () => {
  assert.equal(inspectionSchema.safeParse({ pageCount: 1, pages: [] }).success, false);
});

test('parser honours cancellation before spawn', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(preflightDocument(Buffer.from('%PDF-1.7'), { signal: controller.signal }), { code: 'DOCUMENT_CANCELLED' });
});

test('running Python preflight can be cancelled', { skip: !process.env.DOCUMENT_PYTHON }, async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30);
  try { await assert.rejects(preflightDocument(syntheticPdf([['Q1. Explain paging.']]), { signal: controller.signal }), { code: 'DOCUMENT_CANCELLED' }); }
  finally { clearTimeout(timer); }
});
test('full parsing requires explicit model configuration and an artifact sink', async () => {
  const pdf = syntheticPdf([['Q1. Explain paging.']]);
  await assert.rejects(parseDocument(pdf, { python: __filename, models: '' }), { code: 'DOCUMENT_MODELS_NOT_CONFIGURED' });
  await assert.rejects(parseDocument(pdf, { python: __filename, models: __dirname }), { code: 'ARTIFACT_SINK_REQUIRED' });
});
test('parser output cannot claim publication or accept unsafe artifact paths', () => {
  const base = { parserVersion: 'paperstack-docling-v1', document: { documentId: 'paper', runId: 'run', pageCount: 1, blocks: [] },
    provenance: {}, pages: [], requiresReview: true, publishable: false };
  assert.equal(parsedSchema.safeParse({ ...base, publishable: true }).success, false);
  assert.equal(parsedSchema.safeParse({ ...base, provenance: { b1: { artifact: '../secret.json', selfRef: null, physicalPage: 1, artifactPage: 1, warnings: [] } } }).success, false);
});
test('real Python subprocess inspects native PDF without OCR', { skip: !process.env.DOCUMENT_PYTHON }, async () => {
  const result = await preflightDocument(syntheticPdf([['Q1. Explain virtual memory allocation in detail and compare paging with segmentation including the advantages of each method.']]));
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages[0].classification, 'DIGITAL_TEXT');
  assert.equal(result.pages[0].needsOcr, false);
  await assert.rejects(preflightDocument(Buffer.from('%PDF-1.4\nbroken')), { code: 'PDF_CORRUPT' });
});
test('Python preflight is terminated at its configured deadline', { skip: !process.env.DOCUMENT_PYTHON }, async () => {
  await assert.rejects(preflightDocument(syntheticPdf([['Q1. Explain paging.']]), { timeoutMs: 1 }), { code: 'PARSER_TIMEOUT' });
});
test('actual Docling output crosses the Node contract and groups cross-page subparts', {
  skip: process.env.PAPERSTACK_RUN_DOCLING_TESTS !== '1' || !process.env.DOCUMENT_PYTHON || !process.env.DOCUMENT_MODELS_DIR,
}, async () => {
  let scratch;
  const pdf = syntheticPdf([
    ['Q2(i) Explain virtual memory paging and address translation in detail. Discuss the advantages of the approach.'],
    ['Q2(ii) Compare paging with segmentation in detail. Explain the advantages and disadvantages of both methods.'],
  ]);
  const result = await parseDocument(pdf, { documentId: 'synthetic-paper', runId: 'synthetic-run', onArtifacts: async ({ directory, files }) => {
    scratch = directory;
    assert.ok(files.includes('page-001.json'));
    assert.ok(files.includes('page-002.json'));
    const raw = JSON.parse(await fs.readFile(path.join(directory, 'page-001.json'), 'utf8'));
    assert.equal(raw.schema_name, 'DoclingDocument');
    return files;
  } });
  assert.equal(result.pages.length, 2);
  assert.ok(result.pages.every(page => page.method === 'native' && page.ocrStatus === 'not_requested'));
  const { segmentDocument } = require('./documentSegmentationService');
  const segmented = segmentDocument(result.document);
  assert.equal(segmented.validation.candidates.length, 1);
  assert.match(segmented.validation.candidates[0].text, /address translation/);
  assert.match(segmented.validation.candidates[0].text, /segmentation/);
  assert.deepEqual(segmented.validation.candidates[0].sourcePages, [1, 2]);
  for (const block of result.document.blocks) {
    const region = result.provenance[block.blockId];
    assert.equal(region.coordinateOrigin, 'TOPLEFT');
    assert.ok(region.pageWidth > 0 && region.pageHeight > 0);
    assert.deepEqual(region.bbox, block.bbox);
  }
  assert.equal(result.publishable, false);
  await assert.rejects(fs.access(scratch));
});
