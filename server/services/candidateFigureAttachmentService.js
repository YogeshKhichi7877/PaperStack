const crypto = require('node:crypto');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');
const { requireDocumentPermission } = require('./documentPermissions');
const { cloudinary, folder } = require('../cloudConfig');
const Asset = require('../models/DocumentFigureAsset');
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
async function createFigureAttachment(id, input, actor, dependencies = {}) {
  const startedAt = Date.now();
  const { revision } = z.object({ revision: z.number().int().nonnegative() }).strict().parse(input);
  const candidate = await Candidate.findById(id).lean();
  if (!candidate || candidate.reviewStatus !== 'pending' || candidate.revision !== revision) throw conflict('Draft changed. Reload before generating its figure.');
  const region = candidate.figureRegion;
  if (!region || region.coordinateSpace !== 'rendered-page-normalized' || !/^[a-f0-9]{64}$/.test(region.sourceSha256)) throw conflict('Save a source figure region first.');
  const paper = await Paper.findById(candidate.paperId).select('+documentPermissions').lean();
  for (const permission of ['allowOriginalDisplay', 'allowStorage', 'allowExtraction']) requireDocumentPermission(paper, permission);
  const buffer = await (dependencies.download || require('./questionExtractionService').downloadPaperBuffer)(paper);
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== region.sourceSha256) throw conflict('Source PDF changed. Save a new figure region.');
  const { png, width, height } = await (dependencies.render || require('./figureCropRenderer').renderFigureCrop)(buffer, region);
  // Recheck permission after rendering, before making any storage write.
  const latestPaper = await Paper.findById(candidate.paperId).select('+documentPermissions').lean();
  for (const permission of ['allowOriginalDisplay', 'allowStorage', 'allowExtraction']) requireDocumentPermission(latestPaper, permission);
  const publicId = `${folder}/document-figures/${candidate.paperId}/${crypto.randomUUID()}.png`;
  // Reserve first: uncertain upload/database outcomes remain discoverable.
  await Asset.create({ publicId, paperId: candidate.paperId, candidateId: id, state: 'reserved' });
  const uploaded = await cloudinary.uploader.upload(`data:image/png;base64,${png.toString('base64')}`, {
    public_id: publicId, resource_type: 'raw', type: 'authenticated', overwrite: false, timeout: 60000,
  });
  if (uploaded.public_id === publicId && ['raw', 'image'].includes(uploaded.resource_type) && ['authenticated', 'private', 'upload'].includes(uploaded.type)) {
    await Asset.updateOne({ publicId }, { $set: { resourceType: uploaded.resource_type, deliveryType: uploaded.type } });
  }
  if (uploaded.public_id !== publicId || uploaded.type !== 'authenticated' || uploaded.resource_type !== 'raw') {
    // Delete only the newly allocated ID, never an ID supplied by the provider.
    if (uploaded.public_id === publicId && ['authenticated', 'private', 'upload'].includes(uploaded.type) && ['raw', 'image'].includes(uploaded.resource_type)) {
      await cloudinary.uploader.destroy(publicId, { resource_type: uploaded.resource_type, type: uploaded.type }).catch(() => {});
    }
    throw new Error('Figure privacy verification failed');
  }
  const after = { publicId, resourceType: 'raw', deliveryType: 'authenticated', sha256: crypto.createHash('sha256').update(png).digest('hex'),
    bytes: png.length, width, height, sourceSha256: region.sourceSha256, page: region.page, rect: region.rect,
    caption: region.caption, actor, at: new Date() };
  await Asset.updateOne({ publicId, state: 'reserved' }, { $set: { state: 'uploaded', sha256: after.sha256, bytes: after.bytes } });
  const figureReview = { status: 'missing', note: 'Private figure generated. Inspect and confirm the stored image before publishing.', actor, at: after.at };
  if (Date.now() - startedAt > 300000) throw conflict('Figure generation expired. Reload and retry.');
  // If persistence throws, retain the asset: an ambiguous database acknowledgement
  // must not delete an image that may already be referenced by a committed write.
  const saved = await Candidate.findOneAndUpdate({ _id: id, revision, reviewStatus: 'pending' }, {
    $set: { figureAttachment: after, figureReview }, $inc: { revision: 1 },
    $push: { audit: { $each: [
      { action: 'figure_attachment', actor, at: after.at, before: candidate.figureAttachment || null, after },
      { action: 'figure_review', actor, at: after.at, before: candidate.figureReview || null, after: figureReview },
    ] } },
  }, { new: true, runValidators: true, maxTimeMS: 10000 });
  if (!saved) {
    await cloudinary.uploader.destroy(publicId, { resource_type: 'raw', type: 'authenticated' }).catch(() => {});
    throw conflict('Draft changed during figure generation. Reload and retry.');
  }
  // A lost acknowledgement is recoverable from the reference checks in retention.
  await Asset.updateOne({ publicId }, { $set: { state: 'attached' } }).catch(() => {});
  return saved;
}
module.exports = { createFigureAttachment };
