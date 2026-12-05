import React, { useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { adminHeader } from '../services/authHeaders';
export default function CancelDocumentJob({ paper, onCancelled }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (paper.questionExtractionVersion !== 'document-intelligence-v1' || !['queued', 'processing'].includes(paper.questionExtractionStatus)) return null;
  const cancel = async () => {
    setBusy(true); setMessage('');
    try {
      await axios.post(`${API_URL}/api/admin/question-candidates/paper/${paper._id}/cancel`, { jobId: paper.processing.jobId }, { headers: adminHeader() });
      setMessage('Cancelled. The source PDF and published questions are retained.');
      await onCancelled();
    } catch (error) { setMessage(error.response?.data?.error || 'Could not confirm cancellation. Refresh to check the job status.'); }
    finally { setBusy(false); }
  };
  return <div><button type="button" disabled={busy || paper.processing?.stage === 'saving'} onClick={cancel}>
    {busy ? 'Cancelling…' : paper.processing?.stage === 'saving' ? 'Finishing save…' : 'Cancel processing'}
  </button>{message && <p role="status">{message}</p>}</div>;
}
