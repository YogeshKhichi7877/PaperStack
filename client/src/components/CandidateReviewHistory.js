import React, { useState } from 'react';
import './DocumentSourcePreview.css';

const labels = { created: 'Draft created', edit: 'Question corrected', approve: 'Approved and published', reject: 'Rejected', figure_review: 'Figure review recorded', split: 'Split draft created', split_into: 'Replaced by split drafts', merge: 'Combined draft created', merged_into: 'Replaced by combined draft' };
const fields = { questionNumber: 'Question number', questionText: 'Full question and subparts', marks: 'Marks', pageStart: 'First page', pageEnd: 'Last page' };
const value = input => input === null || input === undefined || input === '' ? 'Not recorded' : String(input);

function Snapshot({ payload, other, title }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  return <section className="candidate-history-snapshot" aria-label={title}>
    <h5>{title}</h5>
    <dl>{Object.entries(fields).map(([key, label]) => <React.Fragment key={key}>
      <dt>{label}{other && payload[key] !== other[key] ? ' · Changed' : ''}</dt>
      <dd>{value(payload[key])}</dd>
    </React.Fragment>)}</dl>
  </section>;
}

export default function CandidateReviewHistory({ candidate }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(10);
  const history = Array.isArray(candidate.audit) ? candidate.audit : [];
  const visible = history.slice(-limit).reverse();
  return <div className="candidate-history">
    <button type="button" aria-expanded={open} onClick={() => setOpen(current => !current)}>
      {open ? 'Hide review history' : 'Review history'} ({history.length})
    </button>
    {open && <section aria-label={`Review history for question ${candidate.payload?.questionNumber || ''}`}>
      <p>Saved admin actions, newest first. This history does not change or restore a question.</p>
      {!history.length && <p>No admin actions recorded for this candidate yet.</p>}
      <ol className="candidate-history-events">{visible.map((event, index) => {
        const date = event.at ? new Date(event.at) : null;
        const validDate = date && Number.isFinite(date.getTime());
        return <li key={event._id || history.length - index}>
          <strong>{labels[event.action] || 'Recorded action'}</strong>
          <p>By {event.actor || 'Unknown admin'} · {validDate ? <time dateTime={date.toISOString()}>{date.toLocaleString()}</time> : 'Time not recorded'}</p>
          {(event.action === 'approve' || event.action === 'reject') && <p>Review status: {value(event.before)} → {value(event.after)}</p>}
          {event.action === 'figure_review' && <p>Figure status: {value(event.before?.status)} → {value(event.after?.status)}. {event.after?.note || 'Note not recorded'}</p>}
          {event.action === 'figure_region' && <p>Figure source region recorded on page {value(event.after?.page)}: {event.after?.caption || 'No caption'}. This does not publish an image.</p>}
          {event.action === 'figure_image_approval' && <p>Stored image reviewed: {event.after?.note || 'No review note'}. This confirmation applies only to the recorded image and question version.</p>}
          {event.action === 'figure_attachment' && <p>Private image generated: {event.after?.caption || 'Question diagram'} · {event.after?.width} × {event.after?.height} pixels.</p>}
          {event.action === 'merged_into' && <p>Combined draft reference: {value(event.after)}. This original remains in history.</p>}
          {event.action === 'split_into' && <p>Split into draft references: {Array.isArray(event.after) ? event.after.join(', ') : 'Not recorded'}. This original remains in history.</p>}
          {event.action === 'split' && <details><summary>Split draft and original reference</summary><p>Original draft: {value(event.before?.candidateId)}</p><Snapshot title="Split draft" payload={event.after} /></details>}
          {event.action === 'merge' && <details><summary>Combined draft and original references</summary>
            <p>Original drafts, in reading order: {Array.isArray(event.before) ? event.before.map(row => row.candidateId).join(', ') : 'Not recorded'}</p>
            <Snapshot title="Combined draft" payload={event.after} />
          </details>}
          {(event.action === 'edit' || event.action === 'created') && <details>
            <summary>{event.action === 'edit' ? 'Compare saved correction' : 'View original draft'}</summary>
            <div className="candidate-history-comparison">
              {event.action === 'edit' && <Snapshot title="Before correction" payload={event.before} other={event.after} />}
              <Snapshot title={event.action === 'edit' ? 'After correction' : 'Original draft'} payload={event.after} other={event.action === 'edit' ? event.before : null} />
            </div>
            {(!event.after || (event.action === 'edit' && !event.before)) && <p>A saved snapshot is unavailable for this action.</p>}
          </details>}
        </li>;
      })}</ol>
      {history.length > limit && <button type="button" onClick={() => setLimit(current => current + 10)}>Show older actions</button>}
    </section>}
  </div>;
}
