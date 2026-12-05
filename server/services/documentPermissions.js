const { z } = require('zod');
const permissionsSchema = z.object({
  allowStorage: z.boolean(), allowExtraction: z.boolean(), allowOriginalDisplay: z.boolean(),
  allowInternalExtraction: z.boolean().optional(), allowExternalAi: z.boolean().optional(),
  allowQuestionPublication: z.boolean(), allowDerivedPractice: z.boolean(),
  permissionSource: z.string().trim().min(3).max(500), permissionExpiresAt: z.string().datetime().nullable(),
}).strict();
function internalExtractionAllowed(paper) {
  const p = paper?.documentPermissions || {};
  if (p.permissionExpiresAt && new Date(p.permissionExpiresAt) <= new Date()) return false;
  if (p.allowExtraction === false || p.allowInternalExtraction === false) return false;
  if (paper?.reviewStatus !== 'approved' && p.allowExtraction !== true) return false;
  return p.allowInternalExtraction === true || p.allowExtraction === true || paper?.reviewStatus === 'approved';
}
function requireDocumentPermission(paper, capability) {
  const p = paper?.documentPermissions;
  const allowed = capability === 'allowInternalExtraction' ? internalExtractionAllowed(paper) : p?.[capability];
  if (!allowed || (p?.permissionExpiresAt && new Date(p.permissionExpiresAt) <= new Date())) {
    throw Object.assign(new Error(`Document permission required: ${capability}.`), { code: 'DOCUMENT_PERMISSION_REQUIRED', statusCode: 403 });
  }
}
module.exports = { permissionsSchema, requireDocumentPermission, internalExtractionAllowed };
