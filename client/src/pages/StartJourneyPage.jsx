import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  LocateFixed,
  MapPin,
  MessageSquare,
  Navigation,
  Play,
  ShieldCheck,
  Square,
  UserPlus,
  X,
} from 'lucide-react';
import api, { extractErrorMessage } from '../services/api';
import { useSafety } from '../context/SafetyContext';
import { formatTimeOnly, formatTravelMode } from '../utils/format';
import {
  TRAVEL_MODES,
  calculateOrsRoute,
  haversineDistanceKm,
  reverseGeocodeLocation,
  searchDestinationPlaces,
} from '../utils/routeHelpers';
import {
  buildJourneyCompletedSmsMessage,
  buildJourneyStartedSmsMessage,
  buildMultiRecipientSmsUri,
  buildSharedJourneyUrl,
  buildSmsUri,
  openSmsUri,
  resolvePublicAppUrl,
} from '../utils/smsHelpers';
import MapView from '../components/MapView';

const TRACKING_STATUS_LABELS = {
  idle: 'Standby',
  watching: 'Active GPS Watch',
  weak_signal: 'Weak GPS Signal',
  denied: 'Permission Denied',
  unavailable: 'GPS Signal Unavailable',
  unsupported: 'Geolocation Unsupported',
};

export default function StartJourneyPage() {
  const navigate = useNavigate();
  const {
    activeJourney,
    setActiveJourney,
    pendingCheckIn,
    socketConnected,
    geoPermission,
    geoTrackingStatus,
    latestCoords,
    lastLocationUpdateAt,
    geoError,
    syncSafetyState,
    triggerSos,
  } = useSafety();

  const lastRouteKeyRef = useRef('');
  const selectedPlaceTextRef = useRef('');
  const destInputRef = useRef(null);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);

  const [contacts, setContacts] = useState([]);
  const [selectedContactIds, setSelectedContactIds] = useState([]);
  const [copiedToken, setCopiedToken] = useState('');
  const [sosBusy, setSosBusy] = useState(false);

  // Planning form fields
  const [fromAddress, setFromAddress] = useState('');
  const [originLat, setOriginLat] = useState('');
  const [originLng, setOriginLng] = useState('');
  const [toAddress, setToAddress] = useState('');
  const [destLat, setDestLat] = useState('');
  const [destLng, setDestLng] = useState('');
  const [travelMode, setTravelMode] = useState('CAR');
  const [expectedDuration, setExpectedDuration] = useState('25');

  // OpenRouteService Autocomplete suggestions (backend proxy -> OpenRouteService Pelias)
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [placesErr, setPlacesErr] = useState('');
  const [noPlacesFound, setNoPlacesFound] = useState(false);
  const [selectedPlaceMeta, setSelectedPlaceMeta] = useState(null);

  // Real OpenRouteService Directions outputs (never fabricated!)
  const [computingRoute, setComputingRoute] = useState(false);
  const [routeDistanceMeters, setRouteDistanceMeters] = useState(null);
  const [estimatedDurationMinutes, setEstimatedDurationMinutes] = useState(null);
  const [routeCoordinates, setRouteCoordinates] = useState(null);
  const [plannedPolyline, setPlannedPolyline] = useState(null);
  const [routeSummary, setRouteSummary] = useState('');
  const [routeProvider, setRouteProvider] = useState('');
  const [routeProfile, setRouteProfile] = useState('');
  const [routeStatusMsg, setRouteStatusMsg] = useState('');

  const [detectingLoc, setDetectingLoc] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Inline Add Contact Modal
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactRel, setNewContactRel] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [contactErr, setContactErr] = useState('');
  const [contactBusy, setContactBusy] = useState(false);

  // Stop Journey Confirmation Modal & Manual SMS Handoff State
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const [stopStatus, setStopStatus] = useState('COMPLETED');
  const [stopBusy, setStopBusy] = useState(false);
  const [startSmsPrompt, setStartSmsPrompt] = useState(null);
  const [stopCompletionPrompt, setStopCompletionPrompt] = useState(null);

  useEffect(() => {
    api
      .get('/contacts')
      .then((res) => {
        const list = res.data.data || [];
        setContacts(list);
        const primaries = list.filter((c) => c.isPrimary).map((c) => c.id);
        if (primaries.length > 0) setSelectedContactIds(primaries);
      })
      .catch(() => {});
  }, []);

  // Debounced destination search via backend OpenRouteService Pelias autocomplete (>= 2 chars)
  useEffect(() => {
    if (activeJourney) {
      setSuggestions([]);
      setSuggestionsOpen(false);
      setSearchingPlaces(false);
      setNoPlacesFound(false);
      return undefined;
    }

    const trimmed = toAddress.trim();
    if (trimmed.length < 2 || trimmed === selectedPlaceTextRef.current) {
      setSuggestions([]);
      setSuggestionsOpen(false);
      setHighlightedIdx(-1);
      setSearchingPlaces(false);
      setNoPlacesFound(false);
      if (trimmed.length < 2) setPlacesErr('');
      return undefined;
    }

    const controller = new AbortController();
    const biasLat = parseFloat(originLat);
    const biasLng = parseFloat(originLng);
    const originBias =
      !Number.isNaN(biasLat) && !Number.isNaN(biasLng) ? { lat: biasLat, lng: biasLng } : null;

    setSearchingPlaces(true);
    setNoPlacesFound(false);
    const timer = setTimeout(async () => {
      const res = await searchDestinationPlaces({
        query: trimmed,
        origin: originBias,
        signal: controller.signal,
      });
      if (controller.signal.aborted || res.aborted) return;
      setSearchingPlaces(false);

      if (res.error) {
        setPlacesErr(res.error);
        setSuggestions([]);
        setSuggestionsOpen(false);
        setNoPlacesFound(false);
        setHighlightedIdx(-1);
      } else {
        setPlacesErr('');
        setSuggestions(res.suggestions);
        setSuggestionsOpen(res.suggestions.length > 0);
        setNoPlacesFound(res.suggestions.length === 0);
        setHighlightedIdx(-1);
      }
    }, 280);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [toAddress, originLat, originLng, activeJourney]);

  // Debounced, deduplicated real route calculation via backend OpenRouteService Directions API
  useEffect(() => {
    const oLat = activeJourney ? activeJourney.originLat : parseFloat(originLat);
    const oLng = activeJourney ? activeJourney.originLng : parseFloat(originLng);
    const dLat = activeJourney ? activeJourney.destinationLat : parseFloat(destLat);
    const dLng = activeJourney ? activeJourney.destinationLng : parseFloat(destLng);
    const mode = activeJourney ? activeJourney.travelMode : travelMode;

    if ([oLat, oLng, dLat, dLng].some((n) => Number.isNaN(Number(n)))) {
      if (!activeJourney) {
        lastRouteKeyRef.current = '';
        setRouteCoordinates(null);
        setRouteDistanceMeters(null);
        setEstimatedDurationMinutes(null);
        setPlannedPolyline(null);
        setRouteSummary('');
        setRouteProvider('');
        setRouteProfile('');
        setRouteStatusMsg('');
      }
      return undefined;
    }

    if (activeJourney?.plannedPolyline) {
      return undefined;
    }

    const supportedMode = TRAVEL_MODES.some((m) => m.value === mode);
    if (!supportedMode) {
      return undefined;
    }

    const cacheKey = `${Number(oLat).toFixed(5)},${Number(oLng).toFixed(5)}->${Number(dLat).toFixed(5)},${Number(dLng).toFixed(5)}:${mode}`;
    if (lastRouteKeyRef.current === cacheKey && (plannedPolyline || routeCoordinates)) {
      return undefined;
    }

    const controller = new AbortController();
    setComputingRoute(true);

    const timer = setTimeout(async () => {
      try {
        const route = await calculateOrsRoute({
          origin: { lat: Number(oLat), lng: Number(oLng) },
          destination: { lat: Number(dLat), lng: Number(dLng) },
          travelMode: mode,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        lastRouteKeyRef.current = cacheKey;
        setRouteCoordinates(route.coordinates || null);
        setRouteDistanceMeters(route.distanceMeters);
        setEstimatedDurationMinutes(route.durationMinutes);
        setPlannedPolyline(route.encodedPolyline);
        setRouteSummary(route.summary || '');
        setRouteProvider(route.provider || 'OpenRouteService');
        setRouteProfile(route.profile || '');
        setRouteStatusMsg('');
        if (!activeJourney && route.durationMinutes) {
          setExpectedDuration(String(route.durationMinutes + 5));
        }
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        lastRouteKeyRef.current = '';
        setRouteCoordinates(null);
        setRouteDistanceMeters(null);
        setEstimatedDurationMinutes(null);
        setPlannedPolyline(null);
        setRouteSummary('');
        setRouteProvider('');
        setRouteProfile('');
        setRouteStatusMsg(
          `${err?.message || 'OpenRouteService routing failed'}. Enter expected duration manually.`
        );
      } finally {
        if (!controller.signal.aborted) {
          setComputingRoute(false);
        }
      }
    }, 320);

    return () => {
      controller.abort();
      clearTimeout(timer);
      setComputingRoute(false);
    };
  }, [
    originLat,
    originLng,
    destLat,
    destLng,
    travelMode,
    activeJourney,
    plannedPolyline,
    routeCoordinates,
  ]);

  const handleSelectSuggestion = (suggestion) => {
    setSuggestionsOpen(false);
    setHighlightedIdx(-1);
    setPlacesErr('');
    setNoPlacesFound(false);

    const label = suggestion.fullText || suggestion.primaryText;
    selectedPlaceTextRef.current = label;
    setSelectedPlaceMeta({
      name: suggestion.primaryText,
      address: label,
      lat: Number(suggestion.lat),
      lng: Number(suggestion.lng),
    });
    setToAddress(label);
    setDestLat(Number(suggestion.lat).toFixed(6));
    setDestLng(Number(suggestion.lng).toFixed(6));
    setError('');
  };

  const handleClearDestination = () => {
    selectedPlaceTextRef.current = '';
    lastRouteKeyRef.current = '';
    setSelectedPlaceMeta(null);
    setToAddress('');
    setDestLat('');
    setDestLng('');
    setSuggestions([]);
    setSuggestionsOpen(false);
    setHighlightedIdx(-1);
    setPlacesErr('');
    setNoPlacesFound(false);
    setRouteCoordinates(null);
    setRouteDistanceMeters(null);
    setEstimatedDurationMinutes(null);
    setPlannedPolyline(null);
    setRouteSummary('');
    setRouteProvider('');
    setRouteProfile('');
    setRouteStatusMsg('');
    destInputRef.current?.focus();
  };

  const handleDetectLocation = () => {
    setError('');
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser. Enter your starting coordinates manually.');
      return;
    }

    setDetectingLoc(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setOriginLat(lat.toFixed(6));
        setOriginLng(lng.toFixed(6));

        const rev = await reverseGeocodeLocation({ lat, lng });
        if (rev?.label) {
          setFromAddress(rev.label);
        } else {
          setFromAddress(`Current Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        }
        setDetectingLoc(false);
      },
      (err) => {
        setDetectingLoc(false);
        setError(
          err.code === 1
            ? 'Location permission denied. You can still type your starting address and coordinates manually.'
            : `Unable to detect location: ${err.message}`
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const toggleContact = (id) => {
    setSelectedContactIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddContactSubmit = async (e) => {
    e.preventDefault();
    setContactErr('');
    setContactBusy(true);
    try {
      const res = await api.post('/contacts', {
        name: newContactName,
        phone: newContactPhone,
        relationship: newContactRel,
        email: newContactEmail || null,
        isPrimary: contacts.length === 0,
      });
      const created = res.data.data;
      setContacts((prev) => [...prev, created]);
      setSelectedContactIds((prev) => [...prev, created.id]);
      setAddContactOpen(false);
      setNewContactName('');
      setNewContactPhone('');
      setNewContactRel('');
      setNewContactEmail('');
    } catch (err) {
      setContactErr(extractErrorMessage(err));
    } finally {
      setContactBusy(false);
    }
  };

  const handleStartJourney = async (e) => {
    e.preventDefault();
    if (startingRef.current || submitting) return;
    setError('');
    setSuccessMsg('');
    setStartSmsPrompt(null);

    const oLat = parseFloat(originLat);
    const oLng = parseFloat(originLng);
    const dLat = parseFloat(destLat);
    const dLng = parseFloat(destLng);

    if (!fromAddress.trim() || !toAddress.trim()) {
      setError('Please enter both origin and destination addresses.');
      return;
    }
    if ([oLat, oLng, dLat, dLng].some((n) => Number.isNaN(n))) {
      setError(
        'Valid origin and destination coordinates are required. Select a destination suggestion or enter coordinates manually.'
      );
      return;
    }
    if (selectedContactIds.length === 0) {
      setError('Please select at least one trusted emergency contact for this journey.');
      return;
    }

    startingRef.current = true;
    setSubmitting(true);
    try {
      const res = await api.post('/journeys', {
        originAddress: fromAddress.trim(),
        originLat: oLat,
        originLng: oLng,
        destinationAddress: toAddress.trim(),
        destinationLat: dLat,
        destinationLng: dLng,
        travelMode,
        routeDistanceMeters,
        estimatedDurationMinutes,
        expectedDurationMinutes: Number(expectedDuration),
        plannedPolyline,
        routeSummary: routeSummary || null,
        contactIds: selectedContactIds,
      });
      const startedJourney = res.data.data;
      setActiveJourney(startedJourney);
      setSuccessMsg('Journey started! Location sharing and automatic safety check-ins are now active.');

      const rawJourneyContacts =
        Array.isArray(startedJourney?.journeyContacts) && startedJourney.journeyContacts.length > 0
          ? startedJourney.journeyContacts
          : contacts.filter((c) => selectedContactIds.includes(c.id));

      const hasPublicBase = Boolean(resolvePublicAppUrl());
      const smsContacts = rawJourneyContacts.map((jc, idx) => {
        const contact = jc.contact || jc.contactSnapshot || jc;
        const token = jc.shareToken || '';
        const trackingUrl = token ? buildSharedJourneyUrl(token) : '';
        const message = buildJourneyStartedSmsMessage({
          journey: startedJourney,
          trackingUrl,
        });
        const smsUri = buildSmsUri({ phone: contact?.phone, message });
        return {
          contactId: contact?.id || jc.contactId || `start-jc-${idx}`,
          contactName: contact?.name || 'Trusted Contact',
          relationship: contact?.relationship || '',
          phone: contact?.phone || '',
          trackingUrl,
          message,
          smsUri,
        };
      });

      const firstValid = smsContacts.find((entry) => Boolean(entry.smsUri)) || null;
      const launchResult = firstValid ? openSmsUri(firstValid.smsUri) : { attempted: false };

      if (smsContacts.length > 0) {
        setStartSmsPrompt({
          journeyId: startedJourney?.id || '',
          contacts: smsContacts,
          hasPublicBase,
          autoAttempted: Boolean(launchResult.attempted),
          openedIds: launchResult.attempted && firstValid ? [firstValid.contactId] : [],
          copiedId: '',
        });
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      startingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleStopJourney = async () => {
    if (!activeJourney || stoppingRef.current || stopBusy) return;
    stoppingRef.current = true;
    setStopBusy(true);
    setError('');

    const preservedContacts = Array.isArray(activeJourney.journeyContacts)
      ? activeJourney.journeyContacts
      : [];
    const preservedSnapshot = {
      ...activeJourney,
      journeyContacts: preservedContacts,
    };

    try {
      const res = await api.post(`/journeys/${activeJourney.id}/stop`, { status: stopStatus });
      const stoppedData = res.data?.data || {};
      const completedJourney = {
        ...preservedSnapshot,
        ...stoppedData,
        status: stoppedData.status || stopStatus,
        endedAt: stoppedData.endedAt || new Date().toISOString(),
        journeyContacts:
          Array.isArray(stoppedData.journeyContacts) && stoppedData.journeyContacts.length > 0
            ? stoppedData.journeyContacts
            : preservedContacts,
      };

      setStartSmsPrompt(null);
      setActiveJourney(null);
      await syncSafetyState({ force: true });

      const completionMessage = buildJourneyCompletedSmsMessage({
        journey: completedJourney,
        completionStatus: completedJourney.status,
      });
      const completionContacts = (completedJourney.journeyContacts || []).map((jc, idx) => {
        const contact = jc.contact || jc.contactSnapshot || jc;
        const smsUri = buildSmsUri({ phone: contact?.phone, message: completionMessage });
        return {
          contactId: contact?.id || jc.contactId || `stop-jc-${idx}`,
          contactName: contact?.name || 'Trusted Contact',
          relationship: contact?.relationship || '',
          phone: contact?.phone || '',
          smsUri,
        };
      });

      const validPhones = completionContacts.map((c) => c.phone).filter(Boolean);
      const multiSmsUri =
        validPhones.length > 1
          ? buildMultiRecipientSmsUri({ phones: validPhones, message: completionMessage })
          : completionContacts.find((c) => Boolean(c.smsUri))?.smsUri || '';

      const launchResult = multiSmsUri ? openSmsUri(multiSmsUri) : { attempted: false };
      setStopCompletionPrompt({
        journey: completedJourney,
        message: completionMessage,
        contacts: completionContacts,
        multiSmsUri,
        autoAttempted: Boolean(launchResult.attempted),
        openedIds: [],
        copied: false,
      });
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      stoppingRef.current = false;
      setStopBusy(false);
    }
  };

  const selectedModeMeta = TRAVEL_MODES.find((m) => m.value === travelMode);

  const mapOrigin = activeJourney
    ? { lat: activeJourney.originLat, lng: activeJourney.originLng }
    : !Number.isNaN(parseFloat(originLat)) && !Number.isNaN(parseFloat(originLng))
      ? { lat: parseFloat(originLat), lng: parseFloat(originLng) }
      : null;

  const mapDest = activeJourney
    ? { lat: activeJourney.destinationLat, lng: activeJourney.destinationLng }
    : !Number.isNaN(parseFloat(destLat)) && !Number.isNaN(parseFloat(destLng))
      ? { lat: parseFloat(destLat), lng: parseFloat(destLng) }
      : null;

  const activeLiveLat =
    latestCoords?.latitude ??
    activeJourney?.latestLocation?.latitude ??
    activeJourney?.locationUpdates?.[0]?.latitude ??
    null;
  const activeLiveLng =
    latestCoords?.longitude ??
    activeJourney?.latestLocation?.longitude ??
    activeJourney?.locationUpdates?.[0]?.longitude ??
    null;
  const activeAccuracy =
    latestCoords?.accuracy ??
    activeJourney?.latestLocation?.accuracy ??
    activeJourney?.locationUpdates?.[0]?.accuracy ??
    null;

  const mapLive =
    activeLiveLat != null && activeLiveLng != null
      ? { lat: Number(activeLiveLat), lng: Number(activeLiveLng) }
      : null;

  const remainingDistanceKm =
    activeJourney && mapLive && mapDest
      ? haversineDistanceKm(mapLive.lat, mapLive.lng, mapDest.lat, mapDest.lng)
      : null;

  const effectivePolyline = activeJourney?.plannedPolyline || plannedPolyline;

  return (
    <div className="hz-split-2">
      {/* Left Column: Planning Form OR Active Journey Interface */}
      <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && !stopConfirmOpen && <div className="hz-alert hz-alert-error">{error}</div>}
        {successMsg && <div className="hz-alert hz-alert-success">{successMsg}</div>}

        {!activeJourney ? (
          <form onSubmit={handleStartJourney} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                paddingBottom: 12,
                borderBottom: '1px solid var(--hz-neutral-90)',
              }}
            >
              <h2 style={{ fontSize: 17 }}>Journey Details</h2>
              <span className="hz-badge hz-badge-primary">Plan &amp; Start</span>
            </div>

            {/* From Location */}
            <div className="hz-field">
              <label htmlFor="from-address" className="hz-label">
                From Location
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  id="from-address"
                  type="text"
                  className="hz-input"
                  style={{ flex: '1 1 180px' }}
                  value={fromAddress}
                  onChange={(e) => setFromAddress(e.target.value)}
                  placeholder="Enter starting address or click Detect"
                  required
                />
                <button
                  type="button"
                  className="hz-btn hz-btn-tonal"
                  onClick={handleDetectLocation}
                  disabled={detectingLoc}
                  style={{ flexShrink: 0 }}
                >
                  <LocateFixed size={16} />
                  <span>{detectingLoc ? 'Detecting...' : 'Detect'}</span>
                </button>
              </div>
              <div className="hz-grid-2" style={{ gap: 8, marginTop: 4 }}>
                <input
                  type="number"
                  step="any"
                  className="hz-input mono"
                  placeholder="Origin Lat (e.g. 12.9716)"
                  aria-label="Origin Latitude"
                  value={originLat}
                  onChange={(e) => setOriginLat(e.target.value)}
                  required
                />
                <input
                  type="number"
                  step="any"
                  className="hz-input mono"
                  placeholder="Origin Lng (e.g. 77.5946)"
                  aria-label="Origin Longitude"
                  value={originLng}
                  onChange={(e) => setOriginLng(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* To Location */}
            <div className="hz-field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <label htmlFor="to-address" className="hz-label">
                  To Location (OpenRouteService Search)
                </label>
                {selectedPlaceMeta && (
                  <span className="hz-badge hz-badge-success" style={{ fontSize: 11 }}>
                    Place Selected
                  </span>
                )}
              </div>

              <div style={{ position: 'relative' }}>
                <input
                  ref={destInputRef}
                  id="to-address"
                  type="text"
                  autoComplete="off"
                  className="hz-input"
                  style={{ paddingRight: toAddress || destLat || destLng ? 44 : undefined }}
                  value={toAddress}
                  onChange={(e) => {
                    const next = e.target.value;
                    setToAddress(next);
                    if (selectedPlaceTextRef.current && next !== selectedPlaceTextRef.current) {
                      selectedPlaceTextRef.current = '';
                      setSelectedPlaceMeta(null);
                      setDestLat('');
                      setDestLng('');
                      lastRouteKeyRef.current = '';
                    }
                  }}
                  onFocus={() => {
                    if (suggestions.length > 0 && toAddress.trim() !== selectedPlaceTextRef.current) {
                      setSuggestionsOpen(true);
                    }
                  }}
                  onBlur={() => {
                    setTimeout(() => {
                      setSuggestionsOpen(false);
                      setHighlightedIdx(-1);
                    }, 180);
                  }}
                  onKeyDown={(e) => {
                    if (!suggestionsOpen || suggestions.length === 0) {
                      if (e.key === 'Escape') {
                        setSuggestionsOpen(false);
                      }
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedIdx((prev) => (prev + 1) % suggestions.length);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
                    } else if (e.key === 'Enter' && highlightedIdx >= 0 && suggestions[highlightedIdx]) {
                      e.preventDefault();
                      handleSelectSuggestion(suggestions[highlightedIdx]);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setSuggestionsOpen(false);
                      setHighlightedIdx(-1);
                    }
                  }}
                  placeholder="Search destination in India (e.g. Dharmasthala, Ujire, Bengaluru)..."
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={suggestionsOpen}
                  aria-controls="destination-suggestions-listbox"
                  aria-activedescendant={
                    suggestionsOpen && highlightedIdx >= 0 && suggestions[highlightedIdx]
                      ? `dest-option-${highlightedIdx}`
                      : undefined
                  }
                  required
                />

                {(toAddress || destLat || destLng) && (
                  <button
                    type="button"
                    onClick={handleClearDestination}
                    aria-label="Clear destination"
                    title="Clear destination and search again"
                    style={{
                      position: 'absolute',
                      right: 4,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: 36,
                      height: 36,
                      borderRadius: '50%',
                      border: 'none',
                      background: 'var(--hz-neutral-95)',
                      color: 'var(--hz-deep-plum)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <X size={14} />
                  </button>
                )}

                {suggestionsOpen && suggestions.length > 0 && (
                  <div
                    id="destination-suggestions-listbox"
                    role="listbox"
                    aria-label="Destination suggestions"
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      right: 0,
                      zIndex: 'var(--hz-z-dropdown)',
                      background: 'var(--hz-white)',
                      border: '1px solid var(--hz-neutral-90)',
                      borderRadius: 12,
                      boxShadow: 'var(--hz-shadow-elevated)',
                      maxHeight: 260,
                      overflowY: 'auto',
                    }}
                  >
                    {suggestions.map((s, idx) => {
                      const isHighlighted = idx === highlightedIdx;
                      return (
                        <button
                          key={s.id}
                          id={`dest-option-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isHighlighted}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onMouseDown={(ev) => {
                            ev.preventDefault();
                            handleSelectSuggestion(s);
                          }}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '10px 12px',
                            border: 'none',
                            borderBottom:
                              idx < suggestions.length - 1 ? '1px solid var(--hz-neutral-95)' : 'none',
                            background: isHighlighted ? 'var(--hz-primary-95)' : 'transparent',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 8,
                          }}
                        >
                          <MapPin
                            size={15}
                            color="var(--hz-royal-lavender)"
                            style={{ flexShrink: 0, marginTop: 2 }}
                          />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--hz-deep-plum)' }}>
                              {s.primaryText}
                            </div>
                            {s.secondaryText && (
                              <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                                {s.secondaryText}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {toAddress.trim().length === 1 && !selectedPlaceMeta && (
                <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)', marginTop: 2 }}>
                  Type at least 2 characters to search destinations...
                </div>
              )}

              {searchingPlaces && (
                <div style={{ fontSize: 12, color: 'var(--hz-royal-lavender)', marginTop: 2 }}>
                  Searching places via OpenRouteService...
                </div>
              )}

              {!searchingPlaces && noPlacesFound && !placesErr && (
                <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)', marginTop: 2 }}>
                  No matching destinations found in OpenRouteService. Try another spelling or enter coordinates manually.
                </div>
              )}

              {placesErr && (
                <div style={{ fontSize: 12, color: 'var(--hz-warning-text)', marginTop: 2 }} role="alert">
                  {placesErr}
                </div>
              )}

              <div className="hz-grid-2" style={{ gap: 8, marginTop: 4 }}>
                <input
                  type="number"
                  step="any"
                  className="hz-input mono"
                  placeholder="Dest Lat (auto-filled or manual)"
                  aria-label="Destination Latitude"
                  value={destLat}
                  onChange={(e) => {
                    setSelectedPlaceMeta(null);
                    setDestLat(e.target.value);
                  }}
                  required
                />
                <input
                  type="number"
                  step="any"
                  className="hz-input mono"
                  placeholder="Dest Lng (auto-filled or manual)"
                  aria-label="Destination Longitude"
                  value={destLng}
                  onChange={(e) => {
                    setSelectedPlaceMeta(null);
                    setDestLng(e.target.value);
                  }}
                  required
                />
              </div>
            </div>

            {/* Travel Mode & Expected Duration */}
            <div className="hz-grid-2" style={{ gap: 12 }}>
              <div className="hz-field">
                <label htmlFor="travel-mode" className="hz-label">
                  Travel Mode
                </label>
                <select
                  id="travel-mode"
                  className="hz-select"
                  value={travelMode}
                  onChange={(e) => {
                    lastRouteKeyRef.current = '';
                    setTravelMode(e.target.value);
                  }}
                >
                  {TRAVEL_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="hz-field">
                <label htmlFor="expected-duration" className="hz-label">
                  Expected Duration (min)
                </label>
                <input
                  id="expected-duration"
                  type="number"
                  min={1}
                  max={720}
                  className="hz-input tabular-nums"
                  value={expectedDuration}
                  onChange={(e) => setExpectedDuration(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* Route Distance & Estimate (strictly from OpenRouteService Directions API, never fabricated) */}
            <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>Route Distance &amp; Estimate</span>
                <span className="hz-badge hz-badge-neutral" style={{ fontSize: 11 }}>
                  {selectedModeMeta?.label || formatTravelMode(travelMode)}
                </span>
              </div>

              {computingRoute ? (
                <div style={{ fontSize: 12, color: 'var(--hz-royal-lavender)' }}>
                  Calculating real route via OpenRouteService...
                </div>
              ) : routeDistanceMeters != null ? (
                <div className="hz-grid-2" style={{ gap: 8, marginTop: 2 }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--hz-text-secondary)' }}>Distance</div>
                    <div className="tabular-nums" style={{ fontWeight: 600, fontSize: 14 }}>
                      {(routeDistanceMeters / 1000).toFixed(2)} km
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--hz-text-secondary)' }}>Estimated Duration</div>
                    <div className="tabular-nums" style={{ fontWeight: 600, fontSize: 14 }}>
                      {estimatedDurationMinutes ? `${estimatedDurationMinutes} minutes` : 'Unavailable'}
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                  Enter or select both origin &amp; destination to calculate real OpenRouteService distance.
                </div>
              )}

              <div style={{ fontSize: 12, color: routeStatusMsg ? 'var(--hz-warning-text)' : 'var(--hz-text-secondary)' }}>
                {computingRoute
                  ? 'Status: Querying OpenRouteService...'
                  : routeStatusMsg
                    ? `Status: ${routeStatusMsg}`
                    : routeDistanceMeters != null
                      ? `Status: Verified via ${routeProvider || 'OpenRouteService'}${
                          routeProfile ? ` (${routeProfile})` : ''
                        }${routeSummary ? ` · ${routeSummary}` : ''}`
                      : 'Status: Waiting for route coordinates'}
              </div>
            </div>

            {/* Trusted Emergency Contacts Selection */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="hz-label">Trusted Emergency Contacts</span>
                <button
                  type="button"
                  onClick={() => setAddContactOpen(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--hz-royal-lavender)',
                    fontWeight: 600,
                    fontSize: 12,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <UserPlus size={14} />
                  <span>Add Contact</span>
                </button>
              </div>

              {contacts.length === 0 ? (
                <div className="hz-alert hz-alert-warning">
                  <span>No emergency contacts found. Add at least one contact to start a journey.</span>
                </div>
              ) : (
                <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {contacts.map((c) => (
                    <label
                      key={c.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="checkbox"
                          checked={selectedContactIds.includes(c.id)}
                          onChange={() => toggleContact(c.id)}
                        />
                        <span style={{ fontWeight: 500 }}>{c.name}</span>
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                        {c.relationship}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="hz-alert hz-alert-info">
              <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Location sharing happens strictly while this journey is active and stops automatically
                when you end it. Browser tracking requires this tab to remain open with permissions granted.
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/dashboard" className="hz-btn hz-btn-secondary">
                Cancel
              </Link>
              <button type="submit" className="hz-btn hz-btn-primary" disabled={submitting}>
                <Play size={16} />
                <span>{submitting ? 'Starting...' : 'Start Journey'}</span>
              </button>
            </div>
          </form>
        ) : (
          /* ACTIVE JOURNEY INTERFACE */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                paddingBottom: 12,
                borderBottom: '1px solid var(--hz-neutral-90)',
              }}
            >
              <h2 style={{ fontSize: 18 }}>Active Journey</h2>
              <span className="hz-badge hz-badge-success">
                <Navigation size={13} />
                <span>Live Sharing Active</span>
              </span>
            </div>

            <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Route &amp; Destination</div>
              <div style={{ fontWeight: 600 }}>
                {activeJourney.originAddress} → {activeJourney.destinationAddress}
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                <span>Mode: {formatTravelMode(activeJourney.travelMode)}</span>
                <span>Started: {formatTimeOnly(activeJourney.startedAt)}</span>
                <span>Expected Arrival: {formatTimeOnly(activeJourney.expectedArrivalAt)}</span>
                {activeJourney.routeDistanceMeters != null && (
                  <span>Planned Distance: {(activeJourney.routeDistanceMeters / 1000).toFixed(2)} km</span>
                )}
              </div>
            </div>

            {startSmsPrompt && startSmsPrompt.journeyId === activeJourney.id && (
              <div
                className="hz-alert hz-alert-info"
                role="region"
                aria-label="Journey Started Manual SMS"
                style={{ flexDirection: 'column', gap: 8 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>Manual Start-Journey SMS Ready</strong>
                  <button
                    type="button"
                    className="hz-btn hz-btn-secondary"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() => setStartSmsPrompt(null)}
                  >
                    Dismiss
                  </button>
                </div>
                <span style={{ fontSize: 12 }}>
                  Tap Send inside your device SMS app to notify each selected contact. HerZone does not send or verify SMS delivery automatically.
                </span>
                {!startSmsPrompt.hasPublicBase && (
                  <span style={{ fontSize: 12, color: 'var(--hz-warning-text)' }}>
                    Public URL not configured (<code>VITE_PUBLIC_APP_URL</code>): localhost/private tracking links are excluded from SMS messages.
                  </span>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
                  {startSmsPrompt.contacts.map((entry) => {
                    const wasOpened = startSmsPrompt.openedIds.includes(entry.contactId);
                    const isCopied = startSmsPrompt.copiedId === entry.contactId;
                    return (
                      <div
                        key={entry.contactId}
                        className="hz-card-sub"
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{entry.contactName}</div>
                          <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                            {entry.phone || 'No phone saved'}
                            {wasOpened ? ' · SMS app opened (tap Send)' : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {entry.smsUri ? (
                            <a
                              href={entry.smsUri}
                              className="hz-btn hz-btn-tonal"
                              style={{ padding: '5px 10px', fontSize: 12 }}
                              aria-label={`Open SMS for ${entry.contactName}`}
                              onClick={() => {
                                setStartSmsPrompt((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        openedIds: prev.openedIds.includes(entry.contactId)
                                          ? prev.openedIds
                                          : [...prev.openedIds, entry.contactId],
                                      }
                                    : prev
                                );
                              }}
                            >
                              <MessageSquare size={14} />
                              <span>Open SMS</span>
                            </a>
                          ) : (
                            <span style={{ fontSize: 12, color: 'var(--hz-warning-text)' }}>Invalid phone</span>
                          )}
                          <button
                            type="button"
                            className="hz-btn hz-btn-secondary"
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            onClick={async () => {
                              try {
                                await navigator.clipboard?.writeText(entry.message);
                                setStartSmsPrompt((prev) =>
                                  prev ? { ...prev, copiedId: entry.contactId } : prev
                                );
                              } catch {
                                setSuccessMsg(entry.message);
                              }
                            }}
                          >
                            <Copy size={14} />
                            <span>{isCopied ? 'Copied!' : 'Copy SMS'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live GPS Telemetry Panel */}
            <div className="hz-card-sub" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>Live Location Tracking</span>
                <span
                  className={`hz-badge ${
                    geoTrackingStatus === 'watching'
                      ? 'hz-badge-success'
                      : geoTrackingStatus === 'weak_signal'
                        ? 'hz-badge-warning'
                        : 'hz-badge-danger'
                  }`}
                >
                  {TRACKING_STATUS_LABELS[geoTrackingStatus] || 'Active'}
                </span>
              </div>

              <div className="hz-grid-2" style={{ gap: 10, fontSize: 12 }}>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>Current Coordinates</div>
                  <div className="mono" style={{ fontWeight: 600 }}>
                    {mapLive
                      ? `${mapLive.lat.toFixed(6)}, ${mapLive.lng.toFixed(6)}`
                      : 'Acquiring GPS fix...'}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>Last Update Time</div>
                  <div className="tabular-nums" style={{ fontWeight: 600 }}>
                    {lastLocationUpdateAt ? formatTimeOnly(lastLocationUpdateAt) : 'Waiting for reading...'}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>GPS Accuracy</div>
                  <div className="tabular-nums" style={{ fontWeight: 600 }}>
                    {activeAccuracy != null ? `±${Math.round(activeAccuracy)} m` : 'Pending fix'}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>Location Permission</div>
                  <div style={{ fontWeight: 600 }}>{geoPermission}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>Connection Status</div>
                  <div style={{ fontWeight: 600, color: socketConnected ? 'var(--hz-success-30)' : 'var(--hz-warning-text)' }}>
                    {socketConnected ? 'Firestore Live Active' : 'REST Sync Fallback'}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--hz-text-secondary)' }}>Remaining Distance</div>
                  <div className="tabular-nums" style={{ fontWeight: 600 }}>
                    {remainingDistanceKm != null
                      ? `~${remainingDistanceKm.toFixed(2)} km (straight-line)`
                      : 'Unavailable'}
                  </div>
                </div>
              </div>
            </div>

            {/* Automatic Safety Check-in Schedule (No manual trigger button needed) */}
            <div className="hz-card-sub" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Clock size={16} color="var(--hz-royal-lavender)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Automatic Safety Check-ins</div>
                  <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                    Every {activeJourney.checkInIntervalMinutes || 10} min · Prompts automatically
                  </div>
                </div>
              </div>
              <div className="tabular-nums" style={{ fontWeight: 600, fontSize: 12, color: 'var(--hz-primary-30)' }}>
                {pendingCheckIn
                  ? 'Prompt active now'
                  : activeJourney.nextCheckInAt
                    ? `Next: ${formatTimeOnly(activeJourney.nextCheckInAt)}`
                    : `Arrival: ${formatTimeOnly(activeJourney.expectedArrivalAt)}`}
              </div>
            </div>

            {geoError && <div className="hz-alert hz-alert-warning">{geoError}</div>}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="hz-label">Shared With Trusted Contacts</span>
              {activeJourney.journeyContacts?.map((jc) => {
                const shareUrl = `${window.location.origin}/shared/${jc.shareToken}`;
                return (
                  <div
                    key={jc.id}
                    className="hz-card-sub"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{jc.contact?.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                        {jc.contact?.relationship} · {jc.contact?.phone}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {jc.shareToken && (
                        <button
                          type="button"
                          className="hz-btn hz-btn-secondary"
                          style={{ padding: '5px 10px', fontSize: 12 }}
                          onClick={async () => {
                            try {
                              await navigator.clipboard?.writeText(shareUrl);
                              setCopiedToken(jc.shareToken);
                              setTimeout(() => setCopiedToken(''), 2000);
                            } catch {
                              setSuccessMsg(`Share link: ${shareUrl}`);
                            }
                          }}
                        >
                          {copiedToken === jc.shareToken ? 'Copied!' : 'Copy Share Link'}
                        </button>
                      )}
                      {jc.shareToken && (
                        <button
                          type="button"
                          className="hz-btn hz-btn-danger-outline"
                          style={{ padding: '5px 10px', fontSize: 12 }}
                          onClick={async () => {
                            try {
                              await api.post(
                                `/journeys/${activeJourney.id}/shares/${encodeURIComponent(jc.shareToken)}/revoke`
                              );
                              await syncSafetyState({ force: true });
                              setSuccessMsg(`Revoked share link for ${jc.contact?.name || 'contact'}.`);
                            } catch (err) {
                              setError(extractErrorMessage(err));
                            }
                          }}
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', paddingTop: 8 }}>
              <button
                type="button"
                className="hz-btn hz-btn-danger"
                disabled={sosBusy}
                onClick={async () => {
                  setSosBusy(true);
                  setError('');
                  try {
                    await triggerSos({ undoWindowSeconds: 5 });
                  } catch (err) {
                    setError(extractErrorMessage(err));
                  } finally {
                    setSosBusy(false);
                  }
                }}
                style={{ flex: '1 1 160px' }}
              >
                <AlertTriangle size={16} />
                <span>{sosBusy ? 'Triggering...' : 'Emergency SOS'}</span>
              </button>

              <button
                type="button"
                className="hz-btn hz-btn-secondary"
                onClick={() => {
                  setError('');
                  setStopConfirmOpen(true);
                }}
                style={{ flex: '1 1 160px' }}
              >
                <Square size={16} />
                <span>Stop Journey</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Right Column: Interactive Map & Risk Monitoring */}
      <section className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ fontSize: 17 }}>Interactive Route Map</h2>
          {activeJourney && (
            <span
              className={`hz-badge ${
                activeJourney.riskLevel === 'LOW'
                  ? 'hz-badge-success'
                  : activeJourney.riskLevel === 'MEDIUM'
                    ? 'hz-badge-warning'
                    : 'hz-badge-danger'
              }`}
            >
              Adaptive Risk: {activeJourney.riskLevel} ({activeJourney.riskScore})
            </span>
          )}
        </div>

        <MapView
          origin={mapOrigin}
          destination={mapDest}
          liveLocation={mapLive}
          liveAccuracyMeters={activeAccuracy}
          routeCoordinates={routeCoordinates}
          routePolyline={effectivePolyline}
        />

        <div className="hz-card-sub" style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
          <strong>Privacy &amp; Browser Disclosure:</strong> Browser geolocation depends on device permissions,
          network connectivity, and keeping HerZone open. Background lock-screen tracking is not guaranteed by web browsers.
        </div>
      </section>

      {/* Inline Add Emergency Contact Modal */}
      {addContactOpen && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="inline-contact-title">
          <div className="hz-modal">
            <h3 id="inline-contact-title" style={{ fontSize: 18 }}>
              Add Trusted Emergency Contact
            </h3>
            {contactErr && <div className="hz-alert hz-alert-error">{contactErr}</div>}
            <form onSubmit={handleAddContactSubmit} autoComplete="off" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="hz-field">
                <label className="hz-label" htmlFor="inline-name">Trusted Contact Name</label>
                <input
                  id="inline-name"
                  name="trusted_contact_name"
                  autoComplete="off"
                  className="hz-input"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  required
                />
              </div>
              <div className="hz-field">
                <label className="hz-label" htmlFor="inline-rel">Relationship</label>
                <input
                  id="inline-rel"
                  name="trusted_contact_relationship"
                  autoComplete="off"
                  className="hz-input"
                  value={newContactRel}
                  onChange={(e) => setNewContactRel(e.target.value)}
                  placeholder="Sister, Mother, Friend..."
                  required
                />
              </div>
              <div className="hz-field">
                <label className="hz-label" htmlFor="inline-phone">Contact Phone Number</label>
                <input
                  id="inline-phone"
                  name="trusted_contact_phone"
                  type="tel"
                  autoComplete="off"
                  className="hz-input"
                  value={newContactPhone}
                  onChange={(e) => setNewContactPhone(e.target.value)}
                  required
                />
              </div>
              <div className="hz-field">
                <label className="hz-label" htmlFor="inline-email">Contact Email (optional)</label>
                <input
                  id="inline-email"
                  name="trusted_contact_email"
                  type="email"
                  autoComplete="off"
                  className="hz-input"
                  value={newContactEmail}
                  onChange={(e) => setNewContactEmail(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setAddContactOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="hz-btn hz-btn-primary" disabled={contactBusy}>
                  {contactBusy ? 'Saving...' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stop Journey Confirmation & Completion SMS Modal */}
      {(stopConfirmOpen || stopCompletionPrompt) && (
        <div
          className="hz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby={stopCompletionPrompt ? 'stop-sms-title' : 'stop-confirm-title'}
        >
          <div className="hz-modal">
            {!stopCompletionPrompt ? (
              <>
                <h3 id="stop-confirm-title" style={{ fontSize: 18 }}>
                  Stop Active Journey?
                </h3>
                <p style={{ color: 'var(--hz-text-secondary)', fontSize: 14 }}>
                  Ending this journey will immediately stop live location sharing, cancel any pending check-in
                  timers, and notify your selected contacts.
                </p>
                {error && <div className="hz-alert hz-alert-error">{error}</div>}
                <div className="hz-field">
                  <label className="hz-label" htmlFor="stop-status-select">Completion Status</label>
                  <select
                    id="stop-status-select"
                    className="hz-select"
                    value={stopStatus}
                    onChange={(e) => setStopStatus(e.target.value)}
                  >
                    <option value="COMPLETED">Arrived Safely (Completed)</option>
                    <option value="CANCELLED">Ended Early (Cancelled)</option>
                  </select>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="hz-btn hz-btn-secondary"
                    disabled={stopBusy}
                    onClick={() => {
                      setError('');
                      setStopConfirmOpen(false);
                    }}
                  >
                    Keep Sharing
                  </button>
                  <button type="button" className="hz-btn hz-btn-primary" disabled={stopBusy} onClick={handleStopJourney}>
                    <CheckCircle2 size={16} />
                    <span>{stopBusy ? 'Stopping...' : 'Confirm Stop Journey'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 id="stop-sms-title" style={{ fontSize: 18 }}>
                  {stopCompletionPrompt.journey?.status === 'CANCELLED'
                    ? 'Journey Ended — Send Manual SMS'
                    : 'Journey Completed — Send Manual SMS'}
                </h3>
                <p style={{ color: 'var(--hz-text-secondary)', fontSize: 13 }}>
                  Your journey has been saved to history and live sharing has stopped. Open your SMS app to
                  send the prefilled message manually (if your browser blocked automatic opening or multi-recipient
                  SMS, use the individual contact buttons or Copy below).
                </p>

                {stopCompletionPrompt.contacts.length > 1 && stopCompletionPrompt.multiSmsUri && (
                  <a
                    href={stopCompletionPrompt.multiSmsUri}
                    className="hz-btn hz-btn-tonal"
                    style={{ alignSelf: 'flex-start', fontSize: 13 }}
                  >
                    <MessageSquare size={15} />
                    <span>Open SMS for All Selected Contacts</span>
                  </a>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {stopCompletionPrompt.contacts.map((entry) => {
                    const wasOpened = stopCompletionPrompt.openedIds.includes(entry.contactId);
                    return (
                      <div
                        key={entry.contactId}
                        className="hz-card-sub"
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{entry.contactName}</div>
                          <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                            {entry.phone || 'No phone saved'}
                            {wasOpened ? ' · SMS app opened (tap Send)' : ''}
                          </div>
                        </div>
                        {entry.smsUri ? (
                          <a
                            href={entry.smsUri}
                            className="hz-btn hz-btn-tonal"
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            aria-label={`Open completion SMS for ${entry.contactName}`}
                            onClick={() => {
                              setStopCompletionPrompt((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      openedIds: prev.openedIds.includes(entry.contactId)
                                        ? prev.openedIds
                                        : [...prev.openedIds, entry.contactId],
                                    }
                                  : prev
                              );
                            }}
                          >
                            <MessageSquare size={14} />
                            <span>Open SMS</span>
                          </a>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--hz-warning-text)' }}>Invalid phone</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <pre
                  className="mono"
                  style={{
                    margin: 0,
                    padding: 10,
                    borderRadius: 8,
                    background: 'var(--hz-white)',
                    border: '1px solid var(--hz-neutral-90)',
                    fontSize: 11,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {stopCompletionPrompt.message}
                </pre>

                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="hz-btn hz-btn-secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard?.writeText(stopCompletionPrompt.message);
                        setStopCompletionPrompt((prev) => (prev ? { ...prev, copied: true } : prev));
                      } catch {
                        // Ignore clipboard failures in restricted environments
                      }
                    }}
                  >
                    <Copy size={15} />
                    <span>{stopCompletionPrompt.copied ? 'Copied Message!' : 'Copy Completion Message'}</span>
                  </button>
                  <button
                    type="button"
                    className="hz-btn hz-btn-primary"
                    onClick={() => {
                      setStopConfirmOpen(false);
                      setStopCompletionPrompt(null);
                      navigate('/history');
                    }}
                  >
                    <CheckCircle2 size={16} />
                    <span>View Journey History</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
