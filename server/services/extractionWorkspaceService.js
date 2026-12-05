const mongoose = require('mongoose');
const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Run = require('../models/ExtractionRun');
const Question = require('../models/Question');
const auditQuery = q => require('./documentAccessService').auditQuery(q);
async function inventory(session) {
  const query = Candidate.find({ reviewStatus: 'pending', origin: 'extraction' }).select('_id paperId revision runId').sort({ _id: 1 }).lean();
  if (session) query.session(session);
  const drafts = await query;
  const ids = [...new Set(drafts.map(d => String(d.paperId)))];
  const papers = await Paper.find({ _id: { $in: ids }, questionExtractionStatus: { $nin: ['queued', 'processing'] } }).select('_id title subject subjectCode questionExtractionStatus').session(session || null).lean();
  return papers.map(p => ({ ...p, drafts: drafts.filter(d => String(d.paperId) === String(p._id)) }));
}
async function archiveBacklog(ids, actor, expectedDrafts) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !mongoose.isValidObjectId(id))) throw Object.assign(new Error('Provide the reviewed paper IDs from the dry run.'), { statusCode: 400 });
  const session = await mongoose.startSession(); let count = 0;
  try { await session.withTransaction(async () => {
    count = 0;
    const selected = (await inventory(session)).filter(p => ids.includes(String(p._id)));
    if (expectedDrafts) {
      const fingerprint = rows => JSON.stringify(rows.map(d => [String(d._id), d.revision]).sort(([a],[b]) => a.localeCompare(b)));
      if (fingerprint(selected.flatMap(p => p.drafts)) !== fingerprint(expectedDrafts)) throw Object.assign(new Error('Backlog changed. Run the preview again.'), { statusCode: 409 });
    }
    for (const row of selected) {
      const at = new Date();
      const changed = await Candidate.updateMany({ _id: { $in: row.drafts.map(d => d._id) }, reviewStatus: 'pending', origin: 'extraction' }, {
        $set: { reviewStatus: 'archived' }, $inc: { revision: 1 }, $push: { audit: { actor, action: 'archive_backlog', at, before: 'pending', after: 'archived' } },
      }, { session });
      const pending = await Candidate.countDocuments({ paperId: row._id, reviewStatus: 'pending' }).session(session);
      const accepted = await auditQuery(Question.countDocuments({ paperId: row._id, status: { $ne: 'rejected' } })).session(session);
      const status = pending ? 'partial' : accepted ? 'complete' : 'not_started';
      await Paper.updateOne({ _id: row._id, questionExtractionStatus: { $nin: ['queued', 'processing'] } }, { $set: {
        questionExtractionStatus: status, 'processing.stage': pending ? 'needs_review' : accepted ? 'completed' : 'needs_reextraction',
        'processing.reviewCount': pending, 'processing.result.reviewCount': pending, 'processing.result.requiresAdminApproval': pending > 0,
      } }, { session });
      await Run.updateMany({ _id: { $in: row.drafts.map(d => d.runId).filter(Boolean) }, status: 'needs_review' }, { $set: { status: 'archived', stage: 'archived', completedAt: at } }, { session });
      count += changed.modifiedCount;
    }
  }); return { archivedDrafts: count }; } finally { await session.endSession(); }
}
async function dashboard() {
  const [papers, drafts, accepted, archived] = await Promise.all([
    Paper.find({}).select('_id title subject subjectCode year examType questionExtractionStatus processing.stage').lean(),
    Candidate.aggregate([{ $match: { reviewStatus: 'pending' } }, { $group: { _id: '$paperId', count: { $sum: 1 } } }]),
    // Published means student-visible: retain the model's permission guard and exclude review-only records.
    Question.find({ status: { $ne: 'rejected' }, needsReview: { $ne: true } }).select('_id paperId questionNumber questionText').lean(),
    Candidate.aggregate([{ $match: { reviewStatus: 'archived' } }, { $group: { _id: '$paperId', count: { $sum: 1 } } }]),
  ]);
  return papers.map(p => ({ ...p, archivedCount: archived.find(d => String(d._id) === String(p._id))?.count || 0, pendingCount: drafts.find(d => String(d._id) === String(p._id))?.count || 0,
    acceptedQuestions: accepted.filter(q => String(q.paperId) === String(p._id)) }));
}
async function restoreArchived(paperId, actor) {
  if (!mongoose.isValidObjectId(paperId)) throw Object.assign(new Error('Invalid paper ID'), { statusCode: 400 });
  const session = await mongoose.startSession(); let restored = 0;
  try { await session.withTransaction(async () => {
    const paper = await Paper.findById(paperId).session(session).lean();
    if (!paper || ['queued','processing'].includes(paper.questionExtractionStatus) || await Candidate.exists({ paperId, reviewStatus: 'pending' }).session(session)) throw Object.assign(new Error('Finish current extraction or review before restoring archived drafts.'), { statusCode: 409 });
    const keys = await auditQuery(Question.distinct('questionKey', { paperId })).session(session);
    const rows = await Candidate.find({ paperId, reviewStatus: 'archived', questionKey: { $nin: keys } }).session(session).lean();
    const unique = [...new Map(rows.map(row => [row.questionKey, row])).values()];
    const result = await Candidate.updateMany({ _id: { $in: unique.map(row => row._id) }, reviewStatus: 'archived' }, { $set: { reviewStatus: 'pending' }, $inc: { revision: 1 }, $push: { audit: { actor, action: 'restore_archive', at: new Date(), before: 'archived', after: 'pending' } } }, { session });
    restored = result.modifiedCount;
    if (restored) await Paper.updateOne({ _id: paperId }, { $set: { questionExtractionStatus: 'partial', 'processing.stage': 'needs_review', 'processing.reviewCount': restored, 'processing.result.reviewCount': restored } }, { session });
  }); return { restored }; } finally { await session.endSession(); }
}
module.exports = { inventory, archiveBacklog, dashboard, restoreArchived };
