import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import axios from 'axios';
import DocumentPermissionImpact from './DocumentPermissionImpact';
jest.mock('axios');
beforeEach(() => jest.resetAllMocks());
test('discloses expired access and partial coverage without offering a false revoke action', async () => {
  axios.get.mockResolvedValue({ data: { permissionState: 'expired', actionRequired: true, complete: false, limit: 1000,
    references: { questions: 3, publiclyEligibleQuestions: 3, practiceSessions: 2, generatedMocks: 1, answerCaches: 0, solutions: 0, attempts: 2 },
    checkedAt: '2026-11-28T00:00:00Z', limitations: ['Explicit stored links only.'] } });
  render(<DocumentPermissionImpact paperId="paper" />);
  expect(axios.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check published-content impact' }));
  expect(await screen.findByText(/Revocation enforcement is not yet implemented/)).toBeInTheDocument();
  expect(screen.getByText(/Partial report/)).toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled(); expect(axios.put).not.toHaveBeenCalled();
});
test('request failure is visible rather than showing zero impact', async () => {
  axios.get.mockRejectedValue(new Error('offline'));
  render(<DocumentPermissionImpact paperId="paper" />);
  fireEvent.click(screen.getByRole('button', { name: 'Check published-content impact' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not inspect linked content');
  expect(screen.queryByText('Linked practice sessions')).not.toBeInTheDocument();
});

test('enforced reports explain restriction without claiming deletion of progress', async () => {
  axios.get.mockResolvedValue({ data: { permissionState: 'expired', actionRequired: true, enforcementImplemented: true, complete: true,
    references: {}, checkedAt: '2026-11-28T00:00:00Z', limitations: [] } });
  render(<DocumentPermissionImpact paperId="paper" />);
  fireEvent.click(screen.getByRole('button', { name: 'Check published-content impact' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Historical records and progress are retained');
  expect(screen.queryByText(/not yet implemented/)).not.toBeInTheDocument();
});
