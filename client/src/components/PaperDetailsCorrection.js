import React, {useState} from 'react';
import {getImportReview,saveImportMetadata} from '../services/bulkPaperImportApi';
export default function PaperDetailsCorrection({paperId,onSaved}) {
 const [form,setForm]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const open=async()=>{setBusy(true);try{const data=await getImportReview(paperId);setForm(data.paper);setError('');}catch{setError('Could not load paper details.');}finally{setBusy(false);}};
 return <details><summary onClick={()=>{if(!form&&!busy)open();}}>Correct paper details</summary><p>Only needed if the subject, year or other details are wrong. No import batch is required.</p>{error&&<p role="alert">{error}</p>}{!form?<button disabled={busy} onClick={open}>Load details</button>:<form onSubmit={async e=>{e.preventDefault();setBusy(true);try{await saveImportMetadata(paperId,form);setError('');onSaved?.();}catch(e){setError(e.response?.data?.message||'Could not save details.');}finally{setBusy(false);}}}>
 {['subject','subjectCode','semester','year'].map(key=><label key={key}>{key}<input required={key!=='subjectCode'} type={['semester','year'].includes(key)?'number':'text'} value={form[key]??''} onChange={e=>setForm({...form,[key]:e.target.value})}/></label>)}
 <label>Branch<select value={form.branch||''} required onChange={e=>setForm({...form,branch:e.target.value})}><option value="">Choose branch</option>{['CSE','CSE (AI-ML)','Cyber Security','Mathematics and Computing','ECE'].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Exam<select required value={form.examType||''} onChange={e=>setForm({...form,examType:e.target.value})}><option value="">Choose exam</option><option>Mid-Sem</option><option>End-Sem</option></select></label><button disabled={busy}>Save paper details</button></form>}</details>;
}
