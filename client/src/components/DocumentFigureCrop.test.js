import React from 'react';
import { render, screen } from '@testing-library/react';
import DocumentFigureCrop, { cropPixels } from './DocumentFigureCrop';

test('rounds outward without dropping edge pixels and rejects unsafe rectangles', () => {
  expect(cropPixels([0.101, 0.101, 0.899, 0.899], 100, 100)).toEqual({ x: 10, y: 10, width: 80, height: 80 });
  expect(cropPixels([0, 0, 1, 1], 1600, 800)).toEqual({ x: 0, y: 0, width: 1600, height: 800 });
  for (const rect of [null, [], [0, 0, 0, 1], [-1, 0, 1, 1], [0, 0, 2, 1], [0, NaN, 1, 1]]) expect(cropPixels(rect, 100, 100)).toBeNull();
  expect(cropPixels([0, 0, 1, 1], 1601, 100)).toBeNull();
});

test('copies only saved source pixels, updates the crop, and clears pixels on unmount', () => {
  const drawImage = jest.fn();
  const spy = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage });
  try {
    const source = document.createElement('canvas'); source.width = 100; source.height = 200;
    const region = { rect: [0.1, 0.1, 0.9, 0.5], caption: 'Circuit' };
    const { rerender, unmount } = render(<DocumentFigureCrop sourceCanvas={source} region={region} />);
    expect(drawImage).toHaveBeenLastCalledWith(source, 10, 20, 80, 80, 0, 0, 80, 80);
    const target = screen.getByRole('img', { name: 'Saved figure: Circuit' });
    rerender(<DocumentFigureCrop sourceCanvas={source} region={{ ...region, rect: [0, 0, 1, 1] }} />);
    expect(target.width).toBe(100); expect(target.height).toBe(200);
    unmount(); expect(target.width).toBe(0); expect(target.height).toBe(0);
  } finally { spy.mockRestore(); }
});

test('unavailable canvas fails visibly without retaining an old image', () => {
  const spy = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    const source = document.createElement('canvas');
    render(<DocumentFigureCrop sourceCanvas={source} region={{ rect: [0, 0, 1, 1], caption: 'Diagram' }} />);
    expect(screen.getByRole('alert').textContent).toMatch(/Could not preview/);
  } finally { spy.mockRestore(); }
});
