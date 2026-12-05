const test=require('node:test');const assert=require('node:assert/strict');
const Paper=require('../models/Paper');const Candidate=require('../models/QuestionCandidate');const Question=require('../models/Question');
const {dashboard}=require('./extractionWorkspaceService');
test('published workspace uses the public visibility query without bypassing permission guards',async t=>{
 t.mock.method(Paper,'find',()=>({select(){return this;},lean:async()=>[{_id:'paper',title:'Exam'}]}));
 t.mock.method(Candidate,'aggregate',async()=>[]);
 let filter;const query={select(){return this;},lean:async()=>[{_id:'visible',paperId:'paper'}],setOptions(){assert.fail('Must not bypass permission checks');}};
 t.mock.method(Question,'find',f=>{filter=f;return query;});
 const result=await dashboard();assert.deepEqual(filter,{status:{$ne:'rejected'},needsReview:{$ne:true}});assert.equal(result[0].acceptedQuestions.length,1);
});
