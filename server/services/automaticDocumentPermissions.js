const capabilities = ['allowStorage', 'allowExtraction', 'allowInternalExtraction', 'allowOriginalDisplay', 'allowQuestionPublication', 'allowDerivedPractice'];
function planPermissions(paper, now = new Date()) {
  const permissions = paper.documentPermissions || {};
  const authorization = paper.documentAuthorization;
  if (paper.reviewStatus !== 'approved') return { reason: 'Paper is not approved' };
  if (permissions.permissionExpiresAt && new Date(permissions.permissionExpiresAt) <= now) return { reason: 'Permission expired' };
  if (!authorization || authorization.version !== 1 || !authorization.recordedBy || !authorization.recordedAt || !authorization.evidence || authorization.restricted || !capabilities.every(key => authorization.capabilities?.includes(key))) return { reason: 'Publication and practice authorization cannot be established' };
  if (authorization.expiresAt && (!Number.isFinite(Date.parse(authorization.expiresAt)) || new Date(authorization.expiresAt) <= now)) return { reason: 'Authorization expired or invalid' };
  const recorded = Boolean(permissions.recordedBy || permissions.permissionSource || permissions.permissionGrantedAt || paper.documentPermissionAudit?.length);
  if (capabilities.some(key => permissions[key] === false) && recorded) return { reason: 'Recorded denial requires review' };
  const grants = Object.fromEntries(capabilities.filter(key => permissions[key] !== true).map(key => [key, true]));
  return { grants };
}
module.exports = { capabilities, planPermissions };

function uploadAuthorization(body, actor) {
  if (body.documentAuthorizationAccepted !== true && body.documentAuthorizationAccepted !== 'true') throw Object.assign(new Error('Confirm that you are authorized to share this paper for extraction, publication and practice.'), {statusCode:400});
  return {version:1,recordedBy:String(actor),recordedAt:new Date(),evidence:'Student upload declaration v1: authorized storage, source display, extraction, question publication and practice.',capabilities:[...capabilities],externalAi:body.externalAiAccepted === true || body.externalAiAccepted === 'true'};
}
function establishPermissions(paper, actor) {
  const plain = paper.toObject ? paper.toObject() : paper;
  const plan = planPermissions(plain);
  if (plan.reason || !Object.keys(plan.grants).length) return plan;
  const previous = plain.documentPermissions || {};
  const grants = {...previous,...plan.grants,permissionSource:plain.documentAuthorization.evidence,recordedBy:String(actor),permissionGrantedAt:new Date()};
  if (plain.documentAuthorization.expiresAt) grants.permissionExpiresAt = plain.documentAuthorization.expiresAt;
  if (previous.allowExternalAi === undefined) grants.allowExternalAi = plain.documentAuthorization.externalAi === true;
  paper.documentPermissions = grants;
  paper.documentPermissionAudit = [...(plain.documentPermissionAudit || []),{actor:String(actor),at:new Date(),grants:plan.grants}];
  return plan;
}
module.exports.uploadAuthorization = uploadAuthorization;
module.exports.establishPermissions = establishPermissions;
