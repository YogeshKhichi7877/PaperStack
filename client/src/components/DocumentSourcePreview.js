import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
import './DocumentSourcePreview.css';
import DocumentPdfCanvas from './DocumentPdfCanvas';

export default function DocumentSourcePreview({ paperId, page = 1, regions, questionNumber, onPageChange, candidate, busy, onSaveRegion }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pageCount, setPageCount] = useState(null);
  const [currentPage, setCurrentPage] = useState(page);
  const [pageInput, setPageInput] = useState(String(page));
  const [pageError, setPageError] = useState('');
  const [sourceSha256, setSourceSha256] = useState('');
  const [figureRegion, setFigureRegion] = useState(null);
  const [cropping, setCropping] = useState(false);
  useEffect(() => { setFigureRegion(null); setCropping(false); }, [page, candidate?._id, candidate?.revision]);
  useEffect(() => {
    const next = Number.isInteger(page) && page > 0 ? page : 1;
    setCurrentPage(next); setPageInput(String(next)); setPageError('');
  }, [page, paperId]);
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false, objectUrl;
    setUrl(''); setError(''); setPageCount(null); setSourceSha256('');
    axios.get(`${API_URL}/api/admin/question-candidates/paper/${paperId}/source`, {
      headers: adminHeader(), responseType: 'blob', signal: controller.signal,
    }).then(({ data, headers }) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(data); setUrl(objectUrl); setSourceSha256(headers?.['x-source-sha256'] || '');
    }).catch(() => {
      if (!disposed) setError('Could not load the source PDF. Check document display permission and try again.');
    });
    return () => { disposed = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [paperId, attempt]);
  const targetPage = Number.isInteger(currentPage) && currentPage > 0 ? currentPage : 1;
  const navigate = next => {
    if (!Number.isInteger(next) || !pageCount || next < 1 || next > pageCount) {
      setPageError(`Enter a whole page number from 1 to ${pageCount || 'the last page'}.`); return;
    }
    setCurrentPage(next); setPageInput(String(next)); setPageError(''); onPageChange?.(next);
  };
  const source = `${url}#page=${targetPage}&view=FitH`;
  return <aside className="document-source" aria-label="Original paper">
    <h3>Original paper · page {targetPage}</h3>
    <p>Compare the full question, formulas and every subpart before publishing.</p>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry PDF preview</button></> : !url ? <p role="status">Loading source PDF…</p> : <>
      <a href={source} target="_blank" rel="noopener noreferrer">Open PDF in a separate tab</a>
      <p className="document-source-hint">The original page is rendered below. The separate tab is available if a page cannot be rendered.</p>
      <form aria-label="PDF page navigation" className="document-page-navigation" onSubmit={event => { event.preventDefault(); navigate(Number(pageInput)); }} noValidate>
        <button type="button" disabled={!pageCount || targetPage <= 1} onClick={() => navigate(Math.min(targetPage - 1, pageCount))}>Previous page</button>
        <label>PDF page <input type="number" min="1" max={pageCount || undefined} step="1" value={pageInput} disabled={!pageCount}
          onChange={event => { setPageInput(event.target.value); setPageError(''); }} /></label>
        <span>{pageCount ? `of ${pageCount}` : 'Reading page count…'}</span>
        <button type="submit" disabled={!pageCount}>Go to page</button>
        <button type="button" disabled={!pageCount || targetPage >= pageCount} onClick={() => navigate(targetPage + 1)}>Next page</button>
      </form>
      {pageError && <p role="alert">{pageError}</p>}
      {questionNumber && <p>Source for question {questionNumber}. Highlights indicate extraction regions, not verified correctness.</p>}
      {candidate?.reviewStatus === 'pending' && onSaveRegion && pageCount && targetPage <= pageCount && <div>
        <button type="button" disabled={busy} onClick={() => { setCropping(value => !value); setFigureRegion(null); }}>{cropping ? 'Cancel crop' : 'Crop a diagram'}</button>
        {cropping && <><p>Drag over the diagram on the page. Include all labels.</p>
          <button type="button" disabled={busy || !figureRegion || !/^[a-f0-9]{64}$/.test(sourceSha256)} onClick={() => onSaveRegion({ revision: candidate.revision, page: targetPage, rect: figureRegion, sourceSha256, caption: `Diagram for question ${candidate.payload.questionNumber}` })}>Crop and attach diagram</button></>}
      </div>}
      <DocumentPdfCanvas key={url} url={url} page={targetPage} regions={regions} onPageCount={setPageCount} figureRegion={figureRegion} cropping={cropping && !busy} onCrop={setFigureRegion}
        savedFigureRegion={candidate?.figureRegion?.sourceSha256 === sourceSha256 && /^[a-f0-9]{64}$/.test(sourceSha256) && candidate.figureRegion.page === targetPage && candidate.figureRegion.coordinateSpace === 'rendered-page-normalized' ? candidate.figureRegion : null} />
    </>}
  </aside>;
}
