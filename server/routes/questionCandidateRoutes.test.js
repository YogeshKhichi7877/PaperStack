const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createAuthMiddleware } = require('../middleware/auth');
const createRouter = require('./questionCandidateRoutes');
const service = require('../services/questionCandidateService');
const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Run = require('../models/ExtractionRun');

test('manual questions, draft access and publication reject students and anonymous requests', async t => {
  const secret = 'test-only-candidate-secret';
  const app = express();
  app.use(express.json());
  app.use('/candidates', createRouter(createAuthMiddleware(secret)));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = `http://127.0.0.1:${server.address().port}/candidates`;
  const id = '507f1f77bcf86cd799439011';
  const save = t.mock.method(service, 'saveManual', async () => []);
  const student = jwt.sign({ _id: id, role: 'student', tokenType: 'student' }, secret);
  for (const [method, path] of [['POST', `/${id}/figure-image-approval`], ['GET', `/${id}/figure-attachment`], ['POST', `/${id}/figure-attachment`], ['POST', `/${id}/figure-region`], ['GET', `/paper/${id}/order`], ['PUT', `/paper/${id}/order`], ['POST', `/${id}/split`], ['POST', `/paper/${id}/merge`], ['POST', `/${id}/figure-review`], ['GET', `/paper/${id}/permission-impact`], ['POST', `/paper/${id}/cancel`], ['GET', `/paper/${id}`], ['GET', `/paper/${id}/source`], ['POST', `/paper/${id}/manual`], ['PUT', `/paper/${id}/permissions`], ['PATCH', `/${id}`], ['POST', `/${id}/review`]]) {
    for (const token of ['', student]) {
      const response = await fetch(`${root}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
      assert.equal(response.status, token ? 403 : 401);
    }
  }
  assert.equal(save.mock.callCount(), 0);
  const admin = jwt.sign({ username: 'admin-test', role: 'admin', tokenType: 'admin' }, secret);
  const response = await fetch(`${root}/paper/${id}/manual`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ questions: [] }) });
  assert.equal(response.status, 201);
  assert.equal(save.mock.calls[0].arguments[2], 'admin-test');
  const permissions = { allowStorage: true, allowExtraction: true, allowOriginalDisplay: false,
    allowQuestionPublication: false, allowDerivedPractice: false, permissionSource: 'Written permission', permissionExpiresAt: null };
  const headers = { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };
  const update = t.mock.method(Paper, 'findOneAndUpdate', () => ({ select: () => ({ lean: async () => ({ _id: id, documentPermissions: permissions }) }) }));
  const invalid = await fetch(`${root}/paper/${id}/permissions`, { method: 'PUT', headers, body: JSON.stringify({ ...permissions, allowExtraction: 'yes' }) });
  assert.equal(invalid.status, 400); assert.equal(update.mock.callCount(), 0);
  const grant = await fetch(`${root}/paper/${id}/permissions`, { method: 'PUT', headers, body: JSON.stringify(permissions) });
  assert.equal(grant.status, 200);
  assert.equal(update.mock.calls[0].arguments[1].$set['documentPermissions.recordedBy'], 'admin-test');
  assert.ok(update.mock.calls[0].arguments[1].$set['documentPermissions.permissionGrantedAt'] instanceof Date);
  t.mock.method(Paper, 'findById', () => ({ select: () => ({ lean: async () => ({ _id: id, documentPermissions: permissions }) }) }));
  for (const model of [Candidate, Run]) t.mock.method(model, 'find', () => ({ sort: () => ({ lean: async () => [], limit: () => ({ lean: async () => [] }) }) }));
  const list = await fetch(`${root}/paper/${id}`, { headers });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).permissions, permissions);
  const download = t.mock.method(require('../services/questionExtractionService'), 'downloadPaperBuffer', async () => Buffer.from('%PDF-1.7\nfixture'));
  const denied = await fetch(`${root}/paper/${id}/source`, { headers });
  assert.equal(denied.status, 403); assert.equal(download.mock.callCount(), 0);
  permissions.allowOriginalDisplay = true;
  const source = await fetch(`${root}/paper/${id}/source`, { headers });
  assert.equal(source.status, 200);
  assert.match(source.headers.get('content-type'), /application\/pdf/);
  assert.equal(source.headers.get('cache-control'), 'private, no-store');
  assert.equal(await source.text(), '%PDF-1.7\nfixture');
  permissions.permissionExpiresAt = '2000-01-01T00:00:00.000Z';
  assert.equal((await fetch(`${root}/paper/${id}/source`, { headers })).status, 403);
  assert.equal(download.mock.callCount(), 1);
  permissions.permissionExpiresAt = null;
  download.mock.mockImplementation(async () => Buffer.from('<html>bad source</html>'));
  assert.equal((await fetch(`${root}/paper/${id}/source`, { headers })).status, 422);
});
