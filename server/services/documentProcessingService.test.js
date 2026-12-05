const test = require('node:test');
const assert = require('node:assert/strict');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const { processDocumentJob } = require('./documentProcessingService');
const paperId = '507f1f77bcf86cd799439011', runId = '507f1f77bcf86cd799439012';
const query = value => ({ select() { return this; }, lean: async () => value });
function setup(t) {
  const paper = { _id: paperId, documentPermissions: { allowStorage: true, allowExtraction: true }, questionExtractionStatus: 'queued', processing: { jobId: runId } };
  const updates = [], runs = [];
  t.mock.method(Paper, 'findById', () => query(paper));
  t.mock.method(Paper, 'findOneAndUpdate', () => query(paper));
  t.mock.method(Paper, 'updateOne', async (filter, update) => { updates.push(update.$set); return { matchedCount: 1 }; });
  t.mock.method(Run, 'findById', () => query({ _id: runId, paperId, status: 'queued' }));
  t.mock.method(Run, 'updateOne', async (filter, update) => { runs.push(update); return { matchedCount: 1 }; });
  return { paper, updates, runs, job: { id: runId, data: { paperId, runId }, attemptsMade: 0, opts: { attempts: 3 } } };
}
test('worker keeps subparts and provenance in review candidates without publishing', async t => {
  const f = setup(t); let saved;
  const document = { documentId: paperId, runId, pageCount: 2, blocks: ['Q2(i) Find x².', 'Q2(ii) Explain α ≤ β.'].map((text, i) => ({
    blockId: `b${i}`, text, pageNumber: i + 1, order: i, type: 'paragraph', bbox: [0, 0, 100, 20], ocrConfidence: null,
  })) };
  const result = await processDocumentJob(f.job, {
    download: async () => Buffer.from('synthetic'),
    parse: async (buffer, options) => { await options.onArtifacts({ directory: 'private', files: [], documentId: paperId, runId });
      return { document, provenance: { b0: { physicalPage: 1 }, b1: { physicalPage: 2 } }, parserVersion: 'test-parser', pages: [{ warnings: [] }, { warnings: [] }] }; },
    store: async ({ record }) => { await record({ name: 'normalized.json', publicId: 'private-test-ref' }); return []; },
    stageCandidates: async (paper, selected) => { saved = selected; return { extractionStatus: 'partial', candidateCount: selected.questions.length, totalQuestionCount: 8 }; },
  });
  assert.equal(saved.questions.length, 1);
  assert.match(saved.questions[0].questionText, /x²/); assert.match(saved.questions[0].questionText, /α ≤ β/);
  assert.deepEqual(saved.questions[0].sourceBlockIds, ['b0', 'b1']);
  assert.equal(result.writtenQuestions, 0); assert.equal(result.totalQuestionCount, 8);
  assert.equal(f.updates.at(-1)['processing.stage'], 'needs_review');
  assert.ok(f.runs.some(update => update.$push?.artifacts));
});
test('transient download failure stays queued for bounded retry; corrupt PDF fails permanently', async t => {
  const f = setup(t);
  await assert.rejects(processDocumentJob(f.job, { download: async () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); } }), { retryable: true });
  assert.equal(f.updates.at(-1).questionExtractionStatus, 'queued');
  await assert.rejects(processDocumentJob(f.job, { download: async () => { throw Object.assign(new Error('bad PDF'), { code: 'PDF_CORRUPT' }); } }), { retryable: false });
  assert.equal(f.updates.at(-1).questionExtractionStatus, 'failed');
});

test('multiple questions in one parser block receive distinct deterministic draft keys', async t => {
  const f = setup(t); const batches = [];
  const dependencies = {
    download: async () => Buffer.from('fixture'), store: async () => [],
    parse: async () => ({ parserVersion: 'fixture', pages: [{ warnings: [] }], provenance: { b1: { physicalPage: 1 } },
      document: { documentId: paperId, runId, pageCount: 1, blocks: [{ blockId: 'b1', pageNumber: 1, order: 0,
        type: 'paragraph', text: 'Q1. Explain paging.\nQ2. Compare segmentation.', bbox: [0, 0, 100, 100], ocrConfidence: null }] } }),
    refine: async (document, baseline) => baseline,
    stageCandidates: async (paper, selected) => { batches.push(selected.questions); return { extractionStatus: 'partial', candidateCount: selected.questions.length }; },
  };
  await processDocumentJob(f.job, dependencies);
  await processDocumentJob(f.job, dependencies);
  assert.equal(batches[0].length, 2);
  assert.equal(new Set(batches[0].map(row => row.questionKey)).size, 2);
  assert.deepEqual(batches[0].map(row => row.questionKey), batches[1].map(row => row.questionKey));
  assert.ok(batches[0].some(row => row.validationIssues.includes('SHARED_QUESTION_BLOCK')));
  assert.ok(batches[0].every(row => row.validationIssues.includes('MULTIPLE_BOUNDARIES_IN_SOURCE_BLOCK')));
  assert.ok(batches[0].every(row => row.needsReview));
});
test('redelivery after success returns recorded result without parsing again', async t => {
  const f = setup(t);
  f.paper.questionExtractionStatus = 'partial'; f.paper.processing.result = { extractionRunId: runId, candidateCount: 2 };
  assert.equal((await processDocumentJob(f.job, { parse: () => { throw new Error('Duplicate extraction'); } })).candidateCount, 2);
});
test('worker rejects missing or expired permission before downloading', async t => {
  const f = setup(t); f.paper.documentPermissions.permissionExpiresAt = new Date(0);
  await assert.rejects(processDocumentJob(f.job, { download: () => { throw new Error('Must not download'); } }), { code: 'DOCUMENT_PERMISSION_REQUIRED' });
});

