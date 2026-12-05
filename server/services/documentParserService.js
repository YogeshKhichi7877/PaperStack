const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { z } = require('zod');
const { documentSchema } = require('./documentStructureService');

const inspectionSchema = z.object({
  pageCount: z.number().int().min(1).max(300),
  pages: z.array(z.object({
    pageNumber: z.number().int().positive(),
    classification: z.enum(['DIGITAL_TEXT', 'SCANNED_IMAGE', 'MIXED', 'LOW_TEXT', 'EMPTY']),
    nativeCharacters: z.number().int().nonnegative(), imageCount: z.number().int().nonnegative(),
    width: z.number().positive().finite(), height: z.number().positive().finite(),
    needsOcr: z.boolean(), warnings: z.array(z.string().max(100)),
  }).strict()).min(1).max(300),
}).strict().refine(value => value.pages.length === value.pageCount && value.pages.every((page, index) => page.pageNumber === index + 1), 'Invalid page sequence');
const failure = code => Object.assign(new Error(code), { code, retryable: false });
function safeDiagnostics(value) {
  let text = String(value || '').slice(-8192).replace(/\x1b\[[0-9;]*m/g, '');
  for (const [key, secret] of Object.entries(process.env)) {
    if (/KEY|SECRET|TOKEN|PASSWORD|URI|URL/i.test(key) && secret?.length >= 6) text = text.split(secret).join('[redacted]');
  }
  return text.replace(/(?:https?|mongodb(?:\+srv)?|rediss?):\/\/[^\s"']+/gi, '[redacted-url]');
}

// A fixed module and argument array: uploaded names/content never become shell
// commands. The future worker calls this, not an HTTP request handler.
async function runDocument(buffer, { python = process.env.DOCUMENT_PYTHON, timeoutMs = 30000, maxBytes = 30 * 1024 * 1024, maxPages = 100,
  mode = 'preflight', models = process.env.DOCUMENT_MODELS_DIR, documentId, runId, onArtifacts, signal } = {}) {
  if (signal?.aborted) throw failure('DOCUMENT_CANCELLED');
  if (!python || !path.isAbsolute(python)) throw failure('DOCUMENT_PYTHON_NOT_CONFIGURED');
  if (mode === 'parse' && (!models || !path.isAbsolute(models))) throw failure('DOCUMENT_MODELS_NOT_CONFIGURED');
  if (mode === 'parse' && typeof onArtifacts !== 'function') throw failure('ARTIFACT_SINK_REQUIRED');
  if (mode === 'parse') z.object({ documentId: z.string().min(1).max(120), runId: z.string().min(1).max(120) }).parse({ documentId, runId });
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 300 || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > (mode === 'parse' ? 600000 : 120000) || !Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 100 * 1024 * 1024) throw failure('PARSER_LIMITS_INVALID');
  if (!Buffer.isBuffer(buffer) || buffer.length < 5 || buffer.subarray(0, 5).toString() !== '%PDF-') throw failure('INVALID_PDF');
  if (buffer.length > maxBytes) throw failure('PDF_SIZE_LIMIT');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'paperstack-document-'));
  const input = path.join(temporary, 'source.pdf'), output = path.join(temporary, 'inspection.json');
  const artifacts = path.join(temporary, 'artifacts');
  let stderr = '';
  try {
    await fs.writeFile(input, buffer, { mode: 0o600 });
    await new Promise((resolve, reject) => {
      const args = ['-m', 'app.cli', '--input', input, '--output', output, '--max-bytes', String(maxBytes), '--max-pages', String(maxPages), '--mode', mode];
      if (mode === 'parse') args.push('--models', models, '--artifacts', artifacts, '--document-id', documentId, '--run-id', runId);
      const child = spawn(python, args, {
        cwd: path.resolve(__dirname, '../../document-engine'), shell: false, windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', PYTHONFAULTHANDLER: '1' },
      });
      child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-8192); });
      let timedOut = false;
      const abort = () => child.kill('SIGKILL');
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
      child.once('error', error => { clearTimeout(timer); signal?.removeEventListener('abort', abort);
        console.error('Document parser could not start', { documentId, runId, systemCode: error.code }); reject(failure('PARSER_START_FAILED')); });
      child.once('close', (code, exitSignal) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (signal?.aborted) reject(failure('DOCUMENT_CANCELLED'));
        else if (timedOut) { console.error('Document parser timed out', { documentId, runId, timeoutMs, stderr: safeDiagnostics(stderr) }); reject(failure('PARSER_TIMEOUT')); }
        else if (code !== 0) {
          console.error('Document parser process failed', { documentId, runId, exitCode: code, signal: exitSignal,
            windowsStatus: process.platform === 'win32' && code !== null ? `0x${(code >>> 0).toString(16)}` : undefined,
            stderr: safeDiagnostics(stderr) });
          reject(failure('PARSER_PROCESS_FAILED'));
        }
        else resolve();
      });
    });
    if (signal?.aborted) throw failure('DOCUMENT_CANCELLED');
    if ((await fs.stat(output)).size > (mode === 'parse' ? 30 : 1) * 1024 * 1024) throw failure('PARSER_OUTPUT_LIMIT');
    const result = JSON.parse(await fs.readFile(output, 'utf8'));
    if (result.ok && stderr.includes('paperstack_parser_error')) console.warn('Document parser page warnings', { documentId, runId, stderr: safeDiagnostics(stderr) });
    if (!result.ok) {
      console.error('Document parser reported an error', { documentId, runId, stderr: safeDiagnostics(stderr) });
      const allowed = ['INVALID_PDF', 'PDF_CORRUPT', 'PDF_EMPTY', 'PDF_SIZE_LIMIT', 'PDF_PAGE_LIMIT', 'PDF_ENCRYPTED', 'PDF_PAGE_DIMENSIONS',
        'MODEL_RELEASE_MISMATCH', 'MODEL_MANIFEST_INCOMPLETE', 'MODEL_CHECKSUM_MISMATCH', 'OCR_MODEL_CHECKSUM_MISMATCH', 'PARSER_MEMORY_LIMIT', 'PARSER_DEPENDENCY_FAILED'];
      throw failure(allowed.includes(result.code) ? result.code : mode === 'parse' ? 'PARSER_FAILED' : 'PREFLIGHT_FAILED');
    }
    if (mode === 'parse') {
      const parsed = parsedSchema.parse(result.parsed);
      if (parsed.document.documentId !== documentId || parsed.document.runId !== runId) throw failure('PARSER_IDENTITY_MISMATCH');
      if (parsed.pages.length !== parsed.document.pageCount || parsed.pages.some((page, index) => page.pageNumber !== index + 1)) throw failure('PARSER_PAGE_MISMATCH');
      for (const block of parsed.document.blocks) {
        const ref = parsed.provenance[block.blockId];
        if (!ref || ref.physicalPage !== block.pageNumber) throw failure('PARSER_PROVENANCE_MISMATCH');
        if (ref.bbox !== undefined && JSON.stringify(ref.bbox) !== JSON.stringify(block.bbox)) throw failure('PARSER_PROVENANCE_MISMATCH');
      }
      // Raw Docling artifacts must be persisted by the caller before cleanup.
      // The callback is a trusted server adapter, never user-provided code.
      const files = await fs.readdir(artifacts);
      if (files.some(name => !/^(?:normalized|page-\d{3})\.json$/.test(name))) throw failure('PARSER_ARTIFACT_INVALID');
      for (const ref of Object.values(parsed.provenance)) if (!files.includes(ref.artifact)) throw failure('PARSER_ARTIFACT_MISSING');
      const storedArtifacts = await onArtifacts({ directory: artifacts, files, documentId, runId });
      return { ...parsed, storedArtifacts };
    }
    return inspectionSchema.parse(result.inspection);
  } finally {
    // This path is created locally by mkdtemp, never derived from uploaded names.
    const resolved = path.resolve(temporary);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('paperstack-document-')) throw failure('PARSER_CLEANUP_PATH_INVALID');
    await fs.rm(resolved, { recursive: true, force: true });
  }
}
const parsedSchema = z.object({
  parserVersion: z.literal('paperstack-docling-v1'), document: documentSchema,
  provenance: z.record(z.string(), z.object({ artifact: z.string().regex(/^page-\d{3}\.json$/), selfRef: z.string().nullable(),
    physicalPage: z.number().int().positive(), artifactPage: z.literal(1), warnings: z.array(z.string()),
    bbox: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]).nullable().optional(),
    pageWidth: z.number().finite().positive().optional(), pageHeight: z.number().finite().positive().optional(),
    coordinateOrigin: z.literal('TOPLEFT').optional() }).strict()),
  pages: z.array(inspectionSchema.shape.pages.element.extend({ method: z.enum(['native', 'regions', 'full_ocr']),
    ocrStatus: z.enum(['not_requested', 'requested', 'completed', 'incomplete', 'failed']), ocrLanguage: z.string().nullable(),
    artifact: z.string().regex(/^page-\d{3}\.json$/).nullable() }).strict()),
  requiresReview: z.literal(true), publishable: z.literal(false),
}).strict();
const preflightDocument = (buffer, options) => runDocument(buffer, { ...options, mode: 'preflight' });
const parseDocument = (buffer, options) => runDocument(buffer, { timeoutMs: 300000, ...options, mode: 'parse' });
module.exports = { inspectionSchema, parsedSchema, preflightDocument, parseDocument, safeDiagnostics };
