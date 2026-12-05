const test = require('node:test');
const assert = require('node:assert/strict');
const access = require('./documentAccessService');
const plugin = require('../plugins/documentPermissionReads');
const Paper = require('../models/Paper');
const Question = require('../models/Question');
function hooks(linked = false) {
  const registered = {};
  plugin({ pre: (names, fn) => { for (const name of [].concat(names)) registered[name] = fn; } }, { linked });
  return registered;
}
test('query guards preserve caller filters and restrict only new-engine questions', async t => {
  t.mock.method(access, 'permittedPaperIds', async () => ['allowed']);
  const original = { $or: [{ subject: 'Math' }, { subject: 'Physics' }], status: 'reviewed' };
  const context = { options: {}, getFilter: () => original, setQuery(value) { this.filter = value; } };
  await hooks().find.call(context);
  assert.deepEqual(context.filter, { $and: [original, { $or: [{ 'extraction.version': { $ne: 'document-intelligence-v1' } }, { paperId: { $in: ['allowed'] } }] }] });
});
test('expiry is evaluated from current parent grants without an allow cache', async t => {
  const now = new Date('2026-11-28T00:00:00Z');
  const distinct = t.mock.method(Paper, 'distinct', async () => []);
  assert.deepEqual(await access.permittedPaperIds(now), []);
  const filter = distinct.mock.calls[0].arguments[1];
  assert.equal(filter['documentPermissions.allowQuestionPublication'], true);
  assert.equal(filter['documentPermissions.allowDerivedPractice'], true);
  assert.equal(filter.$or[1]['documentPermissions.permissionExpiresAt'].$gt, now);
});
test('aggregate guards respect mandatory first stages and precede grouping', async t => {
  t.mock.method(access, 'permittedPaperIds', async () => []);
  for (const first of [{ $match: { $text: { $search: 'calculus' } } }, { $search: { text: {} } }, { $geoNear: {} }]) {
    const stages = [first, { $group: { _id: null } }];
    await hooks().aggregate.call({ options: {}, pipeline: () => stages });
    assert.equal(stages[0], first); assert.ok(stages[1].$match.$or); assert.ok(stages[2].$group);
  }
});
test('linked solutions and durable caches exclude restricted IDs', async t => {
  t.mock.method(access, 'restrictedQuestionIds', async () => ['restricted']);
  const context = { options: {}, getFilter: () => ({ status: 'approved' }), setQuery(value) { this.filter = value; } };
  await hooks(true).findOne.call(context);
  assert.deepEqual(context.filter.$and[1], { questionId: { $nin: ['restricted'] } });
});
test('trusted audit bypass is stripped before reaching database options', async t => {
  t.mock.method(access, 'permittedPaperIds', () => assert.fail('Audit must see all records'));
  const context = { options: { documentPermissionAudit: true } };
  await hooks().countDocuments.call(context);
  assert.equal(context.options.documentPermissionAudit, undefined);
});
test('real Mongoose find hooks inject access filter before the collection read', async t => {
  t.mock.method(Paper, 'distinct', async () => []);
  let filter;
  t.mock.method(Question.collection, 'find', async value => { filter = value; return { toArray: async () => [] }; });
  await Question.find({ subject: 'Math' }).lean();
  assert.equal(filter.$and[0].subject, 'Math');
  assert.deepEqual(filter.$and[1].$or[1].paperId.$in, []);
});

test('generated mock copies with restricted source IDs are removed without modifying stored copies', async t => {
  const deniedId = '507f1f77bcf86cd799439011';
  const allowedId = '507f1f77bcf86cd799439012';
  t.mock.method(Paper, 'distinct', async () => ['507f1f77bcf86cd799439013']);
  t.mock.method(Question.collection, 'find', async () => ({ toArray: async () => [{ _id: deniedId }] }));
  const rows = [{ sourceQuestionId: deniedId, questionText: 'Restricted copy' }, { sourceQuestionId: allowedId, questionText: 'Allowed copy' }];
  assert.deepEqual(await access.readableMockQuestions(rows), [rows[1]]);
  assert.equal(rows.length, 2);
});

test('durable answer cache guard excludes restricted question IDs through real query hooks', async t => {
  const Cache = require('../models/AiAnswerCache');
  const denied = '507f1f77bcf86cd799439011';
  t.mock.method(Paper, 'distinct', async () => []);
  t.mock.method(Question.collection, 'distinct', async () => [denied]);
  let filter;
  t.mock.method(Cache.collection, 'findOne', async value => { filter = value; return null; });
  await Cache.findOne({ exactHash: 'fixture' }).lean();
  assert.equal(filter.$and[0].exactHash, 'fixture');
  assert.equal(String(filter.$and[1].questionId.$nin[0]), denied);
});

test('permission lookup failure fails closed before returning any question data', async t => {
  t.mock.method(Paper, 'distinct', async () => { throw new Error('Permission lookup unavailable'); });
  t.mock.method(Question.collection, 'find', () => assert.fail('Must not read unguarded questions'));
  await assert.rejects(Question.find({}).lean(), /Permission lookup unavailable/);
});
