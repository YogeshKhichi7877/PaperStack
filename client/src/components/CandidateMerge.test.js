import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CandidateMerge from './CandidateMerge';
const candidates = [0, 1].map(i => ({ _id: `id${i}`, revision: i, runId: 'run', reviewStatus: 'pending', payload: { version: 'v1', questionNumber: `2(${i + 1})`, questionText: i ? '(ii) Prove α ≤ β.' : '(i) Find x².' } }));
function select() {
  fireEvent.click(screen.getByText('Combine separated subparts'));
  fireEvent.change(screen.getByLabelText('First draft'), { target: { value: 'id0' } });
  fireEvent.change(screen.getByLabelText('Second draft'), { target: { value: 'id1' } });
  fireEvent.change(screen.getByLabelText('Combined question number'), { target: { value: '2' } });
}
test('preview preserves full text; swap changes request order and includes revisions', () => {
  const onMerge = jest.fn(); render(<CandidateMerge candidates={candidates} onMerge={onMerge} />); select();
  expect(screen.getByRole('region', { name: 'Combined question preview' }).querySelector('p').textContent).toBe('(i) Find x².\n\n(ii) Prove α ≤ β.');
  fireEvent.click(screen.getByRole('button', { name: 'Swap order' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save combined draft for review' }));
  expect(onMerge).toHaveBeenCalledWith({ questionNumber: '2', candidates: [{ id: 'id1', revision: 1 }, { id: 'id0', revision: 0 }] });
});
test('duplicate and cross-run choices cannot be saved', () => {
  const { rerender } = render(<CandidateMerge candidates={candidates} />); select();
  fireEvent.change(screen.getByLabelText('Second draft'), { target: { value: 'id0' } });
  expect(screen.getByRole('button', { name: 'Save combined draft for review' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Second draft'), { target: { value: 'id1' } });
  rerender(<CandidateMerge candidates={[candidates[0], { ...candidates[1], runId: 'other' }]} />);
  expect(screen.getByRole('button', { name: 'Save combined draft for review' })).toBeDisabled();
});
test('published or superseded drafts are excluded; unsaved editor work disables merging', () => {
  const { rerender } = render(<CandidateMerge candidates={[candidates[0], { ...candidates[1], reviewStatus: 'superseded' }]} />);
  expect(screen.queryByText('Combine separated subparts')).not.toBeInTheDocument();
  rerender(<CandidateMerge candidates={candidates} busy />);
  fireEvent.click(screen.getByText('Combine separated subparts'));
  expect(screen.getByLabelText('First draft')).toBeDisabled();
});
