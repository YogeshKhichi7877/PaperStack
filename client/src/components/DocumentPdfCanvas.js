import React, { useEffect, useRef, useState } from 'react';
import { sourceRegions } from './documentSourceRegions';
import DocumentFigureCrop from './DocumentFigureCrop';

export default function DocumentPdfCanvas({ url, page, regions, onPageCount, figureRegion, savedFigureRegion, cropping = false, onCrop }) {
  const host = useRef(null);
  const dragStart = useRef(null);
  const point = event => {
    const box = event.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)), Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))];
  };
  const moveCrop = event => {
    if (!dragStart.current) return;
    const [x, y] = point(event), [sx, sy] = dragStart.current;
    onCrop?.(Math.abs(x - sx) > 0.005 && Math.abs(y - sy) > 0.005 ? [Math.min(x, sx), Math.min(y, sy), Math.max(x, sx), Math.max(y, sy)] : null);
  };
  const [pdf, setPdf] = useState(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [text, setText] = useState('');
  const [geometry, setGeometry] = useState(null);
  const [showRegions, setShowRegions] = useState(true);
  const [rendered, setRendered] = useState(null);
  const highlights = sourceRegions(regions, page, geometry);
  useEffect(() => {
    let disposed = false, task;
    setPdf(null); setError(''); setRendered(null);
    import('pdfjs-dist/webpack.mjs').then(module => {
      if (disposed) return;
      task = module.getDocument({ url, isEvalSupported: false });
      task.promise.then(document => { if (!disposed) { setPdf(document); onPageCount?.(document.numPages); } }).catch(() => {
        if (!disposed) setError('Could not read this PDF. Use the separate-tab link or retry the preview.');
      });
    }).catch(() => { if (!disposed) setError('Could not start the PDF renderer. Retry the preview.'); });
    return () => { disposed = true; if (task) task.destroy().catch(() => {}); };
  }, [url, onPageCount]);
  useEffect(() => {
    if (!pdf) return;
    let disposed = false, renderTask;
    const container = host.current;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', `Original paper, page ${page}`);
    canvas.setAttribute('role', 'img');
    container.replaceChildren(canvas);
    setReady(false); setError(''); setText(''); setGeometry(null); setRendered(null);
    if (page > pdf.numPages) {
      setError(`This PDF has ${pdf.numPages} pages. Check the candidate's source page reference.`);
      return () => container.replaceChildren();
    }
    pdf.getPage(page).then(async source => {
      if (disposed) return;
      const base = source.getViewport({ scale: 1 });
      setGeometry({ width: base.width, height: base.height, rotation: base.rotation,
        cropped: source.view[0] !== 0 || source.view[1] !== 0 });
      // Bound memory even for unusually large PDF page dimensions.
      const scale = Math.min(2, 1600 / Math.max(base.width, base.height));
      const viewport = source.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      renderTask = source.render({ canvasContext: canvas.getContext('2d'), viewport });
      await renderTask.promise;
      if (disposed) return;
      setReady(true);
      setRendered({ canvas, page, url });
      const content = await source.getTextContent();
      if (!disposed) setText(content.items.map(item => item.str || '').join(' '));
    }).catch(error => {
      if (!disposed && error.name !== 'RenderingCancelledException') setError('Could not render this page. Use the separate-tab link to check the original.');
    });
    return () => { disposed = true; renderTask?.cancel(); container.replaceChildren(); };
  }, [pdf, page, url]);
  return <>
    {error ? <p role="alert">{error}</p> : !ready && <p role="status">Rendering PDF page…</p>}
    {ready && <p>{highlights.boxes.length > 0 ? <label><input type="checkbox" checked={showRegions} onChange={event => setShowRegions(event.target.checked)} /> Highlight {highlights.boxes.length} source regions on this page</label> : 'No reliable source regions available for this page. Compare the full page manually.'}
      {highlights.unresolved > 0 && <span> {highlights.unresolved} source regions could not be aligned safely.</span>}</p>}
    <div className="document-page-frame" hidden={Boolean(error)}>
      <div ref={host} className="document-page-canvas" data-rendered={ready ? 'true' : 'false'} />
      {ready && showRegions && <div className="document-region-layer" aria-hidden="true">{highlights.boxes.map((box, index) => <span key={index} className="document-region-box" style={box} />)}</div>}
      {ready && figureRegion && <div className="document-region-layer" aria-hidden="true"><span className="document-region-box document-figure-region" style={{ left: `${figureRegion[0] * 100}%`, top: `${figureRegion[1] * 100}%`, width: `${(figureRegion[2] - figureRegion[0]) * 100}%`, height: `${(figureRegion[3] - figureRegion[1]) * 100}%` }} /></div>}
      {ready && cropping && <div aria-label="Drag to select diagram" style={{ position: 'absolute', inset: 0, cursor: 'crosshair', touchAction: 'none', zIndex: 5 }}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); dragStart.current = point(event); onCrop?.(null); }}
        onPointerMove={moveCrop} onPointerUp={event => { moveCrop(event); dragStart.current = null; }}
        onPointerCancel={() => { dragStart.current = null; onCrop?.(null); }} />}
    </div>
    {ready && <details><summary>Page text (accessibility)</summary><p>{text || 'No embedded text on this page. Read the scanned original visually.'}</p></details>}
    {ready && !error && savedFigureRegion && rendered?.page === page && rendered?.url === url && <DocumentFigureCrop sourceCanvas={rendered.canvas} region={savedFigureRegion} />}
  </>;
}
