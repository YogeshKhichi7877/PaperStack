const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanupQuestions, safeCorrection } = require('./questionCleanupService');
test('cleanup preserves complete subparts and the original while accepting a minor spelling correction', async () => {
  const question = { questionKey: 'q2', questionNumber: '2', questionText: '(i) Explian the memory allocation process.\n(ii) Describe the advantages of paging.' };
  const text = question.questionText.replace('Explian', 'Explain');
  const result = await cleanupQuestions([question], {}, { available: () => true, generate: async () => JSON.stringify({ questions: [{ id: '0', text }] }) });
  assert.equal(result[0].questionText, text); assert.equal(result[0].originalQuestionText, question.questionText);
  assert.equal(result[0].aiCleanup.changed, true); assert.equal(result[0].questionKey, 'q2');
});
test('cleanup never accepts changed quantities, operators, missing subparts or a rewritten answer', () => {
  const text = '(i) Calculate x² + 5 = 10. (ii) Explain your reasoning.';
  for (const bad of [text.replace('10', '20'), text.replace('+', '−'), text.replace('(ii)', '(iii)'), text.replace('+', '-'), text.replace('+', '/'), 'The correct answer is five.']) assert.equal(safeCorrection(text, bad), false);
});
test('invalid responses and provider outages preserve extracted questions for review', async () => {
  const q = { questionText: 'Explain the process of memory allocation.' };
  for (const generate of [async () => { throw new Error('offline'); }, async () => '{"questions":[{"id":"other","text":"changed"}]}']) {
    const [result] = await cleanupQuestions([q], {}, { available: () => true, generate });
    assert.equal(result.questionText, q.questionText); assert.equal(result.aiCleanup.status, 'unavailable');
  }
});
test('disabled or unavailable AI performs no provider call', async () => {
  const deps = { available: () => false, generate: () => { throw new Error('must not call'); } };
  assert.equal((await cleanupQuestions([{ questionText: 'Question' }], {}, deps))[0].aiCleanup.status, 'unavailable');
  assert.equal((await cleanupQuestions([{ questionText: 'Question' }], { allowAi: false }, deps))[0].aiCleanup.status, 'disabled');
});
