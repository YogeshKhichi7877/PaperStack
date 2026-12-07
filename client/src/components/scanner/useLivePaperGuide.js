import { useEffect, useRef, useState } from 'react';
import { getVision, detectPaperCanvas, validCorners } from './scannerVision';

const INTERVAL_MS = 400;
const STEADY_MS = 1600;
const MIN_SAMPLES = 4;
const MAX_DRIFT = .025;
const MAX_SAMPLE_GAP = 1100;
const MAX_FRAME_CHANGE = 12;
const LIVE_MAX_SAMPLE_GAP = 2200;
const NEXT_PAGE_MIN_CHANGE = 7;
const blank = () => ({ corners: null, stable: false, message: '', unavailable: false });

// Keep an anchor rather than comparing consecutive positions only: slow drift
// must also reset the steady timer. Scene motion is a separate advisory guard.
export function nextSteady(previous, corners, blurry, now, frame = null, maxSampleGap = MAX_SAMPLE_GAP) {
  if (!corners || !validCorners(corners) || blurry) return null;
  const sameFrame = !previous?.frame || !frame || (
    previous.frame.length === frame.length &&
    frame.reduce((sum, value, i) => sum + Math.abs(value - previous.frame[i]), 0) / frame.length <= MAX_FRAME_CHANGE
  );
  const close = previous && now >= previous.last && now - previous.last <= maxSampleGap && sameFrame &&
    corners.every((p,i) => Math.hypot(p[0]-previous.anchor[i][0],p[1]-previous.anchor[i][1]) <= MAX_DRIFT);
  const next = close ? { ...previous, count: previous.count+1, last:now } :
    { anchor: corners.map(p=>p.slice()), since:now, last:now, count:1, frame };
  return { ...next, stable: next.count >= MIN_SAMPLES && now-next.since >= STEADY_MS };
}

// A conservative re-arm: a missing-outline interval and changed page image.
// Similar pages can always be explicitly armed or captured manually.
export function advancePageGate(gate, corners, frame, now) {
  if (!gate.waiting) return gate;
  if (!corners) {
    const since = gate.clearSince ?? now;
    const count = (gate.clearCount || 0) + 1;
    return { ...gate, clearSince: since, clearCount: count,
      cleared: gate.cleared || (count >= 2 && now - since >= 350) };
  }
  const changed = Boolean(gate.frame && frame && frame.length === gate.frame.length &&
    frame.reduce((sum, value, i) => sum + Math.abs(value - gate.frame[i]), 0) / frame.length >= NEXT_PAGE_MIN_CHANGE);
  if (gate.cleared && changed) return { waiting: false };
  return { ...gate, clearSince: null, clearCount: 0 };
}

