const mongoose = require('mongoose');
const paperResourceSyncPlugin = require('../plugins/paperResourceSync');

const paperSchema = new mongoose.Schema({
  documentAuthorization: { type: mongoose.Schema.Types.Mixed, default: undefined },
    questionOrderRevision: { type: Number, default: 0 },
    questionOrderAudit: { type: [{ actor: String, at: Date, before: [String], after: [String] }], select: false, default: undefined },
    documentPermissionAudit: { type: [{ actor: String, at: Date, grants: mongoose.Schema.Types.Mixed }], select: false, default: undefined },
    documentPermissions: { type: new mongoose.Schema({
      allowInternalExtraction: { type: Boolean, default: undefined }, allowExternalAi: { type: Boolean, default: undefined },
      allowStorage: { type: Boolean, default: false }, allowExtraction: { type: Boolean, default: false },
      allowOriginalDisplay: { type: Boolean, default: false }, allowQuestionPublication: { type: Boolean, default: false },
      allowDerivedPractice: { type: Boolean, default: false }, permissionSource: String,
      permissionGrantedAt: Date, permissionExpiresAt: Date, recordedBy: String,
    }, { _id: false }), select: false, default: undefined },
    title: { type: String, required: true },
    
    subject: { type: String, index: true }, 
    normalizedSubject: { type: String, index: true },
    subjectCode: String,
    branch: { type: String, default: 'CSE', index: true },
    semester: { type: Number, index: true },
    examType: { type: String, index: true },
    
    year: Number,
    examDate: String,
    totalMarks: { type: Number, min: 0 },
    originalFileName: String,
    importBatchId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaperImportBatch', index: true },
    reviewStatus: { type: String, enum: ['processing', 'needs_review', 'approved', 'failed'], default: 'approved', index: true },
    actualUploaderUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, select: false },
    communityContribution: { type: Boolean, default: false, index: true },
    filePath: String,
    filePublicId: String,
    fileHash: { type: String, index: true, unique: true, sparse: true },
    duplicateKey: { type: String, index: true, unique: true, sparse: true },
    fileSize: Number,
    mimeType: String,
    solutionPath: String,
    solutionPublicId: String,
    extractedTextPreview: String,
    extractionConfidence: Number,
    extractionWarnings: [String],
    uploadedBy: String,
    uploadMode: { type: String, enum: ['legacy', 'normal', 'bulk', 'admin', 'contribution'], default: 'legacy' },
    topics: [String],
    units: [Number],
    questionCount: { type: Number, default: 0, min: 0 },
    questionExtractionStatus: {
      type: String,
      enum: ['not_started', 'queued', 'processing', 'complete', 'partial', 'failed'],
      default: 'not_started',
      index: true
    },
    questionExtractionVersion: { type: String, default: '' },
    questionsUpdatedAt: { type: Date, default: null },
    processing: {
      stage: { type: String, default: 'uploaded' },
      jobId: { type: String, index: true },
      documentBatchId: String,
      attempts: { type: Number, default: 0 },
      force: { type: Boolean, default: false },
      allowAi: { type: Boolean, default: true },
      leaseToken: String,
      leaseUntil: Date,
      retryAt: Date,
      startedAt: Date,
      finishedAt: Date,
      cancelledBy: String,
      durationMs: Number,
      pages: Number,
      ocrPages: [Number],
      unreadablePages: [Number],
      reviewCount: { type: Number, default: 0 },
      metadata: mongoose.Schema.Types.Mixed,
      error: { stage: String, code: String, message: String, retryable: Boolean },
      result: mongoose.Schema.Types.Mixed,
    },
    reportedIssuesCount: { type: Number, default: 0 },
    contributedBy: String,
    contributedByName: String,
    contributorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    contributionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Contribution', default: null },
    approvedAt: Date,
    
    views: { type: Number, default: 0, index: -1 }, 
    downloads: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now, index: -1 },
    updatedAt: { type: Date, default: Date.now }
});

paperSchema.index({ semester: 1, subject: 1 });
paperSchema.index({ branch: 1, semester: 1, normalizedSubject: 1, year: 1, examType: 1 });
paperSchema.index({ semester: 1, year: -1, createdAt: -1 });
paperSchema.index({ subjectCode: 1, examType: 1, year: -1 });
paperSchema.index({ questionExtractionStatus: 1, 'processing.retryAt': 1, 'processing.leaseUntil': 1 });
paperSchema.index({ 'documentPermissions.allowQuestionPublication': 1, 'documentPermissions.allowDerivedPractice': 1, 'documentPermissions.permissionExpiresAt': 1 });

paperSchema.pre('save', function setUpdatedAt() {
    this.updatedAt = new Date();
});

paperSchema.plugin(paperResourceSyncPlugin);

module.exports = mongoose.model('Paper', paperSchema, 'paper');
