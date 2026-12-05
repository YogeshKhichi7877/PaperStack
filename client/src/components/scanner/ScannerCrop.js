import React,{useEffect,useRef,useState} from 'react';
import {fullCorners,validCorners} from './scannerVision';
export default function ScannerCrop({page,busy,onApply,onCancel,onRestore}){
  const [url,setUrl]=useState('');const [corners,setCorners]=useState(page.corners||fullCorners());
  const [mode,setMode]=useState(page.mode||'natural');const svg=useRef(null);const active=useRef(null);
  useEffect(()=>{const u=URL.createObjectURL(page.original);setUrl(u);return()=>URL.revokeObjectURL(u);},[page.original]);
  const move=(i,x,y)=>setCorners(old=>old.map((p,j)=>j===i?[Math.max(0,Math.min(1,x)),Math.max(0,Math.min(1,y))]:p));
  const point=(event,i)=>{const b=svg.current.getBoundingClientRect();if(b.width&&b.height)move(i,(event.clientX-b.left)/b.width,(event.clientY-b.top)/b.height);};
  return <section className="ps-crop-editor" aria-label="Adjust document corners">
    <h3>Adjust paper corners</h3><p>Keep every question, diagram and margin inside the outline. Drag the handles or use arrow keys.</p>
    <div className="ps-crop-stage">{url&&<img src={url} alt="Original photograph for cropping"/>}
      <svg ref={svg} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Crop outline" onPointerMove={e=>{if(active.current!==null&&!busy)point(e,active.current);}} onPointerUp={()=>{active.current=null;}} onPointerCancel={()=>{active.current=null;}} onLostPointerCapture={()=>{active.current=null;}}>
        <polygon points={corners.map(p=>`${p[0]*1000},${p[1]*1000}`).join(' ')} fill="#0f9f9f" fillOpacity=".10" stroke="#16d5b4" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
        {corners.map((p,i)=><circle key={i} cx={p[0]*1000} cy={p[1]*1000} r="20" fill="#087e8b" stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" tabIndex={busy?-1:0} role="button" aria-label={`Adjust corner ${i+1}`} onPointerDown={e=>{if(busy)return;e.preventDefault();active.current=i;svg.current.setPointerCapture(e.pointerId);}} onKeyDown={e=>{if(busy)return;const d={ArrowLeft:[-.01,0],ArrowRight:[.01,0],ArrowUp:[0,-.01],ArrowDown:[0,.01]}[e.key];if(d){e.preventDefault();move(i,p[0]+d[0],p[1]+d[1]);}}}/>)}
      </svg>
    </div>
    <label>Image finish <select disabled={busy} value={mode} onChange={e=>setMode(e.target.value)}><option value="natural">Original colors</option><option value="clean">Enhanced color</option><option value="gray">Enhanced grayscale</option></select></label>
    {!validCorners(corners)&&<p role="alert">Corners must form a non-crossing outline.</p>}
    <div className="ps-scanner-actions"><button type="button" disabled={busy} onClick={()=>setCorners(fullCorners())}>Reset corners</button><button type="button" disabled={busy} onClick={onRestore}>Restore original</button><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="ps-scanner-primary" disabled={busy||!validCorners(corners)} onClick={()=>onApply(corners,mode)}>Apply crop</button></div>
  </section>;
}
