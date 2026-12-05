const Question = require('../models/Question');
const Paper = require('../models/Paper');
const { requireDocumentPermission } = require('./documentPermissions');
const { downloadVerifiedFigure } = require('./privateFigureStorageService');
const unavailable = () => Object.assign(new Error('Question diagram is not available.'), { statusCode: 404 });
async function readPublishedFigure(id, sha256) {
  const question = await Question.findById(id).select('+figureAsset').lean();
  if (!question || question.needsReview || question.status === 'rejected' || !question.figureAsset || question.figure?.sha256 !== sha256 || question.figureAsset.sha256 !== sha256) throw unavailable();
  const check = async () => {
    const paper = await Paper.findById(question.paperId).select('+documentPermissions').lean();
    if (!paper || paper.reviewStatus !== 'approved') throw unavailable();
    for (const capability of ['allowStorage', 'allowQuestionPublication', 'allowDerivedPractice']) requireDocumentPermission(paper, capability);
  };
  await check();
  const png = await downloadVerifiedFigure(question.figureAsset, question.paperId);
  await check();
  const current = await Question.findById(id).select('status needsReview figure').lean();
  if (!current || current.needsReview || current.status === 'rejected' || current.figure?.sha256 !== sha256) throw unavailable();
  return png;
}
function publicFigure(question) {
  const figure = question?.figure;
  if (!figure?.sha256) return null;
  return { sha256: figure.sha256, caption: figure.caption || 'Question diagram', width: figure.width, height: figure.height,
    questionId: String(figure.questionId || question.sourceQuestionId || question._id || '') };
}
module.exports = { readPublishedFigure, publicFigure };