export default function useLivePaperGuide({ videoRef, enabled, armed, onCapture, cameraSession, lock }) {
  const [guide, setGuide] = useState(blank);
  const latestCapture = useRef(onCapture);
  const pageGate = useRef({ waiting: false });
  const lastPaperFrame = useRef(null);
  const gateSession = useRef(null);
  const markCaptured = () => {
    gateSession.current = cameraSession.current;
    pageGate.current = { waiting: true, frame: lastPaperFrame.current,
      clearSince: null, clearCount: 0, cleared: false };
  };
  const armNext = () => {
    pageGate.current = { waiting: false };
    setGuide(previous => ({ ...previous, waitingForNext: false }));
  };
  useEffect(() => { latestCapture.current = onCapture; }, [onCapture]);

  useEffect(() => {
    if (!enabled) { setGuide(blank()); return undefined; }
    let cancelled = false, timer, steady = null, cv, lastVideoTime = -1, missedOutline = false;
    const session = cameraSession.current;
    if (gateSession.current !== session) {
      gateSession.current = session;
      pageGate.current = { waiting: false };
      lastPaperFrame.current = null;
    }
    const canvas = document.createElement('canvas');
    const sample = document.createElement('canvas');
    sample.width=24; sample.height=24;
    const active = () => !cancelled && cameraSession.current === session;
    const reset = () => { steady=null; lastVideoTime=-1; };
    const schedule = () => { if(active()) timer=setTimeout(tick,INTERVAL_MS); };
    function tick() {
      if (!active()) return;
      const video = videoRef.current;
      if (document.hidden || lock.current || !video || video.paused || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        reset(); setGuide(blank()); schedule(); return;
      }
      if (video.currentTime === lastVideoTime) {
        reset(); setGuide({...blank(),message:'Waiting for a fresh camera frame.'}); schedule(); return;
      }
      lastVideoTime = video.currentTime;
      try {
        // Use a bounded, higher-resolution retry on subsequent frames only.
        const edge = missedOutline ? 900 : 640;
        const scale=Math.min(1,edge/Math.max(video.videoWidth,video.videoHeight));
        canvas.width=Math.max(2,Math.round(video.videoWidth*scale));
        canvas.height=Math.max(2,Math.round(video.videoHeight*scale));
        const ctx=canvas.getContext('2d');
        const sampleCtx=sample.getContext('2d',{willReadFrequently:true});
        if(!ctx || !sampleCtx) throw new Error('Camera frame unavailable.');
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        sampleCtx.drawImage(canvas,0,0,24,24);
        const rgba=sampleCtx.getImageData(0,0,24,24).data;
        const frame=Array.from({length:576},(_,i)=>Math.round(.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2]));
        const result=detectPaperCanvas(cv,canvas);
        missedOutline = !result.reliable;
        const now = performance.now();
        // Sample paper content rather than the surrounding desk for re-arming.
        let paperFrame = null;
        if (result.corners) {
          const xs = result.corners.map(p => p[0]), ys = result.corners.map(p => p[1]);
          const x = Math.min(...xs)*canvas.width, y = Math.min(...ys)*canvas.height;
          const w = (Math.max(...xs)-Math.min(...xs))*canvas.width;
          const h = (Math.max(...ys)-Math.min(...ys))*canvas.height;
          if (w > 1 && h > 1) {
            sampleCtx.drawImage(canvas,x,y,w,h,0,0,24,24);
            const pixels = sampleCtx.getImageData(0,0,24,24).data;
            paperFrame = Array.from({length:576},(_,i)=>Math.round(.299*pixels[4*i]+.587*pixels[4*i+1]+.114*pixels[4*i+2]));
            lastPaperFrame.current = paperFrame;
          }
        }
        const wasWaiting = pageGate.current.waiting;
        pageGate.current = advancePageGate(pageGate.current, result.corners, paperFrame, now);
        if (wasWaiting && !pageGate.current.waiting) steady = null;
        steady = nextSteady(steady,result.reliable ? result.corners : null,result.blurry,now,frame,LIVE_MAX_SAMPLE_GAP);
        if(!active())return;
        const waitingForNext = Boolean(armed && pageGate.current.waiting);
        const stable=Boolean(steady?.stable) && !waitingForNext;
        setGuide({corners:result.corners, stable, width:video.videoWidth,height:video.videoHeight,unavailable:false, waitingForNext,
          message:waitingForNext?'Page saved — move to a new sheet, or tap Arm next page.':!result.corners?'Show all four paper corners. You can also capture manually.':!result.reliable?'Paper outline uncertain — adjust framing or capture manually.':result.blurry?'Possible blur — hold the camera steady and check focus.':stable?(armed?'Capturing page…':'Paper detected — ready to capture.'):'Paper detected — hold steady.'});
        if(armed && stable && !lock.current && !document.hidden && active()) {
          // Parent locks capture synchronously; continue polling once it is ready.
          latestCapture.current(); schedule(); return;
        }
        schedule();
      } catch (error) {
        console.warn('[PaperStack scanner] live guide unavailable:', error?.name || 'Error');
        if(active())setGuide({...blank(),unavailable:true,message:'Live edge detection unavailable. Manual capture still works.'});
      }
    }
    function visibilityChanged() {
      reset();
      if(document.hidden && active())setGuide(blank());
    }
    document.addEventListener('visibilitychange',visibilityChanged);
    setGuide({...blank(),message:'Starting smart paper detection…'});
    getVision().then(value=>{
      if(!active())return;
      cv=value.cv; schedule();
    }).catch(()=>{if(active())setGuide({...blank(),unavailable:true,message:'Live edge detection unavailable. Manual capture still works.'});});
    return ()=>{
      cancelled=true; clearTimeout(timer);
      document.removeEventListener('visibilitychange',visibilityChanged);
      canvas.width=canvas.height=sample.width=sample.height=0;
    };
  },[enabled,armed,videoRef,cameraSession,lock]);
  return { ...guide, markCaptured, armNext };
}
