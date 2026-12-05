const mongoose = require('mongoose');
const { z } = require('zod');
const Paper = require('../models/Paper');
const Question = require('../models/Question');
const { auditQuery } = require('./documentAccessService');
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
const rowSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase()), sequence: z.number().int().positive() }).strict();
const schema = z.object({ revision: z.number().int().nonnegative(), questions: z.array(rowSchema).min(1).max(500) }).strict()
  .refine(value => new Set(value.questions.map(row => row.id)).size === value.questions.length, 'Duplicate question');
async function rows(paperId, session) {
  let query = auditQuery(Question.find({ paperId })).select('_id questionNumber questionText sequence status').sort({ sequence: 1, _id: 1 }).limit(501);
  if (session) query = query.session(session);
  return query.lean();
}
async function getQuestionOrder(paperId) {
  const paper = await Paper.findById(paperId).select('_id questionOrderRevision').lean();
  if (!paper) throw Object.assign(new Error('Paper not found'), { statusCode: 404 });
  const questions = await rows(paperId);
  if (questions.length > 500) throw conflict('This paper exceeds the 500-question ordering limit.');
  return { revision: paper.questionOrderRevision || 0, questions: questions.map(row => ({ id: String(row._id),
    sequence: row.sequence, number: row.questionNumber || String(row.sequence), status: row.status, preview: String(row.questionText || '').slice(0, 160) })) };
}
async function saveQuestionOrder(paperId, input, actor) {
  const parsed = schema.parse(input), session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const paper = await Paper.findById(paperId).session(session).lean();
      if (!paper || (paper.questionOrderRevision || 0) !== parsed.revision) throw conflict('Question order changed. Reload before saving.');
      if (['queued', 'processing'].includes(paper.questionExtractionStatus)) throw conflict('Wait for extraction to finish before reordering.');
      const current = await rows(paperId, session);
      const expected = new Map(parsed.questions.map(row => [row.id, row.sequence]));
      if (current.length !== expected.size || current.some(row => expected.get(String(row._id)) !== row.sequence)) throw conflict('The question list changed. Reload before saving.');
      const before = current.map(row => String(row._id)), after = parsed.questions.map(row => row.id);
      if (before.every((id, index) => id === after[index])) { result = { revision: parsed.revision, changed: false }; return; }
      // This Paper write serializes with approval's questionCount update. A new
      // publication during the transaction forces a retry and full-list check.
      const claimed = await Paper.updateOne({ _id: paperId, ...(parsed.revision === 0 ? {
        $or: [{ questionOrderRevision: 0 }, { questionOrderRevision: { $exists: false } }],
      } : { questionOrderRevision: parsed.revision }) }, {
        $inc: { questionOrderRevision: 1 }, $set: { questionsUpdatedAt: new Date() },
        $push: { questionOrderAudit: { actor, at: new Date(), before, after } },
      }, { session });
      if (claimed.matchedCount !== 1) throw conflict('Question order changed. Reload before saving.');
      for (const [index, row] of parsed.questions.entries()) {
        const updated = await Question.updateOne({ _id: row.id, paperId, sequence: row.sequence }, { $set: { sequence: index + 1 } }, { session });
        if (updated.matchedCount !== 1) throw conflict('A question changed while saving. Reload before saving.');
      }
      result = { revision: parsed.revision + 1, changed: true };
    });
    return result;
  } finally { await session.endSession(); }
}
module.exports = { getQuestionOrder, saveQuestionOrder };
