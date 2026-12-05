const crypto = require('node:crypto');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const VERSION = 'document-intelligence-v1';
const failure = (message, statusCode) => Object.assign(new Error(message), { statusCode });
async function cancelDocument(paperId, jobId, actor) {
  if (!/^[a-f\d]{24}$/i.test(jobId || '')) throw failure('Invalid document job id.', 400);
  const paper = await Paper.findById(paperId).lean();
  if (!paper) throw failure('Paper not found.', 404);
  if (paper.questionExtractionVersion !== VERSION || paper.processing?.jobId !== jobId) throw failure('This document job has changed. Reload before cancelling.', 409);
  if (paper.processing?.stage !== 'cancelled') {
    const cancelled = await Paper.findOneAndUpdate({ _id: paperId, questionExtractionVersion: VERSION,
      'processing.jobId': jobId, questionExtractionStatus: { $in: ['queued', 'processing'] },
      'processing.stage': { $ne: 'saving' } }, { $set: {
      questionExtractionStatus: 'failed', 'processing.stage': 'cancelled', 'processing.finishedAt': new Date(),
      'processing.leaseToken': crypto.randomUUID(), 'processing.leaseUntil': null,
      'processing.cancelledBy': actor, 'processing.result': null,
      'processing.error': { code: 'DOCUMENT_CANCELLED', message: 'Cancelled by an admin. The source PDF is retained.', retryable: false },
    } }, { new: true }).lean();
    if (!cancelled) throw failure('The job is finishing or has already finished. Reload its status.', 409);
  }
  // A waiting BullMQ job may remain in Redis; the worker sees this terminal
  // Mongo state and skips it. No Redis availability is required to cancel.
  await Run.updateMany({ paperId, $or: [{ _id: jobId }, { parentRunId: jobId }], status: { $in: ['queued', 'processing'] } }, {
    $set: { status: 'failed', stage: 'cancelled', errorCode: 'DOCUMENT_CANCELLED', completedAt: new Date(), cancelledBy: actor },
  });
  return { jobId, stage: 'cancelled', sourceRetained: true };
}
module.exports = { cancelDocument };
