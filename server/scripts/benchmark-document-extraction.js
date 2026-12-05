const { performance } = require('node:perf_hooks');
const { extractQuestionsFromText } = require('../services/questionExtractionRules');
const gold = require('../testFixtures/documentGold');

function evaluate(cases, extract = extractQuestionsFromText) {
  return cases.map(fixture => {
    const start = performance.now();
    const result = extract(fixture.text);
    const measurements = { expectedQuestions: fixture.expected.length, detectedQuestions: result.questions.length,
      matchedQuestions: 0, completeQuestions: 0, missingSubparts: 0, incorrectMarks: 0,
      missingAlternatives: 0, incorrectPageSpans: 0 };
    for (const expected of fixture.expected) {
      const question = result.questions.find(item => item.questionNumber === expected.number);
      if (!question) { measurements.missingSubparts += expected.parts.length; continue; }
      measurements.matchedQuestions++;
      if (expected.contains.every(text => question.questionText.includes(text))) measurements.completeQuestions++;
      measurements.missingSubparts += expected.parts.filter(part => !question.questionText.includes(part)).length;
      if (question.marks !== expected.marks) measurements.incorrectMarks++;
      if (expected.alternative && !question.choiceGroup) measurements.missingAlternatives++;
      if (expected.pages && (question.pageStart !== expected.pages[0] || question.pageEnd !== expected.pages[1])) measurements.incorrectPageSpans++;
    }
    return { fixture: fixture.id, ...measurements,
      missingQuestions: measurements.expectedQuestions - measurements.matchedQuestions,
      durationMs: performance.now() - start,
      aiCalls: 0, estimatedAiCost: 0, ocrCharacterErrorRate: null,
      scope: 'Synthetic text segmentation only; excludes PDF parsing, OCR, storage and publication.' };
  });
}
if (require.main === module) console.log(JSON.stringify({ pipeline: 'paper-processing-v4', dataset: 'synthetic-v1',
  realPaperBenchmark: 'pending manually verified authorized dataset', results: evaluate(gold) }, null, 2));
module.exports = { evaluate };
