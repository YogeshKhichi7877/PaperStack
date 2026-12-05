const { queuePaperProcessing, getProcessingJob } = require('../services/paperProcessingQueue');
const express = require('express');
const mongoose = require('mongoose');
const Paper = require('../models/Paper');
const {
  enqueueJob,
  getActiveJobByKey,
  getJob,
} = require('../services/backgroundJobService');
const { createRateLimiters } = require('../middleware/aiRateLimiters');

const {
  EXTRACTION_VERSION,
  extractQuestionBatch,
  extractionThreshold,
  listExtractionPapers,
} = require('../services/questionExtractionService');
const {
  getQuestionAiStatus,
} = require('../services/freeAiQuestionService');

module.exports = function createQuestionExtractionRouter({ authenticateAdmin }) {
  if (typeof authenticateAdmin !== 'function') {
    throw new Error('Question extraction router requires authenticateAdmin middleware');
  }

  const router = express.Router();
  const { questionExtractionLimiter, config } = createRateLimiters(process.env);

  router.use(authenticateAdmin);
  router.post('/backlog/restore/:paperId', async (req,res,next) => { try { res.json(await require('../services/extractionWorkspaceService').restoreArchived(req.params.paperId, String(req.admin?._id || req.admin?.username || 'admin'))); } catch(e) { next(e); } });
  router.get('/workspace', async (req, res, next) => { try { res.json({ papers: await require('../services/extractionWorkspaceService').dashboard() }); } catch (e) { next(e); } });
  router.get('/backlog/dry-run', async (req, res, next) => { try { res.json({ papers: await require('../services/extractionWorkspaceService').inventory() }); } catch (e) { next(e); } });
  router.post('/backlog/archive', async (req, res, next) => {
    try {
      if (req.body.confirm !== 'ARCHIVE_REVIEW_BACKLOG' || !Array.isArray(req.body.expectedDrafts) || req.body.expectedDrafts.length > 50000) return res.status(400).json({ error: 'Explicit archive confirmation required.' });
      res.json(await require('../services/extractionWorkspaceService').archiveBacklog(req.body.paperIds, String(req.admin?._id || req.admin?.username || 'admin'), req.body.expectedDrafts));
    } catch (e) { next(e); }
  });


  router.get('/status', async (req, res) => {
    const docling = require('../services/documentQueueService').enabled();
    res.json({
      version: docling ? require('../services/documentProcessingService').VERSION : EXTRACTION_VERSION,
      localRules: true,
      minimumConfidence: extractionThreshold(),
      ai: docling ? require('../services/questionCleanupService').cleanupStatus() : getQuestionAiStatus(),
      batchLimit: 10,
      backgroundJobs: true,
      worker: docling ? await require('../services/documentQueueService').workerStatus() : { ready: true, state: 'in_process', message: 'Compatibility parser runs in the API process.' },
      queueBackend: require('../services/documentQueueService').enabled() ? 'bullmq' : 'process',
      recoveryBackend: 'mongodb-paper',
      selectiveOcr: true,
      stages: docling ? ['queued', 'extracting_text', 'extracting_metadata', 'extracting_questions', 'cleaning_questions', 'saving', 'needs_review', 'completed', 'failed'] : ['queued', 'extracting_text', 'ocr', 'extracting_metadata', 'extracting_questions', 'classifying', 'saving', 'needs_review', 'completed', 'failed'],
      queueConcurrency: docling ? 1 : config.extractionConcurrency,
    });
  });

  router.get('/jobs/:jobId', async (req, res) => {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(req.params.jobId)) return res.status(400).json({ error: 'Invalid job id' });
    let job;
    try { job = getJob(req.params.jobId) || await getProcessingJob(req.params.jobId);
      if (job?.type === 'question-extraction') job = await getProcessingJob(req.params.jobId);
    } catch { return res.status(503).json({ error: 'Processing status is temporarily unavailable.' }); }
    if (!job) return res.status(404).json({ error: 'Extraction job not found or expired' });
    return res.json({ job });
  });

  router.get('/papers', async (req, res) => {
    try {
      const papers = await listExtractionPapers({
        limit: req.query.limit,
        status: String(req.query.status || ''),
      });

      res.json({
        count: papers.length,
        papers,
      });
    } catch (error) {
      console.error('Question extraction paper list failed:', error);
      res.status(500).json({ error: 'Failed to load extraction paper list' });
    }
  });

  async function loadExtractionState(req, res, next) {
    try {
      if (!mongoose.Types.ObjectId.isValid(String(req.params.paperId || ''))) {
        return res.status(400).json({ error: 'Invalid paper id' });
      }

      const paper = await Paper.findById(req.params.paperId)
        .select('_id questionExtractionStatus')
        .lean();
      if (!paper) return res.status(404).json({ success: false, error: 'Paper not found' });
      const dedupeKey = `question-extraction:${String(paper._id)}`;
      req.extractionPaper = paper;
      req.extractionDedupeKey = dedupeKey;
      req.existingExtractionJob = getActiveJobByKey(dedupeKey);
      return next();
    } catch (error) {
      return next(error);
    }
  }

  router.post('/paper/:paperId', loadExtractionState, questionExtractionLimiter, async (req, res) => {
    try {
      if (req.existingExtractionJob) {
        return res.status(202).json({
          success: true,
          queued: true,
          deduplicated: true,
          job: req.existingExtractionJob,
        });
      }

      const job = await queuePaperProcessing(req.params.paperId, { force: Boolean(req.body?.force), allowAi: req.body?.allowAi !== false });
      return res.status(202).json({ success: true, queued: true, job });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) {
        console.error('Question extraction failed:', error);
      }
      return res.status(statusCode).json({
        success: false,
        error: statusCode < 500 || error.code === 'DOCUMENT_QUEUE_UNAVAILABLE' ? error.message : 'Paper processing failed.',
      });
    }
  });

  router.post('/batch', questionExtractionLimiter, async (req, res) => {
    try {
      if (require('../services/documentQueueService').enabled()) {
        const job = await require('../services/documentBatchService').createDocumentBatch({ limit: req.body?.limit || 5,
          allowAi: Boolean(req.body?.allowAi), force: Boolean(req.body?.force), afterId: String(req.body?.afterId || ''),
          actor: String(req.admin?._id || req.admin?.username || 'admin') });
        return res.status(202).json({ success: true, queued: true, deduplicated: Boolean(job.deduplicated), job });
      }
      const job = enqueueJob(
        'question-extraction-batch',
        () => extractQuestionBatch({
          limit: req.body?.limit || 5,
          allowAi: Boolean(req.body?.allowAi),
          force: Boolean(req.body?.force),
          afterId: mongoose.Types.ObjectId.isValid(String(req.body?.afterId || '')) ? String(req.body.afterId) : '',
        }),
        {
          // The coordinator awaits child jobs; it must not consume their worker slot.
          queue: 'question-extraction-batch',
          concurrency: 1,
          dedupeKey: 'question-extraction:batch',
        }
      );
      return res.status(202).json({
        success: true,
        queued: true,
        deduplicated: Boolean(job.deduplicated),
        job,
      });
    } catch (error) {
      console.error('Question batch extraction failed:', error);
      res.status(500).json({
        success: false,
        error: 'Batch processing failed.',
      });
    }
  });

  return router;
};
