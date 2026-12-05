import React, { useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
const labels = { questions: 'Published question records', publiclyEligibleQuestions: 'Questions passing current public status filters',
  practiceSessions: 'Linked practice sessions', generatedMocks: 'Linked generated mocks', answerCaches: 'Linked AI answer caches',
  solutions: 'Linked solutions', attempts: 'Linked student attempts' };
export default function DocumentPermissionImpact({ paperId }) {
  const [report, setReport] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const inspect = async () => {
    setBusy(true); setError(''); setReport(null);
    try { const { data } = await axios.get(`${API_URL}/api/admin/question-candidates/paper/${paperId}/permission-impact`, { headers: adminHeader() }); setReport(data); }
    catch { setError('Could not inspect linked content. No content has been changed.'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Permission impact">
    <h3>Published-content impact</h3>
    <p>Inspect links to questions published through the new extraction pipeline. This check does not withdraw content or change student progress.</p>
    <button type="button" disabled={busy} onClick={inspect}>{busy ? 'Checking linked content…' : 'Check published-content impact'}</button>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <p>Saved permission state: {report.permissionState.replaceAll('_', ' ')}.</p>
      {report.actionRequired && <p role="alert">Permission is missing, expired or withdrawn for previously published content. {report.enforcementImplemented ? 'Linked new-engine content is restricted on subsequent reads. Historical records and progress are retained.' : 'Revocation enforcement is not yet implemented; these records may still be accessible.'}</p>}
      {!report.complete && <p role="alert">Partial report: only the first {report.limit} published candidates were checked.</p>}
      <dl>{Object.entries(labels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{report.references[key]}</dd></div>)}</dl>
      <p>Checked {new Date(report.checkedAt).toLocaleString()} · Saved grants only; unsaved form changes are not included.</p>
      <details><summary>Report coverage</summary><ul>{report.limitations.map(item => <li key={item}>{item}</li>)}</ul></details>
    </>}
  </section>;
}
