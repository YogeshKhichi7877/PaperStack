import React, {useEffect,useState} from 'react';
import wordmark from './paperstack-wordmark.png';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileCheck, ArrowLeft } from 'lucide-react';
function useBlobUrl(blob) {
  const [url,setUrl]=useState('');
  useEffect(()=>{const u=URL.createObjectURL(blob);setUrl(u);return()=>URL.revokeObjectURL(u);},[blob]);
  return url;
}
function PreviewPage({preview,index,count}) {
  const contentUrl=useBlobUrl(preview.content), footerUrl=useBlobUrl(preview.footer);
  const {layout}=preview;
  const pos=box=>({left:`${100*box.x/layout.width}%`,bottom:`${100*box.y/layout.height}%`,width:`${100*box.width/layout.width}%`,height:`${100*box.height/layout.height}%`});
  return <figure className="ps-pdf-figure">
    <div className="ps-pdf-sheet" style={{aspectRatio:`${layout.width}/${layout.height}`}}>
      {contentUrl&&<img className="ps-pdf-content" style={pos(layout.image)} src={contentUrl} alt={`Scanned page ${index+1}`}/>}
      {footerUrl&&<img className="ps-pdf-content" style={pos(layout.brand)} src={footerUrl} alt={`Scanned with PaperStack — page ${index+1} of ${count}`}/>}
    </div><figcaption>Page {index+1} of {count}</figcaption>
  </figure>;
}
export default function ScannerPdfReview({file,previews,busy,onBack,onConfirm}) {
  const url=useBlobUrl(file),[index,setIndex]=useState(0);
  return <>
    <header className="ps-scanner-head"><div><img className="ps-scanner-wordmark" src={wordmark} alt="PaperStack"/><h3>Review your scanned PDF</h3><p>{previews.length} page{previews.length===1?'':'s'} · {(file.size/1048576).toFixed(2)} MB · Not uploaded yet</p></div><button type="button" disabled={busy} onClick={onBack}><ArrowLeft size={17} aria-hidden="true" /> Back to editing</button></header>
    <PreviewPage key={index} preview={previews[index]} index={index} count={previews.length}/>
    <div className="ps-pdf-nav"><button type="button" disabled={busy||index===0} onClick={()=>setIndex(i=>i-1)}><ChevronLeft size={18} aria-hidden="true" /> Previous</button><span>{index+1} / {previews.length}</span><button type="button" disabled={busy||index===previews.length-1} onClick={()=>setIndex(i=>i+1)}>Next <ChevronRight size={18} aria-hidden="true" /></button></div>
    <p className="ps-pdf-note">This preview uses the same images and layout as the generated PDF. Open or download the actual PDF to inspect the exported file. Check that all text and diagrams are legible.</p>
    <div className="ps-pdf-links">{url&&<><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={17} aria-hidden="true" /> Open PDF</a><a href={url} download={file.name}><Download size={17} aria-hidden="true" /> Download PDF</a></>}</div>
    <button type="button" className="ps-scanner-primary ps-scanner-finish" disabled={busy||!url} onClick={onConfirm}><FileCheck size={19} aria-hidden="true" />{busy?'Continuing…':'Confirm PDF & detect details'}</button>
    <small>Only confirmation sends the PDF to PaperStack for metadata analysis. You can still edit the detected details before submitting.</small>
  </>;
}
