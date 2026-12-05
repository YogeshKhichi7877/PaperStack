const test = require('node:test');
const assert = require('node:assert/strict');
const { capabilities, planPermissions } = require('./automaticDocumentPermissions');
const eligible = () => ({reviewStatus:'approved', documentAuthorization:{version:1,recordedBy:'admin',recordedAt:new Date(),evidence:'Verified institution authorization',capabilities},documentPermissions:{allowQuestionPublication:false}});
test('eligible unrecorded legacy defaults receive internal grants, never external AI',()=>{const p=eligible();const result=planPermissions(p);assert.equal(result.grants.allowQuestionPublication,true);assert.equal(result.grants.allowExternalAi,undefined);p.documentPermissions={...p.documentPermissions,...result.grants};assert.deepEqual(planPermissions(p).grants,{});});
test('unknown authority, pending, restricted, expired and recorded denials remain blocked',()=>{for(const change of [p=>delete p.documentAuthorization,p=>p.reviewStatus='needs_review',p=>p.documentAuthorization.restricted=true,p=>p.documentPermissions.permissionExpiresAt=new Date(0),p=>p.documentPermissions.recordedBy='admin']) {const p=eligible();change(p);assert.ok(planPermissions(p).reason);}});
