const test=require('node:test'),assert=require('node:assert/strict');const {internalExtractionAllowed}=require('./documentPermissions');
test('approved papers with unset internal permission are eligible; explicit denials and expiry win',()=>{
 assert.equal(internalExtractionAllowed({reviewStatus:'approved'}),true);
 for(const p of [{allowExtraction:false},{allowInternalExtraction:false},{permissionExpiresAt:'2000-01-01'}]) assert.equal(internalExtractionAllowed({reviewStatus:'approved',documentPermissions:p}),false);
 assert.equal(internalExtractionAllowed({reviewStatus:'needs_review'}),false);
 assert.equal(internalExtractionAllowed({reviewStatus:'needs_review',documentPermissions:{allowExtraction:true}}),true);
});
