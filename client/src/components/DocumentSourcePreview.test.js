import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import axios from 'axios';
import DocumentSourcePreview from './DocumentSourcePreview';
jest.mock('axios');
jest.mock('./DocumentPdfCanvas', () => ({ url, page, onPageCount, savedFigureRegion, cropping, onCrop }) => {
  const React = require('react');
  React.useEffect(() => { onPageCount?.(3); }, [url, onPageCount]);
  return <div title={`Original paper, page ${page}`} data-url={url} data-crop={savedFigureRegion?.caption || ''}>{cropping && <button onClick={() => onCrop([0.1, 0.2, 0.8, 0.6])}>Simulate diagram drag</button>}</div>;
});

test('saved crop is passed only for the matching PDF, page and coordinate space', async () => {
  const hash = 'a'.repeat(64);
  axios.get.mockResolvedValue({ data: new Blob(['%PDF-1.7']), headers: { 'x-source-sha256': hash } });
  const region = { sourceSha256: hash, page: 1, rect: [0, 0, 1, 1], caption: 'Diagram', coordinateSpace: 'rendered-page-normalized' };
  const view = render(<DocumentSourcePreview paperId="paper" candidate={{ figureRegion: region }} />);
  expect(await screen.findByTitle('Original paper, page 1')).toHaveAttribute('data-crop', 'Diagram');
  for (const patch of [{ sourceSha256: 'b'.repeat(64) }, { page: 2 }, { coordinateSpace: 'unknown' }]) {
    view.rerender(<DocumentSourcePreview paperId="paper" candidate={{ figureRegion: { ...region, ...patch } }} />);
    expect(screen.getByTitle('Original paper, page 1')).toHaveAttribute('data-crop', '');
  }
});
beforeEach(() => {
  jest.resetAllMocks();
  URL.createObjectURL = jest.fn(() => 'blob:test-pdf');
  URL.revokeObjectURL = jest.fn();
});
test('fetches once with headers, jumps pages locally and releases PDF on close', async () => {
  axios.get.mockResolvedValue({ data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }) });
  const view = render(<DocumentSourcePreview paperId="paper" page={2} />);
  const iframe = await screen.findByTitle('Original paper, page 2');
  expect(iframe).toHaveAttribute('data-url', 'blob:test-pdf');
  expect(axios.get.mock.calls[0][0]).toMatch(/\/paper\/paper\/source$/);
  expect(axios.get.mock.calls[0][1].responseType).toBe('blob');
  view.rerender(<DocumentSourcePreview paperId="paper" page={3} />);
  expect(screen.getByTitle('Original paper, page 3')).toHaveAttribute('data-url', 'blob:test-pdf');
  expect(axios.get).toHaveBeenCalledTimes(1);
  view.unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-pdf');
  expect(axios.get.mock.calls[0][1].signal.aborted).toBe(true);
});
test('failed load offers retry without creating a document URL', async () => {
  axios.get.mockRejectedValueOnce(new Error('Forbidden')).mockResolvedValueOnce({ data: new Blob(['%PDF-1.7']) });
  render(<DocumentSourcePreview paperId="paper" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Check document display permission');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry PDF preview' }));
  await waitFor(() => expect(screen.getByTitle('Original paper, page 1')).toBeInTheDocument());
});

test('browses unreferenced pages without refetching and respects document boundaries', async () => {
  axios.get.mockResolvedValue({ data: new Blob(['%PDF-1.7']) });
  const onPageChange = jest.fn();
  render(<DocumentSourcePreview paperId="paper" onPageChange={onPageChange} />);
  await screen.findByTitle('Original paper, page 1');
  await screen.findByText('of 3');
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(screen.getByTitle('Original paper, page 2')).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'blob:test-pdf#page=2&view=FitH');
  fireEvent.change(screen.getByLabelText('PDF page'), { target: { value: '3' } });
  fireEvent.submit(screen.getByRole('form', { name: 'PDF page navigation' }));
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  expect(onPageChange.mock.calls.map(args => args[0])).toEqual([2, 3]);
  expect(axios.get).toHaveBeenCalledTimes(1);
});

test('invalid page input retains the current page and a new source reference resets navigation', async () => {
  axios.get.mockResolvedValue({ data: new Blob(['%PDF-1.7']) });
  const view = render(<DocumentSourcePreview paperId="paper" page={2} />);
  await screen.findByTitle('Original paper, page 2');
  await screen.findByText('of 3');
  for (const value of ['', '0', '4', '1.5']) {
    fireEvent.change(screen.getByLabelText('PDF page'), { target: { value } });
    fireEvent.submit(screen.getByRole('form', { name: 'PDF page navigation' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole page number from 1 to 3.');
    expect(screen.getByTitle('Original paper, page 2')).toBeInTheDocument();
  }
  view.rerender(<DocumentSourcePreview paperId="paper" page={1} />);
  expect(screen.getByLabelText('PDF page')).toHaveValue(1);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('out-of-range saved page can be corrected with navigation', async () => {
  axios.get.mockResolvedValue({ data: new Blob(['%PDF-1.7']) });
  render(<DocumentSourcePreview paperId="paper" page={20} />);
  await screen.findByTitle('Original paper, page 20');
  await screen.findByText('of 3');
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
  expect(screen.getByTitle('Original paper, page 3')).toBeInTheDocument();
});

test('a selected diagram is attached with the source hash and current revision', async () => {
  const hash = 'a'.repeat(64), onSaveRegion = jest.fn();
  axios.get.mockResolvedValue({ data: new Blob(['%PDF']), headers: { 'x-source-sha256': hash } });
  render(<DocumentSourcePreview paperId="paper" candidate={{ _id: 'q', revision: 4, reviewStatus: 'pending', payload: { questionNumber: '2' } }} onSaveRegion={onSaveRegion} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Crop a diagram' }));
  expect(screen.getByRole('button', { name: 'Crop and attach diagram' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Simulate diagram drag' }));
  fireEvent.click(screen.getByRole('button', { name: 'Crop and attach diagram' }));
  expect(onSaveRegion).toHaveBeenCalledWith({ revision: 4, page: 1, rect: [0.1, 0.2, 0.8, 0.6], sourceSha256: hash, caption: 'Diagram for question 2' });
});
