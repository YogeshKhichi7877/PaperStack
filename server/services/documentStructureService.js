const { z } = require('zod');

const id = z.string().min(1).max(120);
const blockSchema = z.object({
  blockId: id, pageNumber: z.number().int().positive(), order: z.number().int().nonnegative(),
  type: z.enum(['paragraph', 'heading', 'list', 'table', 'formula', 'figure', 'caption', 'header', 'footer', 'exam_instruction', 'unknown']),
  text: z.string().max(100000),
  bbox: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]).nullable(),
  ocrConfidence: z.number().min(0).max(1).nullable(),
}).strict();
const documentSchema = z.object({
  documentId: id, runId: id, pageCount: z.number().int().positive().max(300),
  blocks: z.array(blockSchema).max(50000),
}).strict().superRefine((document, context) => {
  const ids = new Set(), orders = new Set();
  for (const block of document.blocks) {
    if (ids.has(block.blockId) || orders.has(block.order) || block.pageNumber > document.pageCount) {
      context.addIssue({ code: 'custom', message: 'Duplicate block identity/order or invalid physical page.' });
    }
    ids.add(block.blockId); orders.add(block.order);
  }
});
const partSchema = z.object({ label: id, parentLabel: id.nullable(), blockIds: z.array(id).min(1).max(1000) }).strict();
const structureSchema = z.object({
  questions: z.array(z.object({
    questionNumber: id, blockIds: z.array(id).min(1).max(5000),
    parts: z.array(partSchema).max(100),
    alternativeTo: id.nullable(),
  }).strict()).max(500),
}).strict();

// This contract deliberately accepts no AI-authored question text, marks or
// confidence. Only source-block relationships can cross this boundary.
function validateStructure(rawDocument, rawStructure) {
  const document = documentSchema.parse(rawDocument);
  const structure = structureSchema.parse(rawStructure);
  const blocks = new Map(document.blocks.map(block => [block.blockId, block]));
  const used = new Map(), numbers = new Set(), errors = [], candidates = [];
  for (const question of structure.questions) {
    const issues = [], selected = question.blockIds.map(blockId => blocks.get(blockId));
    if (numbers.has(question.questionNumber)) issues.push('DUPLICATE_QUESTION_NUMBER');
    numbers.add(question.questionNumber);
    if (selected.some(block => !block)) issues.push('UNKNOWN_BLOCK_ID');
    if (new Set(question.blockIds).size !== question.blockIds.length) issues.push('DUPLICATE_BLOCK_ID');
    let previous = -1;
    for (const block of selected.filter(Boolean)) {
      if (block.order <= previous) issues.push('INVALID_READING_ORDER');
      previous = block.order;
      if (used.has(block.blockId)) issues.push('SHARED_QUESTION_BLOCK');
      used.set(block.blockId, question.questionNumber);
    }
    const labels = new Map(question.parts.map(part => [part.label, part]));
    if (labels.size !== question.parts.length) issues.push('DUPLICATE_PART_LABEL');
    for (const part of question.parts) {
      if (part.blockIds.some(blockId => !question.blockIds.includes(blockId))) issues.push('PART_OUTSIDE_PARENT');
      const visited = new Set([part.label]);
      let parent = part.parentLabel;
      while (parent) {
        if (visited.has(parent)) { issues.push('CYCLIC_PART_HIERARCHY'); break; }
        visited.add(parent);
        if (!labels.has(parent)) { issues.push('UNKNOWN_PART_PARENT'); break; }
        parent = labels.get(parent).parentLabel;
      }
    }
    const source = selected.filter(Boolean);
    if (source.length) {
      const first = source[0].order, last = source.at(-1).order;
      if (document.blocks.some(block => block.order > first && block.order < last &&
          !['header', 'footer', 'exam_instruction'].includes(block.type) && !question.blockIds.includes(block.blockId))) issues.push('OMITTED_INTERMEDIATE_BLOCK');
    }
    const text = source.map(block => block.text).join('\n\n');
    if (!text.trim()) issues.push('EMPTY_QUESTION');
    const partIds = new Set(question.parts.flatMap(part => part.blockIds));
    if (source.some(block => /^\s*\([a-zivx]+\)/i.test(block.text) && !partIds.has(block.blockId))) issues.push('UNASSIGNED_SUBPART');
    if (source.some(block => /^\s*OR\s*$/i.test(block.text)) && !question.alternativeTo) issues.push('OR_REQUIRES_REVIEW');
    if (/\b(?:diagram|figure|circuit)\b/i.test(text) && !source.some(block => block.type === 'figure')) issues.push('MISSING_FIGURE');
    if (source.some(block => block.bbox === null)) issues.push('LAYOUT_UNMEASURED');
    if (source.some(block => block.ocrConfidence === null)) issues.push('TEXT_QUALITY_UNMEASURED');
    // These dimensions need parser/segmenter evidence before rule verification
    // is possible. Block grounding alone is not completeness or marks accuracy.
    issues.push('BOUNDARY_AND_MARKS_REVIEW_REQUIRED');
    candidates.push({ ...question, text, marks: null, sourcePages: [...new Set(source.map(block => block.pageNumber))],
      sourceBlockIds: [...question.blockIds], firstBlockId: question.blockIds[0], lastBlockId: question.blockIds.at(-1),
      validationStatus: issues.length ? 'NEEDS_REVIEW' : 'VERIFIED_BY_RULES', reviewStatus: 'pending',
      issues: [...new Set(issues)], quality: { textExtractionQuality: null, layoutQuality: null,
        questionBoundaryQuality: null, subpartCompleteness: null, marksQuality: null,
        sourceGrounding: issues.some(issue => ['UNKNOWN_BLOCK_ID', 'EMPTY_QUESTION'].includes(issue)) ? 0 : 1 } });
  }
  for (const candidate of candidates) {
    if (candidate.alternativeTo && (!numbers.has(candidate.alternativeTo) || candidate.alternativeTo === candidate.questionNumber)) {
      candidate.issues.push('INVALID_ALTERNATIVE'); candidate.validationStatus = 'NEEDS_REVIEW';
    }
  }
  const unassigned = document.blocks.filter(block => !used.has(block.blockId) && block.text.trim() &&
    !['header', 'footer', 'exam_instruction'].includes(block.type)).map(block => block.blockId);
  if (unassigned.length) errors.push('UNASSIGNED_SUBSTANTIVE_BLOCKS');
  return { candidates, unassignedBlockIds: unassigned, errors,
    status: !candidates.length ? 'FAILED' : errors.length || candidates.some(candidate => candidate.issues.length) ? 'NEEDS_REVIEW' : 'VERIFIED_BY_RULES',
    publishable: false };
}
module.exports = { documentSchema, structureSchema, validateStructure };
