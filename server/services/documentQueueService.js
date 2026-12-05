const { Queue } = require('bullmq');
const Redis = require('ioredis');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const Contribution = require('../models/Contribution');
const { redisConnectionUrl } = require('./aiCacheService');
const { requireDocumentPermission } = require('./documentPermissions');
const { VERSION } = require('./documentProcessingService');
const QUEUE = 'paperstack-documents-v1';
const HEARTBEAT_KEY = `${QUEUE}:worker-heartbeat`;
async function workerStatus(provider = getQueue) {
  try {
    const target = await provider();
    const client = await target.client;
    const heartbeat = Number(await client.get(HEARTBEAT_KEY));
    const ready = heartbeat > 0 && Date.now() - heartbeat < 45000 && heartbeat <= Date.now() + 5000;
    return { ready, state: ready ? 'ready' : 'worker_offline', message: ready
      ? 'Document worker is connected. Queued papers are processed automatically.'
      : 'No active document worker. Start the document worker with the same Redis and MongoDB settings as this API. Saved jobs will resume automatically.' };
  } catch {
    return { ready: false, state: 'queue_unavailable', message: 'Cannot connect to the document queue. Check the API Redis connection. Saved PDFs are retained.' };
  }
}
const enabled = () => process.env.DOCUMENT_PIPELINE === 'docling';
const unavailable = () => Object.assign(new Error('Document queue unavailable. The saved PDF is retained.'), { statusCode: 503, code: 'DOCUMENT_QUEUE_UNAVAILABLE' });
function createConnection(worker = false) {
  const url = redisConnectionUrl(process.env.REDIS_URL);
  if (!url) throw unavailable();
  const connection = new Redis(url, { lazyConnect: true, connectTimeout: 5000,
    maxRetriesPerRequest: worker ? null : 1, enableOfflineQueue: worker,
    retryStrategy: worker ? times => Math.min(times * 500, 5000) : () => null });
  connection.on('error', () => {});
  return connection;
}
let queue, connection, pending;
async function getQueue() {
  if (queue && connection.status === 'ready') return queue;
  if (pending) return pending;
  pending = (async () => {
    if (queue) await queue.close().catch(() => {});
    connection?.disconnect();
    connection = createConnection();
    try {
      await connection.connect();
      queue = new Queue(QUEUE, { connection, defaultJobOptions: { attempts: 3,
        backoff: { type: 'exponential', delay: 10000 }, removeOnComplete: { age: 7 * 86400 }, removeOnFail: { age: 30 * 86400 } } });
      await queue.waitUntilReady();
      return queue;
    } catch { connection.disconnect(); throw unavailable(); }
  })();
  try { return await pending; } finally { pending = null; }
}
async function enqueueDocument(paperId, { force = false, allowAi = true, documentBatchId } = {}, queueProvider = getQueue) {
  const paper = await Paper.findById(paperId).select('+documentPermissions').lean();
  if (!paper) throw Object.assign(new Error('Paper not found'), { statusCode: 404 });
  if (documentBatchId && paper.processing?.documentBatchId === documentBatchId && ['complete', 'partial', 'failed'].includes(paper.questionExtractionStatus)) {
    return require('./paperProcessingQueue').persistedJob(paper);
  }
  requireDocumentPermission(paper, 'allowInternalExtraction');
  if (paper.uploadMode === 'contribution' && paper.contributionId && !await Contribution.exists({ _id: paper.contributionId, status: 'approved', approvedPaperId: paper._id })) {
    throw Object.assign(new Error('Contribution approval is pending.'), { statusCode: 409 });
  }
  const current = paper.processing || {};
  if (!force && paper.questionExtractionVersion === VERSION && ['partial', 'complete'].includes(paper.questionExtractionStatus)) {
    return require('./paperProcessingQueue').persistedJob(paper);
  }
  let run;
  if (['queued', 'processing'].includes(paper.questionExtractionStatus) && paper.questionExtractionVersion === VERSION) {
    run = await Run.findById(current.jobId).lean();
    if (!run) throw Object.assign(new Error('Document run missing; review processing state.'), { statusCode: 409 });
  } else {
    if (paper.questionExtractionStatus === 'processing') throw Object.assign(new Error('Wait for the current extraction to finish.'), { statusCode: 409 });
    run = await Run.create({ paperId: paper._id, pipelineVersion: VERSION, status: 'queued', stage: 'queued' });
    const update = { questionExtractionStatus: 'queued', questionExtractionVersion: VERSION,
      processing: { jobId: String(run._id), stage: 'queued', attempts: 0, force, allowAi, ...(documentBatchId ? { documentBatchId } : {}) } };
    const claimed = await Paper.findOneAndUpdate({ _id: paper._id, questionExtractionStatus: paper.questionExtractionStatus,
      'processing.jobId': current.jobId || { $exists: false } }, { $set: update }, { new: true }).lean();
    if (!claimed) {
      await Run.updateOne({ _id: run._id }, { $set: { status: 'failed', errorCode: 'SUPERSEDED_BEFORE_QUEUE' } });
      throw Object.assign(new Error('Processing state changed; reload and retry.'), { statusCode: 409 });
    }
    Object.assign(paper, claimed);
  }
  try {
    const target = await queueProvider();
    const existing = await target.getJob(String(run._id));
    const state = existing && await existing.getState();
    if (state === 'failed' || state === 'completed') {
      // A terminal queue job must not silently strand a non-terminal Mongo record.
      // A new admin retry creates a fresh run; never reset retry counters here.
      await Paper.updateOne({ _id: paper._id, 'processing.jobId': String(run._id), questionExtractionStatus: { $in: ['queued', 'processing'] } }, { $set: {
        questionExtractionStatus: 'failed', 'processing.stage': 'failed', 'processing.leaseUntil': null,
        'processing.error': { code: 'DOCUMENT_QUEUE_STATE_MISMATCH', message: 'Queue job finished without a recorded result. Retry from the admin panel.', retryable: false },
      } });
      await Run.updateOne({ _id: run._id, status: { $in: ['queued', 'processing'] } }, { $set: { status: 'failed', errorCode: 'DOCUMENT_QUEUE_STATE_MISMATCH', completedAt: new Date() } });
      return { id: String(run._id), status: 'failed' };
    }
    await target.add('extract-document', { paperId: String(paper._id), runId: String(run._id) }, { jobId: String(run._id) });
  } catch {
    await Paper.updateOne({ _id: paper._id, 'processing.jobId': String(run._id), questionExtractionStatus: { $in: ['queued', 'processing'] } }, { $set: {
      'processing.error': { code: 'DOCUMENT_QUEUE_UNAVAILABLE', message: 'Waiting for the document queue.', retryable: true },
    } });
    throw unavailable();
  }
  return require('./paperProcessingQueue').persistedJob(paper);
}
let recovering = false;
async function recoverDocuments() {
  if (recovering) return;
  recovering = true;
  try {
    const papers = await Paper.find({ $or: [
      { questionExtractionStatus: 'queued' }, { questionExtractionStatus: 'processing', 'processing.leaseUntil': { $lt: new Date() } },
    ], $and: [{ $or: [{ questionExtractionVersion: VERSION }, { questionExtractionVersion: { $exists: false } }, { questionExtractionVersion: '' }] }] }).limit(20).lean();
    for (const paper of papers) {
      try { await enqueueDocument(paper._id); }
      catch (error) {
        if ([400, 403, 409].includes(error.statusCode)) await Paper.updateOne({ _id: paper._id,
          questionExtractionStatus: paper.questionExtractionStatus, 'processing.jobId': paper.processing?.jobId }, { $set: {
          questionExtractionStatus: 'failed', 'processing.stage': 'failed', 'processing.leaseUntil': null,
          'processing.error': { code: error.code || 'DOCUMENT_ACTION_REQUIRED', stage: 'queued',
            message: error.statusCode === 403 ? 'Record storage and extraction permissions, then retry extraction.' : error.message, retryable: false },
        } });
        // Connection outages retain queued work for the next bounded pass.
      }
    }
    await require('./documentBatchService').recoverDocumentBatches();
  } finally { recovering = false; }
}
async function closeQueue() { await queue?.close(); connection?.disconnect(); queue = null; }
module.exports = { QUEUE, HEARTBEAT_KEY, workerStatus, enabled, createConnection, enqueueDocument, recoverDocuments, closeQueue };
