const test=require('node:test');const assert=require('node:assert/strict');const {metadataReady}=require('./paperMetadataReady');
const valid={subject:'Digital Design',branch:'ECE',semester:1,year:2024,examType:'Mid-Sem'};
test('complete legacy paper details need no import batch',()=>assert.equal(metadataReady(valid),true));
test('missing, invalid or uncertain details are not automatically confirmed',()=>{for(const p of [{...valid,year:null},{...valid,branch:'unknown'},{...valid,processing:{metadata:{uncertain:['year']}}},{...valid,processing:{metadata:{conflicts:['subject']}}}])assert.equal(metadataReady(p),false);});
