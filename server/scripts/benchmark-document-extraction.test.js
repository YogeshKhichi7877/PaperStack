const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate } = require('./benchmark-document-extraction');
const gold = require('../testFixtures/documentGold');
test('benchmark reports deliberately missing questions and parts rather than claiming success', () => {
  const result = evaluate(gold, () => ({ questions: [] }));
  assert.equal(result[0].missingQuestions, 1);
  assert.equal(result[0].missingSubparts, 2);
  assert.equal(result[0].completeQuestions, 0);
});
test('benchmark detects a truncated same-number question and incorrect marks', () => {
  const [result] = evaluate([gold[0]], () => ({ questions: [{ questionNumber: '1', questionText: '(a) Define paging.', marks: 2 }] }));
  assert.equal(result.matchedQuestions, 1);
  assert.equal(result.completeQuestions, 0);
  assert.equal(result.incorrectMarks, 1);
  assert.equal(result.missingSubparts, 1);
});
