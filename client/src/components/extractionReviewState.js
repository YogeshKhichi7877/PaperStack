import { figureNeedsReview } from './CandidateFigureReview';

export const inProgress = paper => ['queued', 'processing'].includes(paper.questionExtractionStatus);
export const sourceOrder = (a, b) => (a.payload.pageStart || Infinity) - (b.payload.pageStart || Infinity) ||
  String(a.payload.questionNumber).localeCompare(String(b.payload.questionNumber), undefined, { numeric: true }) ||
  String(a.createdAt || '').localeCompare(String(b.createdAt || ''));

export function publicationBlock(candidate, permissions, paper) {
  if (candidate.reviewStatus !== 'pending') return 'Already reviewed';
  if (inProgress(paper)) return 'Extraction is still running';
  if (!permissions?.allowQuestionPublication || !permissions?.allowDerivedPractice) return 'Publication permission is required';
  if (permissions.permissionExpiresAt && Date.parse(permissions.permissionExpiresAt) <= Date.now()) return 'Document permission has expired';
  if (figureNeedsReview(candidate)) return 'Diagram needs review';
  return '';
}

// Apply only server-returned candidates. Never infer a successful publication from a click.
export function updatePaperCounts(paper, candidates) {
  const accepted = new Map((paper.acceptedQuestions || []).map(q => [String(q._id), q]));
  candidates.forEach(c => {
    if (c.reviewStatus === 'approved' && c.publishedQuestionId) {
      accepted.set(String(c.publishedQuestionId), { ...c.payload, _id: c.publishedQuestionId, paperId: paper._id });
    }
  });
  return { ...paper, pendingCount: candidates.filter(c => c.reviewStatus === 'pending').length, acceptedQuestions: [...accepted.values()] };
}
