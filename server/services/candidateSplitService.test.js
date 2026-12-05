const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const Question = require('../models/Question');
const { splitCandidate, splitText } = require('./candidateSplitService');
const id = '507f1f77bcf86cd799439011';
const text = 'Q1. Find x².\n(i) Explain α ≤ β.\n\nQ2. Evaluate ∫x dx.';
const input = { revision: 0, offset: text.indexOf('Q2'), questionNumbers: ['1', '2'] };
function setup(t) {
  const parent = { _id: id, paperId: 'paper', runId: 'run', revision: 0, origin: 'extraction', reviewStatus: 'pending',
    payload: { questionText: text, version: 'document-intelligence-v1', sourceBlockIds: ['b1'], sourceProvenance: [{ artifact: 'page1' }], validationIssues: ['MISSING_FIGURE'] },
    figureReview: { status: 'resolved' }, warnings: ['check'] };
  const docs = new Map([[id, parent]]);
  const session = { endSession: async () => {}, withTransaction: async fn => {
    const before = structuredClone([...docs]);
    try { await fn(); } catch (error) { docs.clear(); before.forEach(([k, v]) => docs.set(k, v)); throw error; }
  } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Candidate, 'findById', key => ({ session: () => ({ lean: async () => structuredClone(docs.get(String(key)) || null) }) }));
  const create = t.mock.method(Candidate, 'create', async (items, options) => { assert.equal(options.session, session); items.forEach(row => docs.set(row._id, row)); return items; });
  const update = t.mock.method(Candidate, 'updateOne', async (filter, change, options) => {
    assert.equal(options.session, session); assert.equal(filter.revision, 0); assert.equal(filter.reviewStatus, 'pending');
    Object.assign(parent, change.$set); parent.revision++; return { matchedCount: 1 };
  });
  t.mock.method(Paper, 'findById', () => ({ session: () => ({ lean: async () => ({ questionExtractionStatus: 'partial' }) }) }));
  t.mock.method(Question, 'create', () => assert.fail('Splitting must not publish'));
  return { docs, parent, create, update };
}
test('split preserves every character, original history and permission version without guessing page attribution', async t => {
  const { parent } = setup(t);
  const rows = await splitCandidate(id, input, 'admin');
  assert.equal(rows.map(row => row.payload.questionText).join(''), text);
  assert.equal(parent.reviewStatus, 'superseded'); assert.deepEqual(parent.splitInto, rows.map(row => row._id));
  for (const row of rows) {
    assert.equal(row.reviewStatus, 'pending'); assert.equal(row.payload.marks, null); assert.equal(row.payload.pageStart, null);
    assert.equal(row.splitFrom, id); assert.equal(row.payload.version, 'document-intelligence-v1');
    assert.deepEqual(row.payload.sourceBlockIds, ['b1']); assert.equal(row.payload.sourceReferenceScope, 'parent_candidate');
    assert.equal(row.figureReview.status, 'missing'); assert.equal(row.audit[0].actor, 'admin');
  }
});
test('identical retry returns both existing drafts without another write', async t => {
  const { create, update } = setup(t);
  const first = await splitCandidate(id, input, 'admin'), second = await splitCandidate(id, input, 'admin');
  assert.deepEqual(first.map(row => row._id), second.map(row => row._id));
  assert.equal(create.mock.callCount(), 1); assert.equal(update.mock.callCount(), 1);
});
for (const [key, value] of [['revision', 1], ['reviewStatus', 'approved'], ['publishedQuestionId', 'published']]) {
  test(`split rejects invalid parent ${key}`, async t => { const { parent, create } = setup(t); parent[key] = value;
    await assert.rejects(splitCandidate(id, input, 'admin'), { statusCode: 409 }); assert.equal(create.mock.callCount(), 0); });
}
test('failed revision fence rolls back both child drafts', async t => {
  const { docs } = setup(t); t.mock.method(Candidate, 'updateOne', async () => ({ matchedCount: 0 }));
  await assert.rejects(splitCandidate(id, input, 'admin'), { statusCode: 409 });
  assert.equal(docs.size, 1); assert.equal(docs.get(id).reviewStatus, 'pending');
});
test('invalid boundaries and Unicode surrogate/CRLF cuts cannot corrupt text', () => {
  for (const offset of [0, -1, text.length, 1.5, 1]) assert.throws(() => splitText(text, offset));
  assert.throws(() => splitText('ab😀cd', 3)); assert.throws(() => splitText('ab\r\ncd', 3));
  assert.equal(splitText('ab😀cd', 4).join(''), 'ab😀cd');
});
test('duplicate numbers and text injection fail before any writes', async t => {
  const { create } = setup(t);
  await assert.rejects(splitCandidate(id, { ...input, questionNumbers: ['1', '1'] }, 'admin'));
  await assert.rejects(splitCandidate(id, { ...input, questionText: 'replacement' }, 'admin'));
  assert.equal(create.mock.callCount(), 0);
});
