const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const Question = require('../models/Question');
const { mergeCandidates, mergedPayload } = require('./candidateMergeService');
const paperId = '507f1f77bcf86cd799439010';
const ids = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'];
const input = { questionNumber: '2', candidates: ids.map(id => ({ id, revision: 0 })) };
function setup(t) {
  const rows = ids.map((id, i) => ({ _id: id, paperId, runId: 'run', revision: 0, reviewStatus: 'pending', origin: 'extraction',
    payload: { questionText: i ? '(ii) Prove α ≤ β.\nOR evaluate ∫x² dx.' : '(i) Find x².', marks: 5,
      pageStart: i + 1, pageEnd: i + 1, version: 'document-intelligence-v1', sourceBlockIds: [`p${i + 1}-b1`],
      sourceProvenance: [{ physicalPage: i + 1, artifact: `page${i + 1}` }], validationIssues: [] }, warnings: [] }));
  const docs = new Map(rows.map(row => [row._id, row]));
  const session = { withTransaction: async fn => {
    const before = structuredClone([...docs]);
    try { await fn(); } catch (error) { docs.clear(); before.forEach(([k, v]) => docs.set(k, v)); throw error; }
  }, endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Candidate, 'findById', id => ({ session: () => ({ lean: async () => structuredClone(docs.get(String(id)) || null) }) }));
  const create = t.mock.method(Candidate, 'create', async ([doc], options) => { assert.equal(options.session, session); docs.set(doc._id, doc); return [doc]; });
  const update = t.mock.method(Candidate, 'updateOne', async (filter, change, options) => {
    assert.equal(options.session, session); assert.equal(filter.reviewStatus, 'pending');
    const row = docs.get(filter._id); assert.equal(filter.revision, row.revision);
    Object.assign(row, change.$set); row.revision++; return { matchedCount: 1 };
  });
  t.mock.method(Paper, 'findById', () => ({ session: () => ({ lean: async () => ({ questionExtractionStatus: 'partial' }) }) }));
  t.mock.method(Question, 'create', () => assert.fail('Merging must not publish'));
  return { rows, docs, create, update };
}
test('merge retains complete ordered text and provenance; originals are superseded in the same transaction', async t => {
  const { rows, docs } = setup(t); const originalText = rows.map(row => row.payload.questionText).join('\n\n');
  const result = await mergeCandidates(paperId, input, 'admin');
  assert.equal(result.payload.questionText, originalText); assert.equal(result.payload.marks, null);
  assert.deepEqual(result.payload.sourceBlockIds, ['p1-b1', 'p2-b1']);
  assert.equal(result.payload.sourceProvenance[1].artifact, 'page2');
  assert.equal(result.payload.pageEnd, 2); assert.equal(result.payload.version, 'document-intelligence-v1');
  assert.equal(result.reviewStatus, 'pending'); assert.deepEqual(result.mergedFrom, ids);
  assert.equal(result.audit[0].actor, 'admin');
  for (const id of ids) { assert.equal(docs.get(id).supersededBy, result._id); assert.equal(docs.get(id).reviewStatus, 'superseded'); }
});
test('retry after a lost response returns the same combined draft without duplicate writes', async t => {
  const { create, update } = setup(t);
  const first = await mergeCandidates(paperId, input, 'admin');
  const retry = await mergeCandidates(paperId, input, 'admin');
  assert.equal(first._id, retry._id); assert.equal(create.mock.callCount(), 1); assert.equal(update.mock.callCount(), 2);
});
test('stale source revisions cannot merge', async t => {
  const { rows, create } = setup(t); rows[1].revision = 1;
  await assert.rejects(mergeCandidates(paperId, input, 'admin'), { statusCode: 409 });
  assert.equal(create.mock.callCount(), 0);
});
for (const [key, value] of [['reviewStatus', 'approved'], ['paperId', 'other'], ['runId', 'other'], ['publishedQuestionId', 'published']]) {
  test(`rejects incompatible source ${key}`, async t => { const { rows } = setup(t); rows[1][key] = value;
    await assert.rejects(mergeCandidates(paperId, input, 'admin'), { statusCode: 409 }); });
}
test('a failed source revision fence aborts without leaving a combined draft', async t => {
  const { docs } = setup(t);
  t.mock.method(Candidate, 'updateOne', async () => ({ matchedCount: 0 }));
  await assert.rejects(mergeCandidates(paperId, input, 'admin'), { statusCode: 409 });
  assert.equal(docs.size, 2); assert.equal(docs.get(ids[0]).reviewStatus, 'pending');
});
test('merging reopens earlier figure resolutions and preserves original warnings', async t => {
  const { rows } = setup(t); rows[0].figureReview = { status: 'resolved' }; rows[0].payload.validationIssues = ['MISSING_FIGURE'];
  const result = await mergeCandidates(paperId, input, 'admin');
  assert.equal(result.figureReview.status, 'missing'); assert.ok(result.payload.validationIssues.includes('MISSING_FIGURE'));
});
test('invalid duplicate selections, injected fields and oversized text fail safely', async t => {
  const { rows, create } = setup(t);
  await assert.rejects(mergeCandidates(paperId, { ...input, candidates: [input.candidates[0], input.candidates[0]] }, 'admin'));
  await assert.rejects(mergeCandidates(paperId, { ...input, questionText: 'truncated' }, 'admin'));
  rows[0].payload.questionText = 'x'.repeat(30000);
  assert.throws(() => mergedPayload(rows, '2'), /30,000/); assert.equal(create.mock.callCount(), 0);
});
