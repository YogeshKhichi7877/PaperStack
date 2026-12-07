import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Images, FolderOpen, ScanLine, Crop, Layers, ShieldCheck, FileText, X, RotateCw, Trash2, ChevronUp, ChevronDown, Check, Zap, Plus } from 'lucide-react';
import { registerScannerOcrSource } from '../../services/scannerOcrSource';
import ScannerCrop from './ScannerCrop';
import wordmark from './paperstack-wordmark.png';
import { makePdf } from './scannerPdf';
import ScannerPdfReview from './ScannerPdfReview';
import useLivePaperGuide from './useLivePaperGuide';
import { detectPaper, processPaper, fullCorners } from './scannerVision';

// Local scanner limits, independent of the upload API's file-size limit.
const MAX_PAGES = 4;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 2600;

async function withImage(blob, action) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Image format could not be opened. Try JPG or PNG.'));
      image.src = url;
    });
    return await action(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function prepareImage(file, rotate = false) {
  return withImage(file, async image => {
    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = rotate ? height : width;
    canvas.height = rotate ? width : height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is unavailable in this browser.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (rotate) {
        ctx.translate(height, 0);
        ctx.rotate(Math.PI / 2);
      }
      ctx.drawImage(image, 0, 0, width, height);
      return await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare image.')), 'image/jpeg', 0.94);
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  });
}

function PagePreview({ page, index }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(page.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [page.blob]);
  return url ? <img src={url} alt={`Scanned page ${index + 1}`} /> : null;
}

export default function DocumentScanner({ onComplete, onClose }) {
  const [pages, setPages] = useState([]);
  const [pdf, setPdf] = useState(null);
  const [finishMode, setFinishMode] = useState('clean');
  const [editingId, setEditingId] = useState(null);
  const editing = pages.find(page => page.id === editingId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cameraState, setCameraState] = useState('off');
  const [cameraReady, setCameraReady] = useState(false);
  const [autoCapture, setAutoCapture] = useState(false);
  const [devices, setDevices] = useState([]);
  const [activeDevice, setActiveDevice] = useState('');
  const videoRef = useRef(null);
  const cameraDialogRef = useRef(null);
  const streamRef = useRef(null);
  const cameraSession = useRef(0);
  const cameraRef = useRef(null);
  const galleryRef = useRef(null);
  const nextId = useRef(0);
  const lock = useRef(false);
  const alive = useRef(true);
  const guide = useLivePaperGuide({
    videoRef,
    enabled: cameraState === 'live' && cameraReady && !busy && !editing && pages.length < MAX_PAGES,
    armed: autoCapture,
    onCapture: capturePage,
    cameraSession,
    lock,
  });

  // Release all tracks, including requests that resolve after closing.
  useEffect(() => {
    alive.current = true;
    const release = () => {
      cameraSession.current += 1;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };
    const onPageHide = () => {
      release();
      if (alive.current) {
        setCameraState('off');
        setCameraReady(false);
        setAutoCapture(false);
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      alive.current = false;
      window.removeEventListener('pagehide', onPageHide);
      release();
    };
  }, []);

  const stopCamera = useCallback(() => {
    cameraSession.current += 1;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
    setAutoCapture(false);
    setCameraState('off');
  }, []);

  // Keep the video mounted while opening the camera. The portal avoids
  // clipping by the contribution page's layout and stacking contexts.
  const cameraOpen = cameraState !== 'off';
  useEffect(() => {
    if (!cameraOpen) return undefined;
    const oldOverflow = document.body.style.overflow;
    const oldFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    cameraDialogRef.current?.focus();
    const onKey = event => {
      if (event.key === 'Escape' && !lock.current) stopCamera();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener('keydown', onKey);
      if (oldFocus?.isConnected) oldFocus.focus();
    };
  }, [cameraOpen, stopCamera]);

  async function startCamera(deviceId) {
    if (lock.current || pages.length >= MAX_PAGES) return;
    stopCamera();
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Live camera needs HTTPS or localhost and a supported browser. Use Import photos or Device camera instead.');
      return;
    }
    const session = cameraSession.current;
    setCameraState('opening');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1440 },
          ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } })
        }
      });
      if (!alive.current || session !== cameraSession.current || !videoRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      video.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('No video track was returned.');
      track.addEventListener('ended', () => {
        if (!alive.current || session !== cameraSession.current) return;
        stopCamera();
        setError('Camera disconnected. Open it again or import a photo.');
      }, { once: true });
      setActiveDevice(track.getSettings?.().deviceId || deviceId || '');
      setCameraState('live');
      await video.play();
      if (!alive.current || session !== cameraSession.current) return;
      setCameraReady(video.readyState >= 2 && video.videoWidth > 0);
      // Enumeration is optional; a failure must not disable a working camera.
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (alive.current && session === cameraSession.current) {
          setDevices(list.filter(item => item.kind === 'videoinput' && item.deviceId));
        }
      } catch { /* Capture remains available. */ }
    } catch (e) {
      if (!alive.current || session !== cameraSession.current) return;
      stopCamera();
      const messages = {
        NotAllowedError: 'Camera access denied. Allow camera permission for this site and retry.',
        NotFoundError: 'No camera was found. Connect a webcam or import photos.',
        NotReadableError: 'Camera is unavailable. Close other camera apps, check Windows privacy settings, and retry.',
        OverconstrainedError: 'The selected camera is unavailable. Open the camera again to use the default.',
        SecurityError: 'Camera access is blocked by browser or device security settings.'
      };
      setError(messages[e.name] || e.message || 'Could not open the camera. Import photos instead.');
    }
  }

  function capturePage() {
    if (lock.current || !cameraReady || editing || pages.length >= MAX_PAGES) return;
    // Keep auto mode selected after a successful capture.
    run(async () => {
      const video = videoRef.current;
      if (!streamRef.current?.getVideoTracks().some(track => track.readyState === 'live') ||
          !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        throw new Error('Camera is not ready. Open it again.');
      }
      const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Image capture is unavailable in this browser.');
        // Capture the entire video frame; the guide is visual only.
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not capture page.')), 'image/jpeg', 0.94);
        });
        if (!alive.current) return;
        const page = await smartPage(blob);
        if (!alive.current) return;
        guide.markCaptured();
        setPages(old => old.length < MAX_PAGES ? [...old, page] : old);
        if (pages.length + 1 >= MAX_PAGES) stopCamera();
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    });
  }

  async function run(action) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { if (alive.current) setError(e.message || 'Scanner operation failed. Please retry.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }

  function addImages(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    run(async () => {
      const available = MAX_PAGES - pages.length;
      const errors = [];
      const added = [];
      if (files.length > available) errors.push(`Only ${MAX_PAGES} pages are allowed per scan.`);
      for (const file of files.slice(0, available)) {
        try {
          if (file.size > MAX_IMAGE_BYTES) throw new Error('Image exceeds 20 MB.');
          if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) throw new Error('Select a photograph.');
          const blob = await prepareImage(file);
          added.push(await smartPage(blob));
        } catch (e) { errors.push(`${file.name}: ${e.message}`); }
      }
      if (!alive.current) return;
      setPages(old => [...old, ...added]);
      if (errors.length) setError(errors.join(' '));
    });
  }

  function move(index, direction) {
    if (lock.current) return;
    setPages(old => {
      const target = index + direction;
      if (target < 0 || target >= old.length) return old;
      const next = [...old];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function smartPage(original) {
    const base = { id: ++nextId.current, original, blob: original, corners: fullCorners(), mode: 'natural' };
    try {
      const result = await detectPaper(original);
      if (!result.corners || !result.reliable) return { ...base, corners: result.corners || fullCorners(), blurry: result.blurry, notice: 'Paper edges uncertain. Adjust corners or keep full photo.' };
      // Auto-propose a crop; the full photograph is always retained for adjustment.
      const blob = await processPaper(original, result.corners, 'clean');
      return { ...base, blob, corners: result.corners, mode: 'clean', blurry: result.blurry, notice: 'Auto-cropped. Check all edges before continuing.' };
    } catch (e) {
      return { ...base, notice: 'Smart crop unavailable; original retained. Try Adjust crop again.' };
    }
  }

  function rotate(page) {
    run(async () => {
      // Rotate the original and the processed output together; crop geometry follows.
      const original = await prepareImage(page.original, true);
      const blob = page.blob === page.original ? original : await prepareImage(page.blob, true);
      const points = page.corners.map(([x,y]) => [1-y,x]);
      const corners = [points[3],points[0],points[1],points[2]];
      if (alive.current) setPages(old => old.map(p => p.id === page.id ? { ...p, original, blob, corners } : p));
    });
  }

  function applyCrop(corners, mode) {
    if (!editing) return;
    run(async () => {
      const blob = await processPaper(editing.original, corners, mode);
      if (!alive.current) return;
      setPages(old => old.map(p => p.id === editing.id ? { ...p, blob, corners, mode, notice: 'Crop adjusted. Check the preview.' } : p));
      setEditingId(null);
    });
  }

  function restoreOriginal() {
    if (!editing || lock.current) return;
    setPages(old => old.map(p => p.id === editing.id ? { ...p, blob: p.original, corners: fullCorners(), mode: 'natural', notice: 'Full original restored.' } : p));
    setEditingId(null);
  }

  function applyAll() {
    if (!pages.length || editing || pdf) return;
    run(async () => {
      stopCamera();
      const updated = [];
      // Commit only after every page has been processed successfully.
      for (const page of pages) {
        // Do not apply an unconfirmed proposed crop to other pages.
        const corners = page.blob === page.original ? fullCorners() : page.corners;
        const blob = await processPaper(page.original, corners, finishMode);
        if (!alive.current) return;
        updated.push({ ...page, blob, corners, mode: finishMode, notice: 'Finish applied. Check the preview.' });
      }
      if (alive.current) setPages(updated);
    });
  }

  function finish() {
    if (!pages.length || editing || pdf) return;
    run(async () => {
      stopCamera();
      const result = await makePdf(pages);
      if (alive.current) {
        // Only the exact, locally generated PDF gets the image fast path.
        registerScannerOcrSource(result.file, result.previews[0]?.content);
        setPdf(result);
        // Preload only after the camera has stopped; no paper is sent here.
        if (process.env.REACT_APP_BROWSER_OCR_ENABLED === 'true') {
          import('../../services/browserOcrService')
            .then(module => module.prewarmBrowserOCR())
            .catch(() => { /* Normal analysis will retry if needed. */ });
        }
      }
    });
  }

  function confirmPdf() {
    if (!pdf) return;
    run(async () => {
      // Pass exactly the reviewed PDF through the existing upload callback.
      await onComplete(pdf.file);
    });
  }

  if (pdf) return (
    <section className="ps-scanner" aria-label="Review scanned PDF" aria-busy={busy}>
      <ScannerPdfReview file={pdf.file} previews={pdf.previews} busy={busy} onBack={() => setPdf(null)} onConfirm={confirmPdf} />
      {error && <p className="ps-scanner-error" role="alert">{error}</p>}
    </section>
  );

  return (
    <section className="ps-scanner ps-scanner-polished" aria-label="PaperStack document scanner" aria-busy={busy}>
      <header className="ps-scanner-head">
        <div><img className="ps-scanner-wordmark" src={wordmark} alt="PaperStack" /><h3>Scan question paper</h3><p>Capture or import your pages, then turn them into a clean PDF.</p></div>
        <button type="button" disabled={busy} onClick={() => { stopCamera(); onClose(); }}><X size={17} aria-hidden="true" /> Close scanner</button>
      </header>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={addImages} />
      <input ref={galleryRef} type="file" accept="image/*" multiple hidden onChange={addImages} />
      <div className="ps-scan-features" aria-label="Scanner features">
        <span><ScanLine size={16} aria-hidden="true" /> Auto capture</span>
        <span><Crop size={16} aria-hidden="true" /> Smart crop</span>
        <span><Layers size={16} aria-hidden="true" /> Multi-page</span>
        <span><ShieldCheck size={16} aria-hidden="true" /> Local editing</span>
      </div>
      <div className="ps-scanner-actions ps-scan-launch-actions">
        {cameraState === 'off' ? (
          <button className="ps-scanner-primary" type="button" disabled={busy || !!editing || pages.length >= MAX_PAGES} onClick={() => startCamera()}><Camera size={21} aria-hidden="true" /> Open camera</button>
        ) : (
          <button type="button" disabled={busy} onClick={stopCamera}><X size={19} aria-hidden="true" /> Stop camera</button>
        )}
        <button type="button" disabled={busy || !!editing || pages.length >= MAX_PAGES} onClick={() => { stopCamera(); galleryRef.current?.click(); }}><Images size={21} aria-hidden="true" /> Import photos</button>
        <button type="button" disabled={busy || !!editing || pages.length >= MAX_PAGES} onClick={() => { stopCamera(); cameraRef.current?.click(); }}><FolderOpen size={21} aria-hidden="true" /> Device camera / file picker</button>
      </div>
      {createPortal(
      <div ref={cameraDialogRef} className="ps-live-camera ps-camera-fullscreen" hidden={!cameraOpen}
        role="dialog" aria-modal={cameraOpen ? true : undefined} aria-label="PaperStack camera" tabIndex={-1}>
        <header className="ps-camera-topbar">
          <button type="button" disabled={busy} onClick={stopCamera} aria-label="Close camera"><X size={21} aria-hidden="true" /></button>
          <strong>PaperStack Scan</strong>
          <span aria-live="polite">{pages.length}/{MAX_PAGES} pages</span>
        </header>
        <div className="ps-camera-stage">
          <div className="ps-live-frame">
            <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview"
              onLoadedData={() => setCameraReady(Boolean(streamRef.current && videoRef.current?.videoWidth))}
              onPlaying={() => setCameraReady(Boolean(streamRef.current && videoRef.current?.videoWidth))} />
            {guide.corners && !busy && cameraState === 'live' && (
              <svg className="ps-live-outline" viewBox={`0 0 ${guide.width} ${guide.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                <polygon points={guide.corners.map(([x,y]) => `${x*guide.width},${y*guide.height}`).join(' ')}
                  fill="#19bca0" fillOpacity=".09" stroke={guide.stable ? '#39e8c1' : '#ffd17a'} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                {guide.corners.map(([x,y], i) => <circle key={i} cx={x*guide.width} cy={y*guide.height} r={Math.max(3,guide.width*.009)} fill={guide.stable ? '#39e8c1' : '#ffd17a'} stroke="white" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
              </svg>
            )}
          </div>
          {cameraState === 'opening' && <div className="ps-camera-message" role="status">Waiting for camera permission…</div>}
        </div>
        <p className="ps-camera-hint">{busy ? 'Processing captured page…' : guide.message || 'Keep the whole paper in view. Hold steady before capturing.'}</p>
        {cameraState === 'live' && (
          <div className="ps-auto-row">
            <label><input type="checkbox" checked={autoCapture} disabled={busy || !cameraReady || !!editing || (guide.unavailable && !autoCapture) || pages.length >= MAX_PAGES} onChange={event => { if (event.target.checked) guide.armNext(); setAutoCapture(event.target.checked); }} /> Auto capture</label>
            <small>Move to the next sheet after capture. Manual capture is always available.</small>
            {autoCapture && guide.waitingForNext && <button type="button" disabled={busy} onClick={guide.armNext}>Arm next page</button>}
          </div>
        )}
        {devices.length > 1 && cameraState === 'live' && (
          <label className="ps-camera-select">Camera
            <select value={activeDevice} disabled={busy} onChange={event => startCamera(event.target.value)}>
              {!devices.some(device => device.deviceId === activeDevice) && <option value="">Current camera</option>}
              {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
            </select>
          </label>
        )}
        {error && cameraOpen && <p className="ps-camera-error" role="alert">{error}</p>}
        <div className="ps-camera-bottom">
          <div className="ps-camera-thumbnail">
            {pages.length > 0 ? <PagePreview page={pages[pages.length - 1]} index={pages.length - 1} /> : <span>No pages</span>}
          </div>
          <button className="ps-camera-shutter" type="button" aria-label="Capture page" disabled={busy || !!editing || cameraState !== 'live' || !cameraReady || pages.length >= MAX_PAGES} onClick={capturePage}><span /></button>
          <button type="button" className="ps-camera-done" disabled={busy || !pages.length} onClick={stopCamera}><Check size={19} aria-hidden="true" /> Done</button>
        </div>
      </div>, document.body)}
      {error && <p className="ps-scanner-error" role="alert">{error}</p>}
      <div className="ps-scan-progress">
        <p role="status">{busy ? 'Processing…' : `${pages.length} / ${MAX_PAGES} pages ready`}</p>
        <progress max={MAX_PAGES} value={pages.length} aria-label="Pages captured" />
      </div>
      {!pages.length && <div className="ps-scan-empty-state">
        <div className="ps-scan-page-slots" aria-hidden="true">
          {Array.from({ length: MAX_PAGES }, (_, index) => <div key={index}><Plus size={20} /><small>Page {index + 1}</small></div>)}
        </div>
        <div className="ps-scan-empty-copy"><ScanLine size={32} aria-hidden="true" /><div><strong>Your captured pages will appear here</strong><p>Use good light and keep all four corners in view.</p></div></div>
      </div>}
      {editing && <ScannerCrop key={editing.id} page={editing} busy={busy} onApply={applyCrop} onCancel={() => setEditingId(null)} onRestore={restoreOriginal} />}
      <div className="ps-scanner-grid">
        {pages.map((page, index) => (
          <article className="ps-scanner-page" key={page.id}>
            <PagePreview page={page} index={index} />
            <strong>Page {index + 1}</strong>
            <small>{page.notice}</small>
            {page.blurry && <small className="ps-scan-warning">Possible blur — check small text and diagram labels. Retake if needed.</small>}
            <div className="ps-scanner-page-actions">
              <button type="button" disabled={busy || !!editing} onClick={() => { stopCamera(); setEditingId(page.id); }}><Crop size={16} aria-hidden="true" /> Adjust crop</button>
              <button type="button" disabled={busy || !!editing} onClick={() => rotate(page)}><RotateCw size={16} aria-hidden="true" /> Rotate</button>
              <button type="button" disabled={busy || !!editing || index === 0} onClick={() => move(index, -1)} aria-label={`Move page ${index + 1} earlier`}><ChevronUp size={18} aria-hidden="true" /></button>
              <button type="button" disabled={busy || !!editing || index === pages.length - 1} onClick={() => move(index, 1)} aria-label={`Move page ${index + 1} later`}><ChevronDown size={18} aria-hidden="true" /></button>
              <button type="button" disabled={busy || !!editing} onClick={() => setPages(old => old.filter(p => p.id !== page.id))}><Trash2 size={16} aria-hidden="true" /> Remove</button>
            </div>
          </article>
        ))}
      </div>
      {pages.length > 1 && <div className="ps-all-filters">
        <label>Finish for all pages <select value={finishMode} disabled={busy || !!editing} onChange={e => setFinishMode(e.target.value)}>
          <option value="natural">Original colors</option><option value="clean">Enhanced color</option><option value="gray">Enhanced grayscale</option>
        </select></label>
        <button type="button" disabled={busy || !!editing} onClick={applyAll}>Apply to all</button>
      </div>}
      <button type="button" className="ps-scanner-primary ps-scanner-finish" disabled={busy || !!editing || !pages.length} onClick={finish}><FileText size={20} aria-hidden="true" /> Review final PDF</button>
      <div className="ps-scan-speed-note"><Zap size={22} aria-hidden="true" /><div><strong>Smarter metadata detection</strong><p>{process.env.REACT_APP_BROWSER_OCR_ENABLED === 'true' ? 'Prepare OCR during PDF review and read the first scanned page directly when possible.' : 'Review your PDF before detecting the paper details.'}</p></div></div>
      <small>Check each page preview before continuing. Original photos stay on your device during editing. The generated PDF enters the existing upload flow; paper details and sharing authorization still need your confirmation.</small>
    </section>
  );
}