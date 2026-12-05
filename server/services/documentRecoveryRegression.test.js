const test = require('node:test'), assert = require('node:assert/strict');
const Paper = require('../models/Paper');
const queue = require('./documentQueueService');
const { startSavedPaperProcessing } = require('./paperProcessingQueue');
const { summarizeBatch } = require('./bulkPaperImportService');
test('a saved PDF denied extraction permission is not left in an unrecoverable queued state', async t => {
  t.mock.method(queue, 'enabled', () => true);
  t.mock.method(queue, 'enqueueDocument', async () => { throw Object.assign(new Error('Denied'), { statusCode: 403, code: 'DOCUMENT_PERMISSION_REQUIRED' }); });
  const paper = { _id: 'paper', questionExtractionStatus: 'queued', processing: { jobId: 'old-upload-id' } };
  const update = t.mock.method(Paper, 'findOneAndUpdate', (_, change) => ({ lean: async () => ({ ...paper,
    questionExtractionStatus: change.$set.questionExtractionStatus, processing: { ...paper.processing, error: change.$set['processing.error'], stage: 'failed' } }) }));
  const result = await startSavedPaperProcessing(paper);
  assert.equal(result.status, 'failed'); assert.match(result.error, /permissions/);
  assert.equal(update.mock.calls[0].arguments[0]['processing.jobId'], 'old-upload-id');
});
test('batch history follows a successfully retried saved paper instead of an old ingestion failure', () => {
  const result = summarizeBatch({ _id: 'batch', totalFiles: 1, ingestionComplete: true, results: [{ paperId: 'p', status: 'failed' }], solutions: [] },
    [{ _id: 'p', questionExtractionStatus: 'complete', questionCount: 3 }]);
  assert.equal(result.completed, 1); assert.equal(result.failed, 0); assert.equal(result.questions, 3);
});
