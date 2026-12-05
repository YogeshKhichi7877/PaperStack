const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { cloudinary } = require('../cloudConfig');
const { storeDocumentArtifacts } = require('./documentArtifactService');
async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'paperstack-artifact-test-'));
  t.after(async () => { const resolved = path.resolve(directory); assert.equal(path.dirname(resolved), path.resolve(os.tmpdir())); await fs.rm(resolved, { recursive: true, force: true }); });
  await fs.writeFile(path.join(directory, 'page-001.json'), '{"texts":[]}');
  return { directory, files: ['page-001.json'], documentId: '507f1f77bcf86cd799439011', runId: '507f1f77bcf86cd799439012' };
}
test('artifacts use authenticated raw delivery and persist hashes without public URLs', async t => {
  const input = await setup(t), records = [];
  t.mock.method(cloudinary.uploader, 'upload', async (file, options) => {
    assert.equal(options.type, 'authenticated'); assert.equal(options.overwrite, false);
    return { public_id: options.public_id, resource_type: 'raw', type: 'authenticated', secure_url: 'must-not-be-retained' };
  });
  const result = await storeDocumentArtifacts({ ...input, record: async ref => records.push(ref) });
  assert.equal(records.length, 1); assert.equal(result[0].sha256.length, 64);
  assert.equal(result[0].bytes, 12); assert.equal(result[0].secure_url, undefined);
});
test('failed reference persistence cleans only the newly allocated artifact', async t => {
  const input = await setup(t);
  t.mock.method(cloudinary.uploader, 'upload', async (file, options) => ({ public_id: options.public_id, resource_type: 'raw', type: 'authenticated' }));
  const destroy = t.mock.method(cloudinary.uploader, 'destroy', async () => ({}));
  await assert.rejects(storeDocumentArtifacts({ ...input, record: async () => { throw new Error('Database unavailable'); } }));
  assert.match(destroy.mock.calls[0].arguments[0], new RegExp(`${input.documentId}/${input.runId}/page-001.json$`));
  assert.equal(destroy.mock.calls[0].arguments[1].type, 'authenticated');
});
test('unsafe names never reach Cloudinary', async t => {
  const input = await setup(t);
  t.mock.method(cloudinary.uploader, 'upload', () => { throw new Error('Should not upload'); });
  await assert.rejects(storeDocumentArtifacts({ ...input, files: ['../secret.json'], record: async () => {} }), /Invalid artifact name/);
});
