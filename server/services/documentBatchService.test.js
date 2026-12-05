const test = require('node:test');
const assert = require('node:assert/strict');
const Batch = require('../models/DocumentBatch');
const Paper = require('../models/Paper');
const { advanceDocumentBatch, batchJob, createDocumentBatch } = require('./documentBatchService');
const id = '507f1f77bcf86cd799439011', paperId = '507f1f77bcf86cd799439012', childId = '507f1f77bcf86cd799439013';
const query = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => structuredClone(value) });
function setup(t, paper) {
  const batch = { _id: id, status: 'processing', activeKey: 'documents', force: true, allowAi: false, entries: [{ paperId, title: 'Fixture', status: 'pending' }] };
  t.mock.method(Batch, 'findOneAndUpdate', (filter, update) => { Object.assign(batch, update.$set); return query(batch); });
  const writes = t.mock.method(Batch, 'updateOne', async (filter, update) => {
    if (filter.leaseToken !== batch.leaseToken) return { matchedCount: 0 };
    Object.assign(batch, structuredClone(update.$set || {}));
    for (const key of Object.keys(update.$unset || {})) delete batch[key];
    return { matchedCount: 1 };
  });
  t.mock.method(Paper, 'findById', () => query(paper));
  return { batch, writes };
}
test('recovery adopts a completed child after the enqueue/bookkeeping crash window', async t => {
  const { batch } = setup(t, { questionExtractionStatus: 'partial', questionCount: 4, processing: { jobId: childId, documentBatchId: id } });
  await advanceDocumentBatch(id, { enqueue: () => assert.fail('Never repeat completed forced extraction') });
  assert.equal(batch.status, 'complete'); assert.equal(batch.activeKey, undefined);
  assert.equal(batch.entries[0].jobId, childId);
  assert.equal(batchJob(batch).result.successful, 1);
});
test('transient queue failure preserves pending batch state and releases coordinator lease', async t => {
  const { batch } = setup(t, { questionExtractionStatus: 'not_started' });
  await advanceDocumentBatch(id, { enqueue: async () => { throw Object.assign(new Error('offline'), { statusCode: 503 }); } });
  assert.equal(batch.entries[0].status, 'pending'); assert.equal(batch.status, 'processing'); assert.equal(batch.leaseUntil, null);
});
test('dispatch persists child identity and later recovery observes completion', async t => {
  const paper = { questionExtractionStatus: 'not_started' };
  const { batch } = setup(t, paper); let calls = 0;
  const enqueue = async (paperId, options) => {
    calls++; assert.equal(options.documentBatchId, id);
    paper.processing = { jobId: childId, documentBatchId: id }; paper.questionExtractionStatus = 'queued';
    return { id: childId };
  };
  await advanceDocumentBatch(id, { enqueue });
  assert.equal(batch.entries[0].status, 'waiting'); assert.equal(batch.entries[0].jobId, childId);
  paper.questionExtractionStatus = 'complete';
  await advanceDocumentBatch(id, { enqueue });
  assert.equal(calls, 1); assert.equal(batch.status, 'complete');
});
test('permission denial is a terminal child result rather than an endless coordinator retry', async t => {
  const { batch } = setup(t, { questionExtractionStatus: 'not_started' });
  await advanceDocumentBatch(id, { enqueue: async () => { throw Object.assign(new Error('permission'), { statusCode: 403 }); } });
  assert.equal(batch.status, 'complete'); assert.equal(batchJob(batch).result.failed, 1);
});
test('cancelled children are recorded without restarting them', async t => {
  const { batch } = setup(t, { questionExtractionStatus: 'failed', processing: { jobId: childId, documentBatchId: id, stage: 'cancelled' } });
  await advanceDocumentBatch(id, { enqueue: () => assert.fail('Do not restart cancellation') });
  assert.equal(batch.entries[0].error, 'Cancelled by an admin.');
});
test('coordinator lease contention does not dispatch or overwrite another worker', async t => {
  setup(t, {}); t.mock.method(Batch, 'findOneAndUpdate', () => query(null));
  await advanceDocumentBatch(id, { enqueue: () => assert.fail('No lease') });
});
test('active batch deduplication does not reselect papers', async t => {
  t.mock.method(Batch, 'findOne', () => query({ _id: id, status: 'processing', entries: [] }));
  t.mock.method(Paper, 'find', () => assert.fail('Already have an active batch'));
  assert.equal((await createDocumentBatch()).deduplicated, true);
});
test('selection is bounded and persisted before any child dispatch', async t => {
  t.mock.method(Batch, 'findOne', () => query(null));
  t.mock.method(Paper, 'find', filter => { assert.deepEqual(filter.questionExtractionStatus.$nin, ['queued', 'processing']); return query([{ _id: paperId, title: 'Fixture' }]); });
  t.mock.method(Batch, 'create', async data => { assert.equal(data.requestedLimit, 10); return { ...data, _id: id, status: 'processing' }; });
  const job = await createDocumentBatch({ limit: 500, allowAi: true });
  assert.equal(job.result.waiting, 1); assert.equal(job.status, 'processing');
});
