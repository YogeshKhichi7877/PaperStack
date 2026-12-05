import React, { useEffect, useRef, useState } from 'react';

export function cropPixels(rect, width, height) {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    || rect[2] <= rect[0] || rect[3] <= rect[1] || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 1600 || height > 1600) return null;
  const x = Math.floor(rect[0] * width), y = Math.floor(rect[1] * height);
  return { x, y, width: Math.ceil(rect[2] * width) - x, height: Math.ceil(rect[3] * height) - y };
}

export default function DocumentFigureCrop({ sourceCanvas, region }) {
  const canvas = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const target = canvas.current;
    setError('');
    const box = cropPixels(region.rect, sourceCanvas.width, sourceCanvas.height);
    try {
      if (!box) throw new Error('Invalid crop');
      target.width = box.width; target.height = box.height;
      const context = target.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.drawImage(sourceCanvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    } catch (_) {
      target.width = 0; target.height = 0;
      setError('Could not preview this region. Check the original page and save the region again.');
    }
    return () => { target.width = 0; target.height = 0; };
  }, [sourceCanvas, region]);
  return <figure className="document-figure-crop">
    <figcaption><strong>Saved figure preview</strong><p>{region.caption}</p></figcaption>
    {error && <p role="alert">{error}</p>}
    <canvas ref={canvas} role="img" aria-label={`Saved figure: ${region.caption}`} hidden={Boolean(error)} style={{ maxWidth: '100%', height: 'auto' }} />
    <p>Check that the full diagram and every label are visible. This preview is for admin review only; it is not attached to the student question.</p>
  </figure>;
}
