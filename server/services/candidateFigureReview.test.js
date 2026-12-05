const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const { reviewFigure, figureNeedsReview, reviewCandidate, editCandidate } = require('./questionCandidateService');
const payload = { questionNumber: '2', questionText: 'Find the current in the circuit.', marks: null, pageStart: 1, pageEnd: 1, validationIssues: ['MISSING_FIGURE'] };

test('parser warnings and manual flags block; only an explicit resolution clears the gate', () => {
  assert.equal(figureNeedsReview({ payload }), true);
  assert.equal(figureNeedsReview({ payload: {}, figureReview: { status: 'missing' } }), true);
  assert.equal(figureNeedsReview({ payload, figureReview: { status: 'resolved' } }), false);
  assert.equal(figureNeedsReview({ payload: {} }), false);
});
test('approval blocks missing figures before any publication or paper lookup', async t => {
  const session = { withTransaction: async fn => fn(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Candidate, 'findById', () => ({ session: async () => ({ payload, reviewStatus: 'pending', revision: 0 }) }));
  t.mock.method(Paper, 'findById', () => assert.fail('Must block before publication'));
  await assert.rejects(reviewCandidate('id', 0, 'approve', 'admin'), /Resolve the missing figure/);
});
test('figure decisions preserve payload and record actor, rationale and revision fence', async t => {
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ payload, reviewStatus: 'pending', revision: 2 }) }));
  const update = t.mock.method(Candidate, 'findOneAndUpdate', async (filter, change) => change);
  const result = await reviewFigure('id', { revision: 2, status: 'resolved', note: 'The question asks the student to draw a circuit; none is supplied.' }, 'reviewer');
  assert.equal(result.$set.figureReview.actor, 'reviewer');
  assert.equal(result.$push.audit.before.status, 'missing');
  assert.equal(result.$push.audit.action, 'figure_review');
  assert.equal(result.$set.payload, undefined);
  assert.deepEqual(update.mock.calls[0].arguments[0], { _id: 'id', revision: 2, reviewStatus: 'pending' });
  await assert.rejects(reviewFigure('id', { revision: 1, status: 'resolved', note: 'Valid rationale' }, 'reviewer'), { statusCode: 409 });
  assert.equal(update.mock.callCount(), 1);
});
test('invalid notes/status and stale or published candidates cannot bypass review', async t => {
  await assert.rejects(reviewFigure('id', { revision: 0, status: 'resolved', note: ' ' }, 'admin'));
  await assert.rejects(reviewFigure('id', { revision: 0, status: 'approved', note: 'Valid note' }, 'admin'));
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ reviewStatus: 'approved', revision: 0 }) }));
  await assert.rejects(reviewFigure('id', { revision: 0, status: 'resolved', note: 'Valid note' }, 'admin'), { statusCode: 409 });
});
test('a concurrent revision update fails without claiming the decision was saved', async t => {
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ payload, reviewStatus: 'pending', revision: 0 }) }));
  t.mock.method(Candidate, 'findOneAndUpdate', async () => null);
  await assert.rejects(reviewFigure('id', { revision: 0, status: 'missing', note: 'Circuit image missing' }, 'admin'), { statusCode: 409 });
});
test('correcting text reopens a resolved figure check and audits both changes', async t => {
  const figureReview = { status: 'resolved', note: 'Checked original' };
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ payload, figureReview, reviewStatus: 'pending', revision: 1 }) }));
  t.mock.method(Candidate, 'findOneAndUpdate', async (filter, update) => update);
  const { validationIssues, ...question } = payload;
  const result = await editCandidate('id', { revision: 1, question }, 'editor');
  assert.equal(result.$set.figureReview.status, 'missing');
  assert.equal(result.$push.audit.$each.length, 2);
  assert.deepEqual(result.$set.payload.validationIssues, ['MISSING_FIGURE']);
});
