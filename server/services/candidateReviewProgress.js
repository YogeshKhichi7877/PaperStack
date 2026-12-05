const Candidate = require('../models/QuestionCandidate');
const Paper = require('../models/Paper');

// Called in the same transaction as the review decision. Concurrent decisions
// update the same paper, so MongoDB retries rather than losing the final count.
async function updateReviewProgress(paperId, session) {
  const pending = await Candidate.countDocuments({ paperId, reviewStatus: 'pending' }).session(session);
  const update = { 'processing.reviewCount': pending, 'processing.result.reviewCount': pending };
  if (pending === 0) Object.assign(update, {
    questionExtractionStatus: 'complete', 'processing.stage': 'completed',
    'processing.result.reviewComplete': true, 'processing.result.requiresAdminApproval': false,
    'processing.result.extractionStatus': 'complete',
  });
  // Never finish an in-flight extraction or hide its failure. Source warnings
  // remain recorded even when the admin finishes reviewing every draft.
  await Paper.updateOne({ _id: paperId, questionExtractionStatus: 'partial' }, { $set: update }, { session });
}
module.exports = { updateReviewProgress };
