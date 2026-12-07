
import React, { lazy, Suspense, useRef, useState } from 'react';
import './SmartPaperUpload.css';
import './scanner/documentScanner.css';
import { ScanLine } from 'lucide-react';
import PaperStackLoader from './PaperStackLoader';

const DocumentScanner = lazy(() => import('./scanner/DocumentScanner'));

function confidenceLabel(value) {
  const score = Number(value || 0);

  if (score >= 85) return 'High confidence';
  if (score >= 65) return 'Review suggested';

  return 'Needs review';
}

function getEngineLabel(analysis) {
  if (analysis?.ai?.used) {
    return 'Rules + free AI';
  }

  switch (analysis?.extraction?.method) {
    case 'browser_ocr':
      return 'On-device OCR';

    case 'local_ocr':
      return 'Local OCR';

    case 'native':
      return 'PDF text + rules';

    default:
      return 'Local rules';
  }
}

export default function SmartPaperUpload({
  file,
  analyzing,
  analysis,
  analysisError,
  onFileSelected,
  onAnalyzeAgain,
}) {
  const inputRef = useRef(null);

  const [dragging, setDragging] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const uploadDisabled = scannerOpen || analyzing;

  const selectFile = (selected) => {
    if (!selected || analyzing) return;

    return onFileSelected(selected);
  };

  return (
    <div className="smart-upload-shell">

      {/* PDF upload area */}

      <div
        className={`smart-upload-dropzone ${
          dragging ? 'is-dragging' : ''
        } ${file ? 'has-file' : ''}`}

        aria-busy={analyzing}

        onDragOver={(event) => {
          event.preventDefault();

          if (!uploadDisabled) {
            setDragging(true);
          }
        }}

        onDragLeave={() => setDragging(false)}

        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);

          if (!uploadDisabled) {
            selectFile(event.dataTransfer.files?.[0]);
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          disabled={uploadDisabled}

          onChange={(event) => {
            const selected = event.target.files?.[0];

            event.target.value = '';

            if (!uploadDisabled) {
              selectFile(selected);
            }
          }}

          hidden
        />

        <div className="smart-upload-icon">
          PDF
        </div>

        <div className="smart-upload-copy">

          <strong>
            {file
              ? file.name
              : 'Upload your question paper'}
          </strong>

          <span>
            {file
              ? `${(file.size / (1024 * 1024)).toFixed(2)} MB • ${
                  analyzing
                    ? 'Detecting metadata'
                    : 'Ready for metadata detection'
                }`
              : 'Drag & drop a PDF here, or choose one from your device'}
          </span>

          {!file && (
            <small>
              PaperStack will detect subject, code,
              branch, semester, year and exam type.
            </small>
          )}

        </div>

        <button
          type="button"
          disabled={uploadDisabled}
          onClick={() => inputRef.current?.click()}
        >
          {analyzing
            ? 'Processing...'
            : file
              ? 'Change PDF'
              : 'Choose PDF'}
        </button>

      </div>


      {/* Existing document scanner */}

      {!scannerOpen ? (

        <div className="smart-upload-scan-actions">

          <button
            className="smart-upload-scan-trigger"
            type="button"
            disabled={analyzing}
            onClick={() => setScannerOpen(true)}
          >
            <ScanLine size={20} aria-hidden="true" /> Scan paper / import photos
          </button>

        </div>

      ) : (

        <Suspense
          fallback={
            <p role="status">
              Opening scanner…
            </p>
          }
        >

          <DocumentScanner

            onClose={() => setScannerOpen(false)}

            onComplete={(pdf) => {
              setScannerOpen(false);

              return selectFile(pdf);
            }}

          />

        </Suspense>
      )}


      {/* OCR processing state */}

      {analyzing && (

        <div
          className="smart-analysis-card is-loading"
          role="status"
          aria-live="polite"
        >

          <PaperStackLoader
            compact
            label="Reading PDF"
          />

          <div>

            <strong>
              Detecting paper details...
            </strong>

            <p>
              PaperStack is reading your document.
              Scanned papers can be processed directly
              on your device. First-time OCR model
              loading may take longer.
            </p>

          </div>

        </div>
      )}


      {/* Metadata detection results */}

      {!analyzing && analysis && (

        <div className="smart-analysis-card">

          <div className="smart-analysis-topline">

            <div>

              <span className="smart-analysis-eyebrow">
                Detection complete
              </span>

              <strong>
                {confidenceLabel(
                  analysis.confidence?.overall
                )}

                {' • '}

                {analysis.confidence?.overall || 0}%
              </strong>

            </div>

            <span
              className={`smart-engine-pill ${
                analysis.ai?.used ? 'ai' : 'rules'
              }`}
            >
              {getEngineLabel(analysis)}
            </span>

          </div>


          <div className="smart-analysis-grid">

            <div>
              <span>Subject</span>
              <b>
                {analysis.metadata?.subjectName || 'Review'}
              </b>
            </div>

            <div>
              <span>Code</span>
              <b>
                {analysis.metadata?.subjectCode || 'Review'}
              </b>
            </div>

            <div>
              <span>Branch</span>
              <b>
                {analysis.metadata?.branch || 'Review'}
              </b>
            </div>

            <div>
              <span>Semester</span>
              <b>
                {analysis.metadata?.semester
                  ? `Sem ${analysis.metadata.semester}`
                  : 'Review'}
              </b>
            </div>

            <div>
              <span>Year</span>
              <b>
                {analysis.metadata?.year || 'Review'}
              </b>
            </div>

            <div>
              <span>Exam</span>
              <b>
                {analysis.metadata?.examType || 'Review'}
              </b>
            </div>

          </div>


          {/* Metadata warnings */}

          {analysis.warnings?.length > 0 && (

            <div className="smart-analysis-warning">

              <strong>
                Please review these fields
              </strong>

              <ul>
                {analysis.warnings.map((warning) => (
                  <li key={warning}>
                    {warning}
                  </li>
                ))}
              </ul>

            </div>
          )}


          <div className="smart-analysis-footer">

            <span>
              Everything detected below remains editable
              before submission.
            </span>

            <button
              type="button"
              disabled={uploadDisabled}
              onClick={onAnalyzeAgain}
            >
              Analyze again
            </button>

          </div>

        </div>
      )}


      {/* Graceful error handling */}

      {!analyzing && analysisError && (

        <div
          className="smart-analysis-card is-error"
          role="alert"
        >

          <div>

            <strong>
              Automatic detection could not complete.
            </strong>

            <p>
              {analysisError} The editable form is available
              below, so you can finish manually.
            </p>

          </div>

          {file && (

            <button
              type="button"
              disabled={uploadDisabled}
              onClick={onAnalyzeAgain}
            >
              Retry detection
            </button>

          )}

        </div>
      )}

    </div>
  );
}
