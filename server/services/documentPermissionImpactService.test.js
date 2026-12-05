const test = require('node:test');
const assert = require('node:assert/strict');
const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const Practice = require('../models/PracticeSession');
const Mock = require('../models/GeneratedMock');
const Cache = require('../models/AiAnswerCache');
const Solution = require('../models/QuestionSolution');
const Attempt = require('../models/QuestionAttempt');
const { permissionImpact } = require('./documentPermissionImpactService');
const now = new Date('2026-11-28T00:00:00Z');
const query = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value });
function setup(t, permissions) {
  t.mock.method(Paper, 'findById', () => query({ documentPermissions: permissions }));
  t.mock.method(Candidate, 'countDocuments', async () => 1);
  t.mock.method(Candidate, 'find', () => query([{ publishedQuestionId: 'question' }]));
  for (const model of [Question, Practice, Mock, Cache, Solution, Attempt]) {
    t.mock.method(model, 'countDocuments', async () => 2);
    t.mock.method(model, 'updateMany', () => assert.fail('Impact report must not mutate records'));
    t.mock.method(model, 'deleteMany', () => assert.fail('Impact report must not delete records'));
  }
}
test('expired grants identify linked records without changing them or returning student data', async t => {
  setup(t, { allowQuestionPublication: true, allowDerivedPractice: true, permissionExpiresAt: '2026-01-01' });
  const report = await permissionImpact('paper', now);
  assert.equal(report.permissionState, 'expired'); assert.equal(report.actionRequired, true);
  assert.equal(report.references.practiceSessions, 2); assert.equal(report.references.generatedMocks, 2);
  assert.equal(report.enforcementImplemented, true); assert.equal(report.complete, true);
  assert.equal(report.userId, undefined); assert.equal(report.questionText, undefined);
});
test('granted, missing and withdrawn permissions are distinguished', async t => {
  setup(t, { allowQuestionPublication: true, allowDerivedPractice: true });
  assert.equal((await permissionImpact('paper', now)).actionRequired, false);
  t.mock.method(Paper, 'findById', () => query({}));
  assert.equal((await permissionImpact('paper', now)).permissionState, 'not_recorded');
  t.mock.method(Paper, 'findById', () => query({ documentPermissions: { allowQuestionPublication: false } }));
  assert.equal((await permissionImpact('paper', now)).permissionState, 'withdrawn_or_incomplete');
});
test('large reports disclose partial coverage and constrain source candidate scope', async t => {
  setup(t, {});
  t.mock.method(Candidate, 'countDocuments', async match => { assert.equal(match['payload.version'], 'document-intelligence-v1'); return 1001; });
  const report = await permissionImpact('paper', now);
  assert.equal(report.complete, false); assert.equal(report.totalPublishedCandidates, 1001);
  assert.equal(report.checkedQuestionIds, 1);
  assert.ok(report.limitations.some(message => message.includes('partial')));
});
test('no published candidates means no downstream reference queries', async t => {
  setup(t, {}); t.mock.method(Candidate, 'countDocuments', async () => 0);
  t.mock.method(Candidate, 'find', () => query([]));
  t.mock.method(Question, 'countDocuments', () => assert.fail('No question lookup required'));
  const report = await permissionImpact('paper', now);
  assert.equal(report.actionRequired, false); assert.equal(report.references.questions, 0);
});
test('unknown papers return 404', async t => {
  setup(t, {}); t.mock.method(Paper, 'findById', () => query(null));
  await assert.rejects(permissionImpact('missing', now), { statusCode: 404 });
});
