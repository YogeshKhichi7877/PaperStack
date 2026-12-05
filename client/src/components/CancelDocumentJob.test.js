import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import CancelDocumentJob from './CancelDocumentJob';
jest.mock('axios');
const paper = { _id: 'paper', questionExtractionVersion: 'document-intelligence-v1', questionExtractionStatus: 'processing', processing: { jobId: 'job', stage: 'extracting_text' } };
beforeEach(() => jest.resetAllMocks());
test('cancels the exact displayed job and refreshes status', async () => {
  axios.post.mockResolvedValue({ data: {} }); const refresh = jest.fn();
  render(<CancelDocumentJob paper={paper} onCancelled={refresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel processing' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(axios.post.mock.calls[0][1]).toEqual({ jobId: 'job' });
});
test('refuses final-save cancellation and hides the action for legacy jobs', () => {
  const view = render(<CancelDocumentJob paper={{ ...paper, processing: { ...paper.processing, stage: 'saving' } }} onCancelled={jest.fn()} />);
  expect(screen.getByRole('button')).toBeDisabled();
  view.rerender(<CancelDocumentJob paper={{ ...paper, questionExtractionVersion: 'legacy' }} onCancelled={jest.fn()} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
test('failed cancellation shows an error without claiming success', async () => {
  axios.post.mockRejectedValue({ response: { data: { error: 'Job has finished' } } });
  const refresh = jest.fn(); render(<CancelDocumentJob paper={paper} onCancelled={refresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel processing' }));
  expect(await screen.findByText('Job has finished')).toBeInTheDocument(); expect(refresh).not.toHaveBeenCalled();
});
