const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { compare, manifestSchema, runBenchmark } = require('./benchmark-document-pdfs');
const gold = [{ number: '2', text: 'Q2(i) Find x².\nQ2(ii) Prove α ≤ β.', parts: ['(ii)'], marks: null, pages: [1, 2] }];
const candidate = { questionNumber: '2', text: gold[0].text, sourcePages: [1, 2], marks: null };
test('comparison ignores whitespace but never normalizes away mathematical differences', () => {
  assert.equal(compare(gold, [{ ...candidate, text: gold[0].text.replace('\n', '  ') }]).passed, true);
  assert.equal(compare(gold, [{ ...candidate, text: gold[0].text.replace('²', '2') }]).passed, false);
  assert.equal(compare(gold, [{ ...candidate, text: gold[0].text.replace('≤', '<') }]).passed, false);
});
test('missing, duplicate, extra and truncated questions fail rather than inflate accuracy', () => {
  assert.equal(compare(gold, []).missingQuestions, 1);
  assert.equal(compare(gold, [candidate, candidate]).ambiguousMatches, 1);
  assert.equal(compare(gold, [candidate, { ...candidate, questionNumber: '3' }]).passed, false);
  const result = compare(gold, [{ ...candidate, text: 'Q2(i) Find x².' }]);
  assert.equal(result.fullTextMatches, 0); assert.deepEqual(result.details[0].missingParts, ['(ii)']);
});
test('unknown marks are unmeasured while provided marks/pages/alternatives are checked', () => {
  assert.equal(compare(gold, [candidate]).details[0].marksMatch, null);
  assert.equal(compare([{ ...gold[0], marks: 5, alternativeTo: '3' }], [candidate]).passed, false);
  assert.equal(compare(gold, [{ ...candidate, sourcePages: [1] }]).passed, false);
});
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'paperstack-benchmark-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from('%PDF-fixture-for-injected-parser'); await fs.writeFile(path.join(root, 'input.pdf'), bytes);
  const manifest = { version: 1, kind: 'synthetic', cases: [{ id: 'one', pdf: 'input.pdf', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), permission: 'Generated test fixture', verifiedBy: 'test author', expected: gold }] };
  const filename = path.join(root, 'gold.json'); await fs.writeFile(filename, JSON.stringify(manifest));
  return { root, filename, manifest, output: path.join(root, 'results') };
}
test('runner uses real rule segmentation and writes local evidence without calling external services', async t => {
  const f = await fixture(t);
  const report = await runBenchmark(f.filename, f.output, { parse: async (bytes, options) => {
    const source = path.join(f.root, 'artifacts'); await fs.mkdir(source); await fs.writeFile(path.join(source, 'normalized.json'), '{}');
    const storedArtifacts = await options.onArtifacts({ directory: source, files: ['normalized.json'] });
    return { storedArtifacts, parserVersion: 'test-double', document: { documentId: 'test', runId: 'test', pageCount: 2,
      blocks: ['Q2(i) Find x².', 'Q2(ii) Prove α ≤ β.'].map((text, index) => ({ blockId: `b${index}`, pageNumber: index + 1, order: index, type: 'paragraph', text, bbox: [0, 0, 10, 10], ocrConfidence: null })) } };
  } });
  assert.equal(report.passed, true); assert.equal(report.realPaperAccuracy, null);
  assert.equal(report.cases[0].artifacts.length, 1);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.output, 'report.json'))).datasetKind, 'synthetic');
  await assert.rejects(runBenchmark(f.filename, f.output), { code: 'EEXIST' });
});
test('hash mismatch and path escape are rejected before parsing', async t => {
  const f = await fixture(t); const parse = () => assert.fail('Must not parse invalid datasets');
  f.manifest.cases[0].sha256 = '0'.repeat(64); await fs.writeFile(f.filename, JSON.stringify(f.manifest));
  await assert.rejects(runBenchmark(f.filename, f.output, { parse }), /PDF_HASH_MISMATCH/);
  f.manifest.cases[0].pdf = path.join(f.root, 'input.pdf'); await fs.writeFile(f.filename, JSON.stringify(f.manifest));
  await assert.rejects(runBenchmark(f.filename, f.output, { parse }), /PDF_PATH_OUTSIDE_DATASET/);
});
test('parser failures produce failed cases without exposing raw errors or credentials', async t => {
  const f = await fixture(t);
  const report = await runBenchmark(f.filename, f.output, { parse: async () => { throw new Error('sensitive internal details'); } });
  assert.equal(report.passed, false); assert.equal(report.cases[0].error, 'BENCHMARK_CASE_FAILED');
  assert.equal(JSON.stringify(report).includes('sensitive'), false);
});
test('missing permissions, unverified gold and duplicate identities are invalid', async t => {
  const { manifest } = await fixture(t);
  assert.equal(manifestSchema.safeParse({ ...manifest, cases: [manifest.cases[0], manifest.cases[0]] }).success, false);
  for (const key of ['permission', 'verifiedBy', 'sha256']) {
    assert.equal(manifestSchema.safeParse({ ...manifest, cases: [{ ...manifest.cases[0], [key]: '' }] }).success, false);
  }
});
