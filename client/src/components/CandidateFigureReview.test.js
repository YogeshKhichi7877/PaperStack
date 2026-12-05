import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import CandidateFigureReview from './CandidateFigureReview';
import ExtractionPaperReview from './ExtractionPaperReview';
jest.mock('axios');
jest.mock('./QuestionText', () => ({ children }) => <div>{children}</div>);
const candidate = { _id: 'candidate', revision: 2, reviewStatus: 'pending', payload: { questionNumber: '2', questionText: 'Find current.', validationIssues: ['MISSING_FIGURE'] } };

test('a figure resolution needs a written note and retains it for failed saves', () => {
  const onSave = jest.fn();
  render(<CandidateFigureReview candidate={candidate} onSave={onSave} />);
  expect(screen.getByText('Missing figure — publication blocked')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Record as resolved' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Figure review note'), { target: { value: 'No supplied figure needed; students draw their own circuit.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Record as resolved' }));
  expect(onSave).toHaveBeenCalledWith('resolved', 'No supplied figure needed; students draw their own circuit.');
  expect(screen.getByLabelText('Figure review note')).toHaveValue('No supplied figure needed; students draw their own circuit.');
});
test('reviewed candidates show the decision without editing controls', () => {
  render(<CandidateFigureReview candidate={{ ...candidate, reviewStatus: 'approved', figureReview: { status: 'resolved', note: 'Checked original PDF.' } }} />);
  expect(screen.getByText('Last decision: resolved. Checked original PDF.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});
test('admin screen blocks approval and saves a revision-bound decision before enabling it', async () => {
  axios.get.mockResolvedValueOnce({ data: { candidates: [candidate], permissions: {allowQuestionPublication:true,allowDerivedPractice:true} } });
  render(<ExtractionPaperReview paper={{_id:"paper",title:"Exam",acceptedQuestions:[]}} onChanged={jest.fn()} />);
  expect(await screen.findByRole('button', { name: 'Accept & publish' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Delete draft' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Figure review note'), { target: { value: 'Checked the original; no figure is supplied or needed.' } });
  axios.post.mockResolvedValueOnce({ data: { candidate: {...candidate,revision:3,figureReview:{status:'resolved'}} } });
  axios.get.mockResolvedValueOnce({ data: { candidates: [{ ...candidate, revision: 3, figureReview: { status: 'resolved', note: 'Checked the original; no figure is supplied or needed.' } }] } });
  fireEvent.click(screen.getByRole('button', { name: 'Record as resolved' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Accept & publish' })).toBeEnabled());
  expect(axios.post.mock.calls[0][0]).toMatch(/candidate\/figure-review$/);
  expect(axios.post.mock.calls[0][1]).toEqual({ revision: 2, status: 'resolved', note: 'Checked the original; no figure is supplied or needed.' });
});
