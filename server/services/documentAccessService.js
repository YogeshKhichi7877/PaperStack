const VERSION = 'document-intelligence-v1';
// Internal code only. Never pass request query/options into this function.
function auditQuery(query) { query.setOptions?.({ documentPermissionAudit: true }); return query; }
async function permittedPaperIds(now = new Date()) {
  return require('../models/Paper').distinct('_id', {
    'documentPermissions.allowQuestionPublication': true, 'documentPermissions.allowDerivedPractice': true,
    $or: [{ 'documentPermissions.permissionExpiresAt': null }, { 'documentPermissions.permissionExpiresAt': { $gt: now } }],
  });
}
function questionFilter(allowed) {
  return { $or: [{ 'extraction.version': { $ne: VERSION } }, { paperId: { $in: allowed } }] };
}
async function restrictedQuestionIds() {
  const allowed = await permittedPaperIds();
  return auditQuery(require('../models/Question').distinct('_id', { 'extraction.version': VERSION, paperId: { $nin: allowed } }));
}
async function readableMockQuestions(questions) {
  const rows = Array.isArray(questions) ? questions : [];
  const ids = rows.map(row => String(row.sourceQuestionId || '')).filter(id => /^[a-f\d]{24}$/i.test(id));
  if (!ids.length) return rows;
  const blocked = await auditQuery(require('../models/Question').find({ _id: { $in: ids }, 'extraction.version': VERSION,
    paperId: { $nin: await permittedPaperIds() } })).select('_id').lean();
  const hidden = new Set(blocked.map(row => String(row._id)));
  return rows.filter(row => !hidden.has(String(row.sourceQuestionId)));
}
module.exports = { VERSION, auditQuery, permittedPaperIds, questionFilter, restrictedQuestionIds, readableMockQuestions };
