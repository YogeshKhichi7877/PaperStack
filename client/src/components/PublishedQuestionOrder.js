import React, { useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';

export default function PublishedQuestionOrder({ paperId }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [questions, setQuestions] = useState([]), [revision, setRevision] = useState(null);
  const [dirty, setDirty] = useState(false), [message, setMessage] = useState('');
  const url = `${API_URL}/api/admin/question-candidates/paper/${paperId}/order`;
  async function load() {
    setBusy(true); setMessage('');
    try { const { data } = await axios.get(url, { headers: adminHeader() });
      setQuestions(data.questions); setRevision(data.revision); setDirty(false);
    } catch (error) { setMessage(error.response?.data?.error || 'Could not load question order. Try again.'); }
    finally { setBusy(false); }
  }
  function move(index, delta) {
    setQuestions(current => { const next = [...current]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; return next; });
    setDirty(true); setMessage('');
  }
  async function save() {
    setBusy(true); setMessage('');
    try {
      const { data } = await axios.put(url, { revision, questions: questions.map(({ id, sequence }) => ({ id, sequence })) }, { headers: adminHeader() });
      setRevision(data.revision);
      if (data.changed) setQuestions(current => current.map((row, index) => ({ ...row, sequence: index + 1 })));
      setDirty(false); setMessage('Question order saved.');
    } catch (error) { setMessage(error.response?.data?.error || 'Could not save order. Your proposed order is still here. Reload if the list changed.'); }
    finally { setBusy(false); }
  }
  return <div className="document-permissions">
    <button type="button" aria-expanded={open} disabled={busy} onClick={() => { setOpen(current => !current); if (!open && revision === null) load(); }}>Order published questions</button>
    {open && <section aria-label="Published question order">
      <p>Move questions into paper order, then save. This includes retained question-bank records; saving does not change their visibility. Question numbers, content and student attempts stay unchanged. New approvals are appended.</p>
      {busy && <p role="status">Working…</p>}
      {!busy && revision !== null && !questions.length && <p>No published question records yet. Approve drafts first.</p>}
      <ol>{questions.map((row, index) => <li key={row.id} style={{ marginBottom: 16, overflowWrap: 'anywhere' }}>
        <strong>Q{row.number}{row.status ? ` · ${row.status}` : ''}</strong><p>{row.preview}</p>
        <button type="button" aria-label={`Move question ${row.number} at position ${index + 1} up`} disabled={busy || index === 0} onClick={() => move(index, -1)}>Move up</button>
        <button type="button" aria-label={`Move question ${row.number} at position ${index + 1} down`} disabled={busy || index === questions.length - 1} onClick={() => move(index, 1)}>Move down</button>
      </li>)}</ol>
      <button type="button" disabled={busy || !dirty} onClick={save}>Save question order</button>
      <button type="button" disabled={busy} onClick={load}>{dirty ? 'Discard changes and reload' : 'Reload order'}</button>
      {message && <p role="status">{message}</p>}
    </section>}
  </div>;
}
