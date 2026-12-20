import { useEffect, useState } from 'react';
import { Info, Mail, Pencil, Phone, Search, Star, Trash2, UserPlus, Users } from 'lucide-react';
import api, { extractErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { getInitials } from '../utils/format';

function normalizeDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export default function ContactsPage() {
  const { user } = useAuth();
  const [contacts, setContacts] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    relationship: '',
    email: '',
    isPrimary: false,
  });
  const [formErr, setFormErr] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadContacts = async (query = '') => {
    try {
      const res = await api.get('/contacts', { params: query ? { search: query } : {} });
      setContacts(res.data.data || []);
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => loadContacts(search), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const openCreateModal = () => {
    setEditingContact(null);
    setForm({ name: '', phone: '', relationship: '', email: '', isPrimary: false });
    setFormErr('');
    setModalOpen(true);
  };

  const openEditModal = (contact) => {
    setEditingContact(contact);
    setForm({
      name: contact.name,
      phone: contact.phone,
      relationship: contact.relationship,
      email: contact.email || '',
      isPrimary: contact.isPrimary,
    });
    setFormErr('');
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormErr('');
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        relationship: form.relationship.trim(),
        email: form.email.trim() || null,
        isPrimary: form.isPrimary,
      };
      if (editingContact) {
        await api.put(`/contacts/${editingContact.id}`, payload);
      } else {
        await api.post('/contacts', payload);
      }
      setModalOpen(false);
      await loadContacts(search);
    } catch (err) {
      setFormErr(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api.delete(`/contacts/${deleteTarget.id}`);
      setDeleteTarget(null);
      await loadContacts(search);
    } catch (err) {
      setError(extractErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 0, maxWidth: 380 }}>
          <Search
            size={16}
            color="var(--hz-muted-grey)"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="search"
            className="hz-input"
            style={{ paddingLeft: 36 }}
            placeholder="Search contacts by name, relationship, or phone..."
            aria-label="Search contacts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <button type="button" className="hz-btn hz-btn-primary" onClick={openCreateModal}>
          <UserPlus size={17} />
          <span>Add Emergency Contact</span>
        </button>
      </div>

      <div className="hz-alert hz-alert-info">
        <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Your selected emergency contacts receive journey notifications and emergency alerts when you start a journey, miss a safety check-in, or activate SOS.
        </span>
      </div>

      {error && <div className="hz-alert hz-alert-error">{error}</div>}

      {loading ? (
        <div className="hz-card" style={{ textAlign: 'center', color: 'var(--hz-text-secondary)' }}>
          Loading emergency contacts...
        </div>
      ) : contacts.length === 0 ? (
        <div className="hz-card" style={{ textAlign: 'center', padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <span
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'var(--hz-primary-90)',
              color: 'var(--hz-primary-30)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Users size={24} />
          </span>
          <h2 style={{ fontSize: 18 }}>
            {search ? 'No matching contacts found' : 'No emergency contacts added yet'}
          </h2>
          <p style={{ color: 'var(--hz-text-secondary)', maxWidth: 420 }}>
            Add at least one trusted family member or friend so you can share active journeys and emergency alerts.
          </p>
          {!search && (
            <button type="button" className="hz-btn hz-btn-primary" onClick={openCreateModal}>
              <UserPlus size={16} />
              <span>Add First Contact</span>
            </button>
          )}
        </div>
      ) : (
        <section className="hz-grid-3" aria-label="Saved Emergency Contacts">
          {contacts.map((c) => (
            <article
              key={c.id}
              className="hz-card"
              style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <span
                    style={{
                      width: 46,
                      height: 46,
                      borderRadius: '50%',
                      background: 'var(--hz-primary-90)',
                      color: 'var(--hz-primary-30)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 600,
                      fontFamily: 'var(--hz-font-display)',
                      flexShrink: 0,
                    }}
                  >
                    {getInitials(c.name)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <h3 style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {c.name}
                      </h3>
                      {c.isPrimary && <Star size={15} fill="var(--hz-royal-lavender)" color="var(--hz-royal-lavender)" />}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>{c.relationship}</div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    aria-label={`Edit ${c.name}`}
                    onClick={() => openEditModal(c)}
                    className="hz-icon-btn"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${c.name}`}
                    onClick={() => setDeleteTarget(c)}
                    className="hz-icon-btn"
                    style={{ color: 'var(--hz-emergency-red)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <div
                style={{
                  paddingTop: 12,
                  borderTop: '1px solid var(--hz-neutral-90)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <Phone size={15} color="var(--hz-royal-lavender)" />
                  <span className="tabular-nums">{c.phone}</span>
                </div>
                {c.email && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--hz-text-secondary)', minWidth: 0 }}>
                    <Mail size={15} style={{ flexShrink: 0 }} color="var(--hz-royal-lavender)" />
                    <span style={{ overflowWrap: 'anywhere' }}>{c.email}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4, flexWrap: 'wrap', gap: 6 }}>
                  <span className="hz-badge hz-badge-neutral">Saved</span>
                  {(() => {
                    const sameEmail =
                      user?.email &&
                      c.email &&
                      c.email.trim().toLowerCase() === user.email.trim().toLowerCase();
                    const samePhone =
                      user?.phone &&
                      c.phone &&
                      normalizeDigits(c.phone) &&
                      normalizeDigits(c.phone) === normalizeDigits(user.phone);
                    return sameEmail || samePhone ? (
                      <span className="hz-badge hz-badge-warning" title="This contact matches your own account email or phone">
                        Matches your profile — verify
                      </span>
                    ) : null;
                  })()}
                  {c.isPrimary && <span className="hz-badge hz-badge-primary">Primary Contact</span>}
                </div>
              </div>
            </article>
          ))}
        </section>
      )}

      {/* Add / Edit Contact Modal */}
      {modalOpen && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="contact-modal-title">
          <div className="hz-modal">
            <h3 id="contact-modal-title" style={{ fontSize: 18 }}>
              {editingContact ? 'Edit Emergency Contact' : 'Add Emergency Contact'}
            </h3>
            {formErr && <div className="hz-alert hz-alert-error">{formErr}</div>}

            <form onSubmit={handleSave} autoComplete="off" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="hz-field">
                <label className="hz-label" htmlFor="c-name">Trusted Contact Name</label>
                <input
                  id="c-name"
                  name="trusted_contact_name"
                  autoComplete="off"
                  className="hz-input"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="c-rel">Relationship</label>
                <input
                  id="c-rel"
                  name="trusted_contact_relationship"
                  autoComplete="off"
                  className="hz-input"
                  value={form.relationship}
                  onChange={(e) => setForm({ ...form, relationship: e.target.value })}
                  placeholder="Mother, Sister, Close Friend..."
                  required
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="c-phone">Contact Phone Number</label>
                <input
                  id="c-phone"
                  name="trusted_contact_phone"
                  type="tel"
                  autoComplete="off"
                  className="hz-input"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                  required
                />
              </div>

              <div className="hz-field">
                <label className="hz-label" htmlFor="c-email">Contact Email Address (optional)</label>
                <input
                  id="c-email"
                  name="trusted_contact_email"
                  type="email"
                  autoComplete="off"
                  className="hz-input"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={form.isPrimary}
                  onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })}
                />
                <span>Mark as primary emergency contact</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="hz-btn hz-btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editingContact ? 'Update Contact' : 'Add Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-contact-title">
          <div className="hz-modal">
            <h3 id="delete-contact-title" style={{ fontSize: 18 }}>
              Delete {deleteTarget.name}?
            </h3>
            <p style={{ color: 'var(--hz-text-secondary)', fontSize: 14 }}>
              They will no longer be selectable for future journeys or receive SOS notifications.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button type="button" className="hz-btn hz-btn-danger" disabled={deleting} onClick={handleDelete}>
                {deleting ? 'Removing...' : 'Delete Contact'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
