import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  MapPinPlus,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import api, { extractErrorMessage } from '../services/api';
import { formatDateTime, formatDurationMinutes, formatTravelMode } from '../utils/format';

export default function HistoryPage() {
  const [journeys, setJourneys] = useState([]);
  const [summary, setSummary] = useState({ total: 0, completed: 0, cancelled: 0, totalTravelMinutes: 0 });
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState('30d');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedJourney, setSelectedJourney] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadHistory = async () => {
    try {
      const res = await api.get('/journeys', {
        params: {
          status: statusFilter,
          dateRange,
          ...(search.trim() ? { search: search.trim() } : {}),
        },
      });
      setJourneys(res.data.data || []);
      if (res.data.meta?.summary) {
        setSummary(res.data.meta.summary);
      }
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(loadHistory, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, dateRange, statusFilter]);

  const openDetails = async (journeyId) => {
    setDetailLoading(true);
    try {
      const res = await api.get(`/journeys/${journeyId}`);
      setSelectedJourney(res.data.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const getStatusBadgeClass = (status) => {
    if (status === 'COMPLETED') return 'hz-badge-success';
    if (status === 'EMERGENCY' || status === 'INTERRUPTED') return 'hz-badge-danger';
    if (status === 'ACTIVE') return 'hz-badge-primary';
    return 'hz-badge-neutral';
  };

  const calcDurationMin = (j) => {
    if (!j.startedAt || !j.endedAt) return j.expectedDurationMinutes;
    return Math.max(1, Math.round((new Date(j.endedAt) - new Date(j.startedAt)) / 60000));
  };

  return (
    <>
      {/* 4 Summary Cards */}
      <section className="hz-grid-4" aria-label="Journey Summary">
        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Total Journeys</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary.total}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-primary-90)', color: 'var(--hz-primary-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Route size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Completed Journeys</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600, color: 'var(--hz-success-30)' }}>
              {summary.completed}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-success-95)', color: 'var(--hz-success-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CheckCircle2 size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Cancelled Journeys</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600 }}>
              {summary.cancelled}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-primary-90)', color: 'var(--hz-primary-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Ban size={20} />
          </span>
        </article>

        <article className="hz-card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Total Travel Time</div>
            <div className="tabular-nums" style={{ fontFamily: 'var(--hz-font-display)', fontSize: 24, fontWeight: 600, color: 'var(--hz-royal-lavender)' }}>
              {formatDurationMinutes(summary.totalTravelMinutes)}
            </div>
          </div>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--hz-primary-90)', color: 'var(--hz-primary-30)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Clock size={20} />
          </span>
        </article>
      </section>

      {/* Search & Filters */}
      <section className="hz-card" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
          <Search size={16} color="var(--hz-muted-grey)" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="search"
            className="hz-input"
            style={{ paddingLeft: 36 }}
            placeholder="Search by origin or destination..."
            aria-label="Search journeys"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="hz-select hz-filter-select"
          aria-label="Filter by date range"
          value={dateRange}
          onChange={(e) => setDateRange(e.target.value)}
        >
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
          <option value="all">All Time</option>
        </select>

        <select
          className="hz-select hz-filter-select"
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">All Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="EMERGENCY">Emergency</option>
          <option value="ACTIVE">Active</option>
        </select>
      </section>

      {error && <div className="hz-alert hz-alert-error">{error}</div>}

      {/* Timeline List */}
      {loading ? (
        <div className="hz-card" style={{ textAlign: 'center', color: 'var(--hz-text-secondary)' }}>
          Loading journey history...
        </div>
      ) : journeys.length === 0 ? (
        <div className="hz-card" style={{ textAlign: 'center', padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <Route size={32} color="var(--hz-royal-lavender)" />
          <h2 style={{ fontSize: 18 }}>No journeys match your filter</h2>
          <p style={{ color: 'var(--hz-text-secondary)', maxWidth: 420 }}>
            Start a new journey to record route details, safety check-ins, and arrival history.
          </p>
          <Link to="/start-journey" className="hz-btn hz-btn-primary">
            <MapPinPlus size={16} />
            <span>Start Journey</span>
          </Link>
        </div>
      ) : (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {journeys.map((j) => {
            const latestCheckIn = j.safetyCheckIns?.[0];
            const alertCount = (j.safetyEvents?.length || 0) + (j.emergencyEvents?.length || 0);
            return (
              <article
                key={j.id}
                className="hz-card"
                style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, flex: '1 1 220px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                    <span className={`hz-badge ${getStatusBadgeClass(j.status)}`}>{j.status}</span>
                    <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                      {formatDateTime(j.startedAt)} · {formatDurationMinutes(calcDurationMin(j))}
                    </span>
                  </div>

                  <h3 style={{ fontSize: 16 }}>
                    {j.originAddress} → {j.destinationAddress}
                  </h3>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                    <span>Mode: {formatTravelMode(j.travelMode)}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <ShieldCheck size={15} color="var(--hz-success-green)" />
                      Check-in: {latestCheckIn ? latestCheckIn.status : 'None required'}
                    </span>
                    {alertCount > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--hz-emergency-red)' }}>
                        <ShieldAlert size={15} />
                        {alertCount} Safety Event(s)
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="hz-btn hz-btn-secondary"
                  disabled={detailLoading}
                  onClick={() => openDetails(j.id)}
                >
                  <span>View Details</span>
                  <ArrowRight size={15} />
                </button>
              </article>
            );
          })}
        </section>
      )}

      {/* Journey Details Modal */}
      {selectedJourney && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="journey-detail-title">
          <div className="hz-modal" style={{ maxWidth: 620, maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h3 id="journey-detail-title" style={{ fontSize: 18 }}>
                Journey Audit Details
              </h3>
              <button
                type="button"
                aria-label="Close journey details"
                onClick={() => setSelectedJourney(null)}
                style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', minWidth: 44, minHeight: 44 }}
              >
                ×
              </button>
            </div>

            <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 600 }}>
                {selectedJourney.originAddress} → {selectedJourney.destinationAddress}
              </div>
              <div style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                Started: {formatDateTime(selectedJourney.startedAt)} · Ended: {formatDateTime(selectedJourney.endedAt)}
              </div>
              <div style={{ fontSize: 13 }}>
                Status: <strong>{selectedJourney.status}</strong> · Mode: {formatTravelMode(selectedJourney.travelMode)} · Risk Score: {selectedJourney.riskScore} ({selectedJourney.riskLevel})
              </div>
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Selected Contacts</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {selectedJourney.journeyContacts?.map((jc) => (
                  <span key={jc.id} className="hz-badge hz-badge-primary">
                    {jc.contact?.name} ({jc.contact?.relationship})
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>
                Location Trail ({selectedJourney.locationUpdates?.length || 0} recorded point(s))
              </div>
              {!selectedJourney.locationUpdates || selectedJourney.locationUpdates.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                  No recorded GPS points stored for this journey.
                </p>
              ) : (
                <div className="hz-card-sub" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="mono">
                    First Point: {Number(selectedJourney.locationUpdates[0].latitude).toFixed(5)},{' '}
                    {Number(selectedJourney.locationUpdates[0].longitude).toFixed(5)} (
                    {formatDateTime(selectedJourney.locationUpdates[0].recordedAt)})
                  </div>
                  {selectedJourney.locationUpdates.length > 1 && (
                    <div className="mono">
                      Latest Point:{' '}
                      {Number(
                        selectedJourney.locationUpdates[selectedJourney.locationUpdates.length - 1].latitude
                      ).toFixed(5)}
                      ,{' '}
                      {Number(
                        selectedJourney.locationUpdates[selectedJourney.locationUpdates.length - 1].longitude
                      ).toFixed(5)}{' '}
                      (
                      {formatDateTime(
                        selectedJourney.locationUpdates[selectedJourney.locationUpdates.length - 1].recordedAt
                      )}
                      )
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Safety Check-ins ({selectedJourney.safetyCheckIns?.length || 0})</div>
              {selectedJourney.safetyCheckIns?.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>No check-ins triggered on this trip.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selectedJourney.safetyCheckIns.map((ci) => (
                    <div key={ci.id} className="hz-card-sub" style={{ fontSize: 13 }}>
                      <strong>{ci.status}</strong> ({ci.reason}) — Triggered {formatDateTime(ci.triggeredAt)}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Safety &amp; Emergency Events</div>
              {selectedJourney.safetyEvents?.length === 0 && selectedJourney.emergencyEvents?.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>No route deviations, unexpected stops, or SOS alerts recorded.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selectedJourney.safetyEvents?.map((ev) => (
                    <div key={ev.id} className="hz-card-sub" style={{ fontSize: 13 }}>
                      <strong>{ev.eventType}</strong> ({ev.severity}) — {formatDateTime(ev.createdAt)}
                    </div>
                  ))}
                  {selectedJourney.emergencyEvents?.map((em) => (
                    <div key={em.id} className="hz-alert hz-alert-error">
                      <span>
                        <strong>{em.triggerType}</strong> ({em.status}) — {formatDateTime(em.triggeredAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="hz-btn hz-btn-primary" onClick={() => setSelectedJourney(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
