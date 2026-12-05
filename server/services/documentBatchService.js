const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Batch = require('../models/DocumentBatch');
const Paper = require('../models/Paper');
const VERSION = 'document-intelligence-v1';
const terminal = state => ['complete', 'partial', 'failed'].includes(state);
function batchJob(batch) {
  const results = batch.entries.filter(entry => terminal(entry.status)).map(entry => ({ paperId: String(entry.paperId), title: entry.title,
    success: entry.status !== 'failed', extractionStatus: entry.status, questionCount: entry.questionCount || 0, ...(entry.error ? { error: entry.error } : {}) }));
  return { id: String(batch._id), type: 'question-extraction-batch', status: batch.status, createdAt: batch.createdAt,
    updatedAt: batch.updatedAt, result: { nextCursor: batch.nextCursor, hasMore: batch.hasMore, requestedLimit: batch.requestedLimit,
      processed: results.length, successful: results.filter(row => row.success).length, failed: results.filter(row => !row.success).length,
      waiting: batch.entries.length - results.length, results } };
}
async function createDocumentBatch({ limit = 5, force = false, allowAi = false, afterId = '', actor = '' } = {}) {
  const existing = await Batch.findOne({ activeKey: 'documents' }).lean();
  if (existing) return { ...batchJob(existing), deduplicated: true };
  const safeLimit = Math.max(1, Math.min(10, Math.floor(Number(limit) || 5)));
  const filter = { filePath: { $type: 'string', $ne: '' }, questionExtractionStatus: { $nin: ['queued', 'processing'] } };
  if (mongoose.isValidObjectId(afterId)) filter._id = { $gt: new mongoose.Types.ObjectId(afterId) };
  if (!force) filter.$or = [{ questionExtractionStatus: { $exists: false } }, { questionExtractionStatus: 'not_started' },
    { questionExtractionVersion: { $ne: VERSION } }];
  const papers = await Paper.find(filter).select('_id title').sort({ _id: 1 }).limit(safeLimit).lean();
  try {
    const batch = await Batch.create({ activeKey: 'documents', actor, force, allowAi, requestedLimit: safeLimit,
      nextCursor: papers.length ? String(papers.at(-1)._id) : '', hasMore: papers.length === safeLimit,
      entries: papers.map(paper => ({ paperId: paper._id, title: paper.title, status: 'pending' })) });
    return batchJob(batch);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const active = await Batch.findOne({ activeKey: 'documents' }).lean();
    if (!active) throw error;
    return { ...batchJob(active), deduplicated: true };
  }
}
async function advanceDocumentBatch(id, dependencies = {}) {
  const enqueue = dependencies.enqueue || require('./documentQueueService').enqueueDocument;
  const token = crypto.randomUUID();
  const batch = await Batch.findOneAndUpdate({ _id: id, status: 'processing', $or: [
    { leaseUntil: null }, { leaseUntil: { $lt: new Date() } },
  ] }, { $set: { leaseToken: token, leaseUntil: new Date(Date.now() + 90000) } }, { new: true }).lean();
  if (!batch) return;
  const filter = { _id: batch._id, leaseToken: token };
  try {
    for (const entry of batch.entries) {
      if (terminal(entry.status)) continue;
      const renewed = await Batch.updateOne(filter, { $set: { leaseUntil: new Date(Date.now() + 90000) } });
      if (renewed.matchedCount !== 1) return;
      let paper = await Paper.findById(entry.paperId).lean();
      if (!paper) { entry.status = 'failed'; entry.error = 'Paper no longer exists.'; }
      else {
        if (!entry.jobId) {
          // Recover the crash window between child creation and batch bookkeeping.
          if (paper.processing?.documentBatchId === String(batch._id)) entry.jobId = paper.processing.jobId;
          else {
            try {
              const child = await enqueue(entry.paperId, { force: batch.force, allowAi: batch.allowAi, documentBatchId: String(batch._id) });
              entry.jobId = child.id;
            } catch (error) {
              if ([400, 403, 404, 409].includes(error.statusCode)) { entry.status = 'failed'; entry.error = 'Paper is not eligible for extraction. Check permissions and processing state.'; }
              // Transient queue/database errors remain pending for recovery.
            }
            paper = await Paper.findById(entry.paperId).lean();
            if (!entry.jobId && paper?.processing?.documentBatchId === String(batch._id)) entry.jobId = paper.processing.jobId;
          }
        }
        if (entry.jobId) {
          if (!paper || paper.processing?.jobId !== entry.jobId) { entry.status = 'failed'; entry.error = 'Child job was replaced; review the current paper job.'; }
          else {
            entry.status = terminal(paper.questionExtractionStatus) ? paper.questionExtractionStatus : 'waiting';
            entry.questionCount = paper.questionCount || 0;
            if (entry.status === 'failed') entry.error = paper.processing?.stage === 'cancelled' ? 'Cancelled by an admin.' : 'Paper processing failed.';
          }
        }
      }
      const saved = await Batch.updateOne(filter, { $set: { entries: batch.entries } });
      if (saved.matchedCount !== 1) return;
    }
    if (batch.entries.every(entry => terminal(entry.status))) await Batch.updateOne(filter, {
      $set: { status: 'complete', completedAt: new Date() }, $unset: { activeKey: '' },
    });
  } finally { await Batch.updateOne(filter, { $set: { leaseUntil: null } }); }
}
async function recoverDocumentBatches() {
  const batches = await Batch.find({ status: 'processing' }).select('_id').limit(10).lean();
  for (const batch of batches) await advanceDocumentBatch(batch._id);
}
async function getDocumentBatch(id) {
  if (!/^[a-f\d]{24}$/i.test(id)) return null;
  const batch = await Batch.findById(id).lean();
  return batch ? batchJob(batch) : null;
}
module.exports = { createDocumentBatch, advanceDocumentBatch, recoverDocumentBatches, getDocumentBatch, batchJob };
