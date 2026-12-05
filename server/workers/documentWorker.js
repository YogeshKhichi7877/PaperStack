const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const mongoose = require('mongoose');
const { Worker, UnrecoverableError } = require('bullmq');
const Paper = require('../models/Paper');
const Run = require('../models/ExtractionRun');
const { connectDatabase } = require('../services/databaseConnection');
const { QUEUE, HEARTBEAT_KEY, createConnection, recoverDocuments, closeQueue } = require('../services/documentQueueService');
const { processDocumentJob } = require('../services/documentProcessingService');

async function main() {
  if (process.env.DOCUMENT_PIPELINE !== 'docling' || !process.env.DOCUMENT_PYTHON || !process.env.DOCUMENT_MODELS_DIR) throw new Error('Document worker configuration is incomplete');
  await connectDatabase(mongoose, process.env.MONGODB_URI, process.env.MONGODB_URI_STANDARD, { serverSelectionTimeoutMS: 10000 });
  const connection = createConnection(true);
  await connection.connect();
  const worker = new Worker(QUEUE, async job => {
    try { return await processDocumentJob(job); }
    catch (error) {
      if (error.retryable) throw error;
      throw new UnrecoverableError(error.code || 'DOCUMENT_PROCESSING_FAILED');
    }
  }, { connection, concurrency: 1, lockDuration: 120000, maxStalledCount: 2 });
  worker.on('error', () => console.error('Document worker connection error.'));
  worker.on('failed', (job, error) => {
    if (!job || (!(error instanceof UnrecoverableError) && job.attemptsMade < (job.opts.attempts || 3))) return;
    Paper.updateOne({ _id: job.data.paperId, 'processing.jobId': String(job.id), questionExtractionStatus: { $in: ['queued', 'processing'] } }, {
      $set: { questionExtractionStatus: 'failed', 'processing.stage': 'failed', 'processing.leaseUntil': null,
        'processing.error': { code: 'DOCUMENT_JOB_FAILED', message: 'Document processing failed; retry from the admin panel.', retryable: false } },
    }).catch(() => console.error('Could not persist document job failure.'));
    Run.updateOne({ _id: job.data.runId, status: { $in: ['queued', 'processing'] } }, { $set: {
      status: 'failed', stage: 'failed', errorCode: 'DOCUMENT_JOB_FAILED', completedAt: new Date(),
    } }).catch(() => console.error('Could not persist extraction run failure.'));
  });
  await worker.waitUntilReady();
  const reportHeartbeat = () => connection.set(HEARTBEAT_KEY, String(Date.now()), 'EX', 45);
  await reportHeartbeat();
  const heartbeat = setInterval(() => reportHeartbeat().catch(() => console.error('Document worker heartbeat failed.')), 10000);
  heartbeat.unref();
  const recovery = setInterval(() => recoverDocuments().catch(() => console.error('Document recovery failed.')), 30000);
  recovery.unref();
  await recoverDocuments();
  console.info('Document worker ready; concurrency=1.');
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true; clearInterval(recovery); clearInterval(heartbeat);
    await worker.close(); await closeQueue(); connection.disconnect(); await mongoose.disconnect();
  };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
if (require.main === module) main().catch(() => { console.error('Document worker failed to start. Check database, Redis and parser configuration.'); process.exit(1); });
module.exports = { main };
