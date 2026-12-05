import React, { useRef, useState } from 'react';

// Textareas normalize CRLF/CR to LF; translate the cursor back to saved text.
export function savedTextOffset(text, cursor) {
  let raw = 0, displayed = 0;
  while (raw < text.length && displayed < cursor) {
    raw += text[raw] === '\r' && text[raw + 1] === '\n' ? 2 : 1;
    displayed++;
  }
  return raw;
}

export default function CandidateSplit({ candidate, busy, onSplit }) {
  const textRef = useRef(null);
  const [offset, setOffset] = useState(null);
  const [numbers, setNumbers] = useState(['', '']);
  const text = candidate.payload.questionText;
  if (candidate.reviewStatus !== 'pending') return null;
  const parts = offset === null ? [] : [text.slice(0, offset), text.slice(offset)];
  const valid = parts.length === 2 && parts.every(part => part.trim().length >= 2) && numbers.every(number => number.trim()) && numbers[0].trim() !== numbers[1].trim();
  return <details className="document-permissions">
    <summary>Separate wrongly combined questions</summary>
    <p>Use this only for separate main questions, not (i), (ii) subparts of the same question. Place the cursor where the second question starts, then preview the split. No original text is removed.</p>
    <fieldset disabled={busy}>
      <label>Saved text — place split cursor<textarea ref={textRef} readOnly value={text} rows={7} style={{ width: '100%' }} /></label>
      <button type="button" onClick={() => setOffset(savedTextOffset(text, textRef.current.selectionStart))}>Preview split at cursor</button>
      {parts.length > 0 && <div className="candidate-history-comparison">{parts.map((part, index) => <section key={index} className="candidate-history-snapshot" aria-label={`Split question ${index + 1} preview`}>
        <label>Question {index + 1} number <input maxLength={30} value={numbers[index]} onChange={event => setNumbers(current => current.map((number, i) => i === index ? event.target.value : number))} /></label>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{part}</p>
      </section>)}</div>}
      {parts.length > 0 && parts.some(part => part.trim().length < 2) && <p role="alert">Choose a position that leaves text in both questions.</p>}
      <p>Both drafts need separate approval. Marks and page ranges must be checked; inherited source references describe the original combined draft.</p>
      <button type="button" disabled={!valid} onClick={() => onSplit({ revision: candidate.revision, offset, questionNumbers: numbers.map(number => number.trim()) })}>Save two drafts for review</button>
    </fieldset>
  </details>;
}
