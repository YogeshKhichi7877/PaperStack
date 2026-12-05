
import React, { useEffect, useState } from 'react';

import {
  getFeatureInterestStatus,
  likeFeature
} from '../services/featureInterestApi';

import './FeatureBanners.css';

const FEATURE_KEY = 'gate-pyq-practice';
const COOLDOWN = 24 * 60 * 60 * 1000;

export default function FeatureAnnouncementBanner({
  user,
  toast
}) {
  const accountKey =
    user?.email || user?.username || 'guest';

  const dismissKey =
    `paperstack_gate_cooldown_v2_${accountKey}`;

  const [hidden, setHidden] = useState(() => {
    try {
      return Date.now() < Number(
        localStorage.getItem(dismissKey) || 0
      );
    } catch {
      return false;
    }
  });

  const [liked, setLiked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusReady, setStatusReady] = useState(!user);

  useEffect(() => {
    let active = true;

    if (!user) {
      setLiked(false);
      setStatusReady(true);
      return;
    }

    setStatusReady(false);

    getFeatureInterestStatus(FEATURE_KEY)
      .then(data => {
        if (!active) return;

        setLiked(Boolean(data?.liked));
        setStatusReady(true);
      })
      .catch(() => {
        if (active) setStatusReady(false);
      });

    return () => {
      active = false;
    };

  }, [user]);

  function notify(message, type) {
    if (typeof toast === 'function') {
      toast(message, type);
    } else {
      window.alert(message);
    }
  }

  async function handleLike() {
    if (!user) {
      notify(
        'Please log in to register your interest.',
        'info'
      );

      return;
    }

    if (loading || liked) return;

    setLoading(true);

    try {
      await likeFeature(FEATURE_KEY);

      setLiked(true);

      notify(
        'Thank you! Your interest has been recorded.',
        'success'
      );

    } catch (error) {
      notify(
        error?.response?.data?.error ||
          'Could not save your interest. Please retry.',
        'error'
      );

    } finally {
      setLoading(false);
    }
  }

  function handleClose() {
    try {
      localStorage.setItem(
        dismissKey,
        String(Date.now() + COOLDOWN)
      );
    } catch {
      // Dismiss even if storage is unavailable.
    }

    setHidden(true);
  }

  if (hidden || liked || !statusReady) {
    return null;
  }

  return (
    <div
      className="ps-banner ps-banner--gate"
      role="region"
      aria-label="GATE feature announcement"
    >
      <div className="ps-banner__left">
        <span
          className="ps-banner__icon"
          aria-hidden="true"
        >
          🎯
        </span>

        <div className="ps-banner__copy">
          <div className="ps-banner__line1">

            <strong className="ps-banner__title">

              <span className="ps-banner__title--yellow">
                GATE PYQ
              </span>

              <span className="ps-banner__title--plain">
                {' + '}
              </span>

              <span className="ps-banner__title--red">
                Practice Mode
              </span>

            </strong>

            <span className="ps-banner__badge">
              Coming Soon
            </span>

          </div>
        </div>
      </div>

      <div className="ps-banner__right">

        <span className="ps-banner__question">
          Interested in this?
        </span>

        <button
          type="button"
          className="ps-banner__cta"
          onClick={handleLike}
          disabled={loading}
        >
          {loading
            ? 'Saving...'
            : "👍 I'm Interested"}
        </button>

        <button
          type="button"
          className="ps-banner__close"
          onClick={handleClose}
          aria-label="Close announcement"
        >
          ×
        </button>

      </div>
    </div>
  );
}
