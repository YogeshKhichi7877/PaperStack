const crypto = require('node:crypto');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const { requireDocumentPermission } = require('./documentPermissions');
const schema = z.object({ revision: z.number().int().nonnegative(), page: z.number().int().min(1).max(300),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), caption: z.string().trim().min(3).max(300),
  rect: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
}).strict().refine(value => value.rect[2] > value.rect[0] && value.rect[3] > value.rect[1], 'Empty or inverted region');
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
async function saveFigureRegion(id, input, actor, dependencies = {}) {
  const { revision, ...region } = schema.parse(input);
  const candidate = await Candidate.findById(id).lean();
  if (!candidate || candidate.reviewStatus !== 'pending' || candidate.revision !== revision) throw conflict('Draft changed. Reload before saving a figure region.');
  const paper = await Paper.findById(candidate.paperId).select('+documentPermissions').lean();
  if (!paper) throw Object.assign(new Error('Paper not found'), { statusCode: 404 });
  requireDocumentPermission(paper, 'allowOriginalDisplay');
  const download = dependencies.download || require('./questionExtractionService').downloadPaperBuffer;
  const buffer = await download(paper);
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw conflict('Source PDF is unavailable.');
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== region.sourceSha256) throw conflict('Source PDF changed. Reopen the preview before selecting a region.');
  const validateSource = dependencies.validateSource || require('./figureSourceValidation').validateFigureSource;
  await validateSource(buffer, region.page);
  // This records review evidence only. It is not a rendered/student-ready attachment.
  const after = { ...region, coordinateSpace: 'rendered-page-normalized', actor, at: new Date() };
  const figureReview = { status: 'missing', note: 'Source region recorded. The required figure is not yet attached to the student question.', actor, at: after.at };
  const saved = await Candidate.findOneAndUpdate({ _id: id, revision, reviewStatus: 'pending' }, {
    $set: { figureRegion: after, figureReview }, $inc: { revision: 1 },
    $push: { audit: { $each: [
      { actor, action: 'figure_region', at: after.at, before: candidate.figureRegion || null, after },
      { actor, action: 'figure_review', at: after.at, before: candidate.figureReview || null, after: figureReview },
    ] } },
  }, { new: true, runValidators: true });
  if (!saved) throw conflict('Draft changed while saving the region. Reload and try again.');
  return saved;
}
module.exports = { saveFigureRegion };
