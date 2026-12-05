const test=require('node:test'),assert=require('node:assert/strict');
const Asset=require('../models/DocumentFigureAsset'),Candidate=require('../models/QuestionCandidate'),Question=require('../models/Question');
const {cloudinary,folder}=require('../cloudConfig');
const {planFigureRetention,applyFigureRetention,safeAsset}=require('./figureRetentionService');
function setup(t){
  const row={_id:'507f1f77bcf86cd799439012',paperId:'507f1f77bcf86cd799439011',state:'uploaded',resourceType:'raw',deliveryType:'authenticated',updatedAt:new Date('2026-01-01'),publicId:`${folder}/document-figures/507f1f77bcf86cd799439011/00000000-0000-0000-0000-000000000001.png`};
  t.mock.method(Asset,'find',()=>({sort(){return this;},limit(){return this;},lean:async()=>[row]}));
  t.mock.method(Asset,'findById',()=>({lean:async()=>row}));
  const update=t.mock.method(Asset,'updateOne',async()=>({matchedCount:1}));
  const reference=t.mock.method(Candidate,'exists',async()=>false);
  t.mock.method(Question,'exists',()=>({setOptions(){return this;},then(resolve){return Promise.resolve(false).then(resolve);}}));
  const destroy=t.mock.method(cloudinary.uploader,'destroy',async()=>({result:'ok'}));
  return {row,update,reference,destroy};
}
test('dry-run never deletes; apply only deletes rechecked owned unreferenced assets',async t=>{
  const {destroy,row}=setup(t),now=new Date('2026-12-03');const plan=await planFigureRetention({now});
  assert.equal(plan.assets.length,1);assert.equal(destroy.mock.callCount(),0);
  const results=await applyFigureRetention(plan,{now,actor:'admin'});assert.equal(results[0].status,'deleted');
  assert.equal(destroy.mock.calls[0].arguments[0],row.publicId);
});
test('audit/publication references and changed plans protect images',async t=>{
  const {reference,destroy,row}=setup(t),now=new Date('2026-12-03');const plan=await planFigureRetention({now});
  reference.mock.mockImplementation(async()=>true);assert.equal((await planFigureRetention({now})).assets.length,0);
  assert.equal((await applyFigureRetention(plan,{now,actor:'admin'}))[0].status,'protected_or_changed');
  reference.mock.mockImplementation(async()=>false);row.updatedAt=new Date();
  assert.equal((await applyFigureRetention(plan,{now,actor:'admin'}))[0].status,'protected_or_changed');assert.equal(destroy.mock.callCount(),0);
});
test('unknown namespace, expired plans and unconfirmed deletes are not accepted',async t=>{
  const {row,destroy}=setup(t),now=new Date('2026-12-03');assert.equal(safeAsset({...row,publicId:row.publicId.replace('/00000000','/../00000000')}),false);
  const plan=await planFigureRetention({now});await assert.rejects(applyFigureRetention(plan,{now:new Date('2026-12-05'),actor:'admin'}),/expired/);
  destroy.mock.mockImplementation(async()=>({result:'error'}));assert.equal((await applyFigureRetention(plan,{now,actor:'admin'}))[0].status,'retry_with_new_plan');
});
