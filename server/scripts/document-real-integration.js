// Actual PDF + Cloudinary + loopback Mongo/Redis + real worker + production routes.
// No application Mongo/Redis URL is accepted. Only isolated resources are used.
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
async function main() {
  const { values } = require('node:util').parseArgs({ options: { 'local-only': { type: 'boolean' }, pdf: { type: 'string' }, build: { type: 'string' } } });
  if (!values['local-only'] || !values.pdf) throw new Error('Use --local-only --pdf <authorized PDF>');
  const root = path.resolve(__dirname, '../..'), token = crypto.randomBytes(16).toString('hex');
  const dir = path.join(root, '.cache', `real-integration-${token}`); await fs.mkdir(dir);
  const config = require('dotenv').config({ path: path.join(root, 'server/.env'), quiet: true }).parsed || {};
  const database = `paperstack_di_test_${token}`;
  Object.assign(process.env, { MONGODB_URI: `mongodb://127.0.0.1:27028/${database}?directConnection=true&replicaSet=rs0`,
    MONGODB_URI_STANDARD: '', REDIS_URL: 'redis://127.0.0.1:6388/0', DOCUMENT_PIPELINE: 'docling',
    DOCUMENT_PYTHON: config.DOCUMENT_PYTHON, DOCUMENT_MODELS_DIR: config.DOCUMENT_MODELS_DIR,
    DOCUMENT_STRUCTURE_AI_ENABLED: 'false', QUESTION_EXTRACTION_AI_ENABLED: 'false', AI_ENABLED: 'false',
    CLOUDINARY_FOLDER: `paperstack-di-test-${token}` });
  const mongoose = require('mongoose');
  let server, worker, browser;
  const report = { database, storageFolder: process.env.CLOUDINARY_FOLDER, checks: [], passed: false, aiEnabled: false };
  let stage = 'connect_isolated_database';
  const workerLog = require('node:fs').createWriteStream(path.join(dir, 'worker.log'));
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    const Paper = require('../models/Paper'), Candidate = require('../models/QuestionCandidate'), Question = require('../models/Question');
    await Promise.all([Paper, Candidate, Question, require('../models/ExtractionRun'), require('../models/DocumentFigureAsset')].map(model => model.init()));
    const express = require('express'), jwt = require('jsonwebtoken');
    const secret = crypto.randomBytes(32).toString('hex');
    const { authenticateAdmin } = require('../middleware/auth').createAuthMiddleware(secret);
    const auth = `Bearer ${jwt.sign({ role: 'admin', tokenType: 'admin', username: 'isolated-integration-reviewer' }, secret, { expiresIn: '1h' })}`;
    const { cloudinary, folder } = require('../cloudConfig');
    const upload = file => new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({ resource_type: 'raw', type: 'authenticated',
        public_id: `${folder}/source-${crypto.randomUUID()}.pdf`, overwrite: false }, (error, stored) => {
        if (error) return reject(error);
        resolve({ ...stored, secure_url: cloudinary.url(stored.public_id, { resource_type: 'raw', type: 'authenticated', secure: true, sign_url: true }) });
      }); stream.end(file.buffer);
    });
    const app = express(); app.use(express.json());
    app.use('/api/admin/upload/bulk', require('../routes/bulkPaperImportRoutes')({ authenticateAdmin, upload,
      destroy: async id => { assert.ok(id.startsWith(`${folder}/`)); return cloudinary.uploader.destroy(id, { resource_type: 'raw', type: 'authenticated' }); }, jwtSecret: secret }));
    app.use('/api/admin/question-extraction', require('../routes/questionExtractionRoutes')({ authenticateAdmin }));
    app.use('/api/admin/question-candidates', require('../routes/questionCandidateRoutes')({ authenticateAdmin }));
    app.use('/api/questions', require('../routes/questionRoutes'));
    if (values.build) {
      const build = path.resolve(values.build); await fs.access(path.join(build, 'index.html'));
      // Test builds live under .cache; Express otherwise refuses the trusted
      // absolute index path because an ancestor is a dot-directory.
      app.use(express.static(build, { dotfiles: 'allow' }));
      app.use((req, res) => res.sendFile(path.join(build, 'index.html'), { dotfiles: 'allow' }));
    }
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function api(route, method = 'GET', body) {
      const response = await fetch(origin + route, { method, headers: { Authorization: auth, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
        body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
      const data = await response.json(); if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${data.error || data.message}`); return data;
    }
    stage = 'real_pdf_upload';
    const pdf = await fs.readFile(path.resolve(values.pdf)), form = new FormData();
    assert.equal(crypto.createHash('sha256').update(pdf).digest('hex'), '26fa810f6e4c624435ef1ec18c1a8409e868a3264a718d71bc262ff43a11d570', 'This reviewed transcription is only valid for the inspected Computer Graphics PDF');
    form.append('papers', new Blob([pdf], { type: 'application/pdf' }), 'computer-graphics-test.pdf');
    const imported = await api('/api/admin/upload/bulk', 'POST', form);
    const paperId = String(imported.results?.[0]?.paperId || ''); assert.match(paperId, /^[a-f0-9]{24}$/);
    report.paperId = paperId; report.checks.push('Real authenticated Cloudinary PDF upload through the bulk HTTP route');
    stage = 'permissions_and_metadata';
    let paper = await Paper.findById(paperId).lean(); assert.equal(paper.questionExtractionStatus, 'failed');
    assert.equal(paper.processing.error.code, 'DOCUMENT_PERMISSION_REQUIRED');
    await api(`/api/admin/question-candidates/paper/${paperId}/permissions`, 'PUT', {
      allowStorage: true, allowExtraction: true, allowOriginalDisplay: true, allowQuestionPublication: true, allowDerivedPractice: true,
      permissionSource: 'Owner-authorized isolated debugging copy; never published to production', permissionExpiresAt: new Date(Date.now() + 86400000).toISOString() });
    await api(`/api/admin/upload/bulk/papers/${paperId}/metadata`, 'PATCH', { subject: 'Computer Graphics', subjectCode: 'CS502', branch: 'CSE', semester: 5, year: 2026, examType: 'End-Sem' });
    report.checks.push('Permission denial is visible and recoverable; admin permissions and metadata recorded through HTTP');
    stage = 'queue_without_worker';
    const queued = await api(`/api/admin/question-extraction/paper/${paperId}`, 'POST', { allowAi: false });
    assert.equal(queued.job.status, 'queued');
    worker = spawn(process.execPath, [path.join(root, 'server/workers/documentWorker.js')], { cwd: root, env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    worker.stdout.pipe(workerLog, { end: false }); worker.stderr.pipe(workerLog, { end: false });
    stage = 'worker_docling_ocr_validation';
    const deadline = Date.now() + 600000;
    while (Date.now() < deadline) {
      paper = await Paper.findById(paperId).lean();
      if (paper.questionExtractionStatus === 'failed') throw new Error(paper.processing.error?.code || 'Worker failed');
      if (paper.questionExtractionStatus === 'partial') break;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    assert.equal(paper.questionExtractionStatus, 'partial'); assert.equal(paper.processing.result.ai.attempted, false);
    assert.equal(await Question.countDocuments({ paperId }), 0);
    let { candidates } = await api(`/api/admin/question-candidates/paper/${paperId}`);
    assert.ok(candidates.some(c => c.payload.pageStart === 1), 'First-page table questions must survive normalization');
    report.candidateCount = candidates.length;
    report.candidateBoundaries = candidates.map(c => ({ number: c.payload.questionNumber, firstPage: c.payload.pageStart, lastPage: c.payload.pageEnd }));
    assert.ok(candidates.some(c => c.payload.pageStart === 1 && c.payload.pageEnd === 2), 'Cross-page table question must retain its continuation');
    report.checks.push('Queued job recovered by real worker; actual OCR/segmentation/validation/private artifacts; zero unreviewed publications; Gemini disabled');
    stage = 'admin_review';
    let chosen = candidates.find(c => /(?:^|:)3$/.test(c.payload.questionNumber)); assert.ok(chosen, 'Q3 draft exists');
    const question = { questionNumber: '3', questionText: 'A cubic Bézier curve is defined by the four control points: P₀(1, 2), P₁(3, 6), P₂(6, 5), P₃(8, 1). Derive the explicit parametric equations x(t) and y(t) for 0 ≤ t ≤ 1. Compute the exact coordinates of the point on the curve at t = 0.25 and t = 0.5. Verify the convex hull property for the point at t = 0.5 by showing the individual Bernstein blending weights.', marks: 5, pageStart: 2, pageEnd: 2 };
    // This transcription and rectangle were visually checked against the actual
    // supplied Computer Graphics source; this runner is intentionally specific.
    chosen = (await api(`/api/admin/question-candidates/${chosen._id}`, 'PATCH', { revision: chosen.revision, question })).candidate;
    stage = 'figure_generation_and_confirmation';
    chosen = (await api(`/api/admin/question-candidates/${chosen._id}/figure-region`, 'POST', { revision: chosen.revision,
      sourceSha256: crypto.createHash('sha256').update(pdf).digest('hex'), page: 2, rect: [0.045, 0.295, 0.97, 0.365], caption: 'Original scanned Question 3, checked against the source PDF' })).candidate;
    chosen = (await api(`/api/admin/question-candidates/${chosen._id}/figure-attachment`, 'POST', { revision: chosen.revision })).candidate;
    const imageResponse = await fetch(`${origin}/api/admin/question-candidates/${chosen._id}/figure-attachment?revision=${chosen.revision}`, { headers: { Authorization: auth } });
    assert.equal(imageResponse.status, 200); const png = Buffer.from(await imageResponse.arrayBuffer()); await fs.writeFile(path.join(dir, 'reviewed-question.png'), png);
    chosen = (await api(`/api/admin/question-candidates/${chosen._id}/figure-image-approval`, 'POST', { revision: chosen.revision, confirmedComplete: true, note: 'Q3 wording and complete source region visually checked during this isolated test.' })).candidate;
    stage = 'publication';
    chosen = (await api(`/api/admin/question-candidates/${chosen._id}/review`, 'POST', { revision: chosen.revision, action: 'approve' })).candidate;
    for (const candidate of candidates.filter(c => c._id !== chosen._id)) await api(`/api/admin/question-candidates/${candidate._id}/review`, 'POST', { revision: candidate.revision, action: 'reject' });
    const publishedId = String(chosen.publishedQuestionId); report.questionId = publishedId;
    const detail = await api(`/api/questions/${publishedId}`); assert.equal(detail.question.questionText, question.questionText); assert.ok(detail.question.figure);
    const image = await fetch(`${origin}/api/questions/${publishedId}/figure?version=${detail.question.figure.sha256}`);
    assert.equal(image.status, 200); assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    assert.equal((await Paper.findById(paperId).lean()).questionExtractionStatus, 'complete');
    report.checks.push('Actual admin correction, source hash check, server PNG rendering, private Cloudinary upload/read, confirmation, transactional publication and public question/image endpoints');
    if (values.build) {
      stage = 'student_browser';
      const { chromium } = require(path.join(root, '.cache/browser-qa/node_modules/playwright-core'));
      browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, headless: true });
      for (const width of [1440, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        await page.route('**/api/**', async route => { const url = new URL(route.request().url()); const response = await route.fetch({ url: origin + url.pathname + url.search }); await route.fulfill({ response }); });
        await page.goto(`${origin}/questions/${publishedId}`); await page.locator('.question-figure img').scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.querySelector('.question-figure img')?.naturalWidth > 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: path.join(dir, `student-${width}.png`) }); await page.close();
      }
      report.checks.push('Student React page displays actual stored question and verified image at desktop/mobile widths');
    }
    report.passed = true;
  } catch (error) { report.failedStage = stage; report.error = String(error.message).replace(/(?:https?|mongodb(?:\+srv)?|rediss?):\/\/[^\s]+/gi, '[redacted-url]'); }
  finally {
    await browser?.close(); if (worker) worker.kill(); workerLog.end();
    if (server) await new Promise(resolve => server.close(resolve));
    await require('../services/documentQueueService').closeQueue(); await mongoose.disconnect();
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, reportDirectory: dir }, null, 2));
  }
  process.exitCode = report.passed ? 0 : 1;
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
