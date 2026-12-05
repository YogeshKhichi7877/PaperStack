const test = require('node:test');
const assert = require('node:assert/strict');
const { segmentDocument } = require('./documentSegmentationService');
function document(lines) {
  return { documentId: 'paper', runId: 'run', pageCount: 2,
    blocks: lines.map(([text, pageNumber = 1, type = 'paragraph'], order) => ({
      blockId: `b${order}`, text, pageNumber, type, order, bbox: [0, order * 10, 100, order * 10 + 10], ocrConfidence: null,
    })) };
}
test('groups repeated parent numbering and cross-page subparts without altering symbols', () => {
  const result = segmentDocument(document([['Q2(i) Find ∫ x² dx.'], ['Q2(ii) Explain α ≤ β.', 2], ['Q3. Compare methods.', 2]]));
  assert.equal(result.validation.candidates.length, 2);
  assert.deepEqual(result.structure.questions[0].blockIds, ['b0', 'b1']);
  assert.equal(result.validation.candidates[0].text, 'Q2(i) Find ∫ x² dx.\n\nQ2(ii) Explain α ≤ β.');
  assert.deepEqual(result.structure.questions[0].parts.map(part => part.label), ['i', 'ii']);
  assert.equal(result.validation.publishable, false);
});
test('keeps OR source and links alternative main questions', () => {
  const result = segmentDocument(document([['Q1. Explain A.'], ['OR'], ['Q2. Explain B.']]));
  assert.equal(result.structure.questions[0].alternativeTo, '2');
  assert.equal(result.structure.questions[1].alternativeTo, '1');
  assert.match(result.validation.candidates[0].text, /OR/);
  assert.deepEqual(result.validation.unassignedBlockIds, []);
});
test('does not hide compound parser blocks with two question boundaries', () => {
  const result = segmentDocument(document([['Q1. Explain A.\nQ2. Explain B.']]));
  assert.ok(result.warnings.includes('MULTIPLE_BOUNDARIES_IN_SOURCE_BLOCK'));
  assert.ok(result.validation.candidates[1].issues.includes('SHARED_QUESTION_BLOCK'));
});
test('preserves table and figure source references and flags unassigned introduction', () => {
  const result = segmentDocument(document([['Unclassified introduction'], ['Q1. Use the given diagram.'], ['', 1, 'figure'], ['x | y\n1 | 2', 1, 'table']]));
  assert.deepEqual(result.structure.questions[0].blockIds, ['b1', 'b2', 'b3']);
  assert.deepEqual(result.validation.unassignedBlockIds, ['b0']);
  assert.ok(!result.validation.candidates[0].issues.includes('MISSING_FIGURE'));
});
