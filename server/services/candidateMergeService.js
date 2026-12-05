const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const schema = z.object({ questionNumber: z.string().trim().min(1).max(30), candidates: z.array(z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase()), revision: z.number().int().nonnegative(),
}).strict()).length(2) }).strict().refine(input => input.candidates[0].id !== input.candidates[1].id, 'Select two different candidates');
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });

function mergedPayload(rows, questionNumber) {
  const questionText = rows.map(row => row.payload.questionText).join('\n\n');
  if (rows.some(row => typeof row.payload.questionText !== 'string' || !row.payload.questionText.trim()) || questionText.length > 30000) {
    throw conflict('Merged text must contain both complete questions and fit within 30,000 characters.');
  }
  const sourceBlockIds = [], sourceProvenance = [];
  for (const row of rows) (row.payload.sourceBlockIds || []).forEach((id, index) => {
    if (!sourceBlockIds.includes(id)) { sourceBlockIds.push(id); sourceProvenance.push(row.payload.sourceProvenance?.[index] || null); }
  });
  const starts = rows.map(row => row.payload.pageStart), ends = rows.map(row => row.payload.pageEnd || row.payload.pageStart);
  return { questionNumber, questionText, marks: null,
    pageStart: starts.every(Number.isInteger) ? Math.min(...starts) : null,
    pageEnd: starts.every(Number.isInteger) && ends.every(Number.isInteger) ? Math.max(...ends) : null,
    sourceBlockIds, sourceProvenance, version: rows[0].payload.version,
    ...(rows.some(row => row.payload.sourceReferenceScope === 'parent_candidate') ? { sourceReferenceScope: 'parent_candidate' } : {}),
    source: 'manual', manuallyCorrected: true, needsReview: true,
    validationIssues: [...new Set(rows.flatMap(row => row.payload.validationIssues || []).concat('MERGED_STRUCTURE_REVIEW_REQUIRED'))],
  };
}

async function mergeCandidates(paperId, input, actor) {
  const parsed = schema.parse(input);
  // Stable identity makes a lost HTTP response safe to retry, without a second draft.
  const id = crypto.createHash('sha256').update(JSON.stringify([String(paperId), parsed])).digest('hex').slice(0, 24);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const existing = await Candidate.findById(id).session(session).lean();
      if (existing) { result = existing; return; }
      const rows = [];
      for (const reference of parsed.candidates) {
        const row = await Candidate.findById(reference.id).session(session).lean();
        if (!row || String(row.paperId) !== String(paperId) || row.reviewStatus !== 'pending' || row.revision !== reference.revision || row.publishedQuestionId) {
          throw conflict('Select current pending drafts from this paper. Reload before merging.');
        }
        rows.push(row);
      }
      if (String(rows[0].runId || '') !== String(rows[1].runId || '') || rows[0].payload.version !== rows[1].payload.version) {
        throw conflict('Merge drafts from the same extraction run and version.');
      }
      const paper = await Paper.findById(paperId).session(session).lean();
      if (!paper || ['queued', 'processing'].includes(paper.questionExtractionStatus)) throw conflict('Wait for paper processing to finish before merging.');
      const payload = mergedPayload(rows, parsed.questionNumber), at = new Date();
      const figureReview = rows.some(row => row.figureReview?.status || (row.payload.validationIssues || []).includes('MISSING_FIGURE'))
        ? { status: 'missing', note: 'Check the complete merged question against the original figure.', actor, at } : undefined;
      const [created] = await Candidate.create([{ _id: id, paperId, runId: rows[0].runId || null,
        questionKey: `merge-${id}`, origin: rows.some(row => row.origin === 'extraction') ? 'extraction' : 'manual',
        reviewStatus: 'pending', revision: 0, payload, figureReview, mergedFrom: rows.map(row => row._id),
        warnings: [...new Set(rows.flatMap(row => row.warnings || []))],
        audit: [{ actor, action: 'merge', at, before: rows.map(row => ({ candidateId: String(row._id), revision: row.revision })), after: payload }],
      }], { session });
      for (const row of rows) {
        const update = await Candidate.updateOne({ _id: row._id, revision: row.revision, reviewStatus: 'pending' }, {
          $set: { reviewStatus: 'superseded', supersededBy: id }, $inc: { revision: 1 },
          $push: { audit: { actor, action: 'merged_into', at, before: 'pending', after: id } },
        }, { session });
        if (update.matchedCount !== 1) throw conflict('A draft changed during merging. Reload and try again.');
      }
      result = created;
    });
    return result;
  } finally { await session.endSession(); }
}
module.exports = { mergeCandidates, mergedPayload };
