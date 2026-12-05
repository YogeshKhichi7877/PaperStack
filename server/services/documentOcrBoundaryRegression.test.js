const test = require('node:test'), assert = require('node:assert/strict');
const { scanQuestionBlocks } = require('./questionBlocksService');
test('table OCR stems and section qualifiers keep questions separate without guessing a damaged number', () => {
  const source = 'INSTRUCTIONS TO CANDIDATES\n1. Section-A and Section-B are compulsory and answer any FOUR questions.\nSECTION-A\nQ1.\n(a) Define shading.\nSECTION-8\n22 Answer the following questions. [20 marks]\n(a) Explain the transformation.\n[Physical page 2]\n(b) Compare the methods.\nSECTION-C[Any FOUR]\n3. Define the curve.\nQ4. Explain clipping.';
  const { blocks } = scanQuestionBlocks(source);
  assert.deepEqual(blocks.map(row => row.number), ['1', '22', '3', '4']);
  assert.equal(blocks[1].ambiguous, true);
  assert.ok(blocks[1].sourceLines.some(line => line.includes('Compare the methods')));
  assert.equal(blocks[2].section, 'Section C');
});
