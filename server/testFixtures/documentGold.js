// Hand-authored synthetic ground truth. Never derive expected values from the
// parser under evaluation. Real authorized PDF fixtures belong outside Git.
const { PAGE_BREAK } = require('../services/questionExtractionRules');
module.exports = [
  { id: 'nested-parts', text: 'Q1. Explain these concepts.\n(a) Define paging. [2]\n(b) Define segmentation. [3]',
    expected: [{ number: '1', marks: 5, contains: ['Define paging.', 'Define segmentation.'], parts: ['(a)', '(b)'] }] },
  { id: 'cross-page', text: `${PAGE_BREAK}\nQ1. Compare the following memory\n${PAGE_BREAK}\nmanagement techniques and justify your answer. [5]`,
    expected: [{ number: '1', marks: 5, pages: [1, 2], contains: ['Compare the following memory', 'management techniques and justify your answer.'], parts: [] }] },
  { id: 'alternatives', text: 'Q1. Explain paging. [5]\nOR\nQ2. Explain segmentation. [5]',
    expected: [{ number: '1', marks: 5, contains: ['Explain paging.'], parts: [], alternative: true },
      { number: '2', marks: 5, contains: ['Explain segmentation.'], parts: [], alternative: true }] },
  { id: 'math', text: 'Q2(i) Evaluate ∫₀¹ x² dx. [2]\nQ2(ii) Find y when y = √(x² + 1). [3]',
    expected: [{ number: '2', marks: 5, contains: ['∫₀¹ x² dx', '√(x² + 1)'], parts: ['(i)', '(ii)'] }] },
];
