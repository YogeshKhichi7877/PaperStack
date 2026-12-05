const { documentSchema, validateStructure } = require('./documentStructureService');
const { scanQuestionBlocks } = require('./questionBlocksService');

// Reuse the established numbering scanner, but map its spans onto immutable
// parser blocks. Do not use the scanner's cleaned/rewritten body as source text.
function segmentDocument(input) {
  const document = documentSchema.parse(input);
  const ordered = [...document.blocks].sort((a, b) => a.order - b.order);
  let text = '', page = 0;
  const spans = [];
  for (const block of ordered) {
    if (['header', 'footer', 'exam_instruction'].includes(block.type)) continue;
    if (page !== block.pageNumber) {
      page = block.pageNumber;
      text += `[Physical page ${page}]\n`;
    }
    const start = text.length;
    text += `${block.text.normalize('NFC').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n')}\n`;
    spans.push({ block, start, end: text.length });
  }
  const scanned = scanQuestionBlocks(text).blocks;
  const warnings = [];
  const structure = { questions: scanned.map((group, index) => {
    const end = scanned[index + 1]?.charStart ?? text.length;
    const selected = spans.filter(span => span.end > group.charStart && span.start < end);
    if (selected.some(span => span.start < group.charStart || span.end > end)) warnings.push('MULTIPLE_BOUNDARIES_IN_SOURCE_BLOCK');
    if (group.ambiguous) warnings.push('AMBIGUOUS_NUMBERING');
    const parts = group.parts.map(label => {
      const lines = group.lines.filter(line => line.part === label).map(line => line.text.trim());
      // Compound parser blocks can contain several parts. Keep them intact and
      // require review rather than manufacture precise child bounding boxes.
      const partBlocks = selected.filter(({ block }) => lines.some(line => block.text.includes(line)));
      return { label, parentLabel: label.includes('-') ? label.slice(0, label.lastIndexOf('-')) : null,
        blockIds: partBlocks.map(({ block }) => block.blockId) };
    }).filter(part => {
      if (!part.blockIds.length) warnings.push('UNRESOLVED_PART_BLOCK');
      return part.blockIds.length > 0;
    });
    const partner = group.choiceGroup && scanned.find(other => other !== group && other.choiceGroup === group.choiceGroup);
    return { questionNumber: `${group.section ? `${group.section}:` : ''}${group.number}`,
      blockIds: selected.map(({ block }) => block.blockId), parts,
      alternativeTo: partner ? `${partner.section ? `${partner.section}:` : ''}${partner.number}` : null };
  }) };
  const validation = validateStructure(document, structure);
  for (const candidate of validation.candidates) {
    if (new Set(candidate.sourcePages).size > 1) candidate.issues.push('CROSS_PAGE_CONTINUATION_REVIEW');
    candidate.issues = [...new Set([...candidate.issues, ...warnings])];
  }
  return { structure, validation, warnings: [...new Set(warnings)] };
}
module.exports = { segmentDocument };
