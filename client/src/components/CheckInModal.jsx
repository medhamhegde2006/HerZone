import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ShieldAlert, AlertTriangle } from 'lucide-react';
import { useSafety } from '../context/SafetyContext';
import { extractErrorMessage } from '../services/api';

export default function CheckInModal() {
  const { pendingCheckIn, serverOffsetMs, respondCheckIn, syncSafetyState } = useSafety();
  const [secondsLeft, setSecondsLeft] = useState(120);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const syncedIdRef = useRef(null);

  useEffect(() => {
    if (!pendingCheckIn) return undefined;

    const updateRemaining = () => {
      const deadlineMs = new Date(pendingCheckIn.deadlineAt).getTime();
      const approxServerNow = Date.now() + serverOffsetMs;
      const remaining = Math.max(0, Math.ceil((deadlineMs - approxServerNow) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0 && syncedIdRef.current !== pendingCheckIn.id) {
        syncedIdRef.current = pendingCheckIn.id;
        syncSafetyState();
      }
    };

    updateRemaining();
    const id = setInterval(updateRemaining, 500);
    return () => clearInterval(id);
  }, [pendingCheckIn, serverOffsetMs, syncSafetyState]);

  if (!pendingCheckIn || pendingCheckIn.status !== 'PENDING') {
    return null;
  }

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  const handleRespond = async (response) => {
    setError('');
    setSubmitting(true);
    try {
      await respondCheckIn(pendingCheckIn.id, response);
    } catch (err) {
      setError(extractErrorMessage(err));
      await syncSafetyState();
    } finally {
      setSubmitting(false);
    }
  };

  const reasonLabel =
    pendingCheckIn.reason === 'ROUTE_DEVIATION'
      ? 'Route Deviation Detected'
      : pendingCheckIn.reason === 'UNEXPECTED_STOP'
        ? 'Unexpected Stop Detected'
        : pendingCheckIn.reason === 'MANUAL'
          ? 'Safety Check-in Requested'
          : 'Active Journey Overdue';

  return (
    <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="checkin-title">
      <div className="hz-modal" style={{ textAlign: 'center', alignItems: 'center' }}>
        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span className="hz-badge hz-badge-warning">{reasonLabel}</span>
          <span className="mono" style={{ fontSize: 12, color: 'var(--hz-muted-grey)' }}>
            Server-Synced Timer
          </span>
        </div>

        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: '50%',
            background: 'var(--hz-primary-90)',
            color: 'var(--hz-primary-30)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ShieldAlert size={30} />
        </div>

        <div>
          <h2 id="checkin-title" style={{ fontSize: 22 }}>
            {pendingCheckIn.promptMessage || 'Are you safe?'}
          </h2>
          <p style={{ color: 'var(--hz-text-secondary)', marginTop: 6 }}>
            Please confirm your safety before the two-minute response window expires.
          </p>
        </div>

        <div
          className="hz-card-sub"
          style={{ minWidth: 180, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}
        >
          <span style={{ fontSize: 12, color: 'var(--hz-text-secondary)', fontWeight: 500 }}>
            Response Window
          </span>
          <span
            className="mono tabular-nums"
            style={{
              fontSize: 30,
              fontWeight: 600,
              color: secondsLeft <= 30 ? 'var(--hz-emergency-red)' : 'var(--hz-royal-lavender)',
            }}
          >
            {mins}:{secs}
          </span>
        </div>

        {error && (
          <div className="hz-alert hz-alert-error" style={{ width: '100%', textAlign: 'left' }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{error}</span>
          </div>
        )}

        <div className="hz-checkin-actions">
          <button
            type="button"
            className="hz-btn hz-btn-success"
            style={{ padding: '13px 16px' }}
            disabled={submitting}
            onClick={() => handleRespond('SAFE')}
          >
            <CheckCircle2 size={18} />
            <span>I&apos;m Safe</span>
          </button>

          <button
            type="button"
            className="hz-btn hz-btn-danger"
            style={{ padding: '13px 16px' }}
            disabled={submitting}
            onClick={() => handleRespond('HELP_REQUESTED')}
          >
            <AlertTriangle size={18} />
            <span>I Need Help</span>
          </button>
        </div>

        <p style={{ fontSize: 12, color: 'var(--hz-muted-grey)' }}>
          If no response is received within two minutes, your selected emergency contacts will be alerted automatically.
        </p>
      </div>
    </div>
  );
}
