import { useEffect, useRef, useState } from 'react';
import { Phone, ShieldAlert, XCircle, CheckCircle2, MessageSquare, Copy } from 'lucide-react';
import { useSafety } from '../context/SafetyContext';
import api, { extractErrorMessage } from '../services/api';
import { buildEmergencySmsMessage, buildSmsUri } from '../utils/smsHelpers';

export default function SosModal() {
  const { activeSosEvent, activeJourney, latestCoords, cancelSos, dispatchSosNow, resolveSos, syncSafetyState } =
    useSafety();
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);
  const [contacts, setContacts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [smsNotice, setSmsNotice] = useState(null);
  const [copiedSms, setCopiedSms] = useState(false);
  const syncedIdRef = useRef(null);

  useEffect(() => {
    if (!activeSosEvent || activeSosEvent.deliveryLogs?.attempts?.length > 0) return;
    api
      .get('/contacts')
      .then((res) => setContacts(res.data.data || []))
      .catch(() => {});
  }, [activeSosEvent]);

  useEffect(() => {
    if (!activeSosEvent || activeSosEvent.status !== 'PENDING_UNDO' || !activeSosEvent.undoDeadlineAt) {
      setUndoSecondsLeft(0);
      return undefined;
    }

    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil((new Date(activeSosEvent.undoDeadlineAt).getTime() - Date.now()) / 1000)
      );
      setUndoSecondsLeft(remaining);
      if (remaining === 0 && syncedIdRef.current !== activeSosEvent.id) {
        syncedIdRef.current = activeSosEvent.id;
        syncSafetyState();
      }
    };

    tick();
    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, [activeSosEvent, syncSafetyState]);

  if (!activeSosEvent || (activeSosEvent.status !== 'PENDING_UNDO' && activeSosEvent.status !== 'ACTIVE')) {
    return null;
  }

  const isPendingUndo = activeSosEvent.status === 'PENDING_UNDO';
  const logs = activeSosEvent.deliveryLogs?.attempts || [];

  const effectiveLat = activeSosEvent.latitude ?? latestCoords?.latitude ?? null;
  const effectiveLng = activeSosEvent.longitude ?? latestCoords?.longitude ?? null;
  const emergencySmsMessage = buildEmergencySmsMessage({
    latitude: effectiveLat,
    longitude: effectiveLng,
    triggerType: activeSosEvent.triggerType,
  });

  // Fallback contact list targeting matching backend rules when deliveryLogs have not populated yet
  const fallbackTargetedContacts = (() => {
    if (activeSosEvent.journeyId) {
      if (activeJourney?.journeyContacts?.length > 0) {
        return activeJourney.journeyContacts.map((jc) => jc.contact || jc).filter(Boolean);
      }
      if (Array.isArray(activeJourney?.selectedContactIds)) {
        return contacts.filter((c) => activeJourney.selectedContactIds.includes(c.id));
      }
      return [];
    }
    const primaries = contacts.filter((c) => Boolean(c.isPrimary));
    return primaries.length > 0 ? primaries : contacts;
  })();

  const handleSmsClick = (e, contactName, smsUri) => {
    setCopiedSms(false);
    if (!smsUri) {
      e.preventDefault();
      setSmsNotice({
        type: 'warning',
        text: `Unable to open SMS app for ${contactName}: no valid phone number is saved. Copy the alert message below to share manually.`,
      });
      return;
    }
    setSmsNotice({
      type: 'info',
      text: `Opening your device SMS app for ${contactName}. Please tap Send inside your messaging app (if your browser did not open an SMS app, copy the alert below).`,
    });
  };

  const handleCopyFallbackSms = async () => {
    try {
      await navigator.clipboard?.writeText(emergencySmsMessage);
      setCopiedSms(true);
    } catch {
      setCopiedSms(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    setError('');
    try {
      await cancelSos(activeSosEvent.id);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchNow = async () => {
    setBusy(true);
    setError('');
    try {
      await dispatchSosNow(activeSosEvent.id);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async () => {
    setBusy(true);
    setError('');
    try {
      await resolveSos(activeSosEvent.id);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sos-active-title">
      <div className="hz-modal" style={{ maxWidth: 500 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'var(--hz-error-95)',
              color: 'var(--hz-emergency-red)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ShieldAlert size={24} />
          </span>
          <div>
            <h2 id="sos-active-title" style={{ fontSize: 18 }}>
              {isPendingUndo ? `Sending Emergency SOS in ${undoSecondsLeft}s` : 'Emergency SOS Active'}
            </h2>
            <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
              {isPendingUndo
                ? 'Accidental tap? Cancel immediately before alerts dispatch.'
                : 'Your emergency event is recorded in Cloud Firestore and alerts have been processed.'}
            </p>
          </div>
        </div>

        {activeSosEvent.latitude != null && activeSosEvent.longitude != null ? (
          <div className="hz-card-sub" style={{ fontSize: 13 }}>
            <div style={{ fontWeight: 600 }}>Captured Coordinates</div>
            <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>
              {activeSosEvent.latitude.toFixed(6)}, {activeSosEvent.longitude.toFixed(6)}
            </div>
          </div>
        ) : (
          <div className="hz-alert hz-alert-warning">
            <span>Live GPS coordinates were unavailable. Ensure browser location permissions are enabled.</span>
          </div>
        )}

        {!isPendingUndo && logs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Contact Notification Delivery Status</div>
            {logs.map((entry) => {
              const smsUri = buildSmsUri({ phone: entry.phone, message: emergencySmsMessage });
              return (
                <div
                  key={entry.contactId}
                  className="hz-card-sub"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{entry.contactName}</div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                      Email: {entry.emailResult?.status || 'UNAVAILABLE'} · SMS: Manual App
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <a
                      href={smsUri || '#'}
                      onClick={(e) => handleSmsClick(e, entry.contactName, smsUri)}
                      className="hz-btn hz-btn-tonal"
                      aria-label={`SMS ${entry.contactName}`}
                      style={{ padding: '6px 10px', fontSize: 12 }}
                    >
                      <MessageSquare size={14} />
                      <span>SMS</span>
                    </a>
                    <a
                      href={`tel:${entry.phone}`}
                      className="hz-btn hz-btn-secondary"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                    >
                      <Phone size={14} />
                      <span>Call</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!isPendingUndo && logs.length === 0 && fallbackTargetedContacts.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Quick Direct Call (Device Supported)</div>
            {fallbackTargetedContacts.slice(0, 5).map((c) => {
              const smsUri = buildSmsUri({ phone: c.phone, message: emergencySmsMessage });
              return (
                <div
                  key={c.id}
                  className="hz-card-sub"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                >
                  <span style={{ fontSize: 13, fontWeight: 500 }}>
                    {c.name} ({c.relationship})
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <a
                      href={smsUri || '#'}
                      onClick={(e) => handleSmsClick(e, c.name, smsUri)}
                      className="hz-btn hz-btn-tonal"
                      aria-label={`SMS ${c.name}`}
                      style={{ padding: '6px 10px', fontSize: 12 }}
                    >
                      <MessageSquare size={14} />
                      <span>SMS</span>
                    </a>
                    <a href={`tel:${c.phone}`} className="hz-btn hz-btn-secondary" style={{ padding: '6px 10px', fontSize: 12 }}>
                      <Phone size={14} />
                      <span>{c.phone}</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!isPendingUndo && smsNotice && (
          <div
            className={`hz-alert ${smsNotice.type === 'warning' ? 'hz-alert-warning' : 'hz-alert-info'}`}
            role="status"
            style={{ flexDirection: 'column', gap: 8 }}
          >
            <span>{smsNotice.text}</span>
            <pre
              className="mono"
              style={{
                margin: 0,
                padding: 8,
                width: '100%',
                borderRadius: 8,
                background: 'var(--hz-white)',
                border: '1px solid var(--hz-neutral-90)',
                fontSize: 11,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {emergencySmsMessage}
            </pre>
            <button
              type="button"
              className="hz-btn hz-btn-secondary"
              style={{ padding: '6px 10px', fontSize: 12, alignSelf: 'flex-start' }}
              onClick={handleCopyFallbackSms}
            >
              <Copy size={14} />
              <span>{copiedSms ? 'Copied Alert Message!' : 'Copy Alert Message'}</span>
            </button>
          </div>
        )}

        <p style={{ fontSize: 12, color: 'var(--hz-muted-grey)' }}>
          Note: HerZone notifies your configured trusted contacts and does not automatically contact police or public emergency services.
        </p>

        {error && (
          <div className="hz-alert hz-alert-error">
            <span>{error}</span>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
          {isPendingUndo ? (
            <>
              <button type="button" className="hz-btn hz-btn-secondary" disabled={busy} onClick={handleCancel}>
                <XCircle size={16} />
                <span>Cancel Accidental SOS</span>
              </button>
              <button type="button" className="hz-btn hz-btn-danger" disabled={busy} onClick={handleDispatchNow}>
                <span>Send Alert Now</span>
              </button>
            </>
          ) : (
            <button type="button" className="hz-btn hz-btn-success" disabled={busy} onClick={handleResolve}>
              <CheckCircle2 size={16} />
              <span>Mark Emergency Resolved</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
