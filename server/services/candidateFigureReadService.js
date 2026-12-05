const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const { requireDocumentPermission } = require('./documentPermissions');
const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
async function readFigureAttachment(id, revisionInput) {
  const revision = z.coerce.number().int().nonnegative().parse(revisionInput);
  const candidate = await Candidate.findById(id).lean();
  if (!candidate) throw fail('Draft not found.', 404);
  if (candidate.revision !== revision) throw fail('Draft changed. Reload before viewing the saved figure.');
  const image = candidate.figureAttachment, region = candidate.figureRegion;
  if (!image) throw fail('No stored figure image.', 404);
  if (!region || image.sourceSha256 !== region.sourceSha256 || image.page !== region.page || JSON.stringify(image.rect) !== JSON.stringify(region.rect)) throw fail('Saved region changed. Regenerate its image before reviewing.');
  const checkPermission = async () => {
    const paper = await Paper.findById(candidate.paperId).select('+documentPermissions').lean();
    requireDocumentPermission(paper, 'allowOriginalDisplay');
    requireDocumentPermission(paper, 'allowStorage');
  };
  await checkPermission();
  const png = await require('./privateFigureStorageService').downloadVerifiedFigure(image, candidate.paperId);
  await checkPermission();
  const current = await Candidate.findById(id).lean();
  if (!current || current.revision !== revision || current.figureAttachment?.sha256 !== image.sha256) throw fail('Draft changed while loading its figure. Reload and retry.');
  return png;
}
module.exports = { readFigureAttachment };
