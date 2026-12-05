const progress = require('./candidateReviewProgress');
const test = require('node:test');
const assert = require('node:assert/strict');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const Paper = require('../models/Paper');
const mongoose = require('mongoose');
const { manualSchema, saveManual, stageExtraction, reviewCandidate, editCandidate } = require('./questionCandidateService');
const entry = { questionNumber: '2', questionText: '(a) Find x².\n(b) Explain why.', marks: null, pageStart: 1, pageEnd: 2 };
test('manual validation rejects publication fields and invalid page ranges', () => {
  assert.equal(manualSchema.safeParse({ questions: [{ ...entry, status: 'approved' }] }).success, false);
  assert.equal(manualSchema.safeParse({ questions: [{ ...entry, pageEnd: 0 }] }).success, false);
  assert.equal(manualSchema.parse({ questions: [entry] }).questions[0].marks, null);
});
test('manual entry stages complete text and audit actor without writing Question', async t => {
  t.mock.method(Paper, 'exists', async () => true);
  const insert = t.mock.method(Candidate, 'insertMany', async docs => docs);
  t.mock.method(Question, 'create', () => { throw new Error('Must not publish'); });
  const result = await saveManual('paper', { questions: [entry] }, 'admin-1');
  assert.equal(insert.mock.callCount(), 1);
  assert.equal(result[0].payload.questionText, entry.questionText);
  assert.equal(result[0].audit[0].actor, 'admin-1');
  assert.equal(new Candidate(result[0]).reviewStatus, 'pending');
});
test('extraction staging leaves existing question bank untouched', async t => {
  t.mock.method(Candidate, 'insertMany', async docs => docs);
  t.mock.method(Question, 'countDocuments', async () => 12);
  t.mock.method(Question, 'bulkWrite', () => { throw new Error('Must not publish'); });
  const result = await stageExtraction({ _id: 'paper' }, { questions: [{ ...entry, questionKey: 'q2' }], warnings: [] }, 'run');
  assert.equal(result.totalQuestionCount, 12);
  assert.equal(result.writtenQuestions, 0);
  assert.equal(result.candidateCount, 1);
  assert.equal(result.extractionStatus, 'partial');
});
test('invalid review actions are rejected before database access', async () => {
  await assert.rejects(reviewCandidate('id', 0, 'publish-all', 'admin'), { statusCode: 400 });
});
test('editing preserves provenance and uses compare-and-swap to prevent lost corrections', async t => {
  const previous = { ...entry, sourceBlockIds: ['p1-b1'], source: 'parser' };
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ reviewStatus: 'pending', revision: 4, payload: previous }) }));
  const update = t.mock.method(Candidate, 'findOneAndUpdate', async (filter, value) => ({ ...filter, payload: value.$set.payload }));
  const result = await editCandidate('candidate', { revision: 4, question: { ...entry, questionText: 'Corrected ∫ x² dx.' } }, 'admin-1');
  assert.deepEqual(result.payload.sourceBlockIds, ['p1-b1']);
  assert.equal(result.payload.manuallyCorrected, true);
  assert.equal(update.mock.calls[0].arguments[0].revision, 4);
  assert.equal(update.mock.calls[0].arguments[1].$push.audit.before, previous);
  await assert.rejects(editCandidate('candidate', { revision: 3, question: entry }, 'admin'), { statusCode: 409 });
  assert.equal(update.mock.callCount(), 1);
});
test('retrying an approval returns the existing decision without creating another question', async t => {
  const session = { withTransaction: async action => action(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  const candidate = { reviewStatus: 'approved', revision: 1, publishedQuestionId: 'published' };
  t.mock.method(Candidate, 'findById', () => ({ session: async () => candidate }));
  t.mock.method(Question, 'create', () => { throw new Error('Duplicate publication'); });
  assert.equal((await reviewCandidate('id', 0, 'approve', 'admin')).publishedQuestionId, 'published');
  await assert.rejects(reviewCandidate('id', 0, 'reject', 'admin'), { statusCode: 409 });
});
test('published candidates cannot be edited', async t => {
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => ({ reviewStatus: 'approved', revision: 1 }) }));
  t.mock.method(Candidate, 'findOneAndUpdate', () => { throw new Error('Must not change publication'); });
  await assert.rejects(editCandidate('id', { revision: 1, question: entry }, 'admin'), { statusCode: 409 });
});

test('Docling publication requires permission for both question bank and practice use', async t => {
  const session = { withTransaction: async action => action(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  const candidate = { paperId: 'paper', payload: { ...entry, version: 'document-intelligence-v1' }, reviewStatus: 'pending', revision: 0 };
  t.mock.method(Candidate, 'findById', () => ({ session: async () => candidate }));
  const permissions = { allowQuestionPublication: true, allowDerivedPractice: false };
  t.mock.method(Paper, 'findById', () => ({ select() { return this; }, session: () => ({ lean: async () => ({ reviewStatus: 'approved', documentPermissions: permissions }) }) }));
  t.mock.method(Question, 'create', () => assert.fail('Publication is forbidden'));
  await assert.rejects(reviewCandidate('id', 0, 'approve', 'admin'), { statusCode: 403 });
  permissions.allowDerivedPractice = true;
  permissions.allowQuestionPublication = false;
  await assert.rejects(reviewCandidate('id', 0, 'approve', 'admin'), { statusCode: 403 });
});
test('approval publishes through the existing Question mapper and retains the candidate link', async t => {
  const session = { withTransaction: async action => action(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  const candidate = { _id: new mongoose.Types.ObjectId(), paperId: new mongoose.Types.ObjectId(), runId: new mongoose.Types.ObjectId(),
    questionKey: 'q2', payload: entry, reviewStatus: 'pending', revision: 0, audit: [], save: async options => assert.equal(options.session, session) };
  t.mock.method(Candidate, 'findById', () => ({ session: async () => candidate }));
  t.mock.method(Paper, 'findById', () => ({ select() { return this; }, session: () => ({ lean: async () => ({ _id: candidate.paperId, subject: 'Math', reviewStatus: 'approved', questionExtractionStatus: 'partial' }) }) }));
  t.mock.method(Question, 'exists', () => ({ session: async () => false }));
  t.mock.method(Question, 'findOne', () => ({ sort: () => ({ session: () => ({ lean: async () => ({ sequence: 4 }) }) }) }));
  const create = t.mock.method(Question, 'create', async () => [{ _id: 'published' }]);
  const update = t.mock.method(Paper, 'updateOne', async () => ({}));
  const result = await reviewCandidate('id', 0, 'approve', 'admin');
  const document = create.mock.calls[0].arguments[0][0];
  assert.equal(document.questionText, entry.questionText);
  assert.equal(document.sourceCandidateId, candidate._id);
  assert.equal(document.extractionRunId, candidate.runId);
  assert.equal(document.sequence, 5);
  assert.equal(document.needsReview, false);
  assert.equal(document.status, 'reviewed');
  assert.equal(create.mock.calls[0].arguments[1].session, session);
  assert.equal(update.mock.calls[0].arguments[2].session, session);
  assert.equal(result.reviewStatus, 'approved');
  assert.equal(result.revision, 1);
});

test.beforeEach(t => { t.mock.method(progress, 'updateReviewProgress', async () => {}); });
