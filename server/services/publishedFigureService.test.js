const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const axios = require('axios');
const Question = require('../models/Question'), Paper = require('../models/Paper');
const { cloudinary, folder } = require('../cloudConfig');
const { readPublishedFigure, publicFigure } = require('./publishedFigureService');
function setup(t) {
  const png = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(png); png.writeUInt32BE(10,16); png.writeUInt32BE(20,20);
  const sha256=crypto.createHash('sha256').update(png).digest('hex');
  const paper={reviewStatus:'approved',documentPermissions:{allowStorage:true,allowQuestionPublication:true,allowDerivedPractice:true}};
  const question={_id:'507f1f77bcf86cd799439012',paperId:'507f1f77bcf86cd799439011',status:'reviewed',needsReview:false,figure:{sha256,width:10,height:20,caption:'Circuit'},
    figureAsset:{sha256,publicId:`${folder}/document-figures/507f1f77bcf86cd799439011/${crypto.randomUUID()}.png`,resourceType:'raw',deliveryType:'authenticated',bytes:24,width:10,height:20}};
  t.mock.method(Question,'findById',()=>({select(){return this;},lean:async()=>question}));
  t.mock.method(Paper,'findById',()=>({select(){return this;},lean:async()=>paper}));
  t.mock.method(cloudinary,'url',()=> 'https://res.cloudinary.com/test/raw/authenticated/signed.png');
  const get=t.mock.method(axios,'get',async()=>({data:png}));return {question,paper,png,sha256,get};
}
test('student retrieval uses published snapshot and exposes only safe figure metadata',async t=>{
  const {question,png,sha256}=setup(t);
  assert.deepEqual(await readPublishedFigure(question._id,sha256),png);
  const figure=publicFigure(question);assert.equal(figure.questionId,question._id);assert.equal(figure.publicId,undefined);
  assert.equal(require('./questionService').publicQuestion(question).figureAsset,undefined);
  assert.deepEqual(require('./mockExamService').publicQuestion(question).figure,figure);
});
test('unreviewed, rejected, stale, revoked and expired figures fail closed',async t=>{
  const {question,paper,sha256,get}=setup(t);
  question.needsReview=true;await assert.rejects(readPublishedFigure(question._id,sha256),{statusCode:404});question.needsReview=false;
  await assert.rejects(readPublishedFigure(question._id,'b'.repeat(64)),{statusCode:404});
  paper.documentPermissions.allowQuestionPublication=false;await assert.rejects(readPublishedFigure(question._id,sha256),{statusCode:403});
  paper.documentPermissions.allowQuestionPublication=true;paper.documentPermissions.permissionExpiresAt=new Date(0);
  await assert.rejects(readPublishedFigure(question._id,sha256),{statusCode:403});assert.equal(get.mock.callCount(),0);
});
test('a revocation during image download prevents the response',async t=>{
  const {question,paper,png,sha256,get}=setup(t);get.mock.mockImplementation(async()=>{paper.documentPermissions.allowDerivedPractice=false;return {data:png};});
  await assert.rejects(readPublishedFigure(question._id,sha256),{statusCode:403});
});
