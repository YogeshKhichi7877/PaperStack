import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import DocumentPermissions from './DocumentPermissions';
jest.mock('axios');
beforeEach(() => jest.resetAllMocks());
const open = () => fireEvent.click(screen.getByText('Document permissions'));
test('missing permissions default to denied and save only explicit grants', async () => {
  const onSaved = jest.fn();
  axios.put.mockResolvedValue({ data: { paper: { documentPermissions: { allowExtraction: true } } } });
  render(<DocumentPermissions paperId="paper" permissions={null} onSaved={onSaved} />); open();
  screen.getAllByRole('checkbox').forEach(box => expect(box).not.toBeChecked());
fireEvent.click(screen.getByLabelText('Allow extraction (existing authorization)'));
  fireEvent.change(screen.getByLabelText('Permission source or reference'), { target: { value: 'Written permission reference 123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(axios.put.mock.calls[0][1]).toEqual({
  allowStorage: false,
  allowExtraction: true,
  allowExternalAi: false,
  allowOriginalDisplay: false,
  allowQuestionPublication: false,
  allowDerivedPractice: false,
  permissionSource: 'Written permission reference 123',
  permissionExpiresAt: null
});
});
test('invalid expiry cannot be saved and a failed request retains the draft', async () => {
  axios.put.mockRejectedValue(new Error('offline'));
  render(<DocumentPermissions paperId="paper" permissions={{ permissionSource: 'Existing reference' }} onSaved={jest.fn()} />); open();
  const expiry = screen.getByLabelText('Expiry (optional, with timezone)');
  fireEvent.change(expiry, { target: { value: 'tomorrow' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }));
  expect(axios.put).not.toHaveBeenCalled();
  fireEvent.change(expiry, { target: { value: '2027-12-31T23:59:00+05:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }));
  expect(await screen.findByText(/Could not save permissions/)).toBeInTheDocument();
  expect(expiry).toHaveValue('2027-12-31T23:59:00+05:30');
  expect(axios.put.mock.calls[0][1].permissionExpiresAt).toBe('2027-12-31T18:29:00.000Z');
});
