const test = require('node:test');
const assert = require('node:assert/strict');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const { enqueueDocument } = require('./documentQueueService');
const { VERSION } = require('./documentProcessingService');
const paperId = '507f1f77bcf86cd799439011', runId = '507f1f77bcf86cd799439012';
const query = value => ({ select() { return this; }, lean: async () => value });
function setup(t) {
  const paper = { _id: paperId, questionExtractionStatus: 'not_started', documentPermissions: { allowStorage: true, allowExtraction: true } };
  t.mock.method(Paper, 'findById', () => query(paper));
  t.mock.method(Run, 'create', async () => ({ _id: runId }));
  t.mock.method(Paper, 'findOneAndUpdate', (filter, update) => query(Object.assign(paper, update.$set)));
  t.mock.method(Paper, 'updateOne', async () => ({}));
  return paper;
}
test('queue publishes only identifiers, reuses the persisted job id, and never parses inside the API', async t => {
  const paper = setup(t); const calls = [];
  const provider = async () => ({ getJob: async () => null, add: async (...args) => calls.push(args) });
  await enqueueDocument(paperId, {}, provider);
  assert.equal(calls[0][2].jobId, runId);
  assert.deepEqual(calls[0][1], { paperId, runId });
  assert.equal(paper.questionExtractionVersion, VERSION);
  t.mock.method(Run, 'findById', () => query({ _id: runId }));
  await enqueueDocument(paperId, {}, provider);
  assert.equal(calls[1][2].jobId, runId);
});
test('Redis outage retains a queued saved paper and raises 503 with no local fallback', async t => {
  const paper = setup(t);
  await assert.rejects(enqueueDocument(paperId, {}, async () => { throw new Error('Redis offline'); }), { statusCode: 503 });
  assert.equal(paper.questionExtractionStatus, 'queued'); assert.equal(paper.processing.jobId, runId);
});
test('permission denial cannot enqueue a document', async t => {
  const paper = setup(t); paper.documentPermissions.allowExtraction = false;
  await assert.rejects(enqueueDocument(paperId, {}, async () => { throw new Error('Must not connect'); }), { statusCode: 403 });
});

test('a completed batch child is not restarted by force after coordinator recovery', async t => {
  const paper = setup(t);
  paper.questionExtractionStatus = 'complete';
  paper.questionExtractionVersion = VERSION;
  paper.processing = { jobId: runId, documentBatchId: '507f1f77bcf86cd799439013' };
  t.mock.method(Run, 'create', async () => assert.fail('Must not create another run'));
  const result = await enqueueDocument(paperId, { force: true, documentBatchId: paper.processing.documentBatchId },
    async () => assert.fail('Completed children need no queue dispatch'));
  assert.equal(result.id, runId);
  assert.equal(result.status, 'complete');
});

test('terminal queue job reconciles stranded paper without infinite automatic retries', async t => {
  setup(t); const updates = [];
  t.mock.method(Paper, 'updateOne', async (filter, update) => updates.push(update));
  t.mock.method(Run, 'updateOne', async () => ({}));
  const result = await enqueueDocument(paperId, {}, async () => ({
    getJob: async () => ({ getState: async () => 'failed' }),
    add: async () => assert.fail('Do not revive terminal jobs'),
  }));
  assert.equal(result.status, 'failed');
  assert.equal(updates[0].$set.questionExtractionStatus, 'failed');
});
