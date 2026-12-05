const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  activeKey: String, actor: String,
  status: { type: String, enum: ['processing', 'complete'], default: 'processing', index: true },
  force: Boolean, allowAi: Boolean, requestedLimit: Number, nextCursor: String, hasMore: Boolean,
  entries: [{ _id: false, paperId: { type: mongoose.Schema.Types.ObjectId, ref: 'Paper' }, title: String,
    jobId: String, status: { type: String, default: 'pending' }, error: String, questionCount: Number }],
  leaseToken: String, leaseUntil: Date, completedAt: Date,
}, { timestamps: true });
schema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } });
module.exports = mongoose.model('DocumentBatch', schema);
