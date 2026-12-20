import { useEffect, useState } from 'react';
import { Bell, CheckCheck, ShieldAlert, ShieldCheck, Timer, MailOpen } from 'lucide-react';
import api, { extractErrorMessage } from '../services/api';
import { useSafety } from '../context/SafetyContext';
import { formatDateTime } from '../utils/format';

export default function NotificationsPage() {
  const {
    pendingCheckIn,
    unreadCount,
    setUnreadCount,
    respondCheckIn,
    syncSafetyState,
    pushStatus,
    enablePushNotifications,
    foregroundPush,
  } = useSafety();
  const [notifications, setNotifications] = useState([]);
  const [summary, setSummary] = useState({ total: 0, unread: 0, checkIns: 0, emergencies: 0 });
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pushMsg, setPushMsg] = useState('');

  const loadNotifications = async (cat = category) => {
    try {
      const res = await api.get('/notifications', { params: { category: cat } });
      setNotifications(res.data.data || []);
      const sum = res.data.meta?.summary;
      if (sum) {
        setSummary(sum);
        setUnreadCount(sum.unread);
      }
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications(category);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, pendingCheckIn?.id]);

  const handleEnablePush = async () => {
    setError('');
    setPushMsg('');
    try {
      const res = await enablePushNotifications();
      if (res.enabled) {
        setPushMsg('Push notifications enabled for this browser via Firebase Cloud Messaging.');
      } else {
        setPushMsg(res.reason || 'Push notifications are unavailable right now.');
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await api.patch(`/notifications/${id}/read`);
      await loadNotifications(category);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.patch('/notifications/read-all');
      await loadNotifications(category);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const isEmergencyType = (type) =>
    ['HELP_REQUESTED', 'EMERGENCY_ALERT_SENT', 'NO_RESPONSE_RECEIVED', 'SOS_ACTIVATED'].includes(type);

  return (
    <>
      {/* Summary Cards */}
      <section className="hz-grid-4" aria-label="Notification Summary">
        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Total Notifications</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary.total}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-primary-90)', color: 'var(--hz-primary-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Bell size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Unread</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600, color: 'var(--hz-royal-lavender)' }}>
              {summary.unread}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-primary-90)', color: 'var(--hz-primary-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <MailOpen size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Safety Check-ins</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600, color: 'var(--hz-success-30)' }}>
              {summary.checkIns}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-success-95)', color: 'var(--hz-success-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldCheck size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Emergency Alerts</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600, color: 'var(--hz-emergency-red)' }}>
              {summary.emergencies}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-error-95)', color: 'var(--hz-emergency-red)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldAlert size={20} />
          </span>
        </article>
      </section>

      {/* Push Notification Status & Fallback */}
      <section className="hz-card" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>Browser Push Notifications (FCM)</div>
          <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
            {pushStatus === 'granted'
              ? 'Enabled — alerts also arrive via Firebase Cloud Messaging.'
              : pushStatus === 'unconfigured'
                ? 'VAPID key not set in client/.env — using in-app Firestore real-time alerts as fallback.'
                : pushStatus === 'denied'
                  ? 'Blocked in browser settings — using in-app Firestore real-time alerts.'
                  : pushStatus === 'unsupported'
                    ? 'Push unsupported in this browser — using in-app Firestore real-time alerts.'
                    : 'Enable browser push alerts for safety check-ins and SOS updates.'}
          </div>
        </div>
        {(pushStatus === 'prompt' || pushStatus === 'granted') && (
          <button type="button" className="hz-btn hz-btn-tonal" onClick={handleEnablePush}>
            {pushStatus === 'granted' ? 'Refresh Push Token' : 'Enable Push Alerts'}
          </button>
        )}
      </section>

      {foregroundPush && (
        <div className="hz-alert hz-alert-info">
          <strong>{foregroundPush.title}:</strong> {foregroundPush.body}
        </div>
      )}
      {pushMsg && <div className="hz-alert hz-alert-info">{pushMsg}</div>}

      {/* Active Pending Check-in Callout (if any) */}
      {pendingCheckIn && pendingCheckIn.status === 'PENDING' && (
        <section className="hz-card" style={{ borderColor: 'rgba(217, 45, 58, 0.35)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--hz-warning-bg)', color: 'var(--hz-warning-text)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Timer size={22} />
            </span>
            <div>
              <h2 style={{ fontSize: 17 }}>Pending Safety Check-in: {pendingCheckIn.promptMessage}</h2>
              <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                Deadline: {formatDateTime(pendingCheckIn.deadlineAt)} · Respond before the 2-minute window expires.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="hz-btn hz-btn-success"
              onClick={() => respondCheckIn(pendingCheckIn.id, 'SAFE').then(() => syncSafetyState())}
            >
              I&apos;m Safe
            </button>
            <button
              type="button"
              className="hz-btn hz-btn-danger"
              onClick={() => respondCheckIn(pendingCheckIn.id, 'HELP_REQUESTED').then(() => syncSafetyState())}
            >
              I Need Help
            </button>
          </div>
        </section>
      )}

      {error && <div className="hz-alert hz-alert-error">{error}</div>}

      {/* Notification History Card */}
      <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            paddingBottom: 14,
            borderBottom: '1px solid var(--hz-neutral-90)',
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[
              { id: 'all', label: 'All' },
              { id: 'journey', label: 'Journey Updates' },
              { id: 'checkin', label: 'Safety Check-ins' },
              { id: 'emergency', label: 'Emergency Alerts' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`hz-btn ${category === tab.id ? 'hz-btn-primary' : 'hz-btn-secondary'}`}
                style={{ padding: '7px 14px', borderRadius: 9999 }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {summary.unread > 0 && (
            <button type="button" className="hz-btn hz-btn-tonal" onClick={handleMarkAllRead}>
              <CheckCheck size={16} />
              <span>Mark All as Read</span>
            </button>
          )}
        </div>

        {loading ? (
          <p style={{ color: 'var(--hz-text-secondary)' }}>Loading notifications...</p>
        ) : notifications.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 32, color: 'var(--hz-text-secondary)' }}>
            No notifications in this category yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {notifications.map((n) => (
              <article
                key={n.id}
                className="hz-card-sub"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 14,
                  background: n.isRead ? 'var(--hz-surface-low)' : 'var(--hz-white)',
                  borderColor: n.isRead ? 'var(--hz-neutral-90)' : 'var(--hz-light-purple)',
                }}
              >
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', minWidth: 0, flex: '1 1 220px' }}>
                  <span
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: isEmergencyType(n.type) ? 'var(--hz-error-95)' : 'var(--hz-primary-90)',
                      color: isEmergencyType(n.type) ? 'var(--hz-emergency-red)' : 'var(--hz-primary-30)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {isEmergencyType(n.type) ? <ShieldAlert size={18} /> : <Bell size={18} />}
                  </span>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {!n.isRead && (
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--hz-royal-lavender)' }} />
                      )}
                      <h3 style={{ fontSize: 15 }}>{n.title}</h3>
                    </div>
                    <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)', marginTop: 4 }}>{n.message}</p>
                    <div className="tabular-nums" style={{ fontSize: 12, color: 'var(--hz-muted-grey)', marginTop: 6 }}>
                      {formatDateTime(n.createdAt)} · Delivery: {n.deliveryStatus}
                    </div>
                  </div>
                </div>

                {!n.isRead && (
                  <button
                    type="button"
                    className="hz-btn hz-btn-secondary"
                    style={{ padding: '6px 12px', fontSize: 12, flexShrink: 0 }}
                    onClick={() => handleMarkRead(n.id)}
                  >
                    Mark Read
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
