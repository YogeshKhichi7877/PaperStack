const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Candidate = require('../models/QuestionCandidate'), Paper = require('../models/Paper');
const { saveFigureRegion } = require('./candidateFigureRegionService');
const bytes = Buffer.from('%PDF-fixture');
const input = { revision: 0, page: 1, rect: [0.1, 0.1, 0.9, 0.5], caption: 'Circuit diagram', sourceSha256: crypto.createHash('sha256').update(bytes).digest('hex') };
test('an untouched candidate has no phantom figure region', () => {
  assert.equal(new Candidate({}).toObject().figureRegion, undefined);
});
function setup(t) {
  const candidate = { paperId: 'paper', revision: 0, reviewStatus: 'pending' }, paper = { documentPermissions: { allowOriginalDisplay: true } };
  t.mock.method(Candidate, 'findById', () => ({ lean: async () => candidate }));
  t.mock.method(Paper, 'findById', () => ({ select() { return this; }, lean: async () => paper }));
  const update = t.mock.method(Candidate, 'findOneAndUpdate', async (filter, change) => ({ ...filter, ...change.$set }));
  t.mock.method(require('./figureSourceValidation'), 'validateFigureSource', async () => ({ pageCount: 1 }));
  return { candidate, paper, update };
}
test('records hash-bound region with revision fence and keeps required figure blocked', async t => {
  const { update } = setup(t);
  const saved = await saveFigureRegion('candidate', input, 'admin', { download: async () => bytes });
  assert.equal(saved.figureRegion.sourceSha256, input.sourceSha256); assert.equal(saved.figureRegion.actor, 'admin');
  assert.equal(saved.figureReview.status, 'missing');
  assert.deepEqual(update.mock.calls[0].arguments[0], { _id: 'candidate', revision: 0, reviewStatus: 'pending' });
  assert.equal(update.mock.calls[0].arguments[1].$push.audit.$each.length, 2);
  assert.equal(update.mock.calls[0].arguments[1].$set.payload, undefined);
});
test('out-of-page/empty regions and injected approval fields fail validation', async t => {
  const { update } = setup(t);
  for (const patch of [{ rect: [-1, 0, 1, 1] }, { rect: [0, 0, 0, 1] }, { page: 0 }, { status: 'approved' }]) {
    await assert.rejects(saveFigureRegion('candidate', { ...input, ...patch }, 'admin'));
  }
  assert.equal(update.mock.callCount(), 0);
});
test('denied or expired display permission blocks downloading and mutation', async t => {
  const { paper, update } = setup(t); paper.documentPermissions.allowOriginalDisplay = false;
  const download = async () => assert.fail('Must not download without permission');
  await assert.rejects(saveFigureRegion('candidate', input, 'admin', { download }), { statusCode: 403 });
  paper.documentPermissions.allowOriginalDisplay = true; paper.documentPermissions.permissionExpiresAt = new Date(0);
  await assert.rejects(saveFigureRegion('candidate', input, 'admin', { download }), { statusCode: 403 });
  assert.equal(update.mock.callCount(), 0);
});
test('replaced PDF is not silently accepted', async t => {
  const { update } = setup(t);
  await assert.rejects(saveFigureRegion('candidate', input, 'admin', { download: async () => Buffer.from('%PDF-new-version') }), /Source PDF changed/);
  assert.equal(update.mock.callCount(), 0);
});
test('stale, published and concurrently changed drafts reject saves', async t => {
  const { candidate, update } = setup(t);
  candidate.revision = 1; await assert.rejects(saveFigureRegion('candidate', input, 'admin'), { statusCode: 409 });
  candidate.revision = 0; candidate.reviewStatus = 'approved'; await assert.rejects(saveFigureRegion('candidate', input, 'admin'), { statusCode: 409 });
  candidate.reviewStatus = 'pending'; update.mock.mockImplementation(async () => null);
  await assert.rejects(saveFigureRegion('candidate', input, 'admin', { download: async () => bytes }), { statusCode: 409 });
});

test('unreadable or nonexistent source page prevents region and audit mutation', async t => {
  const { update } = setup(t);
  let checked = false;
  await assert.rejects(saveFigureRegion('candidate', input, 'admin', {
    download: async () => bytes,
    validateSource: async (buffer, page) => {
      checked = true; assert.equal(buffer, bytes); assert.equal(page, input.page);
      throw Object.assign(new Error('Page unavailable'), { statusCode: 422 });
    },
  }), { statusCode: 422 });
  assert.equal(checked, true); assert.equal(update.mock.callCount(), 0);
});
