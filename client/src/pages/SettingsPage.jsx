import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Info, Lock, LogOut, Shield, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api, { extractErrorMessage } from '../services/api';

export default function SettingsPage() {
  const { user, logout, changePassword } = useAuth();
  const navigate = useNavigate();

  const [settings, setSettings] = useState(null);
  const [privacyStatus, setPrivacyStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Change password modal
  const [passModalOpen, setPassModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passErr, setPassErr] = useState('');
  const [passBusy, setPassBusy] = useState(false);

  // Delete account modal
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadSettings = async () => {
    try {
      const res = await api.get('/settings');
      setSettings(res.data.data.settings);
      setPrivacyStatus(res.data.data.privacyStatus);
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setMsg('');
    setError('');
    try {
      const res = await api.put('/settings', {
        notifyJourneyStart: settings.notifyJourneyStart,
        notifyJourneyEnd: settings.notifyJourneyEnd,
        notifySafetyCheckIn: settings.notifySafetyCheckIn,
        notifyEmergency: settings.notifyEmergency,
        locationSharingMode: settings.locationSharingMode,
        routeDeviationThresholdMeters: Number(settings.routeDeviationThresholdMeters),
        unexpectedStopMinutes: Number(settings.unexpectedStopMinutes),
        checkInIntervalMinutes: Number(settings.checkInIntervalMinutes || 10),
      });
      setSettings(res.data.data);
      setMsg('Settings saved successfully.');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearLocationHistory = async () => {
    setError('');
    setMsg('');
    try {
      const res = await api.delete('/settings/location-history');
      setMsg(res.data.message);
      await loadSettings();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPassErr('');
    if (newPassword !== confirmNewPassword) {
      setPassErr('New passwords do not match.');
      return;
    }
    setPassBusy(true);
    try {
      await changePassword({
        currentPassword,
        newPassword,
      });
      setPassModalOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMsg('Password updated successfully via Firebase Authentication.');
    } catch (err) {
      setPassErr(extractErrorMessage(err));
    } finally {
      setPassBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteBusy(true);
    try {
      await api.delete('/users/me');
      await logout().catch(() => {});
      window.location.href = '/';
    } catch (err) {
      setError(extractErrorMessage(err));
      setDeleteBusy(false);
    }
  };

  if (loading) {
    return <div className="hz-card">Loading settings...</div>;
  }

  return (
    <div style={{ maxWidth: 880, display: 'flex', flexDirection: 'column', gap: 24 }}>
      {error && <div className="hz-alert hz-alert-error">{error}</div>}
      {msg && <div className="hz-alert hz-alert-success">{msg}</div>}

      {/* Account Settings */}
      <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--hz-neutral-90)' }}>
          <Lock size={20} color="var(--hz-royal-lavender)" />
          <div>
            <h2 style={{ fontSize: 17 }}>Account Settings</h2>
            <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Signed in as {user?.email}</p>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>Change Password</div>
            <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>Update your password and revoke older refresh sessions.</div>
          </div>
          <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setPassModalOpen(true)}>
            Change Password
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingTop: 12, borderTop: '1px solid var(--hz-neutral-90)' }}>
          <div>
            <div style={{ fontWeight: 600 }}>Sign Out</div>
            <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>End your current session on this browser.</div>
          </div>
          <button
            type="button"
            className="hz-btn hz-btn-secondary"
            onClick={async () => {
              await logout();
              navigate('/', { replace: true });
            }}
          >
            <LogOut size={16} />
            <span>Logout</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingTop: 12, borderTop: '1px solid var(--hz-neutral-90)' }}>
          <div>
            <div style={{ fontWeight: 600, color: 'var(--hz-emergency-red)' }}>Delete Account</div>
            <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>Permanently delete your account, contacts, and journey records.</div>
          </div>
          <button type="button" className="hz-btn hz-btn-danger-outline" onClick={() => setDeleteModalOpen(true)}>
            <Trash2 size={16} />
            <span>Delete Account</span>
          </button>
        </div>
      </section>

      {/* Notification & Adaptive Safety Settings */}
      {settings && (
        <form onSubmit={handleSaveSettings} className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--hz-neutral-90)' }}>
            <Bell size={20} color="var(--hz-royal-lavender)" />
            <div>
              <h2 style={{ fontSize: 17 }}>Notification &amp; Safety Preferences</h2>
              <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Choose which journey notifications and adaptive thresholds apply.</p>
            </div>
          </div>

          {[
            { key: 'notifyJourneyStart', label: 'Journey Start Notifications', desc: 'Notify selected contacts and log when live sharing begins.' },
            { key: 'notifyJourneyEnd', label: 'Journey Completion Notifications', desc: 'Confirm when sharing stops upon arrival or cancellation.' },
            { key: 'notifySafetyCheckIn', label: 'Safety Check-in Prompts', desc: 'Enable automated check-in alerts when arrival is exceeded or anomalies occur.' },
            { key: 'notifyEmergency', label: 'Emergency Escalation Notifications', desc: 'High-priority alerts for SOS triggers and unanswered 2-minute check-ins.' },
          ].map((item) => (
            <label
              key={item.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 16,
                paddingBottom: 12,
                borderBottom: '1px solid var(--hz-neutral-90)',
                cursor: 'pointer',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{item.label}</div>
                <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>{item.desc}</div>
              </div>
              <span className="hz-switch">
                <input
                  type="checkbox"
                  checked={Boolean(settings[item.key])}
                  onChange={(e) => setSettings({ ...settings, [item.key]: e.target.checked })}
                />
                <span className="hz-switch-track" />
              </span>
            </label>
          ))}

          <div className="hz-grid-3" style={{ gap: 14 }}>
            <div className="hz-field">
              <label className="hz-label" htmlFor="dev-threshold">Route Deviation Threshold (meters)</label>
              <input
                id="dev-threshold"
                type="number"
                min={100}
                max={5000}
                className="hz-input tabular-nums"
                value={settings.routeDeviationThresholdMeters}
                onChange={(e) => setSettings({ ...settings, routeDeviationThresholdMeters: e.target.value })}
              />
            </div>

            <div className="hz-field">
              <label className="hz-label" htmlFor="stop-minutes">Unexpected Stop Window (minutes)</label>
              <input
                id="stop-minutes"
                type="number"
                min={1}
                max={60}
                className="hz-input tabular-nums"
                value={settings.unexpectedStopMinutes}
                onChange={(e) => setSettings({ ...settings, unexpectedStopMinutes: e.target.value })}
              />
            </div>

            <div className="hz-field">
              <label className="hz-label" htmlFor="checkin-interval">Safety Check-in Interval (minutes)</label>
              <input
                id="checkin-interval"
                type="number"
                min={1}
                max={120}
                className="hz-input tabular-nums"
                value={settings.checkInIntervalMinutes ?? 10}
                onChange={(e) => setSettings({ ...settings, checkInIntervalMinutes: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="hz-btn hz-btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </form>
      )}

      {/* Privacy & Location Information */}
      <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--hz-neutral-90)' }}>
          <Shield size={20} color="var(--hz-royal-lavender)" />
          <div>
            <h2 style={{ fontSize: 17 }}>Privacy &amp; Location Status</h2>
            <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Transparent summary of location collection, retention, and notification channels.</p>
          </div>
        </div>

        <div className="hz-alert hz-alert-info">
          <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            HerZone collects and shares live coordinates strictly while a journey is marked ACTIVE. Coordinates from ended journeys remain stored in Cloud Firestore until you explicitly clear them below.
          </span>
        </div>

        <div className="hz-grid-2" style={{ gap: 12 }}>
          <div className="hz-card-sub">
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Active Journey Sharing</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>
              {privacyStatus?.activeJourney
                ? `Active (${privacyStatus.activeJourney.destinationAddress})`
                : 'Inactive — Not tracking'}
            </div>
            {privacyStatus?.activeJourney && (
              <Link to="/start-journey" style={{ fontSize: 12, color: 'var(--hz-royal-lavender)', fontWeight: 600 }}>
                Manage Active Journey →
              </Link>
            )}
          </div>

          <div className="hz-card-sub">
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Stored Coordinate Points</div>
            <div className="tabular-nums" style={{ fontWeight: 600, marginTop: 2 }}>
              {privacyStatus?.locationRecordsCount ?? 0} Point(s)
            </div>
          </div>
        </div>

        {privacyStatus?.providers && (
          <div className="hz-card-sub" style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontWeight: 600 }}>Notification Provider Configuration Status</div>
            <div>In-App / Real-Time: {privacyStatus.providers.inApp?.provider}</div>
            {privacyStatus.providers.push && (
              <div>Web Push Notifications: {privacyStatus.providers.push.provider}</div>
            )}
            <div>Email Alerts: {privacyStatus.providers.email?.provider}</div>
            <div>SMS Alerts: {privacyStatus.providers.sms?.provider}</div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <span style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
            Remove stored GPS coordinate points from completed and cancelled journeys.
          </span>
          <button type="button" className="hz-btn hz-btn-danger-outline" onClick={handleClearLocationHistory}>
            Clear Past Location Coordinates
          </button>
        </div>
      </section>

      {/* Change Password Modal */}
      {passModalOpen && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="change-pass-title">
          <div className="hz-modal">
            <h3 id="change-pass-title" style={{ fontSize: 18 }}>Change Password</h3>
            {passErr && <div className="hz-alert hz-alert-error">{passErr}</div>}
            <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="hz-field">
                <label className="hz-label" htmlFor="cp-curr">Current Password</label>
                <input
                  id="cp-curr"
                  type="password"
                  className="hz-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
              <div className="hz-field">
                <label className="hz-label" htmlFor="cp-new">New Password</label>
                <input
                  id="cp-new"
                  type="password"
                  className="hz-input"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={8}
                  required
                />
              </div>
              <div className="hz-field">
                <label className="hz-label" htmlFor="cp-conf">Confirm New Password</label>
                <input
                  id="cp-conf"
                  type="password"
                  className="hz-input"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setPassModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="hz-btn hz-btn-primary" disabled={passBusy}>
                  {passBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Account Confirmation Modal */}
      {deleteModalOpen && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-acc-title">
          <div className="hz-modal">
            <h3 id="delete-acc-title" style={{ fontSize: 18, color: 'var(--hz-emergency-red)' }}>
              Permanently Delete Account?
            </h3>
            <p style={{ fontSize: 14, color: 'var(--hz-text-secondary)' }}>
              This action cannot be undone. All of your journeys, emergency contacts, notifications, and profile records will be permanently deleted from Cloud Firestore and Firebase Authentication.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setDeleteModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="hz-btn hz-btn-danger" disabled={deleteBusy} onClick={handleDeleteAccount}>
                {deleteBusy ? 'Deleting...' : 'Confirm Delete Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