test('cancelled queue delivery never downloads or runs the parser', async t => {
  const f = setup(t); f.paper.processing.stage = 'cancelled';
  const result = await processDocumentJob(f.job, { download: () => assert.fail('Must not download') });
  assert.deepEqual(result, { skipped: true, reason: 'cancelled' });
});

test('cancellation during download blocks parsing and cannot overwrite the cancellation state', async t => {
  const f = setup(t); let cancelled = false;
  const update = t.mock.method(Paper, 'updateOne', async () => ({ matchedCount: cancelled ? 0 : 1 }));
  await assert.rejects(processDocumentJob(f.job, {
    download: async () => { cancelled = true; return Buffer.from('fixture'); },
    parse: () => assert.fail('Cancelled job must not parse'),
  }), { code: 'DOCUMENT_LEASE_LOST' });
  for (const call of update.mock.calls) assert.ok(call.arguments[0]['processing.leaseToken']);
});

test('worker forwards the admin AI choice and records accepted structure without publishing', async t => {
  const f = setup(t); f.paper.processing.allowAi = true; f.paper.documentPermissions.allowExternalAi = true;
  const document = { documentId: paperId, runId, pageCount: 1, blocks: [{ blockId: 'b0', text: 'Q1. Explain α ≤ β.',
    pageNumber: 1, order: 0, type: 'paragraph', bbox: [0, 0, 20, 20], ocrConfidence: null }] };
  let saved;
  const result = await processDocumentJob(f.job, {
    download: async () => Buffer.from('fixture'),
    parse: async () => ({ document, provenance: { b0: { physicalPage: 1 } }, parserVersion: 'fixture', pages: [{ warnings: [] }] }),
    refine: async (source, baseline, options) => {
      assert.equal(options.allowAi, true); assert.equal(source, document);
      return { ...baseline, ai: { attempted: true, accepted: true, version: 'fixture' } };
    },
    stageCandidates: async (paper, selected) => { saved = selected; return { extractionStatus: 'partial', candidateCount: 1 }; },
  });
  assert.equal(saved.questions[0].source, 'ai');
  assert.equal(saved.questions[0].questionText, document.blocks[0].text);
  assert.equal(result.writtenQuestions, 0);
  assert.equal(result.requiresAdminApproval, true);
  assert.equal(f.runs.find(update => update.$set?.validationSummary).$set.validationSummary.ai.accepted, true);
});

test('worker proofreads before staging and keeps the original for admin comparison', async t => {
  const f = setup(t); f.paper.processing.allowAi = true; f.paper.documentPermissions.allowExternalAi = true;
  let staged, receivedAi;
  await processDocumentJob(f.job, {
    download: async () => Buffer.from('fixture'),
    parse: async () => ({ provenance: {}, pages: [{ warnings: [] }], document: { documentId: paperId, runId, pageCount: 1,
      blocks: [{ blockId: 'b1', pageNumber: 1, order: 0, type: 'paragraph', text: 'Q1. Explian the paging process.', bbox: null, ocrConfidence: null }] } }),
    refine: async (document, baseline) => baseline,
    cleanup: async (questions, options) => { receivedAi = options.allowAi; return questions.map(q => ({ ...q, originalQuestionText: q.questionText, questionText: q.questionText.replace('Explian', 'Explain') })); },
    stageCandidates: async (paper, selected) => { staged = selected; return { extractionStatus: 'partial' }; },
  });
  assert.equal(receivedAi, true);
  assert.match(staged.questions[0].questionText, /Explain/);
  assert.match(staged.questions[0].originalQuestionText, /Explian/);
  assert.ok(f.updates.some(update => update['processing.stage'] === 'cleaning_questions'));
});
