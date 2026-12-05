import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
import { inProgress, publicationBlock, sourceOrder, updatePaperCounts } from '../components/extractionReviewState';
import Review from '../components/ExtractionPaperReview';
import './AdminQuestionExtractionPage.css';
const Maintenance = lazy(() => import('../components/ExtractionMaintenance'));
const root = `${API_URL}/api/admin/question-extraction`;
const candidateRoot = `${API_URL}/api/admin/question-candidates`;
const subjectOf = p => p.subject || 'Unassigned subject';
const messageOf = e => e.response?.data?.error || e.message || 'Request failed. Please retry.';

export default function ExtractionWorkspace() {
  const [papers, setPapers] = useState([]), [tab, setTab] = useState('review'), [query, setQuery] = useState('');
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState({});
  const [opened, setOpened] = useState(null), [bulk, setBulk] = useState(null), [bulkBusy, setBulkBusy] = useState(false);
  const locks = useRef(new Set()), jobs = useRef({}), loadingRef = useRef(false), bulkLock = useRef(false);
  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try { const { data } = await axios.get(`${root}/workspace`, { headers: adminHeader() });
      if (!Array.isArray(data.papers)) throw new Error('The backend returned an invalid workspace response.');
      setPapers(data.papers); setError('');
    } catch (e) { setError(e.response?.status === 404 ? 'The connected backend is missing the workspace endpoint. Check the backend version.' : messageOf(e)); }
    finally { loadingRef.current = false; setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const changePaper = useCallback((id, rows) => setPapers(old => old.map(p => p._id === id ? updatePaperCounts(p, rows) : p)), []);
  const visible = useMemo(() => papers.filter(p => {
    const matches = `${subjectOf(p)} ${p.subjectCode || ''} ${p.title || ''} ${p.examType || ''} ${p.year || ''}`.toLowerCase().includes(query.toLowerCase());
    return matches && (tab === 'review' ? p.pendingCount > 0 : tab === 'published' ? p.acceptedQuestions?.length > 0 : tab === 'extract');
  }), [papers, tab, query]);
  const activeIds = opened ? '' : visible.filter(inProgress).map(p => p._id).sort().join(',');
  useEffect(() => {
    if (!activeIds) return undefined;
    let stopped = false, timer;
    const poll = async () => {
      try {
        // Jobs known from a queue response have a targeted status endpoint. Reopened
        // workspaces lack job IDs, so use the existing workspace endpoint as fallback.
        let needsSnapshot = false;
        for (const id of activeIds.split(',')) {
          if (stopped) return;
          if (!jobs.current[id]) { needsSnapshot = true; continue; }
          const { data } = await axios.get(`${root}/jobs/${jobs.current[id]}`, { headers: adminHeader() });
          if (stopped) return;
          if (!['queued', 'processing', 'running'].includes(data.job?.status)) { needsSnapshot = true; delete jobs.current[id]; }
          else setPapers(old => old.map(p => p._id === id ? { ...p, questionExtractionStatus: data.job.status === 'queued' ? 'queued' : 'processing', processing: { ...p.processing, stage: data.job.stage } } : p));
        }
        if (!stopped && needsSnapshot) await load();
      } catch (e) { if (!stopped) setError(messageOf(e)); }
      finally { if (!stopped) timer = setTimeout(poll, 5000); }
    };
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [activeIds, load]);
  const extract = async paper => {
    if (locks.current.has(paper._id) || inProgress(paper)) return;
    locks.current.add(paper._id); setBusy(old => ({ ...old, [paper._id]: true })); setError('');
    try {
      const { data } = await axios.post(`${root}/paper/${paper._id}`, { allowAi: true }, { headers: adminHeader() });
      jobs.current[paper._id] = data.job?.id || data.job?._id;
      setPapers(old => old.map(p => p._id === paper._id ? { ...p, questionExtractionStatus: data.job?.status === 'processing' ? 'processing' : 'queued' } : p));
    } catch (e) { setError(messageOf(e)); }
    finally { locks.current.delete(paper._id); setBusy(old => ({ ...old, [paper._id]: false })); }
  };
  const prepareBulk = async (subject, retryIds) => {
    if (bulkLock.current) return;
    bulkLock.current = true; setBulkBusy(true); setError('');
    try {
      const rows = papers.filter(p => subjectOf(p) === subject && p.pendingCount > 0);
      const ready = [], blocked = [];
      for (const paper of rows) {
        const { data } = await axios.get(`${candidateRoot}/paper/${paper._id}`, { headers: adminHeader() });
        changePaper(paper._id, data.candidates);
        for (const candidate of data.candidates.filter(c => c.reviewStatus === 'pending').sort(sourceOrder)) {
          if (retryIds && !retryIds.includes(candidate._id)) continue;
          const reason = publicationBlock(candidate, data.permissions, paper);
          (reason ? blocked : ready).push({ paper, candidate, reason });
        }
      }
      setBulk({ subject, ready, blocked, failures: [], completed: 0, done: false });
    } catch (e) { setError(messageOf(e)); }
    finally { bulkLock.current = false; setBulkBusy(false); }
  };
  const publishBulk = async () => {
    if (bulkLock.current || !bulk || bulk.done) return;
    bulkLock.current = true; setBulkBusy(true);
    const failures = [], changed = new Map(); let completed = 0;
    try {
      for (const row of bulk.ready) {
        try {
          const { data } = await axios.post(`${candidateRoot}/${row.candidate._id}/review`, { action: 'approve', revision: row.candidate.revision }, { headers: adminHeader() });
          if (!data.candidate || data.candidate.reviewStatus !== 'approved') throw new Error('Publication was not confirmed.');
          completed++;
          changed.set(row.paper._id, true);
        } catch (e) { failures.push({ ...row, reason: messageOf(e) }); changed.set(row.paper._id, true); }
        const progress = { completed, processed: completed + failures.length, failures: [...failures] };
        setBulk(old => ({ ...old, ...progress }));
      }
      // Reconcile only touched papers, including ambiguous network failures.
      for (const id of changed.keys()) {
        try { const { data } = await axios.get(`${candidateRoot}/paper/${id}`, { headers: adminHeader() }); changePaper(id, data.candidates); }
        catch (e) { setError(`Could not refresh paper ${id}. Reload before further decisions. ${messageOf(e)}`); }
      }
      setBulk(old => ({ ...old, done: true, completed, failures }));
    } finally { bulkLock.current = false; setBulkBusy(false); }
  };
  const groups = visible.reduce((all, paper) => { (all[subjectOf(paper)] ||= []).push(paper); return all; }, {});
  const selectedPaper = papers.find(p => p._id === opened);
  return <main className="ex-workspace"><header className="ex-heading"><div><span>ADMIN / PAPERS</span><h1>Question extraction</h1><p>Extract, compare with the original paper, then publish.</p></div><button disabled={bulkBusy} onClick={() => { setOpened(null); setTab(tab === 'maintenance' ? 'review' : 'maintenance'); }}> {tab === 'maintenance' ? 'Back to workflow' : 'Maintenance'}</button></header>
    {!opened && <nav className="ex-tabs" aria-label="Extraction workflow">{[['extract', 'Extract'], ['review', 'Review'], ['published', 'Published']].map(([key, label]) => <button key={key} aria-pressed={tab === key} disabled={bulkBusy} onClick={() => { setTab(key); setBulk(null); }}>{label}<span>{papers.filter(p => key === 'review' ? p.pendingCount > 0 : key === 'published' ? p.acceptedQuestions?.length > 0 : !p.acceptedQuestions?.length || p.pendingCount > 0).length}</span></button>)}</nav>}
    {error && <p role="alert">{error} <button disabled={bulkBusy} onClick={load}>Retry</button></p>}
    {selectedPaper ? <Suspense fallback={<p>Opening review…</p>}><Review key={opened} paper={selectedPaper} published={tab === 'published'} onChanged={changePaper} onClose={() => setOpened(null)} onPublished={() => { setOpened(null); setTab('published'); }} /></Suspense> : tab === 'maintenance' ? <Suspense fallback={<p>Opening maintenance…</p>}><Maintenance papers={papers} onRefresh={load} /></Suspense> : <>
      <label className="ex-search">Find a subject or paper<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Subject, paper, exam or year" /></label>
      {loading && <p role="status">Loading papers…</p>}
      {!loading && !error && !visible.length && <div className="ex-empty">No papers in this view.</div>}
      {bulk && <section className="ex-bulk" aria-label="Subject approval"><h2>{bulk.subject}</h2><p>{new Set(bulk.ready.map(r => r.paper._id)).size} papers · {bulk.ready.length} ready questions across the entire subject, including papers outside your search.</p><p>{bulk.blocked.length} blocked questions stay pending. Server permissions and validation are checked again when publishing.</p>
        {bulk.blocked.map(r => <p key={r.candidate._id}>{r.paper.title} · Q{r.candidate.payload.questionNumber}: {r.reason}</p>)}
        {bulkBusy && <p role="status">Processed {bulk.processed || 0} / {bulk.ready.length} · {bulk.completed} published</p>}
        {bulk.done ? <p role="status">{bulk.completed} published · {bulk.failures.length} failed</p> : <button className="ex-primary" disabled={bulkBusy || !bulk.ready.length} onClick={publishBulk}>Accept & publish all ready questions ({bulk.ready.length})</button>}
        {bulk.failures.map(r => <p role="alert" key={r.candidate._id}>{r.paper.title} · Q{r.candidate.payload.questionNumber}: {r.reason}</p>)}
        {bulk.done && bulk.failures.length > 0 && <button disabled={bulkBusy} onClick={() => prepareBulk(bulk.subject, bulk.failures.map(r => r.candidate._id))}>Recheck failed questions for retry</button>}
        <button disabled={bulkBusy} onClick={() => setBulk(null)}>Close approval summary</button>
      </section>}
      {Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([subject, rows]) => <section className="ex-subject" key={subject}><header><div><h2>{subject}</h2><p>{rows.length} {rows.length === 1 ? 'paper' : 'papers'} shown</p></div>{tab === 'review' && <button disabled={bulkBusy} onClick={() => prepareBulk(subject)}>Prepare subject approval</button>}</header>
        {rows.map(p => <article className="ex-paper" key={p._id}><div><h3>{p.title || subject}</h3><p>{[p.examType, p.year, p.subjectCode].filter(Boolean).join(' · ')}</p><p>{p.pendingCount} pending · {p.acceptedQuestions?.length || 0} published</p>{inProgress(p) || p.questionExtractionStatus === 'failed' ? <span className="ex-status">{p.questionExtractionStatus === 'processing' ? 'Extracting' : p.questionExtractionStatus === 'failed' ? 'Extraction failed' : 'Queued'}{p.processing?.stage ? ` · ${p.processing.stage.replaceAll('_', ' ')}` : ''}</span> : null}</div>
          {tab === 'published' ? <button disabled={bulkBusy} onClick={() => setOpened(p._id)}>View published questions</button> : inProgress(p) ? <button disabled>{p.questionExtractionStatus === 'queued' ? 'Queued' : 'Extracting…'}</button> : p.pendingCount > 0 ? <button className="ex-primary" disabled={bulkBusy} onClick={() => setOpened(p._id)}>Review {p.pendingCount} questions</button> : p.acceptedQuestions?.length ? <button onClick={() => { setTab('published'); setOpened(p._id); }}>View published questions</button> : <button disabled={busy[p._id] || bulkBusy} className="ex-primary" onClick={() => extract(p)}>{busy[p._id] ? 'Queueing…' : p.questionExtractionStatus === 'failed' ? 'Retry' : 'Extract questions'}</button>}
        </article>)}
      </section>)}
    </>}
  </main>;
}
