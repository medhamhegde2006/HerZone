import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { doc, onSnapshot } from 'firebase/firestore';
import { AlertTriangle, Clock, MapPin, Navigation, Shield, ShieldCheck } from 'lucide-react';
import { db } from '../config/firebase';
import api, { extractErrorMessage } from '../services/api';
import MapView from '../components/MapView';
import { formatDateTime, formatTimeOnly } from '../utils/format';

export default function SharedJourneyPage() {
  const { shareToken } = useParams();
  const [shared, setShared] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const fetchViaApi = async () => {
      try {
        const res = await api.get(`/locations/shared/${encodeURIComponent(shareToken)}`);
        if (!active) return;
        setShared(res.data.data);
        setError('');
      } catch (err) {
        if (!active) return;
        setError(extractErrorMessage(err, 'Shared journey link is invalid or unavailable.'));
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchViaApi();

    let unsubscribe = null;
    if (db && shareToken) {
      try {
        unsubscribe = onSnapshot(
          doc(db, 'sharedJourneys', shareToken),
          (snap) => {
            if (!active || !snap.exists()) return;
            const d = snap.data();
            const isLive =
              Boolean(d.sharingActive) &&
              d.revokedAt == null &&
              (d.status === 'ACTIVE' || d.status === 'EMERGENCY');
            const latestLoc =
              isLive && d.latestLocation
                ? {
                    ...d.latestLocation,
                    recordedAt:
                      typeof d.latestLocation.recordedAt?.toDate === 'function'
                        ? d.latestLocation.recordedAt.toDate().toISOString()
                        : d.latestLocation.recordedAt,
                  }
                : null;
            setShared({
              sharingActive: isLive,
              status: d.status,
              travelerName: d.travelerName,
              contactName: d.contactName,
              originAddress: d.originAddress,
              destinationAddress: d.destinationAddress,
              expectedArrivalAt:
                typeof d.expectedArrivalAt?.toDate === 'function'
                  ? d.expectedArrivalAt.toDate().toISOString()
                  : d.expectedArrivalAt,
              latestLocation: latestLoc,
            });
            setLoading(false);
          },
          () => {
            // If rules reject after revocation/end, refresh via Express API to show clean ended state
            fetchViaApi();
          }
        );
      } catch {
        // Fallback polling handled below
      }
    }

    const pollId = setInterval(fetchViaApi, 15000);

    return () => {
      active = false;
      clearInterval(pollId);
      if (typeof unsubscribe === 'function') {
        try {
          unsubscribe();
        } catch {
          // Ignore teardown error
        }
      }
    };
  }, [shareToken]);

  const liveCoords =
    shared?.sharingActive && shared?.latestLocation
      ? { lat: shared.latestLocation.latitude, lng: shared.latestLocation.longitude }
      : null;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--hz-surface-low)', padding: '24px 16px' }}>
      <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit' }}>
            <span className="hz-brand-icon">
              <Shield size={20} />
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>HerZone</div>
              <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Authorized Trusted Contact View</div>
            </div>
          </Link>

          {shared && (
            <span
              className={`hz-badge ${
                shared.status === 'EMERGENCY'
                  ? 'hz-badge-danger'
                  : shared.sharingActive
                    ? 'hz-badge-success'
                    : 'hz-badge-neutral'
              }`}
            >
              {shared.status === 'EMERGENCY'
                ? 'Emergency Alert Active'
                : shared.sharingActive
                  ? 'Live Sharing Active'
                  : `Sharing Ended (${shared.status || 'REVOKED'})`}
            </span>
          )}
        </header>

        {loading ? (
          <div className="hz-card">Loading shared journey details...</div>
        ) : error ? (
          <div className="hz-card">
            <div className="hz-alert hz-alert-error">
              <AlertTriangle size={18} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          </div>
        ) : shared ? (
          <>
            <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h1 style={{ fontSize: 20 }}>{shared.travelerName} — Shared Journey</h1>
                  <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                    Shared exclusively with trusted contact: <strong>{shared.contactName}</strong>
                  </p>
                </div>
              </div>

              {!shared.sharingActive ? (
                <div className="hz-alert hz-alert-info">
                  <ShieldCheck size={18} style={{ flexShrink: 0 }} />
                  <span>
                    Live location sharing for this journey has ended or been revoked ({shared.status}). Coordinates are no longer visible.
                  </span>
                </div>
              ) : (
                <>
                  <div className="hz-grid-2" style={{ gap: 12 }}>
                    <div className="hz-card-sub">
                      <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <MapPin size={14} /> Route
                      </div>
                      <div style={{ fontWeight: 600, marginTop: 4 }}>
                        {shared.originAddress} → {shared.destinationAddress}
                      </div>
                    </div>

                    <div className="hz-card-sub">
                      <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Clock size={14} /> Expected Arrival
                      </div>
                      <div className="tabular-nums" style={{ fontWeight: 600, marginTop: 4 }}>
                        {shared.expectedArrivalAt ? formatTimeOnly(shared.expectedArrivalAt) : 'N/A'}
                      </div>
                    </div>
                  </div>

                  {shared.latestLocation ? (
                    <div className="hz-card-sub" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <Navigation size={14} color="var(--hz-success-green)" /> Latest Location Snapshot
                        </div>
                        <div className="mono" style={{ fontWeight: 600, marginTop: 4 }}>
                          {Number(shared.latestLocation.latitude).toFixed(6)}, {Number(shared.latestLocation.longitude).toFixed(6)}
                        </div>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                        Updated: {formatDateTime(shared.latestLocation.recordedAt)}
                      </div>
                    </div>
                  ) : (
                    <div className="hz-card-sub" style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                      Waiting for live GPS coordinates from traveler&apos;s browser...
                    </div>
                  )}

                  <MapView
                    liveLocation={liveCoords}
                    liveAccuracyMeters={shared?.latestLocation?.accuracy ?? null}
                    height={360}
                  />
                </>
              )}
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
