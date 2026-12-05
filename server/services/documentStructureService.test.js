const test = require('node:test');
const assert = require('node:assert/strict');
const { validateStructure } = require('./documentStructureService');
const document = { documentId: 'paper', runId: 'run', pageCount: 2, blocks: [
  { blockId: 'a', order: 0, pageNumber: 1, type: 'paragraph', text: 'Q1. Use x² ≤ 25.', bbox: null, ocrConfidence: null },
  { blockId: 'b', order: 1, pageNumber: 2, type: 'paragraph', text: '(a) Explain the result.', bbox: null, ocrConfidence: null },
] };
const question = { questionNumber: '1', blockIds: ['a', 'b'], parts: [{ label: 'a', parentLabel: null, blockIds: ['b'] }], alternativeTo: null };
test('reconstructs exact source wording and physical pages without auto publishing', () => {
  const result = validateStructure(document, { questions: [question] });
  assert.equal(result.candidates[0].text, 'Q1. Use x² ≤ 25.\n\n(a) Explain the result.');
  assert.deepEqual(result.candidates[0].sourcePages, [1, 2]);
  assert.equal(result.publishable, false);
  assert.equal(result.candidates[0].quality.textExtractionQuality, null);
});
test('rejects free-form AI wording at the schema boundary', () => {
  assert.throws(() => validateStructure(document, { questions: [{ ...question, text: 'Invented summary' }] }));
});
test('reports hallucinated IDs, missing content and invalid parent relationships', () => {
  const result = validateStructure(document, { questions: [{ ...question, blockIds: ['a', 'fake'] }] });
  assert.ok(result.candidates[0].issues.includes('UNKNOWN_BLOCK_ID'));
  assert.ok(result.candidates[0].issues.includes('PART_OUTSIDE_PARENT'));
  assert.deepEqual(result.unassignedBlockIds, ['b']);
});
test('detects duplicated ownership and reversed reading order', () => {
  const result = validateStructure(document, { questions: [question, { ...question, questionNumber: '2', blockIds: ['b', 'a'] }] });
  assert.ok(result.candidates[1].issues.includes('SHARED_QUESTION_BLOCK'));
  assert.ok(result.candidates[1].issues.includes('INVALID_READING_ORDER'));
});
test('does not permit hierarchy cycles', () => {
  const result = validateStructure(document, { questions: [{ ...question, parts: [{ label: 'a', parentLabel: 'a', blockIds: ['b'] }] }] });
  assert.ok(result.candidates[0].issues.includes('CYCLIC_PART_HIERARCHY'));
});
test('invalid physical pages are rejected before reconstruction', () => {
  assert.throws(() => validateStructure({ ...document, pageCount: 1 }, { questions: [question] }));
});
