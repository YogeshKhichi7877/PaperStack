const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
test('public question image route validates versions, proxies bytes without caching and handles revoked access',async t=>{
  const service=require('../services/publishedFigureService');
  const read=t.mock.method(service,'readPublishedFigure',async()=>Buffer.from('synthetic-png'));
  const app=express();app.use('/api/questions',require('./questionRoutes'));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root=`http://127.0.0.1:${server.address().port}/api/questions/507f1f77bcf86cd799439011/figure`;
  assert.equal((await fetch(root)).status,400);
  const result=await fetch(`${root}?version=${'a'.repeat(64)}`);assert.equal(result.status,200);assert.match(result.headers.get('content-type'),/image\/png/);
  assert.equal(result.headers.get('cache-control'),'private, no-store');assert.equal(await result.text(),'synthetic-png');
  read.mock.mockImplementation(async()=>{throw Object.assign(new Error('Private details'),{statusCode:403});});
  const denied=await fetch(`${root}?version=${'a'.repeat(64)}`);assert.equal(denied.status,403);assert.doesNotMatch(await denied.text(),/Private details/);
});
