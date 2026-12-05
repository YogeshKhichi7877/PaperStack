const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const schema = z.object({ revision: z.number().int().nonnegative(), offset: z.number().int().positive(),
  questionNumbers: z.array(z.string().trim().min(1).max(30)).length(2),
}).strict().refine(value => value.questionNumbers[0] !== value.questionNumbers[1], 'Use different question numbers');
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
function splitText(text, offset) {
  if (typeof text !== 'string' || text.length > 30000 || offset >= text.length || offset < 1 || !Number.isInteger(offset)) throw conflict('Choose a split position inside the saved question.');
  const left = text.charCodeAt(offset - 1), right = text.charCodeAt(offset);
  if ((left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff) || (text[offset - 1] === '\r' && text[offset] === '\n')) throw conflict('Choose a position outside the symbol or line break.');
  const texts = [text.slice(0, offset), text.slice(offset)];
  if (texts.some(part => part.trim().length < 2)) throw conflict('Each split question must contain meaningful text.');
  return texts;
}
async function splitCandidate(id, input, actor) {
  const parsed = schema.parse(input);
  const ids = [0, 1].map(index => crypto.createHash('sha256').update(JSON.stringify(['split-v1', String(id), parsed, index])).digest('hex').slice(0, 24));
  const session = await mongoose.startSession(); let result;
  try {
    await session.withTransaction(async () => {
      const existing = [];
      for (const childId of ids) existing.push(await Candidate.findById(childId).session(session).lean());
      if (existing.every(Boolean)) { result = existing; return; }
      if (existing.some(Boolean)) throw conflict('Incomplete split history; review this candidate before retrying.');
      const parent = await Candidate.findById(id).session(session).lean();
      if (!parent || parent.reviewStatus !== 'pending' || parent.revision !== parsed.revision || parent.publishedQuestionId) throw conflict('Select a current pending draft. Reload before splitting.');
      const paper = await Paper.findById(parent.paperId).session(session).lean();
      if (!paper || ['queued', 'processing'].includes(paper.questionExtractionStatus)) throw conflict('Wait for paper processing to finish before splitting.');
      const texts = splitText(parent.payload.questionText, parsed.offset), at = new Date();
      const figureReview = parent.figureReview?.status || (parent.payload.validationIssues || []).includes('MISSING_FIGURE')
        ? { status: 'missing', note: 'Check figure requirements for this split question against the original.', actor, at } : undefined;
      const docs = texts.map((text, index) => {
        const payload = { questionNumber: parsed.questionNumbers[index], questionText: text, marks: null, pageStart: null, pageEnd: null,
          version: parent.payload.version, source: 'manual', manuallyCorrected: true, needsReview: true,
          sourceBlockIds: parent.payload.sourceBlockIds || [], sourceProvenance: parent.payload.sourceProvenance || [],
          sourceReferenceScope: 'parent_candidate', sourceTextRange: { start: index ? parsed.offset : 0, end: index ? parent.payload.questionText.length : parsed.offset, unit: 'utf16' },
          validationIssues: [...new Set([...(parent.payload.validationIssues || []), 'SPLIT_STRUCTURE_AND_SOURCE_REVIEW_REQUIRED'])] };
        return { _id: ids[index], paperId: parent.paperId, runId: parent.runId || null, questionKey: `split-${ids[index]}`,
          origin: parent.origin, splitFrom: parent._id, revision: 0, reviewStatus: 'pending', payload, figureReview, warnings: parent.warnings || [],
          audit: [{ actor, action: 'split', at, before: { candidateId: String(parent._id), revision: parent.revision, offset: parsed.offset }, after: payload }] };
      });
      result = await Candidate.create(docs, { session, ordered: true });
      const update = await Candidate.updateOne({ _id: parent._id, revision: parsed.revision, reviewStatus: 'pending' }, {
        $set: { reviewStatus: 'superseded', splitInto: ids }, $inc: { revision: 1 },
        $push: { audit: { actor, action: 'split_into', at, before: 'pending', after: ids } },
      }, { session });
      if (update.matchedCount !== 1) throw conflict('The draft changed during splitting. Reload and try again.');
    });
    return result;
  } finally { await session.endSession(); }
}
module.exports = { splitCandidate, splitText };
