import { useEffect, useRef, useState } from 'react';
import { getVision, detectPaperCanvas, validCorners } from './scannerVision';

const INTERVAL_MS = 400;
const STEADY_MS = 1600;
const MIN_SAMPLES = 4;
const MAX_DRIFT = .025;
const MAX_SAMPLE_GAP = 1100;
const MAX_FRAME_CHANGE = 12;
const blank = () => ({ corners: null, stable: false, message: '', unavailable: false });

// Keep an anchor rather than comparing consecutive positions only: slow drift
// must also reset the steady timer. Scene motion is a separate advisory guard.
export function nextSteady(previous, corners, blurry, now, frame = null) {
  if (!corners || !validCorners(corners) || blurry) return null;
  const sameFrame = !previous?.frame || !frame || (
    previous.frame.length === frame.length &&
    frame.reduce((sum, value, i) => sum + Math.abs(value - previous.frame[i]), 0) / frame.length <= MAX_FRAME_CHANGE
  );
  const close = previous && now >= previous.last && now - previous.last <= MAX_SAMPLE_GAP && sameFrame &&
    corners.every((p,i) => Math.hypot(p[0]-previous.anchor[i][0],p[1]-previous.anchor[i][1]) <= MAX_DRIFT);
  const next = close ? { ...previous, count: previous.count+1, last:now } :
    { anchor: corners.map(p=>p.slice()), since:now, last:now, count:1, frame };
  return { ...next, stable: next.count >= MIN_SAMPLES && now-next.since >= STEADY_MS };
}

export default function useLivePaperGuide({ videoRef, enabled, armed, onCapture, cameraSession, lock }) {
  const [guide, setGuide] = useState(blank);
  const latestCapture = useRef(onCapture);
  useEffect(() => { latestCapture.current = onCapture; }, [onCapture]);

  useEffect(() => {
    if (!enabled) { setGuide(blank()); return undefined; }
    let cancelled = false, timer, steady = null, cv, lastVideoTime = -1;
    const session = cameraSession.current;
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
        const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight));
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
        steady=nextSteady(steady,result.reliable ? result.corners : null,result.blurry,performance.now(),frame);
        if(!active())return;
        const stable=Boolean(steady?.stable);
        setGuide({corners:result.corners, stable, width:video.videoWidth,height:video.videoHeight,unavailable:false,
          message:!result.corners?'Show all four paper corners. You can also capture manually.':!result.reliable?'Paper outline uncertain — adjust framing or capture manually.':result.blurry?'Possible blur — hold the camera steady and check focus.':stable?(armed?'Capturing page…':'Paper detected — ready to capture.'):'Paper detected — hold steady.'});
        if(armed && stable && !lock.current && !document.hidden && active()) {
          // Stop polling immediately; parent disarms and processes one full-resolution frame.
          latestCapture.current(); return;
        }
        schedule();
      } catch {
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
  return guide;
}
