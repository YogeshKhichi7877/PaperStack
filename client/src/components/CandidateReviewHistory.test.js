import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import CandidateReviewHistory from './CandidateReviewHistory';

const before = { questionNumber: '2', questionText: '(i) Find x².\n(ii) Prove α ≤ β.', marks: null, pageStart: 1, pageEnd: 2 };
const after = { ...before, marks: 0, questionText: '(i) Find x² + 1.\n(ii) Prove α ≤ β.' };
const candidate = { payload: after, audit: [
  { action: 'created', actor: 'admin-one', at: '2026-11-28T05:00:00Z', after: before },
  { action: 'edit', actor: 'admin-two', at: '2026-11-28T06:00:00Z', before, after },
  { action: 'approve', actor: 'admin-three', at: '2026-11-28T07:00:00Z', before: 'pending', after: 'approved' },
] };
function open() { fireEvent.click(screen.getByRole('button', { name: /^Review history/ })); }

test('history starts collapsed and shows saved actions newest first with actors and times', () => {
  render(<CandidateReviewHistory candidate={candidate} />);
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  open();
  const rows = screen.getAllByRole('listitem');
  expect(within(rows[0]).getByText('Approved and published')).toBeInTheDocument();
  expect(within(rows[0]).getByText(/By admin-three/)).toBeInTheDocument();
  expect(rows[0].querySelector('time')).toHaveAttribute('datetime', '2026-11-28T07:00:00.000Z');
  expect(within(rows[0]).getByText('Review status: pending → approved')).toBeInTheDocument();
  expect(within(rows[2]).getByText('Draft created')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Hide review history/ }));
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
});

test('correction comparison preserves exact subparts, symbols and zero marks', () => {
  render(<CandidateReviewHistory candidate={candidate} />); open();
  fireEvent.click(screen.getByText('Compare saved correction'));
  const old = screen.getByRole('region', { name: 'Before correction' });
  const next = screen.getByRole('region', { name: 'After correction' });
  expect(old.querySelectorAll('dd')[1].textContent).toBe(before.questionText);
  expect(next.querySelectorAll('dd')[1].textContent).toBe(after.questionText);
  expect(within(next).getByText('0')).toBeInTheDocument();
  expect(within(old).getByText('Not recorded')).toBeInTheDocument();
  expect(within(next).getByText('Full question and subparts · Changed')).toBeInTheDocument();
});

test('missing audit and missing snapshots are reported without inventing history', () => {
  const { rerender } = render(<CandidateReviewHistory candidate={{ payload: before }} />); open();
  expect(screen.getByText('No admin actions recorded for this candidate yet.')).toBeInTheDocument();
  rerender(<CandidateReviewHistory candidate={{ payload: before, audit: [{ action: 'edit', at: 'bad-date' }] }} />);
  expect(screen.getByText(/Unknown admin.*Time not recorded/)).toBeInTheDocument();
  expect(screen.getByText('A saved snapshot is unavailable for this action.')).toBeInTheDocument();
});

test('long histories reveal older actions in bounded groups without changing input', () => {
  const audit = Array.from({ length: 21 }, (_, i) => ({ action: 'reject', actor: `reviewer-${i}`, before: 'pending', after: 'rejected' }));
  render(<CandidateReviewHistory candidate={{ payload: before, audit }} />); open();
  expect(screen.getAllByRole('listitem')).toHaveLength(10);
  fireEvent.click(screen.getByRole('button', { name: 'Show older actions' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Show older actions' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(21);
  expect(screen.queryByRole('button', { name: 'Show older actions' })).not.toBeInTheDocument();
  expect(audit[0].actor).toBe('reviewer-0');
});

test('stored HTML is rendered as text and never creates executable elements', () => {
  const { container } = render(<CandidateReviewHistory candidate={{ payload: before, audit: [{ action: 'created', actor: '<img src=x>', after: { ...before, questionText: '<script>alert(1)</script>' } }] }} />);
  open();
  expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
  expect(container.querySelector('script, img')).toBeNull();
});

test('figure decisions show their recorded rationale and status transition', () => {
  render(<CandidateReviewHistory candidate={{ payload: before, audit: [{ action: 'figure_review', actor: 'reviewer',
    before: { status: 'missing' }, after: { status: 'resolved', note: 'Students draw the diagram themselves.' } }] }} />);
  open();
  expect(screen.getByText('Figure review recorded')).toBeInTheDocument();
  expect(screen.getByText('Figure status: missing → resolved. Students draw the diagram themselves.')).toBeInTheDocument();
});
