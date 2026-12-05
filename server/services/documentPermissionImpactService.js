const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const PracticeSession = require('../models/PracticeSession');
const GeneratedMock = require('../models/GeneratedMock');
const AiAnswerCache = require('../models/AiAnswerCache');
const QuestionSolution = require('../models/QuestionSolution');
const QuestionAttempt = require('../models/QuestionAttempt');
const LIMIT = 1000;
const { auditQuery } = require('./documentAccessService');
async function permissionImpact(paperId, now = new Date()) {
  const paper = await Paper.findById(paperId).select('_id +documentPermissions').lean();
  if (!paper) throw Object.assign(new Error('Paper not found'), { statusCode: 404 });
  const permissions = paper.documentPermissions;
  const expired = Boolean(permissions?.permissionExpiresAt && new Date(permissions.permissionExpiresAt) <= now);
  const grantsValid = Boolean(permissions?.allowQuestionPublication && permissions?.allowDerivedPractice && !expired);
  const match = { paperId, 'payload.version': 'document-intelligence-v1', publishedQuestionId: { $ne: null } };
  const totalPublishedCandidates = await Candidate.countDocuments(match);
  const candidates = await Candidate.find(match).select('publishedQuestionId').sort({ _id: 1 }).limit(LIMIT).lean();
  const ids = [...new Map(candidates.filter(candidate => candidate.publishedQuestionId).map(candidate => [String(candidate.publishedQuestionId), candidate.publishedQuestionId])).values()];
  const complete = totalPublishedCandidates <= LIMIT;
  const references = { questions: 0, publiclyEligibleQuestions: 0, practiceSessions: 0, generatedMocks: 0, answerCaches: 0, solutions: 0, attempts: 0 };
  if (ids.length) {
    const counts = await Promise.all([
      auditQuery(Question.countDocuments({ _id: { $in: ids } })),
      Question.countDocuments({ _id: { $in: ids }, status: { $ne: 'rejected' }, needsReview: { $ne: true } }),
      PracticeSession.countDocuments({ questionIds: { $in: ids } }),
      GeneratedMock.countDocuments({ 'questions.sourceQuestionId': { $in: [...ids, ...ids.map(String)] } }),
      auditQuery(AiAnswerCache.countDocuments({ questionId: { $in: ids } })),
      auditQuery(QuestionSolution.countDocuments({ questionId: { $in: ids } })),
      QuestionAttempt.countDocuments({ questionId: { $in: ids } }),
    ]);
    Object.keys(references).forEach((key, index) => { references[key] = counts[index]; });
  }
  return { scope: 'document-intelligence-v1-published-candidates', checkedAt: now.toISOString(),
    permissionState: !permissions ? 'not_recorded' : expired ? 'expired' : grantsValid ? 'granted' : 'withdrawn_or_incomplete',
    grantsValid, totalPublishedCandidates, checkedQuestionIds: ids.length, complete, limit: LIMIT,
    references, actionRequired: !grantsValid && totalPublishedCandidates > 0,
    enforcementImplemented: true,
    limitations: ['Counts follow explicit stored IDs only; they are not an inventory of text copied without source links.',
      'Counts are live reads, not a transactionally consistent snapshot.',
      'Read guards enforce current grants for linked new-engine questions, solutions, durable answers and mock evaluation. No records or progress are deleted.',
      'Already downloaded content, in-flight responses and unlinked copies cannot be recalled by these guards.',
      ...(!complete ? ['Only the first 1000 published candidates were checked; reference counts are partial.'] : [])] };
}
module.exports = { permissionImpact };
