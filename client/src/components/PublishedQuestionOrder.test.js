import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axios from 'axios';
import PublishedQuestionOrder from './PublishedQuestionOrder';
jest.mock('axios');
const questions = [{ id: 'one', sequence: 1, number: '1', preview: 'First question' }, { id: 'two', sequence: 2, number: '2', preview: 'Second question' }];
beforeEach(() => { jest.resetAllMocks(); axios.get.mockResolvedValue({ data: { revision: 0, questions } }); });
async function open() { render(<PublishedQuestionOrder paperId="paper" />); fireEvent.click(screen.getByRole('button', { name: 'Order published questions' })); await screen.findByText('First question'); }
test('moves questions and sends original sequences as stale-list guards', async () => {
  await open(); expect(screen.getByRole('button', { name: 'Move question 1 at position 1 up' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Move question 1 at position 1 down' }));
  expect(within(screen.getAllByRole('listitem')[0]).getByText('Second question')).toBeInTheDocument();
  axios.put.mockResolvedValue({ data: { revision: 1, changed: true } });
  fireEvent.click(screen.getByRole('button', { name: 'Save question order' }));
  await screen.findByText('Question order saved.');
  expect(axios.put.mock.calls[0][1]).toEqual({ revision: 0, questions: [{ id: 'two', sequence: 2 }, { id: 'one', sequence: 1 }] });
  expect(screen.getByRole('button', { name: 'Save question order' })).toBeDisabled();
});
test('conflicts preserve proposed order and offer explicit reload', async () => {
  await open(); fireEvent.click(screen.getByRole('button', { name: 'Move question 1 at position 1 down' }));
  axios.put.mockRejectedValue({ response: { data: { error: 'The question list changed. Reload before saving.' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Save question order' }));
  await screen.findByText('The question list changed. Reload before saving.');
  expect(within(screen.getAllByRole('listitem')[0]).getByText('Second question')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Discard changes and reload' }));
  await waitFor(() => expect(within(screen.getAllByRole('listitem')[0]).getByText('First question')).toBeInTheDocument());
});
test('empty bank is shown explicitly without enabling save', async () => {
  axios.get.mockResolvedValue({ data: { revision: 0, questions: [] } });
  render(<PublishedQuestionOrder paperId="paper" />); fireEvent.click(screen.getByRole('button', { name: 'Order published questions' }));
  await screen.findByText('No published question records yet. Approve drafts first.');
  expect(screen.getByRole('button', { name: 'Save question order' })).toBeDisabled();
});
