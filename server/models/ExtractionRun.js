const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  paperId: { type: mongoose.Schema.Types.ObjectId, ref: 'Paper', required: true, index: true },
  pipelineVersion: { type: String, required: true },
  status: { type: String, enum: ['queued', 'processing', 'needs_review', 'failed', 'archived'], default: 'processing' },
  parentRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExtractionRun', default: null },
  jobId: String, attempt: Number, parserVersion: String,
  artifacts: [{ name: String, publicId: String, resourceType: String, deliveryType: String, bytes: Number, sha256: String, deletedAt: Date }],
  validationSummary: mongoose.Schema.Types.Mixed,
  stage: { type: String, default: 'created' },
  startedAt: { type: Date, default: Date.now }, completedAt: Date,
  durationMs: Number, candidateCount: { type: Number, default: 0 },
  warnings: [String], errorCode: String,
  cancelledBy: String,
  retention: { token: String, leaseUntil: Date, state: String, actor: String, completedAt: Date },
}, { timestamps: true });
module.exports = mongoose.model('ExtractionRun', schema);
