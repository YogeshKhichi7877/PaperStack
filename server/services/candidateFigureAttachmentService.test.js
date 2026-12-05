const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Candidate = require('../models/QuestionCandidate'), Paper = require('../models/Paper');
const { cloudinary } = require('../cloudConfig');
const { createFigureAttachment } = require('./candidateFigureAttachmentService');
const { figureNeedsReview } = require('./questionCandidateService');
function setup(t) {
  const Asset = require('../models/DocumentFigureAsset');
  t.mock.method(Asset, 'create', async () => ({}));
  t.mock.method(Asset, 'updateOne', async () => ({ matchedCount: 1 }));
  const bytes = Buffer.from('%PDF-fixture');
  const candidate = { paperId: '507f1f77bcf86cd799439011', revision: 0, reviewStatus: 'pending', figureRegion: {
    sourceSha256: crypto.createHash('sha256').update(bytes).digest('hex'), page: 1, rect: [0, 0, 1, 1], caption: 'Circuit', coordinateSpace: 'rendered-page-normalized',
  } };
  const paper = { documentPermissions: { allowStorage: true, allowExtraction: true, allowOriginalDisplay: true } };
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => candidate }));
  t.mock.method(Paper, 'findById', () => ({ select() { return this; }, lean: async () => paper }));
  const update = t.mock.method(Candidate, 'findOneAndUpdate', async (filter, changes) => changes.$set);
  const upload = t.mock.method(cloudinary.uploader, 'upload', async (_, options) => ({ public_id: options.public_id, type: options.type, resource_type: options.resource_type }));
  const destroy = t.mock.method(cloudinary.uploader, 'destroy', async () => ({}));
  const dependencies = { download: async () => bytes, render: async () => ({ png: Buffer.from('trusted renderer fixture'), width: 10, height: 20 }) };
  return { candidate, paper, update, upload, destroy, dependencies };
}
test('stores a private server-generated attachment with audit and keeps publication blocked', async t => {
  const { dependencies, upload, update } = setup(t);
  const saved = await createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies);
  const options = upload.mock.calls[0].arguments[1];
  assert.equal(options.type, 'authenticated'); assert.equal(options.resource_type, 'raw'); assert.equal(options.overwrite, false);
  assert.equal(saved.figureAttachment.sha256.length, 64); assert.equal(saved.figureAttachment.secure_url, undefined);
  assert.equal(saved.figureReview.status, 'missing');
  assert.equal(figureNeedsReview({ ...saved, figureReview: { status: 'resolved' } }), true);
  assert.deepEqual(update.mock.calls[0].arguments[0], { _id: 'candidate', revision: 0, reviewStatus: 'pending' });
  assert.equal(update.mock.calls[0].arguments[1].$push.audit.$each.length, 2);
});
test('rejects stale drafts, missing permissions, and changed source before upload', async t => {
  const { candidate, paper, dependencies, upload } = setup(t);
  candidate.revision = 1;
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), { statusCode: 409 });
  candidate.revision = 0;
  for (const permission of ['allowStorage', 'allowExtraction', 'allowOriginalDisplay']) {
    paper.documentPermissions[permission] = false;
    await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), { statusCode: 403 });
    paper.documentPermissions[permission] = true;
  }
  candidate.figureRegion.sourceSha256 = 'a'.repeat(64);
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), { statusCode: 409 });
  assert.equal(upload.mock.callCount(), 0);
});
test('permission revocation during rendering prevents storage', async t => {
  const { paper, dependencies, upload } = setup(t);
  const render = dependencies.render;
  dependencies.render = async () => { paper.documentPermissions.allowStorage = false; return render(); };
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), { statusCode: 403 });
  assert.equal(upload.mock.callCount(), 0);
});
test('privacy mismatch and definite stale writes clean only the newly allocated asset', async t => {
  const { dependencies, update, upload, destroy } = setup(t);
  upload.mock.mockImplementation(async (_, o) => ({ public_id: o.public_id, type: 'upload', resource_type: 'image' }));
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), /privacy/);
  assert.equal(destroy.mock.calls[0].arguments[1].type, 'upload'); assert.equal(update.mock.callCount(), 0);
  assert.equal(destroy.mock.calls[0].arguments[1].resource_type, 'image');
  upload.mock.mockImplementation(async (_, o) => ({ public_id: o.public_id, type: o.type, resource_type: o.resource_type }));
  update.mock.mockImplementation(async () => null);
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), { statusCode: 409 });
  assert.equal(destroy.mock.calls[1].arguments[0], upload.mock.calls[1].arguments[1].public_id);
});
test('ambiguous database failures retain the private asset instead of risking a broken reference', async t => {
  const { dependencies, update, destroy } = setup(t);
  update.mock.mockImplementation(async () => { throw new Error('Acknowledgement lost'); });
  await assert.rejects(createFigureAttachment('candidate', { revision: 0 }, 'admin', dependencies), /Acknowledgement/);
  assert.equal(destroy.mock.callCount(), 0);
});
