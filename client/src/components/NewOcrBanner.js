
import React, {
  useEffect,
  useRef,
  useState
} from 'react';

import {
  Link,
  useLocation
} from 'react-router-dom';

import {
  registerScannerVisit
} from '../services/featureInterestApi';

import './ScannerLaunch.css';

const CAMPAIGN = 'paperstack_scanner_campaign_v1';

function ScannerIllustration() {
  return (
    <div
      className="ps-scan-art"
      aria-hidden="true"
    >
      {/* Phone */}

      <div className="ps-art-phone">
        <div className="ps-art-phone-screen">

          <div className="ps-art-scanned-paper">
            <div className="ps-art-paper-lines" />
          </div>

          <span className="ps-art-corner top-left" />
          <span className="ps-art-corner top-right" />
          <span className="ps-art-corner bottom-left" />
          <span className="ps-art-corner bottom-right" />

        </div>

        <div className="ps-art-home-button" />
      </div>

      {/* Conversion arrow */}

      <div className="ps-art-arrow" />

      {/* Generated PDF */}

      <div className="ps-art-pdf">

        <div className="ps-art-pdf-header" />

        <div className="ps-art-pdf-lines">
          {Array.from(
            { length: 7 },
            (_, index) => <span key={index} />
          )}
        </div>

        <div className="ps-art-pdf-label">
          PDF
        </div>

      </div>
    </div>
  );
}

export default function NewOcrBanner({
  user,
  authReady,
  isAdmin
}) {
  const location = useLocation();
  const dialogRef = useRef(null);
  const displayKeyRef = useRef('');

  const [open, setOpen] = useState(false);

  const accountKey =
    user?.email || user?.username || '';

  const eligible = Boolean(
    authReady &&
    user &&
    accountKey &&
    !isAdmin &&
    !location.pathname.startsWith('/admin')
  );

  useEffect(() => {
    if (!eligible) {
      setOpen(false);
      return;
    }

    let active = true;

    async function checkVisit() {
       
      try {
        const sessionKey =
          `${CAMPAIGN}_session_${accountKey}`;

        let sessionId =
          sessionStorage.getItem(sessionKey);

        // Refreshing and navigating do not
        // create a new visit.

        if (!sessionId) {
          sessionId = window.crypto.randomUUID();

          sessionStorage.setItem(
            sessionKey,
            sessionId
          );
        }

        const displayKey =
          `${sessionKey}_displayed`;

        displayKeyRef.current = displayKey;

        // Already displayed in this session.
        if (
          sessionStorage.getItem(displayKey) === '1'
        ) {
          return;
        }

        const result =
          await registerScannerVisit(sessionId);

        if (active && result?.show) {
          setOpen(true);
        }

      } catch (error) {
        // Campaign errors must never block
        // normal website usage.

        console.warn(
          'Scanner announcement unavailable'
        );
      }
    }

    checkVisit();

    return () => {
      active = false;
    };

  }, [eligible, accountKey]);

  useEffect(() => {
    if (!open || !eligible) return;

    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();

      // Record display only after the
      // modal has actually opened.

      try {
        sessionStorage.setItem(
          displayKeyRef.current,
          '1'
        );
      } catch {
        // Do not interrupt the user.
      }
    }

  }, [open, eligible]);

  function dismiss() {
    dialogRef.current?.close();
    setOpen(false);
  }

  if (!eligible || !open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className="ps-scanner-launch"
      aria-labelledby="ps-scanner-launch-title"
      aria-describedby="ps-scanner-launch-description"
      onCancel={event => {
        event.preventDefault();
        dismiss();
      }}
    >
      <button
        type="button"
        className="ps-scanner-launch-close"
        onClick={dismiss}
        aria-label="Close scanner announcement"
      >
        ×
      </button>

      <div className="ps-scanner-launch-eyebrow">
        ✦ NEW ON PAPERSTACK
      </div>

      <ScannerIllustration />

      <h2 id="ps-scanner-launch-title">
        Introducing PaperStack Scanner
      </h2>

      <strong className="ps-scanner-launch-tagline">
        No PDF? No problem.
      </strong>

      <p id="ps-scanner-launch-description">
        Scan your question paper directly from your
        phone. PaperStack converts it into a PDF and
        automatically detects exam details.
      </p>

      <div className="ps-scanner-launch-benefits">
        <span>✓ No external PDF converter</span>
        <span>✓ Automatic metadata detection</span>
      </div>

      <Link
        to="/contribute"
        className="ps-scanner-launch-primary"
        onClick={dismiss}
      >
        Try Scanner Now
        <span aria-hidden="true">→</span>
      </Link>

      <button
        type="button"
        className="ps-scanner-launch-secondary"
        onClick={dismiss}
      >
        Maybe later
      </button>

      <div className="ps-scanner-launch-footer">
        Built by students, for students.
      </div>

    </dialog>
  );
}
