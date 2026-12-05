import React, { useState } from 'react';

export function figureNeedsReview(candidate) {
  return (Boolean(candidate.figureAttachment?.publicId) && !candidate.figureApprovalCurrent) || candidate.figureReview?.status === 'missing' ||
    (candidate.figureReview?.status !== 'resolved' && (candidate.payload?.validationIssues || []).includes('MISSING_FIGURE'));
}

export default function CandidateFigureReview({ candidate, busy, onSave }) {
  const [note, setNote] = useState('');
  const missing = figureNeedsReview(candidate);
  return <details className="document-permissions" open={missing || undefined}>
    <summary>{missing ? 'Missing figure — publication blocked' : candidate.figureReview?.status === 'resolved' ? 'Figure / diagram review — resolved' : 'Figure / diagram review'}</summary>
    <p>Check the complete question against the original PDF. If a required figure is absent, keep this flagged.
      Resolve only if no supplied figure is needed, or the question already contains all necessary information. This control does not attach an image.</p>
    {candidate.figureReview && <p>Last decision: {candidate.figureReview.status}. {candidate.figureReview.note}</p>}
    {candidate.reviewStatus === 'pending' && <div>
      <label>Figure review note<textarea value={note} maxLength={1000} rows={3} disabled={busy}
        onChange={event => setNote(event.target.value)} placeholder="Explain what is missing or why the question is complete." /></label>
      <button type="button" disabled={busy || note.trim().length < 5} onClick={() => onSave('missing', note)}>Flag missing figure</button>
      <button type="button" disabled={busy || (Boolean(candidate.figureAttachment?.publicId) && !candidate.figureApprovalCurrent) || note.trim().length < 5} onClick={() => onSave('resolved', note)}>Record as resolved</button>
    </div>}
  </details>;
}
