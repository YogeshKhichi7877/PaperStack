// Explicit opt-in only: never loads .env or accepts application connection URLs.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const { Queue, QueueEvents, Worker } = require('bullmq');

function targets(token) {
  if (!/^[a-f0-9]{32}$/.test(token)) throw new Error('INVALID_TEST_NAMESPACE');
  return { database: `paperstack_di_test_${token}`, queue: `paperstack-di-test-${token}`,
    mongo: `mongodb://127.0.0.1:27028/paperstack_di_test_${token}?directConnection=true&replicaSet=rs0`,
    redis: { host: '127.0.0.1', port: 6388 } };
}
async function run(args) {
  if (args.length !== 1 || args[0] !== '--local-only') throw new Error('USE_EXPLICIT_LOCAL_ONLY_FLAG');
  const config = targets(crypto.randomBytes(16).toString('hex'));
  const report = { scope: 'Local Mongo replica-set transactions and Redis/BullMQ delivery with synthetic parser/storage adapters.',
    excluded: ['real PDF/OCR accuracy', 'Cloudinary', 'AI providers', 'hard process crashes', 'service outages', 'production deployment'], checks: [], passed: false };
  let redis, queue, events, worker, stage = 'connect_local_mongo';
  const workers = [];
  try {
    await mongoose.connect(config.mongo, { serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'rs0'); assert.equal(hello.isWritablePrimary, true);
    stage = 'connect_local_redis';
    redis = new Redis({ ...config.redis, lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null, connectTimeout: 3000 });
    redis.on('error', () => {}); await redis.connect(); await redis.ping();
    const Paper = require('../models/Paper'), Candidate = require('../models/QuestionCandidate');
    const Run = require('../models/ExtractionRun'), Batch = require('../models/DocumentBatch'), Question = require('../models/Question');
    const { enqueueDocument } = require('../services/documentQueueService');
    const { processDocumentJob } = require('../services/documentProcessingService');
    const { editCandidate, reviewCandidate, saveManual } = require('../services/questionCandidateService');
    const { splitCandidate } = require('../services/candidateSplitService');
    const { mergeCandidates } = require('../services/candidateMergeService');
    stage = 'initialize_test_indexes';
    await Promise.all([Paper, Candidate, Run, Batch, Question].map(model => model.init()));
    queue = new Queue(config.queue, { connection: redis });
    events = new QueueEvents(config.queue, { connection: { ...config.redis, maxRetriesPerRequest: null, connectTimeout: 3000, retryStrategy: times => times <= 2 ? 100 : null } });
    events.on('error', () => {}); await events.waitUntilReady();
    const text = 'Q1. Explain memory paging.\n\nQ2. Compare segmentation.';
    let parserCalls = 0;
    const dependencies = {
      download: async () => Buffer.from('synthetic adapter; not a PDF'),
      store: async () => [],
      refine: async (document, baseline) => baseline,
      parse: async (buffer, options) => {
        parserCalls++;
        return { document: { documentId: options.documentId, runId: options.runId, pageCount: 1,
          blocks: [{ blockId: 'b1', pageNumber: 1, order: 0, type: 'paragraph', text, bbox: [0, 0, 100, 100], ocrConfidence: null }] },
        pages: [{ warnings: [] }], provenance: { b1: { physicalPage: 1 } }, parserVersion: 'integration-fixture' };
      },
    };
    const startWorker = async () => {
      const next = new Worker(config.queue, job => processDocumentJob(job, dependencies), {
        connection: { ...config.redis, maxRetriesPerRequest: null, connectTimeout: 3000, retryStrategy: times => times <= 2 ? 100 : null }, concurrency: 1,
      });
      next.on('error', () => {}); workers.push(next); await next.waitUntilReady(); return next;
    };
    const makePaper = async () => {
      const id = new mongoose.Types.ObjectId();
      // Seed only this generated test database; no resource synchronization needed.
      await Paper.collection.insertOne({ _id: id, subject: 'Integration fixture', title: 'Integration fixture', reviewStatus: 'approved',
        questionExtractionStatus: 'not_started', questionCount: 0, processing: {}, documentPermissions: {
          allowStorage: true, allowExtraction: true, allowQuestionPublication: true, allowDerivedPractice: true } });
      return id;
    };
    stage = 'queue_delivery';
    const paperId = await makePaper();
    const job = await enqueueDocument(paperId, { allowAi: false }, async () => queue);
    const queued = await queue.getJob(job.id); assert.ok(queued);
    worker = await startWorker(); await queued.waitUntilFinished(events, 30000);
    const original = await Candidate.findOne({ paperId }).lean(); assert.ok(original);
    assert.equal(await Question.countDocuments({ paperId }), 0);
    report.checks.push('Real queue delivery stages unpublished candidates');
    stage = 'idempotent_redelivery';
    const count = await Candidate.countDocuments({ paperId }); const calls = parserCalls;
    await processDocumentJob({ id: job.id, data: { paperId: String(paperId), runId: job.id } }, dependencies);
    assert.equal(await Candidate.countDocuments({ paperId }), count); assert.equal(parserCalls, calls);
    report.checks.push('Redelivery preserves candidates without parsing twice');
    stage = 'graceful_worker_recreation';
    await worker.close();
    const secondPaper = await makePaper(); const second = await enqueueDocument(secondPaper, { allowAi: false }, async () => queue);
    assert.ok(await queue.getJob(second.id)); worker = await startWorker();
    await (await queue.getJob(second.id)).waitUntilFinished(events, 30000);
    report.checks.push('Queued work survives graceful worker close and recreation');
    stage = 'transaction_rollback';
    const session = await mongoose.startSession();
    try {
      await assert.rejects(session.withTransaction(async () => {
        await Candidate.updateOne({ _id: original._id }, { $set: { reviewStatus: 'rejected' } }, { session });
        throw new Error('EXPECTED_ROLLBACK');
      }), /EXPECTED_ROLLBACK/);
    } finally { await session.endSession(); }
    assert.equal((await Candidate.findById(original._id).lean()).reviewStatus, 'pending');
    report.checks.push('Mongo transaction rollback preserves the original draft');
    stage = 'split_merge_transactions';
    const input = { revision: 0, offset: original.payload.questionText.indexOf('Q2'), questionNumbers: ['1', '2'] };
    const split = await splitCandidate(String(original._id), input, 'integration-admin');
    assert.equal(split.map(row => row.payload.questionText).join(''), original.payload.questionText);
    const repeated = await splitCandidate(String(original._id), input, 'integration-admin');
    assert.deepEqual(repeated.map(row => String(row._id)), split.map(row => String(row._id)));
    const merged = await mergeCandidates(String(paperId), { questionNumber: '1', candidates: split.map(row => ({ id: String(row._id), revision: 0 })) }, 'integration-admin');
    assert.equal(merged.reviewStatus, 'pending');
    report.checks.push('Split/merge transactions retain history and retry identity');
    stage = 'concurrent_corrections';
    const question = { questionNumber: '1', questionText: merged.payload.questionText, marks: null, pageStart: null, pageEnd: null };
    const changes = await Promise.allSettled(['A', 'B'].map(suffix => editCandidate(String(merged._id), { revision: 0, question: { ...question, questionText: question.questionText + suffix } }, 'integration-admin')));
    assert.equal(changes.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(changes.find(row => row.status === 'rejected').reason.statusCode, 409);
    report.checks.push('Concurrent stale corrections allow exactly one winner');
    stage = 'publication_and_permission_reads';
    const approved = await reviewCandidate(String(merged._id), 1, 'approve', 'integration-admin');
    const approvedAgain = await reviewCandidate(String(merged._id), 1, 'approve', 'integration-admin');
    assert.equal(String(approved.publishedQuestionId), String(approvedAgain.publishedQuestionId));
    assert.equal(await Question.countDocuments({ paperId }), 1);
    await Paper.updateOne({ _id: paperId }, { $set: { 'documentPermissions.allowDerivedPractice': false } });
    assert.equal(await Question.countDocuments({ paperId }), 0);
    assert.equal(await Question.collection.countDocuments({ paperId }), 1);
    report.checks.push('Approval retry publishes once; revoked permission hides but retains content');
    stage = 'published_question_order';
    await Paper.updateOne({ _id: paperId }, { $set: { 'documentPermissions.allowDerivedPractice': true } });
    const [manual] = await saveManual(paperId, { questions: [{ questionNumber: '3', questionText: 'Describe address translation.', marks: null, pageStart: null, pageEnd: null }] }, 'integration-admin');
    await reviewCandidate(String(manual._id), 0, 'approve', 'integration-admin');
    const { getQuestionOrder, saveQuestionOrder } = require('../services/questionOrderService');
    const order = await getQuestionOrder(paperId);
    const reorder = { revision: order.revision, questions: [...order.questions].reverse().map(({ id, sequence }) => ({ id, sequence })) };
    await saveQuestionOrder(paperId, reorder, 'integration-admin');
    assert.deepEqual((await getQuestionOrder(paperId)).questions.map(row => row.id), reorder.questions.map(row => row.id));
    await assert.rejects(saveQuestionOrder(paperId, reorder, 'integration-admin'), { statusCode: 409 });
    report.checks.push('Question ordering persists atomically and rejects stale revisions');
    stage = 'unique_batch_index';
    const batches = await Promise.allSettled([1, 2].map(() => Batch.create({ activeKey: 'documents', entries: [] })));
    assert.equal(batches.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(batches.find(row => row.status === 'rejected').reason.code, 11000);
    report.checks.push('Real unique index enforces one active batch');
    report.passed = true;
  } catch (error) { report.failedStage = stage; report.error = { name: error.name, code: error.code, message: String(error.message).slice(0, 600) }; }
  finally {
    try {
      for (const running of workers) await running.close();
      await events?.close();
      if (queue) { assert.equal(queue.name, config.queue); await queue.obliterate({ force: true }); await queue.close(); }
      redis?.disconnect();
      if (mongoose.connection.readyState === 1) {
        assert.equal(mongoose.connection.name, config.database);
        assert.match(config.database, /^paperstack_di_test_[a-f0-9]{32}$/);
        await mongoose.connection.dropDatabase();
      }
    } catch { report.passed = false; report.cleanupFailed = true; }
    finally { redis?.disconnect(); await mongoose.disconnect(); }
  }
  console.log(JSON.stringify(report, null, 2)); return report;
}
if (require.main === module) run(process.argv.slice(2)).then(report => { process.exitCode = report.passed ? 0 : 1; }).catch(() => {
  console.error('Use --local-only with the documented isolated services.'); process.exitCode = 1;
});
module.exports = { targets, run };
