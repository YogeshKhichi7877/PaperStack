const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Paper = require('../models/Paper'), Question = require('../models/Question');
const { getQuestionOrder, saveQuestionOrder } = require('./questionOrderService');
const ids = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'];
const query = value => ({ select() { return this; }, setOptions() { return this; }, sort() { return this; }, limit() { return this; }, session() { return this; }, lean: async () => structuredClone(value) });
function setup(t) {
  const paper = { _id: 'paper', questionOrderRevision: 0, questionExtractionStatus: 'partial' };
  const records = ids.map((id, index) => ({ _id: id, sequence: index + 1, questionNumber: String(index + 1), questionText: `Full question ${index + 1}`, status: 'reviewed' }));
  const session = { withTransaction: async fn => fn(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Paper, 'findById', () => query(paper));
  t.mock.method(Question, 'find', () => query(records));
  const paperWrite = t.mock.method(Paper, 'updateOne', async () => ({ matchedCount: 1 }));
  const questionWrite = t.mock.method(Question, 'updateOne', async () => ({ matchedCount: 1 }));
  return { paper, records, paperWrite, questionWrite, session };
}
const input = { revision: 0, questions: [{ id: ids[1], sequence: 2 }, { id: ids[0], sequence: 1 }] };
test('order save changes only sequence and audits original/new IDs in one transaction', async t => {
  const f = setup(t); const result = await saveQuestionOrder('paper', input, 'admin');
  assert.deepEqual(result, { revision: 1, changed: true });
  assert.equal(f.paperWrite.mock.calls[0].arguments[2].session, f.session);
  assert.deepEqual(f.paperWrite.mock.calls[0].arguments[1].$push.questionOrderAudit.before, ids);
  assert.deepEqual(f.paperWrite.mock.calls[0].arguments[1].$push.questionOrderAudit.after, [...ids].reverse());
  assert.equal(f.questionWrite.mock.callCount(), 2);
  assert.deepEqual(f.questionWrite.mock.calls[0].arguments[1], { $set: { sequence: 1 } });
  assert.equal(f.questionWrite.mock.calls[0].arguments[0].sequence, 2);
});
test('stale paper revisions, incomplete lists and changed sequences cannot write', async t => {
  const f = setup(t);
  await assert.rejects(saveQuestionOrder('paper', { ...input, revision: 1 }, 'admin'), { statusCode: 409 });
  await assert.rejects(saveQuestionOrder('paper', { ...input, questions: input.questions.slice(0, 1) }, 'admin'), { statusCode: 409 });
  f.records[0].sequence = 3;
  await assert.rejects(saveQuestionOrder('paper', input, 'admin'), { statusCode: 409 });
  assert.equal(f.paperWrite.mock.callCount(), 0);
});
test('duplicate IDs and injected payload fields are rejected', async t => {
  const f = setup(t);
  await assert.rejects(saveQuestionOrder('paper', { ...input, questions: [input.questions[0], input.questions[0]] }, 'admin'));
  await assert.rejects(saveQuestionOrder('paper', { ...input, status: 'approved' }, 'admin'));
  assert.equal(f.paperWrite.mock.callCount(), 0);
});
test('no-op save does not increment revision or write audit', async t => {
  const f = setup(t);
  assert.deepEqual(await saveQuestionOrder('paper', { ...input, questions: [...input.questions].reverse() }, 'admin'), { revision: 0, changed: false });
  assert.equal(f.paperWrite.mock.callCount(), 0);
});
test('active extraction and failed concurrency fences abort the transaction', async t => {
  const f = setup(t); f.paper.questionExtractionStatus = 'processing';
  await assert.rejects(saveQuestionOrder('paper', input, 'admin'), { statusCode: 409 });
  f.paper.questionExtractionStatus = 'partial';
  f.paperWrite.mock.mockImplementation(async () => ({ matchedCount: 0 }));
  await assert.rejects(saveQuestionOrder('paper', input, 'admin'), { statusCode: 409 });
  assert.equal(f.questionWrite.mock.callCount(), 0);
  f.paperWrite.mock.mockImplementation(async () => ({ matchedCount: 1 }));
  f.questionWrite.mock.mockImplementation(async () => ({ matchedCount: 0 }));
  await assert.rejects(saveQuestionOrder('paper', input, 'admin'), { statusCode: 409 });
});
test('read uses bounded excerpts and rejects a truncated ordering scope', async t => {
  const f = setup(t); f.records[0].questionText = 'x'.repeat(300);
  const result = await getQuestionOrder('paper'); assert.equal(result.questions[0].preview.length, 160);
  f.records.push(...Array(500).fill(f.records[0]));
  await assert.rejects(getQuestionOrder('paper'), { statusCode: 409 });
});
