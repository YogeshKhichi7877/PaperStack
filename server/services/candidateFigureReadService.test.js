const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const axios = require('axios');
const Candidate = require('../models/QuestionCandidate'), Paper = require('../models/Paper');
const { cloudinary, folder } = require('../cloudConfig');
const { readFigureAttachment } = require('./candidateFigureReadService');
function setup(t) {
  const png = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(png); png.writeUInt32BE(100,16); png.writeUInt32BE(80,20);
  const region = { sourceSha256: 'a'.repeat(64), page: 1, rect: [0,0,1,1] };
  const candidate = { revision: 2, paperId: 'paper', figureRegion: region, figureAttachment: { ...region,
    publicId: `${folder}/document-figures/paper/${crypto.randomUUID()}.png`, resourceType: 'raw', deliveryType: 'authenticated',
    bytes: png.length, sha256: crypto.createHash('sha256').update(png).digest('hex'), width:100,height:80 } };
  const permissions = { allowStorage:true, allowOriginalDisplay:true };
  t.mock.method(Candidate,'findById',()=>({lean:async()=>candidate}));
  t.mock.method(Paper,'findById',()=>({select(){return this;},lean:async()=>({documentPermissions:permissions})}));
  t.mock.method(cloudinary,'url',()=> 'https://res.cloudinary.com/test/raw/authenticated/signed.png');
  const get = t.mock.method(axios,'get',async()=>({data:png}));
  return {png,candidate,permissions,get};
}
test('returns exact verified bytes, never a signed URL',async t=>{
  const {png,get}=setup(t); assert.deepEqual(await readFigureAttachment('id','2'),png);
  assert.equal(get.mock.calls[0].arguments[1].maxRedirects,0);
  assert.equal(get.mock.calls[0].arguments[1].maxContentLength,10*1024*1024);
});
test('denied permissions, stale revision, changed region and foreign IDs prevent downloads',async t=>{
  const {candidate,permissions,get}=setup(t);
  await assert.rejects(readFigureAttachment('id','1'),{statusCode:409});
  permissions.allowOriginalDisplay=false; await assert.rejects(readFigureAttachment('id','2'),{statusCode:403});
  permissions.allowOriginalDisplay=true;
  candidate.figureRegion={...candidate.figureRegion,page:2}; await assert.rejects(readFigureAttachment('id','2'),{statusCode:409});
  candidate.figureRegion.page=1; candidate.figureAttachment.publicId='https://foreign.example/a.png';
  await assert.rejects(readFigureAttachment('id','2'),{statusCode:409}); assert.equal(get.mock.callCount(),0);
});
test('corrupt image or concurrent permission/revision changes never return bytes',async t=>{
  const {png,get,permissions,candidate}=setup(t);
  get.mock.mockImplementation(async()=>({data:Buffer.from('corrupt')}));
  await assert.rejects(readFigureAttachment('id','2'),{statusCode:502});
  get.mock.mockImplementation(async()=>{permissions.allowStorage=false;return {data:png};});
  await assert.rejects(readFigureAttachment('id','2'),{statusCode:403});
  permissions.allowStorage=true;
  get.mock.mockImplementation(async()=>{candidate.revision++;return {data:png};});
  await assert.rejects(readFigureAttachment('id','2'),{statusCode:409});
});

test('transient delivery failures retry but authorization failures do not', async t => {
  const { png, get } = setup(t);
  let attempts = 0;
  get.mock.mockImplementation(async () => {
    if (++attempts === 1) throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
    return { data: png };
  });
  assert.deepEqual(await readFigureAttachment('id', '2'), png);
  assert.equal(attempts, 2);
  attempts = 0;
  get.mock.mockImplementation(async () => { attempts++; throw Object.assign(new Error('denied'), { response: { status: 403 } }); });
  await assert.rejects(readFigureAttachment('id', '2'), { statusCode: 502 });
  assert.equal(attempts, 1);
});
