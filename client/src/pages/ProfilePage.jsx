import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Camera, CheckCircle2, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage } from '../services/api';
import { formatDateTime, getInitials } from '../utils/format';

export default function ProfilePage() {
  const { user, syncWarning, refreshProfile, updateProfile } = useAuth();
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const populateForm = (u) => {
    if (!u) return;
    setFullName(u.fullName || '');
    setPhone(u.phone || '');
    setDateOfBirth(u.dateOfBirth ? String(u.dateOfBirth).slice(0, 10) : '');
    setGender(u.gender || '');
    setProfilePhotoUrl(u.profilePhotoUrl || '');
  };

  useEffect(() => {
    populateForm(user);
    if (!user?.profileSynced || !user?._count) {
      refreshProfile()
        .then(populateForm)
        .catch((err) => setError(extractErrorMessage(err)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshProfile]);

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 300 * 1024) {
      setError('Please choose a profile image smaller than 300 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProfilePhotoUrl(String(reader.result || ''));
      setEditing(true);
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const updated = await updateProfile({
        fullName: fullName.trim(),
        phone: phone.trim(),
        dateOfBirth: dateOfBirth || null,
        gender: gender || null,
        profilePhotoUrl: profilePhotoUrl || null,
      });
      populateForm(updated);
      setEditing(false);
      setSuccess('Profile changes saved to Firestore.');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const contacts = user?.emergencyContacts || [];
  const primaryContact = contacts.find((c) => c.isPrimary) || contacts[0];

  return (
    <>
      {/* Hero Summary Card */}
      <section className="hz-card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <span className="hz-avatar" style={{ width: 80, height: 80, fontSize: 22 }}>
              {profilePhotoUrl ? <img src={profilePhotoUrl} alt={user?.fullName} /> : getInitials(user?.fullName)}
            </span>
            <label
              htmlFor="photo-upload"
              title="Update profile photo"
              style={{
                position: 'absolute',
                bottom: 0,
                right: 0,
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: 'var(--hz-royal-lavender)',
                color: '#fff',
                border: '2px solid #fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <Camera size={14} />
              <input id="photo-upload" type="file" accept="image/*" onChange={handlePhotoChange} style={{ display: 'none' }} />
            </label>
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 22 }}>{user?.fullName}</h2>
              <span className="hz-badge hz-badge-success">
                <CheckCircle2 size={13} />
                <span>Active Member</span>
              </span>
            </div>
            <p style={{ color: 'var(--hz-text-secondary)', marginTop: 2 }}>{user?.email}</p>
          </div>
        </div>

        {!editing && (
          <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setEditing(true)}>
            Edit Profile
          </button>
        )}
      </section>

      {syncWarning && <div className="hz-alert hz-alert-warning">{syncWarning}</div>}
      {error && <div className="hz-alert hz-alert-error">{error}</div>}
      {success && <div className="hz-alert hz-alert-success">{success}</div>}

      <section className="hz-split-2">
        {/* Personal Info Form */}
        <article className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--hz-neutral-90)' }}>
            <h3 style={{ fontSize: 18 }}>Personal Information</h3>
            <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)', marginTop: 2 }}>
              Your registered email and contact number used for safety identification.
            </p>
          </div>

          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="hz-grid-2" style={{ gap: 14 }}>
              <div className="hz-field">
                <label className="hz-label" htmlFor="p-name">Full Name</label>
                <input
                  id="p-name"
                  className="hz-input"
                  value={fullName}
                  disabled={!editing}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="p-email">Registered Email Address</label>
                <input
                  id="p-email"
                  type="email"
                  className="hz-input"
                  value={user?.email || ''}
                  disabled
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="p-phone">Phone Number</label>
                <input
                  id="p-phone"
                  type="tel"
                  className="hz-input"
                  value={phone}
                  disabled={!editing}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="p-dob">Date of Birth (optional)</label>
                <input
                  id="p-dob"
                  type="date"
                  className="hz-input"
                  value={dateOfBirth}
                  disabled={!editing}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="p-gender">Gender (optional)</label>
                <select
                  id="p-gender"
                  className="hz-select"
                  value={gender}
                  disabled={!editing}
                  onChange={(e) => setGender(e.target.value)}
                >
                  <option value="">Prefer not to specify</option>
                  <option value="Woman">Woman</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </div>

            {editing && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--hz-neutral-90)' }}>
                <button
                  type="button"
                  className="hz-btn hz-btn-secondary"
                  onClick={() => {
                    populateForm(user);
                    setEditing(false);
                    setError('');
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="hz-btn hz-btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            )}
          </form>
        </article>

        {/* Right Side: Emergency & Account Info */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <article className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3 style={{ fontSize: 16 }}>Emergency Information</h3>
            <div className="hz-card-sub">
              <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Primary Emergency Contact</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>
                {primaryContact ? `${primaryContact.name} (${primaryContact.relationship})` : 'None configured'}
              </div>
            </div>
            <div className="hz-card-sub" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Saved Contacts</div>
                <div style={{ fontWeight: 600 }}>{contacts.length} Contact(s)</div>
              </div>
              <Users size={18} color="var(--hz-royal-lavender)" />
            </div>
            <Link to="/contacts" className="hz-btn hz-btn-tonal" style={{ justifyContent: 'space-between' }}>
              <span>Manage Emergency Contacts</span>
              <ArrowRight size={16} />
            </Link>
          </article>

          <article className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ fontSize: 16 }}>Account Information</h3>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, flexWrap: 'wrap', gap: 8 }}>
              <span style={{ color: 'var(--hz-text-secondary)' }}>Account Created</span>
              <span className="tabular-nums" style={{ fontWeight: 500 }}>{formatDateTime(user?.createdAt)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, flexWrap: 'wrap', gap: 8 }}>
              <span style={{ color: 'var(--hz-text-secondary)' }}>Total Journeys</span>
              <span className="tabular-nums" style={{ fontWeight: 500 }}>{user?._count?.journeys ?? 0}</span>
            </div>
          </article>
        </div>
      </section>
    </>
  );
}
