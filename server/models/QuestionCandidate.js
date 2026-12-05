const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  paperId: { type: mongoose.Schema.Types.ObjectId, ref: 'Paper', required: true, index: true },
  runId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExtractionRun', default: null, index: true },
  questionKey: { type: String, required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected', 'superseded', 'archived'], default: 'pending', index: true },
  supersededBy: { type: mongoose.Schema.Types.ObjectId, ref: 'QuestionCandidate', default: null },
  mergedFrom: [{ type: mongoose.Schema.Types.ObjectId, ref: 'QuestionCandidate' }],
  splitFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'QuestionCandidate', default: null },
  splitInto: [{ type: mongoose.Schema.Types.ObjectId, ref: 'QuestionCandidate' }],
  origin: { type: String, enum: ['extraction', 'manual'], required: true },
  warnings: [String], revision: { type: Number, default: 0 },
  figureReview: { status: { type: String, enum: ['missing', 'resolved'] }, note: String, actor: String, at: Date },
  figureRegion: { type: new mongoose.Schema({ page: Number, rect: [Number], sourceSha256: String, caption: String, coordinateSpace: String, actor: String, at: Date }, { _id: false }), default: undefined },
  figureAttachment: { type: new mongoose.Schema({ publicId: String, resourceType: String, deliveryType: String, sha256: String,
    bytes: Number, width: Number, height: Number, sourceSha256: String, page: Number, rect: [Number], caption: String, actor: String, at: Date }, { _id: false }), default: undefined },
  publishedQuestionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', default: null },
  figureApproval: { type: new mongoose.Schema({ fingerprint: String, imageSha256: String, note: String, actor: String, at: Date }, { _id: false }), default: undefined },
  audit: [{ actor: String, action: String, at: Date, before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed }],
}, { timestamps: true });
schema.index({ runId: 1, questionKey: 1 }, { unique: true, partialFilterExpression: { runId: { $type: 'objectId' } } });
module.exports = mongoose.model('QuestionCandidate', schema);
