const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { randomUUID } = require('node:crypto');

// One private local worker and at most one job per API process.
let worker = null;
let active = false;
let idleTimer;
const fail = code => Object.assign(new Error(code), { code });
const IDLE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 90000;

function startWorker(python) {
  const child = spawn(python, ['-m', 'app.metadata_ocr', '--worker'], {
    cwd: path.resolve(__dirname, '../../document-engine'),
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: Object.fromEntries([...Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|COMSPEC|PATHEXT|LANG|LC_ALL)$/i.test(key)), ['PYTHONUTF8', '1'], ['PYTHONUNBUFFERED', '1'], ['PYTHONDONTWRITEBYTECODE', '1'], ['HF_HUB_OFFLINE', '1'], ['TRANSFORMERS_OFFLINE', '1'], ['OMP_NUM_THREADS', '1'],
['OPENBLAS_NUM_THREADS', '1'],
['MKL_NUM_THREADS', '1'],
['NUMEXPR_NUM_THREADS', '1']]),
  });
  const state = { child, python, pending: null, stopping: false };
  worker = state;
  child.stderr.resume(); // Never log document contents.
  state.closed = new Promise(resolve => child.once('close', () => {
    if (worker === state) worker = null;
    if (state.pending) state.pending.finish(fail('METADATA_OCR_PROCESS_FAILED'));
    resolve();
  }));
  function stopOnError(code) {
    if (state.pending) state.pending.finish(fail(code));
    void stopWorker(state);
  }
  child.on('error', () => stopOnError('METADATA_OCR_START_FAILED'));
  child.stdin.on('error', () => stopOnError('METADATA_OCR_PROCESS_FAILED'));
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', line => {
    // Native library output may bypass Python's redirect_stdout. Ignore it.
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (state.pending && message && message.id === state.pending.id) state.pending.finish();
  });
  return state;
}

async function stopWorker(state) {
  if (!state.stopping) {
    state.stopping = true;
    state.child.kill('SIGKILL');
  }
  await state.closed;
}

function requestOcr(state, input, output) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      finish(fail('METADATA_OCR_TIMEOUT'));
      void stopWorker(state);
    }, TIMEOUT_MS);
    function finish(error) {
      if (state.pending?.id !== id) return;
      clearTimeout(timer);
      state.pending = null;
      if (error) reject(error); else resolve();
    }
    state.pending = { id, finish };
    state.child.stdin.write(JSON.stringify({ id, input, output }) + '\n', error => {
      if (error) {
        finish(fail('METADATA_OCR_PROCESS_FAILED'));
        void stopWorker(state);
      }
    });
  });
}

async function extractMetadataOcr(buffer) {
  if (process.env.SMART_LOCAL_OCR_ENABLED === 'false') throw fail('METADATA_OCR_DISABLED');
  const python = process.env.DOCUMENT_PYTHON;
  if (!python || !path.isAbsolute(python)) throw fail('METADATA_OCR_NOT_CONFIGURED');
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) || buffer.length > 30 * 1024 * 1024) throw fail('METADATA_OCR_INVALID_PDF');
  if (active) throw fail('METADATA_OCR_BUSY');
  active = true;
  clearTimeout(idleTimer);
  let temporary, state;
  const started = Date.now();
  try {
    temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'paperstack-metadata-'));
    const input = path.join(temporary, 'source.pdf');
    const output = path.join(temporary, 'result.json');
    await fs.writeFile(input, buffer, { mode: 0o600 });
    if (worker && (worker.stopping || worker.python !== python)) await stopWorker(worker);
    const warm = Boolean(worker);
    state = worker || startWorker(python);
    await requestOcr(state, input, output);
    if ((await fs.stat(output)).size > 256 * 1024) throw fail('METADATA_OCR_OUTPUT_LIMIT');
    const result = JSON.parse(await fs.readFile(output, 'utf8'));
    if (result.ok !== true || typeof result.text !== 'string' || result.text.length > 24000 || ![1, 2].includes(result.pagesRead)) throw fail('METADATA_OCR_FAILED');
    if (process.env.SMART_OCR_LOG_TIMINGS === 'true') {
      const timing = result.timings || {};
      console.log('Metadata OCR timing:', { warm, totalMs: Date.now() - started,
        validationMs: Number(timing.validationMs) || 0, modelMs: Number(timing.modelMs) || 0,
        ocrMs: Number(timing.ocrMs) || 0, pagesRead: result.pagesRead });
    }
    return result;
  } catch (error) {
    if (state) await stopWorker(state);
    throw error;
  } finally {
    try { if (temporary) await fs.rm(temporary, { recursive: true, force: true }); }
    finally {
      active = false;
      if (worker) {
        const idleWorker = worker;
        idleTimer = setTimeout(() => { if (!active && worker === idleWorker) void stopWorker(idleWorker); }, IDLE_MS);
        idleTimer.unref();
      }
    }
  }
}
module.exports = { extractMetadataOcr };
