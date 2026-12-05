const test = require('node:test');
const assert = require('node:assert/strict');
const Run = require('../models/ExtractionRun');
const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const { cloudinary, folder } = require('../cloudConfig');
const { planRetention, applyRetention, safeArtifacts } = require('./documentRetentionService');
const runId = '507f1f77bcf86cd799439011', paperId = '507f1f77bcf86cd799439012';
const now = new Date('2026-11-28T00:00:00Z');
const query = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value });
function setup(t) {
  const run = { _id: runId, paperId, pipelineVersion: 'document-intelligence-v1', status: 'failed', completedAt: new Date('2026-01-01T00:00:00Z'), artifacts: [
    { name: 'normalized.json', publicId: `${folder}/document-artifacts/${paperId}/${runId}/normalized.json`, resourceType: 'raw', deliveryType: 'authenticated', bytes: 42, sha256: 'test-hash' },
  ] };
  t.mock.method(Run, 'find', () => query([run])); t.mock.method(Run, 'findById', () => query(run));
  const writes = t.mock.method(Run, 'updateOne', async (filter, update) => {
    if (update.$set.retention) run.retention = update.$set.retention;
    if (update.$set['artifacts.$.deletedAt']) run.artifacts[0].deletedAt = update.$set['artifacts.$.deletedAt'];
    return { matchedCount: 1 };
  });
  t.mock.method(Paper, 'findById', () => query({ questionExtractionStatus: 'partial', processing: { jobId: 'new-run' } }));
  t.mock.method(Candidate, 'exists', async () => false); t.mock.method(Question, 'exists', async () => false);
  const destroy = t.mock.method(cloudinary.uploader, 'destroy', async () => ({ result: 'ok' }));
  return { run, writes, destroy };
}
test('dry run plans only exact private artifacts without storage or database writes', async t => {
  const f = setup(t); const plan = await planRetention({ now });
  assert.equal(plan.runs.length, 1); assert.deepEqual(plan.runs[0].assets, [f.run.artifacts[0].publicId]);
  assert.equal(f.writes.mock.callCount(), 0); assert.equal(f.destroy.mock.callCount(), 0);
});
test('apply deletes authenticated raw asset and retains its hash/history', async t => {
  const f = setup(t); const plan = await planRetention({ now });
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'complete');
  assert.deepEqual(f.destroy.mock.calls[0].arguments, [f.run.artifacts[0].publicId, { resource_type: 'raw', type: 'authenticated', timeout: 60000 }]);
  assert.ok(f.run.artifacts[0].deletedAt); assert.equal(f.run.artifacts[0].sha256, 'test-hash');
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'skipped_changed_or_protected');
});
test('candidate evidence, published evidence, current jobs and missing papers are protected', async t => {
  const f = setup(t);
  t.mock.method(Candidate, 'exists', async () => true);
  assert.equal((await planRetention({ now })).runs.length, 0);
  t.mock.method(Candidate, 'exists', async () => false); t.mock.method(Question, 'exists', async () => true);
  assert.equal((await planRetention({ now })).runs.length, 0);
  t.mock.method(Question, 'exists', async () => false);
  for (const paper of [null, { questionExtractionStatus: 'processing' }, { processing: { jobId: runId } }]) {
    t.mock.method(Paper, 'findById', () => query(paper));
    assert.equal((await planRetention({ now })).runs.length, 0);
  }
  assert.equal(f.destroy.mock.callCount(), 0);
});
test('foreign paths, originals, public assets and duplicate references are never eligible', t => {
  const { run } = setup(t);
  for (const edit of [{ publicId: 'original-paper.pdf' }, { name: '../page-001.json' }, { deliveryType: 'upload' }, { resourceType: 'image' }]) {
    assert.equal(safeArtifacts({ ...run, artifacts: [{ ...run.artifacts[0], ...edit }] }), null);
  }
  assert.equal(safeArtifacts({ ...run, artifacts: [run.artifacts[0], run.artifacts[0]] }), null);
});
test('expiry and changed manifests prevent applying stale plans', async t => {
  const f = setup(t); const plan = await planRetention({ now });
  await assert.rejects(applyRetention(plan, { actor: 'test-admin', now: new Date('2026-12-01') }), /expired/);
  f.run.artifacts[0].sha256 = 'changed';
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'skipped_changed_or_protected');
  assert.equal(f.destroy.mock.callCount(), 0);
});
test('provider failure never marks an asset deleted; missing provider asset is idempotent', async t => {
  const f = setup(t); const plan = await planRetention({ now });
  t.mock.method(cloudinary.uploader, 'destroy', async () => { throw new Error('network'); });
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'failed_generate_new_plan');
  assert.equal(f.run.artifacts[0].deletedAt, undefined);
  t.mock.method(cloudinary.uploader, 'destroy', async () => ({ result: 'not found' }));
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'complete');
});
test('locked runs and references added after planning block deletion', async t => {
  const f = setup(t); const plan = await planRetention({ now });
  t.mock.method(Run, 'updateOne', async () => ({ matchedCount: 0 }));
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'skipped_locked');
  t.mock.method(Candidate, 'exists', async () => true);
  assert.equal((await applyRetention(plan, { actor: 'test-admin', now }))[0].status, 'skipped_changed_or_protected');
  assert.equal(f.destroy.mock.callCount(), 0);
});
