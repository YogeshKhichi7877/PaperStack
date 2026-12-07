import {pageLayout, FOOTER} from './scannerPdf';
import {edgeSupport, reliableBorder, validCorners} from './scannerVision';
import {nextSteady,advancePageGate} from './useLivePaperGuide';
const corners=[[.2,.2],[.8,.2],[.8,.8],[.2,.8]], frame=Array(576).fill(100);
for(const [w,h] of [[1600,2400],[2400,1600],[100,100],[10,5000],[5000,10]]){
  test(`page ${w}x${h} keeps content inside margins and away from footer`,()=>{
    const l=pageLayout(w,h);
    expect(l.image.y).toBeGreaterThanOrEqual(FOOTER-1e-8);
    expect(l.image.y+l.image.height).toBeLessThanOrEqual(l.height-12+1e-8);
    expect(l.image.x).toBeGreaterThanOrEqual(12-1e-8);
    expect(l.image.x+l.image.width).toBeLessThanOrEqual(l.width-12+1e-8);
    expect(l.brand.y+l.brand.height).toBeLessThan(FOOTER);
    expect(l.image.width/l.image.height).toBeCloseTo(w/h,7);
  });
}
test('invalid dimensions',()=>expect(()=>pageLayout(0,1)).toThrow());
const W=101,H=101,edges=new Uint8Array(W*H);
for(let i=20;i<=80;i++){edges[20*W+i]=255;edges[80*W+i]=255;edges[i*W+20]=255;edges[i*W+80]=255;}
test('full border qualifies',()=>{expect(edgeSupport(corners,edges,W,H)).toEqual([1,1,1,1]);expect(reliableBorder(edgeSupport(corners,edges,W,H))).toBe(true);});
test('missing side fails',()=>{const e=edges.slice();for(let y=21;y<80;y++)e[y*W+80]=0;expect(reliableBorder(edgeSupport(corners,e,W,H))).toBe(false);});
test('missing evidence fails',()=>expect(reliableBorder(edgeSupport(corners,new Uint8Array(W*H),W,H))).toBe(false));
test('all sides need support',()=>expect(reliableBorder([1,1,1,.49])).toBe(false));
test('crossed corners invalid',()=>expect(validCorners([[0,0],[1,1],[1,0],[0,1]])).toBe(false));
test('requires full steady hold',()=>{let s=null;for(let t=0;t<=1200;t+=400){s=nextSteady(s,corners,false,t,frame);expect(s.stable).toBe(false);}expect(nextSteady(s,corners,false,1600,frame).stable).toBe(true);});
const initial=()=>nextSteady(null,corners,false,0,frame);
test('blur resets',()=>expect(nextSteady(initial(),corners,true,400,frame)).toBeNull());
test('no corners resets',()=>expect(nextSteady(initial(),null,false,400,frame)).toBeNull());
test('movement resets',()=>expect(nextSteady(initial(),corners.map(([x,y])=>[x+.05,y]),false,400,frame).count).toBe(1));
test('scene change resets',()=>expect(nextSteady(initial(),corners,false,400,Array(576).fill(150)).count).toBe(1));
test('large gap resets',()=>expect(nextSteady(initial(),corners,false,1300,frame).count).toBe(1));
test('slow drift resets',()=>{const s=nextSteady(initial(),corners.map(([x,y])=>[x+.015,y]),false,400,frame);expect(nextSteady(s,corners.map(([x,y])=>[x+.03,y]),false,800,frame).count).toBe(1);});
test('backwards clock resets',()=>expect(nextSteady(nextSteady(null,corners,false,400,frame),corners,false,0,frame).count).toBe(1));

// Mobile scanner: preserve original safety checks and cover the re-arm latch.
test('mobile guide can tolerate a slower sampled frame without skipping the hold',()=>{
  let s=nextSteady(null,corners,false,0,frame,2200);
  s=nextSteady(s,corners,false,1300,frame,2200);
  expect(s.count).toBe(2);expect(s.stable).toBe(false);
  s=nextSteady(s,corners,false,1700,frame,2200);
  expect(s.stable).toBe(false);
  expect(nextSteady(s,corners,false,2100,frame,2200).stable).toBe(true);
});
test('same visible page cannot repeatedly auto-capture',()=>{
  const gate={waiting:true,frame};
  expect(advancePageGate(gate,corners,frame,1000).waiting).toBe(true);
});
test('one missing outline does not re-arm capture',()=>{
  let gate=advancePageGate({waiting:true,frame},null,null,0);
  gate=advancePageGate(gate,corners,Array(576).fill(150),400);
  expect(gate.waiting).toBe(true);
});
test('new sheet re-arms after a cleared frame interval and a changed image',()=>{
  let gate=advancePageGate({waiting:true,frame},null,null,0);
  gate=advancePageGate(gate,null,null,400);
  expect(advancePageGate(gate,corners,frame,800).waiting).toBe(true);
  expect(advancePageGate(gate,corners,Array(576).fill(150),800).waiting).toBe(false);
});
