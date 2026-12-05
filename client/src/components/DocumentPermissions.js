import React, { useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
import DocumentPermissionImpact from './DocumentPermissionImpact';

const fields = {
  allowStorage: 'Store document processing artifacts',
  allowExtraction: 'Allow extraction (existing authorization)',
  allowExternalAi: 'Send extracted text to external AI for proofreading',
  allowOriginalDisplay: 'Display the original document',
  allowQuestionPublication: 'Publish reviewed questions',
  allowDerivedPractice: 'Use published questions in practice',
};
export default function DocumentPermissions({ paperId, permissions, onSaved }) {
  const [draft, setDraft] = useState(() => ({ ...Object.fromEntries(Object.keys(fields).map(key => [key, Boolean(permissions?.[key])])),
    permissionSource: permissions?.permissionSource || '', permissionExpiresAt: permissions?.permissionExpiresAt || '' }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save = async event => {
    event.preventDefault(); setMessage('');
    let expires = null;
    if (draft.permissionExpiresAt.trim()) {
      const value = draft.permissionExpiresAt.trim();
      if (!/(Z|[+-]\d{2}:\d{2})$/.test(value) || Number.isNaN(Date.parse(value))) {
        setMessage('Enter a full date and time with a timezone, or leave expiry blank.'); return;
      }
      expires = new Date(value).toISOString();
    }
    setBusy(true);
    try {
      const { data } = await axios.put(`${API_URL}/api/admin/question-candidates/paper/${paperId}/permissions`, {
        ...draft, permissionExpiresAt: expires,
      }, { headers: adminHeader() });
      onSaved(data.paper.documentPermissions);
      setMessage('Permissions saved. New-engine question access now follows these grants. Saved records and student progress are retained.');
    } catch (error) { setMessage(error.response?.data?.error || 'Could not save permissions. Your changes are still here.'); }
    finally { setBusy(false); }
  };
  return <details className="document-permissions">
    <summary>Document permissions</summary>
    <p>Record the permission you have for this paper. Nothing is granted automatically. Publishing also requires practice permission because practice uses the question bank.</p>
    <p>Withdrawing publication or practice permission hides linked new-engine questions on subsequent reads. Expiry is checked automatically. Saved records and student progress are retained; existing PDF access and downloaded copies are unchanged.</p>
    <form onSubmit={save}>
      <fieldset disabled={busy} style={{ minWidth: 0 }}>
        <legend>Allowed uses</legend>
        {Object.entries(fields).map(([key, label]) => <label key={key} style={{ display: 'block', margin: '12px 0' }}>
          <input type="checkbox" checked={draft[key]} onChange={e => setDraft(current => ({ ...current, [key]: e.target.checked }))} /> {label}
        </label>)}
        <label style={{ display: 'block' }}>Permission source or reference
          <textarea required minLength={3} maxLength={500} rows={3} style={{ width: '100%', boxSizing: 'border-box' }} value={draft.permissionSource} onChange={e => setDraft(current => ({ ...current, permissionSource: e.target.value }))} />
        </label>
        <label style={{ display: 'block' }}>Expiry (optional, with timezone)
          <input style={{ width: '100%', boxSizing: 'border-box' }} placeholder="2027-12-31T23:59:00+05:30" value={draft.permissionExpiresAt} onChange={e => setDraft(current => ({ ...current, permissionExpiresAt: e.target.value }))} />
        </label>
        <button type="submit">{busy ? 'Saving…' : 'Save permissions'}</button>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
    <DocumentPermissionImpact key={permissions?.permissionGrantedAt || 'unrecorded'} paperId={paperId} />
  </details>;
}
