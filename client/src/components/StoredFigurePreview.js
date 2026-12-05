import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';

export default function StoredFigurePreview({ candidate, busy, onApprove, simple = false }) {
  const [open, setOpen] = useState(simple), [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState(''), [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false), [confirmed, setConfirmed] = useState(false), [note, setNote] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); let disposed = false, objectUrl;
    setUrl(''); setError(''); setLoaded(false); setConfirmed(false); setNote(simple ? 'Diagram checked against the original PDF.' : '');
    axios.get(`${API_URL}/api/admin/question-candidates/${candidate._id}/figure-attachment`, {
      params: { revision: candidate.revision }, headers: adminHeader(), responseType: 'blob', signal: controller.signal,
    }).then(({ data }) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(data); setUrl(objectUrl);
    }).catch(() => { if (!disposed) setError('Could not load the stored image. Check permissions, reload the draft, or regenerate if its region changed.'); });
    return () => { disposed = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [open, attempt, candidate._id, candidate.revision, simple]);
  return <div>
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Hide stored image' : 'View stored image'}</button>
    {open && <section aria-label="Stored figure image">
      {error ? <><p role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry stored image</button></>
        : url ? <img src={url} alt={candidate.figureAttachment.caption || 'Stored question diagram'} style={{ maxWidth: '100%', height: 'auto' }} onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setUrl(''); setError('The stored image could not be displayed. Regenerate it and try again.'); }} />
          : <p role="status">Loading stored image…</p>}
      <p>This is the private stored PNG. Compare all labels with the original PDF. Viewing it does not approve or publish the question.</p>
      {onApprove && !candidate.figureApprovalCurrent && candidate.reviewStatus === 'pending' && loaded && !error && <fieldset disabled={busy}>
        <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I checked the diagram and all labels against the original PDF.</label>
        {!simple && <label style={{ display: 'block' }}>Image review note<textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>}
        <button type="button" disabled={!confirmed || note.trim().length < 5} onClick={() => onApprove({ revision: candidate.revision, confirmedComplete: true, note: note.trim() })}>Confirm image review</button>
        <p>This records image review only. Publishing the complete question requires a separate approval.</p>
      </fieldset>}
    </section>}
  </div>;
}
