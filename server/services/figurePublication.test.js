const progress = require('./candidateReviewProgress');
const test=require('node:test'),assert=require('node:assert/strict'),mongoose=require('mongoose');
const Candidate=require('../models/QuestionCandidate'),Question=require('../models/Question'),Paper=require('../models/Paper');
const {approveStoredFigure}=require('./candidateFigureApprovalService');
const {reviewCandidate}=require('./questionCandidateService');
test('only a current image approval publishes its private snapshot and public metadata transactionally',async t=>{
  const candidate={_id:new mongoose.Types.ObjectId(),paperId:new mongoose.Types.ObjectId(),questionKey:'q1',revision:0,reviewStatus:'pending',audit:[],
    payload:{questionNumber:'1',questionText:'Explain the circuit.',marks:5},
    figureAttachment:{publicId:'owned-private-id',sha256:'a'.repeat(64),sourceSha256:'b'.repeat(64),caption:'Circuit',width:100,height:80},
    figureRegion:{sourceSha256:'b'.repeat(64),page:1,rect:[0,0,1,1],caption:'Circuit'},save:async()=>{}};
  t.mock.method(Candidate,'findById',()=>({lean:async()=>candidate,session:async()=>candidate}));
  t.mock.method(Candidate,'findOneAndUpdate',async(_,change)=>{Object.assign(candidate,change.$set);candidate.revision++;return candidate;});
  const read=t.mock.method(require('./candidateFigureReadService'),'readFigureAttachment',async()=>Buffer.from('verified-image'));
  const session={withTransaction:async fn=>fn(),endSession:async()=>{}};t.mock.method(mongoose,'startSession',async()=>session);
  t.mock.method(Paper,'findById',()=>({select(){return this;},session:()=>({lean:async()=>({_id:candidate.paperId,reviewStatus:'approved',documentPermissions:{allowStorage:true,allowQuestionPublication:true,allowDerivedPractice:true}})})}));
  t.mock.method(Question,'exists',()=>({session:async()=>false}));
  t.mock.method(Question,'findOne',()=>({sort(){return this;},session:()=>({lean:async()=>null})}));
  const create=t.mock.method(Question,'create',async()=>[{_id:'published'}]);t.mock.method(Paper,'updateOne',async()=>({}));
  await assert.rejects(reviewCandidate(candidate._id,0,'approve','admin'),{statusCode:409});
  await approveStoredFigure(candidate._id,{revision:0,confirmedComplete:true,note:'Labels checked.'},'admin');
  candidate.payload.questionText+=' Updated.';
  await assert.rejects(reviewCandidate(candidate._id,1,'approve','admin'),{statusCode:409});
  await approveStoredFigure(candidate._id,{revision:1,confirmedComplete:true,note:'Updated wording checked.'},'admin');
  await reviewCandidate(candidate._id,2,'approve','admin');
  const document=create.mock.calls[0].arguments[0][0];
  assert.equal(document.figureAsset.publicId,'owned-private-id');assert.equal(document.figure.sha256,'a'.repeat(64));assert.equal(document.figure.publicId,undefined);
  assert.equal(document.extraction.version,'document-intelligence-v1');assert.equal(create.mock.calls[0].arguments[1].session,session);
  assert.equal(read.mock.callCount(),3);assert.equal(candidate.reviewStatus,'approved');
});

test.beforeEach(t => { t.mock.method(progress, 'updateReviewProgress', async () => {}); });
