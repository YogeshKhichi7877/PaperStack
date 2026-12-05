const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { z } = require('zod');
const { parseDocument } = require('../services/documentParserService');
const { segmentDocument } = require('../services/documentSegmentationService');

const question = z.object({ number: z.string().min(1), text: z.string().min(2).max(30000),
  parts: z.array(z.string().min(1)).default([]), marks: z.number().nonnegative().nullable(),
  pages: z.array(z.number().int().positive()).min(1).optional(), alternativeTo: z.string().nullable().optional(),
}).strict();
const manifestSchema = z.object({ version: z.literal(1), kind: z.enum(['synthetic', 'authorized-real']),
  cases: z.array(z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/), pdf: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/), permission: z.string().trim().min(5),
    verifiedBy: z.string().trim().min(2), expected: z.array(question).min(1).max(300),
  }).strict()).min(1).max(50),
}).strict().superRefine((manifest, ctx) => {
  if (new Set(manifest.cases.map(item => item.id)).size !== manifest.cases.length) ctx.addIssue({ code: 'custom', message: 'Duplicate case IDs' });
  for (const item of manifest.cases) if (new Set(item.expected.map(q => q.number)).size !== item.expected.length) ctx.addIssue({ code: 'custom', message: 'Expected question numbers must be unique; include section/alternative labels' });
});
// Ignore layout whitespace only. Do not equate minus/hyphen, x/×, powers, or other mathematical symbols.
const normalized = text => String(text).replace(/\s+/gu, ' ').trim();
function compare(expected, candidates) {
  const details = expected.map(gold => {
    const matches = candidates.filter(row => row.questionNumber === gold.number);
    const found = matches.length === 1 ? matches[0] : null;
    return { number: gold.number, matches: matches.length,
      fullTextMatch: found ? normalized(found.text) === normalized(gold.text) : false,
      missingParts: gold.parts.filter(part => !found || !normalized(found.text).includes(normalized(part))),
      marksMatch: gold.marks === null ? null : Boolean(found && found.marks === gold.marks),
      pagesMatch: gold.pages ? Boolean(found && JSON.stringify([...new Set(found.sourcePages)].sort((a, b) => a - b)) === JSON.stringify([...new Set(gold.pages)].sort((a, b) => a - b))) : null,
      alternativeMatch: gold.alternativeTo === undefined ? null : Boolean(found && (found.alternativeTo || null) === gold.alternativeTo),
    };
  });
  const unexpected = candidates.filter(row => !expected.some(gold => gold.number === row.questionNumber)).map(row => row.questionNumber);
  return { expectedQuestions: expected.length, detectedQuestions: candidates.length,
    missingQuestions: details.filter(row => row.matches === 0).length,
    ambiguousMatches: details.filter(row => row.matches > 1).length,
    fullTextMatches: details.filter(row => row.fullTextMatch).length, unexpectedQuestions: unexpected,
    passed: unexpected.length === 0 && details.every(row => row.fullTextMatch && !row.missingParts.length && row.marksMatch !== false && row.pagesMatch !== false && row.alternativeMatch !== false), details };
}
async function containedPdf(root, filename) {
  if (path.isAbsolute(filename)) throw new Error('PDF_PATH_OUTSIDE_DATASET');
  const resolved = await fs.realpath(path.resolve(root, filename));
  const relative = path.relative(root, resolved);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('PDF_PATH_OUTSIDE_DATASET');
  if ((await fs.stat(resolved)).size > 30 * 1024 * 1024) throw new Error('PDF_SIZE_LIMIT');
  return resolved;
}
async function runBenchmark(manifestPath, outputPath, options = {}) {
  const absoluteManifest = await fs.realpath(manifestPath), root = path.dirname(absoluteManifest);
  const manifest = manifestSchema.parse(JSON.parse(await fs.readFile(absoluteManifest, 'utf8')));
  // Validate every PDF/hash before starting any expensive parser work.
  const files = [];
  for (const item of manifest.cases) {
    const file = await containedPdf(root, item.pdf);
    const buffer = await fs.readFile(file);
    if (crypto.createHash('sha256').update(buffer).digest('hex') !== item.sha256) throw new Error('PDF_HASH_MISMATCH');
    files.push(buffer);
  }
  const output = path.resolve(outputPath);
  await fs.mkdir(output, { recursive: false }); // Never replace an earlier benchmark or its evidence.
  await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  const results = [];
  for (const [index, item] of manifest.cases.entries()) {
    const start = performance.now(), directory = path.join(output, item.id);
    await fs.mkdir(directory);
    try {
      const parsed = await (options.parse || parseDocument)(files[index], { python: options.python, models: options.models,
        documentId: `benchmark-${item.id}`, runId: `benchmark-${item.id}`, timeoutMs: 300000,
        onArtifacts: async ({ directory: source, files: artifacts }) => {
          const refs = [];
          for (const name of artifacts) {
            if (!/^(normalized|page-\d{3})\.json$/.test(name)) throw new Error('INVALID_ARTIFACT_NAME');
            const bytes = await fs.readFile(path.join(source, name));
            await fs.writeFile(path.join(directory, name), bytes, { flag: 'wx' });
            refs.push({ name, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
          }
          return refs;
        } });
      const grouped = segmentDocument(parsed.document);
      const measurements = compare(item.expected, grouped.validation.candidates);
      await fs.writeFile(path.join(directory, 'candidates.json'), JSON.stringify(grouped.validation, null, 2), { flag: 'wx' });
      results.push({ id: item.id, sha256: item.sha256, parserVersion: parsed.parserVersion,
        durationMs: performance.now() - start, ...measurements,
        passed: measurements.passed && grouped.validation.errors.length === 0,
        unassignedBlockIds: grouped.validation.unassignedBlockIds,
        reviewIssues: grouped.validation.errors, artifacts: parsed.storedArtifacts || [] });
    } catch (error) {
      results.push({ id: item.id, sha256: item.sha256, passed: false, durationMs: performance.now() - start,
        error: /^[A-Z][A-Z0-9_]{2,80}$/.test(error.code || '') ? error.code : 'BENCHMARK_CASE_FAILED' });
    }
  }
  const report = { pipeline: 'document-intelligence-v1', datasetKind: manifest.kind, createdAt: new Date().toISOString(),
    scope: 'Offline PDF parsing, OCR and rule segmentation only. Excludes AI refinement, Redis, MongoDB, Cloudinary and publication.',
    normalization: 'Whitespace only; mathematical symbols are compared literally.',
    realPaperAccuracy: null, passed: results.every(row => row.passed), cases: results };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  return report;
}
async function main(args) {
  if (args.length !== 4 || args[0] !== '--manifest' || args[2] !== '--output') throw new Error('USAGE: --manifest <checked-manifest.json> --output <new-directory>');
  const report = await runBenchmark(args[1], args[3], { python: process.env.DOCUMENT_PYTHON, models: process.env.DOCUMENT_MODELS_DIR });
  console.log(JSON.stringify({ passed: report.passed, cases: report.cases.length, datasetKind: report.datasetKind }));
  return report.passed ? 0 : 1;
}
if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(error.name === 'ZodError' ? 'INVALID_BENCHMARK_MANIFEST' : /^[A-Z_]+$/.test(error.message) || error.message.startsWith('USAGE:') ? error.message : 'BENCHMARK_SETUP_FAILED'); process.exitCode = 1;
});
module.exports = { compare, manifestSchema, runBenchmark };
