const crypto = require('node:crypto');
const { z } = require('zod');
const Candidate = require('../models/QuestionCandidate');
const fingerprint = candidate => crypto.createHash('sha256').update(JSON.stringify({
  image: candidate.figureAttachment?.sha256, imageId: candidate.figureAttachment?.publicId,
  imageCaption: candidate.figureAttachment?.caption, source: candidate.figureRegion?.sourceSha256,
  page: candidate.figureRegion?.page, rect: candidate.figureRegion?.rect,
  caption: candidate.figureRegion?.caption, payload: candidate.payload,
})).digest('hex');
function hasCurrentFigureApproval(candidate) {
  return Boolean(candidate.figureAttachment && candidate.figureApproval?.fingerprint === fingerprint(candidate));
}
async function approveStoredFigure(id, input, actor) {
  const { revision, note } = z.object({ revision: z.number().int().nonnegative(),
    confirmedComplete: z.literal(true), note: z.string().trim().min(5).max(1000) }).strict().parse(input);
  const current = await Candidate.findById(id).lean();
  const conflict = () => Object.assign(new Error('Draft changed. Reload and inspect the stored image again.'), { statusCode: 409 });
  if (!current || current.reviewStatus !== 'pending' || current.revision !== revision) throw conflict();
  // Re-download and verify the persisted PNG, current permissions and revision.
  // Browser visibility alone is not evidence that stored bytes are intact.
  await require('./candidateFigureReadService').readFigureAttachment(id, revision);
  const approval = { fingerprint: fingerprint(current), imageSha256: current.figureAttachment.sha256,
    note, actor, at: new Date() };
  const result = await Candidate.findOneAndUpdate({ _id: id, revision, reviewStatus: 'pending' }, {
    $set: { figureApproval: approval, figureReview: { status: 'resolved', note, actor, at: approval.at } }, $inc: { revision: 1 },
    $push: { audit: { action: 'figure_image_approval', actor, at: approval.at, before: current.figureApproval || null, after: approval } },
  }, { new: true, runValidators: true });
  if (!result) throw conflict();
  return result;
}
module.exports = { approveStoredFigure, hasCurrentFigureApproval };
