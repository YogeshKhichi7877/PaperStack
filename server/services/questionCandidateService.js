const mongoose = require('mongoose');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const Question = require('../models/Question');
const { buildQuestionDocument } = require('./questionService');
const entrySchema = z.object({
  questionNumber: z.string().trim().min(1).max(30),
  questionText: z.string().trim().min(2).max(30000),
  marks: z.number().min(0).max(100).nullable(),
  pageStart: z.number().int().positive().max(300).nullable(),
  pageEnd: z.number().int().positive().max(300).nullable(),
}).strict().refine(value => value.pageEnd == null || (value.pageStart != null && value.pageEnd >= value.pageStart), 'Invalid page range');
const manualSchema = z.object({ questions: z.array(entrySchema).min(1).max(100) }).strict();
function conflict(message) { return Object.assign(new Error(message), { statusCode: 409 }); }
function figureNeedsReview(candidate) {
  if (candidate.figureAttachment?.publicId && !require('./candidateFigureApprovalService').hasCurrentFigureApproval(candidate)) return true;
  return candidate.figureReview?.status === 'missing' ||
    (candidate.figureReview?.status !== 'resolved' && (candidate.payload?.validationIssues || []).includes('MISSING_FIGURE'));
}
async function reviewFigure(id, input, actor) {
  const { revision, status, note } = z.object({ revision: z.number().int().nonnegative(),
    status: z.enum(['missing', 'resolved']), note: z.string().trim().min(5).max(1000) }).strict().parse(input);
  const current = await Candidate.findById(id).lean();
  if (!current) throw Object.assign(new Error('Candidate not found'), { statusCode: 404 });
  if (current.reviewStatus !== 'pending' || current.revision !== revision) throw conflict('Candidate changed; reload before reviewing the figure.');
  if (status === 'resolved' && current.figureAttachment?.publicId && !require('./candidateFigureApprovalService').hasCurrentFigureApproval(current)) throw conflict('Inspect and confirm the current stored image before resolving its review.');
  const after = { status, note, actor, at: new Date() };
  const result = await Candidate.findOneAndUpdate({ _id: id, revision, reviewStatus: 'pending' }, {
    $set: { figureReview: after }, $inc: { revision: 1 },
    $push: { audit: { actor, action: 'figure_review', at: after.at,
      before: current.figureReview || { status: figureNeedsReview(current) ? 'missing' : 'not_flagged' }, after } },
  }, { new: true, runValidators: true });
  if (!result) throw conflict('Candidate changed; reload before reviewing the figure.');
  return result;
}
async function saveManual(paperId, input, actor) {
  const { questions } = manualSchema.parse(input);
  if (!await Paper.exists({ _id: paperId })) throw Object.assign(new Error('Paper not found'), { statusCode: 404 });
  return Candidate.insertMany(questions.map(question => ({ paperId, origin: 'manual',
    questionKey: `manual-${new mongoose.Types.ObjectId()}`, payload: { ...question, source: 'manual' },
    audit: [{ actor, action: 'created', at: new Date(), after: question }] })));
}
async function reviewCandidate(id, revision, action, actor) {
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(revision)) throw Object.assign(new Error('Invalid review request'), { statusCode: 400 });
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const candidate = await Candidate.findById(id).session(session);
      if (!candidate) throw Object.assign(new Error('Candidate not found'), { statusCode: 404 });
      // A network retry of the same completed decision must not publish twice.
      const targetStatus = action === 'approve' ? 'approved' : 'rejected';
      if (candidate.reviewStatus === targetStatus && candidate.revision === revision + 1) {
        result = candidate;
        return;
      }
      if (candidate.reviewStatus !== 'pending' || candidate.revision !== revision) throw conflict('Candidate changed; reload before reviewing.');
      if (action === 'approve') {
        if (figureNeedsReview(candidate)) throw conflict('Resolve the missing figure review before publishing this question.');
        const paper = await Paper.findById(candidate.paperId).select('+documentPermissions').session(session).lean();
        if (!paper) throw conflict('Source paper no longer exists.');
        if (paper.reviewStatus !== 'approved') {
          if (paper.reviewStatus !== 'needs_review' || !require('./paperMetadataReady').metadataReady(paper)) throw conflict('Paper details are missing or uncertain. Correct the subject, branch, semester, exam and year before publishing.');
          // The admin publication decision also confirms complete, unambiguous paper details.
          await Paper.updateOne({ _id: paper._id, reviewStatus: 'needs_review' }, { $set: { reviewStatus: 'approved', 'processing.metadata.reviewedAt': new Date(), 'processing.metadata.reviewedBy': actor } }, { session });
          paper.reviewStatus = 'approved';
        }
        if (candidate.payload.version === 'document-intelligence-v1' || candidate.figureAttachment?.publicId) {
          require('./documentPermissions').requireDocumentPermission(paper, 'allowQuestionPublication');
          // Published questions are also consumed by existing practice tools.
          require('./documentPermissions').requireDocumentPermission(paper, 'allowDerivedPractice');
        }
        if (['queued', 'processing'].includes(paper.questionExtractionStatus)) throw conflict('Wait for paper processing to finish.');
        // A candidate never overwrites an existing approved or historical question.
        let publicationKey = candidate.questionKey;
        const duplicate = await Question.exists({ paperId: paper._id, questionKey: candidate.questionKey }).session(session);
        if (duplicate) {
          const existing = await require('./documentAccessService').auditQuery(Question.findById(duplicate._id)).select('_id questionNumber questionText status needsReview').session(session).lean();
          if (existing?.needsReview === true && existing.status === 'extracted') {
            // Preserve legacy extraction rows; publish the reviewed draft under a stable distinct key.
            publicationKey = `${candidate.questionKey}-review-${candidate._id}`;
          } else throw Object.assign(conflict('A question with this identifier already exists for this paper. Compare it below before removing the duplicate draft.'), { code: 'QUESTION_ALREADY_EXISTS', existingQuestion: existing });
        }
        const last = await Question.findOne({ paperId: paper._id }).sort({ sequence: -1 }).session(session).lean();
        const document = buildQuestionDocument({ paper, sequence: (last?.sequence || 0) + 1,
          input: { ...candidate.payload, questionKey: publicationKey, status: 'reviewed', needsReview: false } });
        document.sourceCandidateId = candidate._id;
        document.sourceStructure = { parts: candidate.payload.parts || [], alternativeTo: candidate.payload.alternativeTo || null,
          sourceBlockIds: candidate.payload.sourceBlockIds || [], sourceProvenance: candidate.payload.sourceProvenance || [],
          manuallyCorrected: Boolean(candidate.payload.manuallyCorrected) };
        if (candidate.figureAttachment?.publicId) {
          require('./documentPermissions').requireDocumentPermission(paper, 'allowStorage');
          await require('./candidateFigureReadService').readFigureAttachment(String(candidate._id), revision);
          const asset = candidate.figureAttachment.toObject ? candidate.figureAttachment.toObject() : candidate.figureAttachment;
          document.figureAsset = asset;
          document.figure = { sha256: asset.sha256, caption: asset.caption, width: asset.width, height: asset.height };
          document.hasVisualContext = true;
          document.extraction.version = 'document-intelligence-v1';
        }
        document.extractionRunId = candidate.runId || null;
        const [published] = await Question.create([document], { session });
        candidate.publishedQuestionId = published._id;
        await Paper.updateOne({ _id: paper._id }, { $inc: { questionCount: 1 }, $set: { questionsUpdatedAt: new Date() } }, { session });
      }
      candidate.reviewStatus = action === 'approve' ? 'approved' : 'rejected';
      candidate.revision++;
      candidate.audit.push({ actor, action, at: new Date(), before: 'pending', after: candidate.reviewStatus });
      await candidate.save({ session });
      await require('./candidateReviewProgress').updateReviewProgress(candidate.paperId, session);
      result = candidate;
    });
    return result;
  } finally { await session.endSession(); }
}
async function editCandidate(id, input, actor) {
  const { revision, question } = z.object({ revision: z.number().int().nonnegative(), question: entrySchema }).strict().parse(input);
  const current = await Candidate.findById(id).lean();
  if (!current) throw Object.assign(new Error('Candidate not found'), { statusCode: 404 });
  if (current.reviewStatus !== 'pending' || current.revision !== revision) throw conflict('Candidate changed; reload before editing.');
  // Keep original source IDs and run provenance. The audit records the exact
  // correction without pretending edited wording came directly from the parser.
  const payload = { ...current.payload, ...question, manuallyCorrected: true };
  const correction = { actor, action: 'edit', at: new Date(), before: current.payload, after: payload };
  // A resolution applies to the reviewed wording, not to later corrections.
  const figureReview = current.figureReview?.status === 'resolved' ? {
    status: 'missing', note: 'Question changed after figure review. Check the corrected question again.', actor, at: new Date(),
  } : null;
  const result = await Candidate.findOneAndUpdate({ _id: id, revision, reviewStatus: 'pending' }, {
    $set: { payload, ...(figureReview ? { figureReview } : {}) }, $inc: { revision: 1 },
    $push: { audit: figureReview ? { $each: [correction, { actor, action: 'figure_review', at: figureReview.at, before: current.figureReview, after: figureReview }] } : correction },
  }, { new: true, runValidators: true });
  if (!result) throw conflict('Candidate changed; reload before editing.');
  return result;
}
async function stageExtraction(paper, selected, runId) {
  const candidates = selected.questions.map(question => ({ paperId: paper._id, runId,
    questionKey: question.questionKey, payload: question, origin: 'extraction', warnings: selected.warnings || [] }));
  if (candidates.length) await Candidate.insertMany(candidates);
  return { totalQuestionCount: await Question.countDocuments({ paperId: paper._id, status: { $ne: 'rejected' } }),
    extractionStatus: candidates.length ? 'partial' : 'failed', writtenQuestions: 0,
    candidateCount: candidates.length, reviewCount: candidates.length, protectedQuestionsSkipped: 0 };
}
module.exports = { manualSchema, saveManual, reviewCandidate, editCandidate, stageExtraction, reviewFigure, figureNeedsReview };
