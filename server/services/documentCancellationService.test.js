const test = require('node:test');
const assert = require('node:assert/strict');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const { cancelDocument } = require('./documentCancellationService');
const id = '507f1f77bcf86cd799439011', jobId = '507f1f77bcf86cd799439012';
const query = value => ({ lean: async () => value });
function setup(t, stage = 'extracting_text') {
  const paper = { _id: id, questionExtractionVersion: 'document-intelligence-v1', processing: { jobId, stage } };
  t.mock.method(Paper, 'findById', () => query(paper));
  const update = t.mock.method(Paper, 'findOneAndUpdate', () => query(paper));
  const runs = t.mock.method(Run, 'updateMany', async () => ({}));
  return { paper, update, runs };
}
test('cancellation fences the exact job and records actor without deleting source or questions', async t => {
  const { update, runs } = setup(t);
  assert.equal((await cancelDocument(id, jobId, 'admin')).sourceRetained, true);
  const [filter, mutation] = update.mock.calls[0].arguments;
  assert.equal(filter['processing.jobId'], jobId);
  assert.deepEqual(filter['processing.stage'], { $ne: 'saving' });
  assert.equal(mutation.$set['processing.stage'], 'cancelled');
  assert.equal(mutation.$set['processing.cancelledBy'], 'admin');
  assert.ok(mutation.$set['processing.leaseToken']);
  assert.equal(mutation.$set.filePath, undefined);
  assert.equal(runs.mock.calls[0].arguments[1].$set.errorCode, 'DOCUMENT_CANCELLED');
});
test('stale job IDs and legacy jobs cannot cancel newer work', async t => {
  const { paper, update } = setup(t);
  await assert.rejects(cancelDocument(id, id, 'admin'), { statusCode: 409 });
  paper.questionExtractionVersion = 'legacy';
  await assert.rejects(cancelDocument(id, jobId, 'admin'), { statusCode: 409 });
  assert.equal(update.mock.callCount(), 0);
});
test('final save wins the atomic race and cancellation cannot overwrite it', async t => {
  setup(t);
  t.mock.method(Paper, 'findOneAndUpdate', () => query(null));
  await assert.rejects(cancelDocument(id, jobId, 'admin'), { statusCode: 409 });
});
test('repeated cancellation retries run bookkeeping without changing the job again', async t => {
  const { update, runs } = setup(t, 'cancelled');
  await cancelDocument(id, jobId, 'admin');
  assert.equal(update.mock.callCount(), 0); assert.equal(runs.mock.callCount(), 1);
});
