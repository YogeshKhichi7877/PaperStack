import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
import { getImportBatches } from '../services/bulkPaperImportApi';
import { extractQuestionBatch, getQuestionExtractionStatus, getQuestionExtractionPapers } from '../services/questionExtractionApi';
import BulkImportProgress from './BulkImportProgress';
import CancelDocumentJob from './CancelDocumentJob';
import DocumentPermissions from './DocumentPermissions';
import CandidateMerge from './CandidateMerge';
import CandidateSplit from './CandidateSplit';
import CandidateReviewHistory from './CandidateReviewHistory';
import PublishedQuestionOrder from './PublishedQuestionOrder';

const root = `${API_URL}/api/admin/question-extraction`;
const candidatesRoot = `${API_URL}/api/admin/question-candidates`;
export default function ExtractionMaintenance({ papers, onRefresh }) {
  const [batches, setBatches] = useState([]), [batch, setBatch] = useState(''), [cursor, setCursor] = useState(null);
  const [system, setSystem] = useState(null), [jobs, setJobs] = useState([]), [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false), [preview, setPreview] = useState(null), [confirmed, setConfirmed] = useState(false);
  const [paperId, setPaperId] = useState(''), [review, setReview] = useState(null);
  const perform = async fn => { setBusy(true); setMessage(''); try { await fn(); } catch (e) { setMessage(e.response?.data?.error || 'Operation failed. Retry.'); } finally { setBusy(false); } };
  const diagnostics = async () => { const [status, data] = await Promise.all([getQuestionExtractionStatus(), getQuestionExtractionPapers({ limit: 200 })]); setSystem(status); setJobs(data.papers || []); };
  const loadReview = async id => { const { data } = await axios.get(`${candidatesRoot}/paper/${id}`, { headers: adminHeader() }); setReview(data); };
  useEffect(() => { getImportBatches().then(data => { setBatches(data.batches || []); setCursor(data.nextCursor); }).catch(() => setMessage('Could not load import history.')); }, []);
  return <section className="ex-maintenance"><h2>Maintenance</h2><p>Batch imports, document permissions, recovery and diagnostics. Normal review happens in Review.</p>
    {message && <p role="status">{message}</p>}
    <details><summary>Batch imports</summary><label>Import batch<select value={batch} onChange={e => setBatch(e.target.value)}><option value="">Choose a batch</option>{batches.map(b => <option key={b.batchId} value={b.batchId}>{b.batchId}</option>)}</select></label>
      {cursor && <button disabled={busy} onClick={() => perform(async () => { const data = await getImportBatches(cursor); setBatches(old => [...old, ...(data.batches || [])]); setCursor(data.nextCursor); })}>Older batches</button>}
      {batch && <BulkImportProgress batchId={batch} />}
      <button disabled={busy} onClick={() => perform(async () => { const data = await extractQuestionBatch({ limit: 5, allowAi: true }); setMessage(`Batch queued: ${data.job?.id || 'check Extract for progress'}`); await onRefresh(); })}>Queue next 5 eligible papers</button>
    </details>
    <details><summary>Worker diagnostics and cancellation</summary><button disabled={busy} onClick={() => perform(diagnostics)}>Refresh diagnostics</button>{system && <pre>{JSON.stringify(system, null, 2)}</pre>}{jobs.filter(p => ['queued', 'processing'].includes(p.questionExtractionStatus)).map(p => <div key={p._id}><h3>{p.title || p.subject}</h3><CancelDocumentJob paper={p} onCancelled={diagnostics} /></div>)}</details>
    <details><summary>Paper permissions and draft repair</summary><label>Paper<select value={paperId} disabled={busy} onChange={e => { const id = e.target.value; setPaperId(id); setReview(null); if (id) perform(() => loadReview(id)); }}><option value="">Choose a paper</option>{papers.map(p => <option key={p._id} value={p._id}>{p.subject} · {p.title}</option>)}</select></label>
      {review && <><DocumentPermissions key={paperId} paperId={paperId} permissions={review.permissions} onSaved={permissions => setReview(old => ({ ...old, permissions }))} /><PublishedQuestionOrder paperId={paperId} />
        <CandidateMerge candidates={review.candidates} busy={busy} onMerge={input => perform(async () => { await axios.post(`${candidatesRoot}/paper/${paperId}/merge`, input, { headers: adminHeader() }); await loadReview(paperId); await onRefresh(); })} />
        {review.candidates.map(c => <details key={c._id}><summary>Q{c.payload.questionNumber} · {c.reviewStatus}</summary><CandidateReviewHistory candidate={c} /><CandidateSplit candidate={c} busy={busy} onSplit={input => perform(async () => { await axios.post(`${candidatesRoot}/${c._id}/split`, input, { headers: adminHeader() }); await loadReview(paperId); await onRefresh(); })} /></details>)}</>}
    </details>
    <details><summary>Archive and restore review backlog</summary><p>Archive preserves drafts and published questions. Review the exact inventory before confirming.</p><button disabled={busy} onClick={() => perform(async () => { const { data } = await axios.get(`${root}/backlog/dry-run`, { headers: adminHeader() }); setPreview(data.papers); setConfirmed(false); })}>Preview archive</button>
      {preview && <><p>{preview.length} papers · {preview.reduce((n, p) => n + p.drafts.length, 0)} drafts</p><ul>{preview.map(p => <li key={p._id}>{p.title} · {p._id} · {p.drafts.length} drafts</li>)}</ul><label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Archive exactly this inventory</label><button disabled={busy || !confirmed || !preview.length} onClick={() => perform(async () => { setConfirmed(false); await axios.post(`${root}/backlog/archive`, { paperIds: preview.map(p => p._id), expectedDrafts: preview.flatMap(p => p.drafts), confirm: 'ARCHIVE_REVIEW_BACKLOG' }, { headers: adminHeader() }); setPreview(null); await onRefresh(); })}>Archive confirmed drafts</button></>}
      {papers.filter(p => p.archivedCount > 0 && !p.pendingCount && !['queued', 'processing'].includes(p.questionExtractionStatus)).map(p => <p key={p._id}>{p.title} <button disabled={busy} onClick={() => perform(async () => { await axios.post(`${root}/backlog/restore/${p._id}`, {}, { headers: adminHeader() }); await onRefresh(); })}>Restore {p.archivedCount} archived drafts</button></p>)}
    </details>
  </section>;
}
