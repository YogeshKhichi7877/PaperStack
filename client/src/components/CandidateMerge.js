import React, { useState } from 'react';

export default function CandidateMerge({ candidates, busy, onMerge }) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [number, setNumber] = useState('');
  const pending = candidates.filter(row => row.reviewStatus === 'pending');
  const a = pending.find(row => row._id === first), b = pending.find(row => row._id === second);
  const compatible = a && b && first !== second && (a.runId || '') === (b.runId || '') && a.payload.version === b.payload.version;
  if (pending.length < 2) return null;
  return <details className="document-permissions">
    <summary>Combine separated subparts</summary>
    <p>Choose two drafts from the same extraction run in reading order. Both complete texts are kept. The originals remain in history, and the combined draft needs separate approval. Check its marks and structure after saving.</p>
    <fieldset disabled={busy}>
      {[['First draft', first, setFirst], ['Second draft', second, setSecond]].map(([label, selected, change]) => <label key={label} style={{ display: 'block' }}>{label}
        <select aria-label={label} value={selected} onChange={event => change(event.target.value)} style={{ display: 'block', width: '100%', minHeight: 44 }}>
          <option value="">Choose a draft</option>
          {pending.map((row, index) => <option key={row._id} value={row._id}>Draft {index + 1} · Q{row.payload.questionNumber} · {row.payload.questionText.slice(0, 70)}</option>)}
        </select>
      </label>)}
      <button type="button" disabled={!a || !b} onClick={() => { setFirst(second); setSecond(first); }}>Swap order</button>
      <label style={{ display: 'block' }}>Combined question number <input maxLength={30} value={number} onChange={event => setNumber(event.target.value)} /></label>
      {a && b && !compatible && <p role="alert">Choose different drafts from the same extraction run and version.</p>}
      {compatible && <section aria-label="Combined question preview"><h4>Combined question preview</h4><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.payload.questionText + '\n\n' + b.payload.questionText}</p><p>Marks: not recorded. Review them after merging.</p></section>}
      <button type="button" disabled={!compatible || !number.trim() || (compatible && a.payload.questionText.length + b.payload.questionText.length + 2 > 30000)} onClick={() => onMerge({ questionNumber: number.trim(), candidates: [a, b].map(row => ({ id: row._id, revision: row.revision })) })}>Save combined draft for review</button>
    </fieldset>
  </details>;
}
