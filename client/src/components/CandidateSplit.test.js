import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CandidateSplit, { savedTextOffset } from './CandidateSplit';
const text = 'Q1. Find x².\n(i) Explain.\n\nQ2. Prove α ≤ β.';
const candidate = { revision: 3, reviewStatus: 'pending', payload: { questionText: text } };
test('Windows line endings retain exact saved-text offsets despite textarea normalization', () => {
  const original = 'Q1. α\r\n\r\nQ2. β';
  expect(savedTextOffset(original, original.replace(/\r\n/g, '\n').indexOf('Q2'))).toBe(original.indexOf('Q2'));
});
test('cursor split previews exact pieces and sends only offset, numbers and revision', () => {
  const save = jest.fn(); render(<CandidateSplit candidate={candidate} onSplit={save} />);
  fireEvent.click(screen.getByText('Separate wrongly combined questions'));
  const area = screen.getByLabelText('Saved text — place split cursor');
  expect(area).toHaveAttribute('readonly'); area.setSelectionRange(text.indexOf('Q2'), text.indexOf('Q2'));
  fireEvent.click(screen.getByRole('button', { name: 'Preview split at cursor' }));
  const previews = [1, 2].map(i => screen.getByRole('region', { name: `Split question ${i} preview` }).querySelector('p').textContent);
  expect(previews.join('')).toBe(text);
  fireEvent.change(screen.getByLabelText('Question 1 number'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Question 2 number'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save two drafts for review' }));
  expect(save).toHaveBeenCalledWith({ revision: 3, offset: text.indexOf('Q2'), questionNumbers: ['1', '2'] });
});
test('empty sides and duplicate numbers cannot be submitted', () => {
  render(<CandidateSplit candidate={candidate} />); fireEvent.click(screen.getByText('Separate wrongly combined questions'));
  const area = screen.getByLabelText('Saved text — place split cursor'); area.setSelectionRange(0, 0);
  fireEvent.click(screen.getByRole('button', { name: 'Preview split at cursor' }));
  expect(screen.getByRole('button', { name: 'Save two drafts for review' })).toBeDisabled();
  area.setSelectionRange(text.indexOf('Q2'), text.indexOf('Q2')); fireEvent.click(screen.getByRole('button', { name: 'Preview split at cursor' }));
  for (const i of [1, 2]) fireEvent.change(screen.getByLabelText(`Question ${i} number`), { target: { value: '1' } });
  expect(screen.getByRole('button', { name: 'Save two drafts for review' })).toBeDisabled();
});
test('published parents have no split controls and busy editors disable them', () => {
  const { rerender } = render(<CandidateSplit candidate={{ ...candidate, reviewStatus: 'approved' }} />);
  expect(screen.queryByText('Separate wrongly combined questions')).not.toBeInTheDocument();
  rerender(<CandidateSplit candidate={candidate} busy />); fireEvent.click(screen.getByText('Separate wrongly combined questions'));
  expect(screen.getByRole('button', { name: 'Preview split at cursor' })).toBeDisabled();
});
