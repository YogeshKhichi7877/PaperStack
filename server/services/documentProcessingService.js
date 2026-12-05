const crypto = require('node:crypto');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const { requireDocumentPermission } = require('./documentPermissions');
const { isTransientError } = require('./paperProcessingErrors');
const VERSION = 'document-intelligence-v1';

async function processDocumentJob(job, dependencies = {}) {
  const parse = dependencies.parse || require('./documentParserService').parseDocument;
  const download = dependencies.download || require('./questionExtractionService').downloadPaperBuffer;
  const store = dependencies.store || require('./documentArtifactService').storeDocumentArtifacts;
  const stageCandidates = dependencies.stageCandidates || require('./questionCandidateService').stageExtraction;
  const segment = dependencies.segment || require('./documentSegmentationService').segmentDocument;
  const { paperId, runId } = job.data;
  if (!/^[a-f\d]{24}$/i.test(paperId) || !/^[a-f\d]{24}$/i.test(runId)) throw Object.assign(new Error('Invalid document job'), { retryable: false });
  const paper = await Paper.findById(paperId).select('+documentPermissions').lean();
  if (!paper || paper.processing?.jobId !== String(job.id)) return { skipped: true, reason: 'superseded_or_deleted' };
  if (paper.processing?.stage === 'cancelled') return { skipped: true, reason: 'cancelled' };
  if (['partial', 'complete'].includes(paper.questionExtractionStatus) && paper.processing?.result?.extractionRunId) return paper.processing.result;
  requireDocumentPermission(paper, 'allowInternalExtraction');
  if (paper.uploadMode === 'contribution' && paper.contributionId && !await require('../models/Contribution').exists({ _id: paper.contributionId, status: 'approved', approvedPaperId: paper._id })) {
    throw Object.assign(new Error('Contribution approval is pending'), { code: 'CONTRIBUTION_NOT_APPROVED', retryable: false });
  }
  const lease = crypto.randomUUID();
  const claimed = await Paper.findOneAndUpdate({ _id: paperId, 'processing.jobId': String(job.id), questionExtractionStatus: { $in: ['queued', 'processing'] },
    $or: [{ 'processing.leaseUntil': null }, { 'processing.leaseUntil': { $lt: new Date() } }] }, { $set: {
      questionExtractionStatus: 'processing', 'processing.stage': 'extracting_text', 'processing.leaseToken': lease,
      'processing.leaseUntil': new Date(Date.now() + 90000), 'processing.startedAt': new Date(),
    }, $inc: { 'processing.attempts': 1 } }, { new: true }).lean();
  if (!claimed) throw Object.assign(new Error('Document lease is busy'), { code: 'DOCUMENT_LEASE_BUSY', retryable: true });
  const filter = { _id: paperId, 'processing.jobId': String(job.id), 'processing.leaseToken': lease };
  let run;
  let currentStage = 'extracting_text';
  const controller = new AbortController();
  const started = Date.now();
  const heartbeat = setInterval(() => Paper.updateOne(filter, { $set: { 'processing.leaseUntil': new Date(Date.now() + 90000) } })
    .then(result => { if (result.matchedCount === 0) controller.abort(); }).catch(() => {}), 5000);
  heartbeat.unref();
  try {
    const initial = await Run.findById(runId).lean();
    if (!initial || String(initial.paperId) !== paperId) throw Object.assign(new Error('Extraction run missing'), { code: 'RUN_NOT_FOUND' });
    if (initial.status === 'queued' && !job.attemptsMade) {
      run = initial;
      await Run.updateOne({ _id: runId, status: 'queued' }, { $set: { status: 'processing', startedAt: new Date(), attempt: 1 } });
    } else {
      if (initial.status === 'processing') await Run.updateOne({ _id: runId }, { $set: { status: 'failed', errorCode: 'WORKER_INTERRUPTED', completedAt: new Date() } });
      run = await Run.create({ paperId, parentRunId: runId, jobId: String(job.id), pipelineVersion: VERSION, attempt: job.attemptsMade + 1 });
    }
    const setStage = async value => {
      currentStage = value;
      const updated = await Paper.updateOne(filter, { $set: { 'processing.stage': value } });
      if (updated.matchedCount === 0) throw Object.assign(new Error('Document lease lost'), { code: 'DOCUMENT_LEASE_LOST' });
      await Run.updateOne({ _id: run._id }, { $set: { stage: value } });
    };
    await setStage('extracting_text');
    const buffer = await download(paper);
    await setStage('extracting_text');
    const parsed = await parse(buffer, { documentId: paperId, runId: String(run._id), signal: controller.signal, onArtifacts: async input => {
      await setStage('extracting_text');
      if (paper.documentPermissions?.allowStorage !== true) return [];
      return store({ ...input,
      record: async reference => {
        await setStage('extracting_text');
        const saved = await Run.updateOne({ _id: run._id }, { $push: { artifacts: reference } });
        if (saved.matchedCount === 0) throw Object.assign(new Error('Extraction run missing'), { code: 'RUN_NOT_FOUND' });
      },
    }); } });
    if (paper.uploadMode === 'bulk' && paper.reviewStatus !== 'approved') {
      await setStage('extracting_metadata');
      const metadata = require('./paperMetadataService').metadataFromText(parsed.document.blocks.map(block => block.text).join('\n'), paper);
      await Paper.updateOne(filter, { $set: { ...metadata.updates, 'processing.metadata': metadata, reviewStatus: 'needs_review' } });
      Object.assign(paper, metadata.updates);
    }
    await setStage('extracting_questions');
    const baseline = segment(parsed.document);
    const grouped = await (dependencies.refine || require('./documentStructureAiService').refineDocumentStructure)(parsed.document, baseline, { allowAi: paper.processing?.allowAi === true && paper.documentPermissions?.allowExternalAi === true });
    const { validation } = grouped;
    const warnings = [...new Set([...validation.errors, ...(grouped.warnings || []), ...parsed.pages.flatMap(page => page.warnings)])];
    const selected = { warnings, questions: validation.candidates.map((candidate, index) => ({
      // A compound parser block can contain multiple candidate boundaries. Keep
      // their review drafts distinct even when they share all source block IDs.
      questionKey: `di-${crypto.createHash('sha256').update(JSON.stringify([candidate.questionNumber, index, candidate.sourceBlockIds])).digest('hex').slice(0, 24)}`,
      questionNumber: candidate.questionNumber, questionText: candidate.text, marks: candidate.marks,
      pageStart: Math.min(...candidate.sourcePages), pageEnd: Math.max(...candidate.sourcePages),
      parts: candidate.parts, alternativeTo: candidate.alternativeTo,
      sourceBlockIds: candidate.sourceBlockIds, sourceProvenance: candidate.sourceBlockIds.map(id => parsed.provenance[id]),
      validationIssues: candidate.issues, source: grouped.ai?.accepted ? 'ai' : 'rule', version: VERSION, needsReview: true,
    })) };
    await setStage('cleaning_questions');
    selected.questions = await (dependencies.cleanup || require('./questionCleanupService').cleanupQuestions)(selected.questions, { allowAi: paper.processing?.allowAi === true && paper.documentPermissions?.allowExternalAi === true });
    await setStage('saving');
    const persisted = await stageCandidates(paper, selected, run._id);
    const result = { ...persisted, extractionRunId: String(run._id), parsedPages: parsed.document.pageCount,
      sourceIncomplete: true, detectedQuestions: selected.questions.length, warnings,
      engine: 'docling', writtenQuestions: 0, ai: grouped.ai || { attempted: false }, requiresAdminApproval: true };
    await Run.updateOne({ _id: run._id }, { $set: { status: selected.questions.length ? 'needs_review' : 'failed',
      stage: selected.questions.length ? 'needs_review' : 'failed', completedAt: new Date(), durationMs: Date.now() - started,
      candidateCount: selected.questions.length, parserVersion: parsed.parserVersion, warnings,
      validationSummary: { status: validation.status, unassignedBlockIds: validation.unassignedBlockIds, ai: result.ai } } });
    await Paper.updateOne(filter, { $set: { questionExtractionStatus: persisted.extractionStatus, questionExtractionVersion: VERSION,
      'processing.stage': selected.questions.length ? 'needs_review' : 'failed', 'processing.result': result,
      'processing.pages': parsed.document.pageCount, 'processing.reviewCount': selected.questions.length,
      'processing.finishedAt': new Date(), 'processing.error': null, 'processing.leaseUntil': null } });
    return result;
  } catch (error) {
    const retryable = isTransientError(error);
    const retrying = retryable && job.attemptsMade + 1 < (job.opts?.attempts || 3);
    const code = /^[A-Z_]{3,80}$/.test(error.code || '') ? error.code : 'DOCUMENT_PROCESSING_FAILED';
    console.error('Document job failed', { paperId, runId: String(run?._id || runId), stage: currentStage, code, retryable, retrying });
    if (run) await Run.updateOne({ _id: run._id, status: { $in: ['queued', 'processing'] } }, { $set: { status: 'failed', errorCode: code, completedAt: new Date() } }).catch(() => {});
    await Paper.updateOne(filter, { $set: { questionExtractionStatus: retrying ? 'queued' : 'failed',
      'processing.stage': retrying ? 'queued' : 'failed', 'processing.leaseUntil': null,
      'processing.error': { code, stage: currentStage, message: require('./documentFailureMessages')(code), retryable } } }).catch(() => {});
    throw Object.assign(new Error(code), { code, retryable });
  } finally { clearInterval(heartbeat); }
}
module.exports = { VERSION, processDocumentJob };
