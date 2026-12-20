import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Compass,
  MapPin,
  MapPinPlus,
  Navigation,
  Route,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import api, { extractErrorMessage } from '../services/api';
import { useSafety } from '../context/SafetyContext';
import { formatDateTime, formatDurationMinutes, formatTimeOnly } from '../utils/format';

export default function DashboardPage() {
  const { activeJourney, triggerSos, socketConnected } = useSafety();
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sosBusy, setSosBusy] = useState(false);

  const loadDashboard = async () => {
    try {
      const res = await api.get('/users/dashboard');
      setSummary(res.data.data);
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [activeJourney?.id, activeJourney?.status]);

  const handleSosClick = async () => {
    setSosBusy(true);
    setError('');
    try {
      await triggerSos({ undoWindowSeconds: 5 });
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSosBusy(false);
    }
  };

  const currentJourney = activeJourney || summary?.activeJourney;
  const recentJourneys = summary?.recentJourneys || [];
  const latestCheckIn = summary?.latestCheckIn;

  return (
    <>
      {/* Top Status & Start Journey Bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: '50%',
              background: socketConnected ? 'var(--hz-success-green)' : 'var(--hz-warning)',
            }}
          />
          <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--hz-text-secondary)' }}>
            {socketConnected
              ? 'Safety Shield Connected · Privacy-Preserving Mode'
              : 'Connecting to Real-Time Safety Channel...'}
          </span>
        </div>

        <Link to="/start-journey" className="hz-btn hz-btn-primary">
          <MapPinPlus size={18} />
          <span>{currentJourney ? 'Manage Active Journey' : 'Start Journey'}</span>
        </Link>
      </div>

      {error && <div className="hz-alert hz-alert-error">{error}</div>}

      {/* Primary Row: Circular SOS (4 cols) + Journey Status (8 cols) */}
      <section className="hz-dashboard-split">
        {/* SOS Card */}
        <article
          className="hz-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 18,
          }}
        >
          <button
            type="button"
            disabled={sosBusy}
            onClick={handleSosClick}
            aria-label="Trigger Emergency SOS Alert"
            style={{
              width: 132,
              height: 132,
              borderRadius: '50%',
              border: '8px solid var(--hz-error-95)',
              background: 'var(--hz-emergency-red)',
              color: '#fff',
              boxShadow: 'var(--hz-shadow-sos)',
              cursor: sosBusy ? 'wait' : 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              transition: 'transform 150ms ease-out, background-color 150ms ease-out',
            }}
          >
            <ShieldAlert size={32} />
            <span style={{ fontFamily: 'var(--hz-font-display)', fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>
              {sosBusy ? '...' : 'SOS'}
            </span>
          </button>

          <div style={{ maxWidth: 260 }}>
            <h2 style={{ fontSize: 16 }}>Emergency Assistance</h2>
            <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)', marginTop: 4 }}>
              Need immediate assistance? Triggers a real emergency event with a 5-second undo window.
            </p>
          </div>
        </article>

        {/* Journey Status Card */}
        <article
          className="hz-card"
          style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              paddingBottom: 14,
              borderBottom: '1px solid var(--hz-neutral-90)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 18 }}>Journey Status</h2>
              {currentJourney && (
                <span className="hz-badge hz-badge-success">
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--hz-success-green)' }} />
                  In Progress
                </span>
              )}
            </div>
            {currentJourney && (
              <span className="hz-badge hz-badge-primary">
                Risk: {currentJourney.riskLevel || 'LOW'}
              </span>
            )}
          </div>

          {loading ? (
            <p style={{ color: 'var(--hz-text-secondary)' }}>Loading journey status...</p>
          ) : currentJourney ? (
            <>
              <div className="hz-grid-2" style={{ gap: 12 }}>
                <div className="hz-card-sub" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <MapPin size={18} color="var(--hz-royal-lavender)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Starting Location</div>
                    <div style={{ fontWeight: 600 }}>{currentJourney.originAddress}</div>
                  </div>
                </div>

                <div className="hz-card-sub" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <MapPin size={18} color="var(--hz-royal-lavender)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Destination</div>
                    <div style={{ fontWeight: 600 }}>{currentJourney.destinationAddress}</div>
                  </div>
                </div>

                <div className="hz-card-sub" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <Clock size={18} color="var(--hz-royal-lavender)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Estimated Arrival</div>
                    <div className="tabular-nums" style={{ fontWeight: 600 }}>
                      {formatTimeOnly(currentJourney.expectedArrivalAt)} (
                      {formatDurationMinutes(currentJourney.expectedDurationMinutes)})
                    </div>
                  </div>
                </div>

                <div className="hz-card-sub" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <Navigation size={18} color="var(--hz-success-green)" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Location Sharing Status</div>
                    <div style={{ fontWeight: 600 }}>
                      {currentJourney.isLocationSharingActive
                        ? `Live · ${currentJourney.journeyContacts?.length || 0} Trusted Contact(s)`
                        : 'Paused'}
                    </div>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: 12,
                  borderTop: '1px solid var(--hz-neutral-90)',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                  Sharing stops automatically when you stop the journey.
                </span>
                <Link to="/start-journey" className="hz-btn hz-btn-primary">
                  <span>View Active Journey</span>
                  <ArrowRight size={16} />
                </Link>
              </div>
            </>
          ) : (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: '16px 0',
                gap: 12,
              }}
            >
              <span
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: '50%',
                  background: 'var(--hz-primary-90)',
                  color: 'var(--hz-primary-30)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Compass size={24} />
              </span>
              <div style={{ maxWidth: 360 }}>
                <h3 style={{ fontSize: 16 }}>No active journey right now</h3>
                <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)', marginTop: 4 }}>
                  When you&apos;re ready to travel, start a journey to enable scoped location sharing and automated safety check-ins.
                </p>
              </div>
              <Link to="/start-journey" className="hz-btn hz-btn-primary">
                <MapPinPlus size={16} />
                <span>Start Journey</span>
              </Link>
            </div>
          )}
        </article>
      </section>

      {/* 4 Safety Overview Cards */}
      <section className="hz-grid-4" aria-label="Safety Overview">
        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Emergency Contacts</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary?.contactsCount ?? 0}
            </div>
          </div>
          <span
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'var(--hz-primary-90)',
              color: 'var(--hz-primary-30)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Users size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Completed Journeys</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary?.completedJourneysCount ?? 0}
            </div>
          </div>
          <span
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'var(--hz-primary-90)',
              color: 'var(--hz-primary-30)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CheckCircle2 size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Active Journey</div>
            <div
              className="tabular-nums"
              style={{
                fontFamily: 'var(--hz-font-display)',
                fontSize: 22,
                fontWeight: 600,
                color: currentJourney ? 'var(--hz-royal-lavender)' : 'var(--hz-deep-plum)',
              }}
            >
              {currentJourney ? '1 Active' : 'None'}
            </div>
          </div>
          <span
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: currentJourney ? 'var(--hz-success-95)' : 'var(--hz-neutral-95)',
              color: currentJourney ? 'var(--hz-success-30)' : 'var(--hz-text-secondary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Route size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Check-ins Today</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary?.todayCheckInsCount ?? 0} Today
            </div>
          </div>
          <span
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'var(--hz-primary-90)',
              color: 'var(--hz-primary-30)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ShieldCheck size={20} />
          </span>
        </article>
      </section>

      {/* Bottom Row: Recent Journeys + Safety Check-in Info */}
      <section className="hz-grid-2" style={{ alignItems: 'stretch' }}>
        <article className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 style={{ fontSize: 16 }}>Recent Journeys</h2>
              <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Your latest recorded trips</p>
            </div>
            <Link to="/history" style={{ fontSize: 13, fontWeight: 600, color: 'var(--hz-royal-lavender)' }}>
              View History
            </Link>
          </div>

          {recentJourneys.length === 0 ? (
            <div className="hz-card-sub" style={{ textAlign: 'center', color: 'var(--hz-text-secondary)' }}>
              No completed journeys yet. Start your first journey to track your travel history.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {recentJourneys.map((j) => (
                <div
                  key={j.id}
                  style={{
                    padding: '10px 0',
                    borderBottom: '1px solid var(--hz-neutral-90)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {j.originAddress} → {j.destinationAddress}
                    </div>
                    <div className="tabular-nums" style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                      {formatDateTime(j.startedAt)}
                    </div>
                  </div>
                  <span
                    className={`hz-badge ${
                      j.status === 'COMPLETED'
                        ? 'hz-badge-success'
                        : j.status === 'EMERGENCY'
                          ? 'hz-badge-danger'
                          : 'hz-badge-neutral'
                    }`}
                  >
                    {j.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="hz-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h2 style={{ fontSize: 16 }}>Latest Safety Check-in</h2>
            {latestCheckIn && (
              <span
                className={`hz-badge ${
                  latestCheckIn.status === 'SAFE'
                    ? 'hz-badge-success'
                    : latestCheckIn.status === 'PENDING'
                      ? 'hz-badge-warning'
                      : 'hz-badge-danger'
                }`}
              >
                {latestCheckIn.status}
              </span>
            )}
          </div>

          {latestCheckIn ? (
            <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 600 }}>
                {latestCheckIn.journey?.originAddress} → {latestCheckIn.journey?.destinationAddress}
              </div>
              <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                Triggered: {formatDateTime(latestCheckIn.triggeredAt)} · Reason: {latestCheckIn.reason}
              </div>
              {latestCheckIn.respondedAt && (
                <div style={{ fontSize: 12, color: 'var(--hz-success-30)' }}>
                  Responded at {formatDateTime(latestCheckIn.respondedAt)}
                </div>
              )}
            </div>
          ) : (
            <div className="hz-card-sub" style={{ color: 'var(--hz-text-secondary)' }}>
              No safety check-ins recorded yet. Check-ins automatically trigger if a journey exceeds its expected arrival time or detects route abnormalities.
            </div>
          )}

          <Link
            to="/notifications"
            className="hz-btn hz-btn-tonal"
            style={{ justifyContent: 'space-between', width: '100%' }}
          >
            <span>View All Notifications &amp; Check-ins</span>
            <ArrowRight size={16} />
          </Link>
        </article>
      </section>
    </>
  );
}
