const test = require('node:test'), assert = require('node:assert/strict');
const Candidate = require('../models/QuestionCandidate');
const readService = require('./candidateFigureReadService');
const { approveStoredFigure, hasCurrentFigureApproval } = require('./candidateFigureApprovalService');
const { figureNeedsReview } = require('./questionCandidateService');
function setup(t) {
  const candidate = { revision: 4, reviewStatus: 'pending', payload: { questionText: 'Explain this circuit.' },
    figureAttachment: { sha256:'a'.repeat(64), publicId:'private-image',caption:'Circuit' },
    figureRegion: { sourceSha256:'b'.repeat(64),page:1,rect:[0,0,1,1],caption:'Circuit' } };
  t.mock.method(Candidate,'findById',()=>({lean:async()=>candidate}));
  const read = t.mock.method(readService,'readFigureAttachment',async()=>Buffer.from('verified'));
  const update = t.mock.method(Candidate,'findOneAndUpdate',async(_,change)=>({...candidate,...change.$set}));
  return {candidate,read,update};
}
const input = {revision:4,confirmedComplete:true,note:'All labels checked.'};
test('records verified image review with revision guard without allowing publication',async t=>{
  const {read,update}=setup(t);
  const saved=await approveStoredFigure('draft',input,'admin');
  assert.equal(read.mock.callCount(),1); assert.equal(hasCurrentFigureApproval(saved),true);
  assert.equal(figureNeedsReview(saved),false);
  assert.equal(saved.figureApproval.actor,'admin');
  assert.deepEqual(update.mock.calls[0].arguments[0],{_id:'draft',revision:4,reviewStatus:'pending'});
  assert.equal(update.mock.calls[0].arguments[1].$push.audit.action,'figure_image_approval');
});
test('question, region, source and regenerated image changes invalidate prior review',async t=>{
  setup(t); const saved=await approveStoredFigure('draft',input,'admin');
  for(const change of [c=>c.payload.questionText+=' More.',c=>c.figureRegion.rect=[0,0,.5,1],c=>c.figureRegion.sourceSha256='c'.repeat(64),c=>c.figureAttachment.publicId='regenerated',c=>c.figureRegion.caption='New caption']){
    const copy=structuredClone(saved);change(copy);assert.equal(hasCurrentFigureApproval(copy),false);
  }
});
test('requires explicit confirmation, current draft, integrity and successful revision fence',async t=>{
  const {candidate,read,update}=setup(t);
  await assert.rejects(approveStoredFigure('draft',{...input,confirmedComplete:false},'admin'));
  candidate.revision=5;await assert.rejects(approveStoredFigure('draft',input,'admin'),{statusCode:409});
  candidate.revision=4; read.mock.mockImplementation(async()=>{throw Object.assign(new Error('Integrity failed'),{statusCode:502});});
  await assert.rejects(approveStoredFigure('draft',input,'admin'),{statusCode:502});assert.equal(update.mock.callCount(),0);
  read.mock.mockImplementation(async()=>Buffer.from('verified'));update.mock.mockImplementation(async()=>null);
  await assert.rejects(approveStoredFigure('draft',input,'admin'),{statusCode:409});
});
