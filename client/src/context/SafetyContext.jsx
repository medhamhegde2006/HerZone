import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getToken, onMessage } from 'firebase/messaging';
import { db, FIREBASE_VAPID_KEY, getFirebaseConfigStatus, getMessagingIfSupported } from '../config/firebase';
import api from '../services/api';
import { useAuth } from './AuthContext';

const SafetyContext = createContext(null);

function distanceMetersBetween(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeTimestamp(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  return val;
}

export function SafetyProvider({ children }) {
  const { user, firebaseUser, isAuthenticated } = useAuth();
  const geoWatchIdRef = useRef(null);
  const lastSentRef = useRef({ at: 0, lat: null, lng: null });
  const inFlightSyncRef = useRef(null);
  const lastSyncAtRef = useRef(0);
  const lastNotifiedCheckInRef = useRef(null);

  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [activeJourney, setActiveJourney] = useState(null);
  const [pendingCheckIn, setPendingCheckIn] = useState(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [activeSosEvent, setActiveSosEvent] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [foregroundPush, setForegroundPush] = useState(null);
  const [pushStatus, setPushStatus] = useState('checking'); // 'checking' | 'unsupported' | 'unconfigured' | 'prompt' | 'granted' | 'denied'
  const [geoPermission, setGeoPermission] = useState('prompt');
  const [geoTrackingStatus, setGeoTrackingStatus] = useState('idle'); // 'idle' | 'watching' | 'weak_signal' | 'denied' | 'unavailable' | 'unsupported'
  const [latestCoords, setLatestCoords] = useState(null);
  const [lastLocationUpdateAt, setLastLocationUpdateAt] = useState(null);
  const [geoError, setGeoError] = useState('');

  const maybeNotifyBrowserCheckIn = useCallback((checkIn) => {
    if (!checkIn || checkIn.status !== 'PENDING') return;
    if (lastNotifiedCheckInRef.current === checkIn.id) return;
    lastNotifiedCheckInRef.current = checkIn.id;

    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      document.visibilityState === 'hidden'
    ) {
      try {
        new Notification('HerZone Safety Check-in Required', {
          body: checkIn.promptMessage || 'Please confirm you are safe before the 2-minute window expires.',
          tag: `herzone-checkin-${checkIn.id}`,
        });
      } catch {
        // Ignore browser notification errors in restricted contexts
      }
    }
  }, []);

  const syncSafetyState = useCallback(
    async ({ force = false } = {}) => {
      if (!isAuthenticated) return null;

      if (inFlightSyncRef.current) {
        return inFlightSyncRef.current;
      }

      const now = Date.now();
      if (!force && now - lastSyncAtRef.current < 1500) {
        return null;
      }

      const run = (async () => {
        try {
          const checkInRes = await api.get('/check-ins/pending');
          const [journeyRes, notifRes, sosRes] = await Promise.all([
            api.get('/journeys/active'),
            api.get('/notifications'),
            api.get('/sos'),
          ]);

          const jData = journeyRes.data.data || null;
          setActiveJourney(jData);
          if (jData?.latestLocation?.recordedAt) {
            setLastLocationUpdateAt((prev) => prev || jData.latestLocation.recordedAt);
          }

          const pending = checkInRes.data.data || null;
          const serverTime = checkInRes.data.meta?.serverTime;
          if (serverTime) {
            setServerOffsetMs(new Date(serverTime).getTime() - Date.now());
          }
          setPendingCheckIn(pending);
          maybeNotifyBrowserCheckIn(pending);

          setUnreadCount(notifRes.data.meta?.summary?.unread || 0);

          const events = sosRes.data.data || [];
          const ongoing = events.find((e) => e.status === 'PENDING_UNDO' || e.status === 'ACTIVE') || null;
          setActiveSosEvent(ongoing);
          setRealtimeConnected(true);
          lastSyncAtRef.current = Date.now();
        } catch {
          // Non-fatal fallback; callers handle page-level error banners
        } finally {
          inFlightSyncRef.current = null;
        }
      })();

      inFlightSyncRef.current = run;
      return run;
    },
    [isAuthenticated, maybeNotifyBrowserCheckIn]
  );

  const syncSafetyStateRef = useRef(syncSafetyState);
  syncSafetyStateRef.current = syncSafetyState;

  // Manage Firestore Real-time Listeners strictly for authenticated user's own uid
  useEffect(() => {
    if (!isAuthenticated || !user) {
      setRealtimeConnected(false);
      setActiveJourney(null);
      setPendingCheckIn(null);
      setActiveSosEvent(null);
      setUnreadCount(0);
      setForegroundPush(null);
      setLatestCoords(null);
      setLastLocationUpdateAt(null);
      setGeoTrackingStatus('idle');
      return undefined;
    }

    syncSafetyState({ force: true });

    const uid = firebaseUser?.uid || user.uid;
    let fallbackPollId = null;
    const ensureFallbackPolling = () => {
      if (fallbackPollId) return;
      fallbackPollId = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          syncSafetyStateRef.current();
        }
      }, 20000);
    };

    if (!db || !uid) {
      ensureFallbackPolling();
      return () => {
        if (fallbackPollId) clearInterval(fallbackPollId);
      };
    }

    const unsubscribers = [];

    try {
      // 1. Active / Emergency journey listener (updates riskScore, riskLevel, latestLocation, nextCheckInAt)
      const journeyQuery = query(
        collection(db, 'journeys'),
        where('userId', '==', uid),
        where('status', 'in', ['ACTIVE', 'EMERGENCY'])
      );
      unsubscribers.push(
        onSnapshot(
          journeyQuery,
          (snap) => {
            setRealtimeConnected(true);
            if (snap.empty) {
              setActiveJourney(null);
              return;
            }
            const first = snap.docs[0];
            const data = first.data();
            const normalizedLoc = data.latestLocation
              ? {
                  ...data.latestLocation,
                  recordedAt: normalizeTimestamp(data.latestLocation.recordedAt),
                }
              : null;
            if (normalizedLoc?.recordedAt) {
              setLastLocationUpdateAt(normalizedLoc.recordedAt);
            }
            setActiveJourney((prev) => ({
              ...(prev && prev.id === first.id ? prev : {}),
              id: first.id,
              ...data,
              startedAt: normalizeTimestamp(data.startedAt),
              expectedArrivalAt: normalizeTimestamp(data.expectedArrivalAt),
              nextCheckInAt: normalizeTimestamp(data.nextCheckInAt),
              latestLocation: normalizedLoc,
              locationUpdates: normalizedLoc ? [normalizedLoc] : [],
            }));
          },
          () => {
            setRealtimeConnected(false);
            ensureFallbackPolling();
          }
        )
      );

      // 2. Pending safety check-in listener
      const checkInQuery = query(
        collection(db, 'safetyCheckIns'),
        where('userId', '==', uid),
        where('status', '==', 'PENDING')
      );
      unsubscribers.push(
        onSnapshot(
          checkInQuery,
          (snap) => {
            if (snap.empty) {
              setPendingCheckIn(null);
              return;
            }
            const first = snap.docs[0];
            const data = first.data();
            const normalized = {
              id: first.id,
              ...data,
              triggeredAt: normalizeTimestamp(data.triggeredAt),
              deadlineAt: normalizeTimestamp(data.deadlineAt),
            };
            setPendingCheckIn(normalized);
            maybeNotifyBrowserCheckIn(normalized);
          },
          () => {
            ensureFallbackPolling();
          }
        )
      );

      // 3. Emergency SOS event listener
      const sosQuery = query(
        collection(db, 'emergencyEvents'),
        where('userId', '==', uid),
        where('status', 'in', ['PENDING_UNDO', 'ACTIVE'])
      );
      unsubscribers.push(
        onSnapshot(
          sosQuery,
          (snap) => {
            if (snap.empty) {
              setActiveSosEvent(null);
              return;
            }
            const first = snap.docs[0];
            const data = first.data();
            setActiveSosEvent({
              id: first.id,
              ...data,
              triggeredAt: normalizeTimestamp(data.triggeredAt),
              undoDeadlineAt: normalizeTimestamp(data.undoDeadlineAt),
            });
          },
          () => {
            ensureFallbackPolling();
          }
        )
      );

      // 4. Unread notifications counter listener
      const notifQuery = query(
        collection(db, 'notifications'),
        where('userId', '==', uid),
        where('isRead', '==', false)
      );
      unsubscribers.push(
        onSnapshot(
          notifQuery,
          (snap) => {
            setUnreadCount(snap.size);
          },
          () => {
            ensureFallbackPolling();
          }
        )
      );
    } catch {
      ensureFallbackPolling();
    }

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncSafetyStateRef.current();
      }
    };
    window.addEventListener('online', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      if (fallbackPollId) clearInterval(fallbackPollId);
      window.removeEventListener('online', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      unsubscribers.forEach((unsub) => {
        try {
          unsub();
        } catch {
          // Ignore unsubscribe errors on teardown
        }
      });
    };
  }, [isAuthenticated, user?.uid, firebaseUser?.uid, syncSafetyState, maybeNotifyBrowserCheckIn]);

  // Automatic Safety Check-in Trigger Timer (triggers server check right at nextCheckInAt / expectedArrivalAt)
  useEffect(() => {
    if (!isAuthenticated || !activeJourney || activeJourney.status !== 'ACTIVE') {
      return undefined;
    }

    const candidateTimes = [activeJourney.nextCheckInAt, activeJourney.expectedArrivalAt]
      .filter(Boolean)
      .map((ts) => new Date(ts).getTime())
      .filter((ms) => !Number.isNaN(ms));

    if (candidateTimes.length === 0) return undefined;

    const earliestMs = Math.min(...candidateTimes);
    const delayMs = Math.max(500, Math.min(earliestMs - Date.now() + 400, 60000));

    const timerId = setTimeout(() => {
      syncSafetyStateRef.current({ force: true });
    }, delayMs);

    return () => clearTimeout(timerId);
  }, [
    isAuthenticated,
    activeJourney?.id,
    activeJourney?.status,
    activeJourney?.nextCheckInAt,
    activeJourney?.expectedArrivalAt,
  ]);

  // Evaluate push notification capability & foreground listener
  useEffect(() => {
    let unsubscribeMsg = null;

    async function checkPush() {
      if (typeof window === 'undefined' || !('Notification' in window)) {
        setPushStatus('unsupported');
        return;
      }
      const cfgStatus = getFirebaseConfigStatus();
      if (!cfgStatus.configured || !cfgStatus.hasVapidKey) {
        setPushStatus('unconfigured');
        return;
      }
      if (Notification.permission === 'denied') {
        setPushStatus('denied');
        return;
      }
      setPushStatus(Notification.permission === 'granted' ? 'granted' : 'prompt');

      const messaging = await getMessagingIfSupported();
      if (!messaging) {
        setPushStatus('unsupported');
        return;
      }

      unsubscribeMsg = onMessage(messaging, (payload) => {
        setForegroundPush({
          title: payload.notification?.title || 'HerZone Safety Alert',
          body: payload.notification?.body || '',
          receivedAt: new Date().toISOString(),
        });
      });
    }

    checkPush();
    return () => {
      if (typeof unsubscribeMsg === 'function') unsubscribeMsg();
    };
  }, []);

  const enablePushNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushStatus('unsupported');
      return { enabled: false, reason: 'Notifications are not supported in this browser.' };
    }
    const cfgStatus = getFirebaseConfigStatus();
    if (!cfgStatus.configured || !cfgStatus.hasVapidKey) {
      setPushStatus('unconfigured');
      return {
        enabled: false,
        reason: 'Configure VITE_FIREBASE_VAPID_KEY and Firebase Web App keys in client/.env to enable push.',
      };
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      setPushStatus(permission === 'denied' ? 'denied' : 'prompt');
      return { enabled: false, reason: 'Browser notification permission was not granted.' };
    }

    const messaging = await getMessagingIfSupported();
    if (!messaging) {
      setPushStatus('unsupported');
      return { enabled: false, reason: 'Firebase Cloud Messaging is not supported on this browser.' };
    }

    let registration;
    if ('serviceWorker' in navigator) {
      const swParams = new URLSearchParams({
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
        authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
        projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
        messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
        appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
      });
      registration = await navigator.serviceWorker.register(
        `/firebase-messaging-sw.js?${swParams.toString()}`
      );
      if (!registration.active) {
        const pendingWorker = registration.installing || registration.waiting;
        if (pendingWorker) {
          await new Promise((resolve) => {
            const onStateChange = () => {
              if (pendingWorker.state === 'activated' || pendingWorker.state === 'redundant') {
                pendingWorker.removeEventListener('statechange', onStateChange);
                resolve();
              }
            };
            pendingWorker.addEventListener('statechange', onStateChange);
            setTimeout(resolve, 6000);
          });
        }
        if (!registration.active) {
          registration = await navigator.serviceWorker.ready;
        }
      }
    }

    const fcmToken = await getToken(messaging, {
      vapidKey: FIREBASE_VAPID_KEY,
      serviceWorkerRegistration: registration,
    });

    if (!fcmToken) {
      return { enabled: false, reason: 'Unable to retrieve FCM registration token.' };
    }

    await api.post('/users/fcm-token', { token: fcmToken });
    setPushStatus('granted');
    return { enabled: true };
  }, []);

  const applyLocationPayload = useCallback((journeyId, payload) => {
    if (!payload) return;
    const loc = payload.locationUpdate || null;
    if (loc?.recordedAt) {
      setLastLocationUpdateAt(loc.recordedAt);
    }
    setActiveJourney((prev) =>
      prev && prev.id === journeyId
        ? {
            ...prev,
            latestLocation: loc || prev.latestLocation,
            locationUpdates: loc ? [loc] : prev.locationUpdates,
            riskScore: payload.safetyAssessment?.riskScore ?? prev.riskScore,
            riskLevel: payload.safetyAssessment?.riskLevel ?? prev.riskLevel,
          }
        : prev
    );
    if (payload.safetyAssessment?.events?.length > 0) {
      syncSafetyStateRef.current({ force: true });
    }
  }, []);

  const applyLocationPayloadRef = useRef(applyLocationPayload);
  applyLocationPayloadRef.current = applyLocationPayload;

  // Privacy requirement: ONLY watch browser geolocation while a journey is ACTIVE/EMERGENCY with sharing enabled
  useEffect(() => {
    const isTrackable =
      isAuthenticated &&
      activeJourney &&
      (activeJourney.status === 'ACTIVE' || activeJourney.status === 'EMERGENCY') &&
      activeJourney.isLocationSharingActive;

    if (!isTrackable) {
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
      lastSentRef.current = { at: 0, lat: null, lng: null };
      setGeoTrackingStatus('idle');
      setGeoError('');
      return undefined;
    }

    if (!navigator.geolocation) {
      setGeoPermission('unsupported');
      setGeoTrackingStatus('unsupported');
      setGeoError('Browser geolocation is not supported on this device.');
      return undefined;
    }

    if (geoWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }

    const journeyId = activeJourney.id;
    setGeoTrackingStatus('watching');

    const sendUpdate = async (pos) => {
      const now = Date.now();
      const coords = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? null,
        speed: pos.coords.speed ?? null,
        heading: pos.coords.heading ?? null,
      };
      setLatestCoords(coords);
      setGeoPermission('granted');

      if (coords.accuracy && coords.accuracy > 250) {
        setGeoTrackingStatus('weak_signal');
        setGeoError(
          `Weak GPS accuracy (~${Math.round(coords.accuracy)}m). Deviation alerts are suppressed until signal improves.`
        );
      } else {
        setGeoTrackingStatus('watching');
        setGeoError('');
      }

      const prev = lastSentRef.current;
      const elapsed = now - prev.at;
      const movedMeters =
        prev.lat != null && prev.lng != null
          ? distanceMetersBetween(prev.lat, prev.lng, coords.latitude, coords.longitude)
          : Infinity;

      // Throttle writes: send on first fix, >=15m movement (>=10s apart), or 45s stationary heartbeat
      const shouldSend =
        prev.at === 0 ||
        (elapsed >= 10000 && movedMeters >= 15) ||
        elapsed >= 45000;

      if (!shouldSend) return;
      lastSentRef.current = { at: now, lat: coords.latitude, lng: coords.longitude };

      try {
        const res = await api.post('/locations', {
          journeyId,
          ...coords,
        });
        setLastLocationUpdateAt(new Date(now).toISOString());
        applyLocationPayloadRef.current(journeyId, res.data?.data);
      } catch {
        // Allow retry cleanly on next geolocation reading
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      sendUpdate,
      (err) => {
        if (err.code === 1) {
          setGeoPermission('denied');
          setGeoTrackingStatus('denied');
          setGeoError('Location permission denied. Live GPS updates paused.');
        } else if (err.code === 2) {
          setGeoTrackingStatus('unavailable');
          setGeoError('GPS signal temporarily unavailable. Waiting for device location...');
        } else {
          setGeoTrackingStatus('unavailable');
          setGeoError(err.message || 'Unable to acquire live location.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 15000,
      }
    );

    geoWatchIdRef.current = watchId;

    return () => {
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
    };
  }, [
    isAuthenticated,
    activeJourney?.id,
    activeJourney?.status,
    activeJourney?.isLocationSharingActive,
  ]);

  const sendLocationManually = useCallback(
    async ({ latitude, longitude, accuracy = 15 }) => {
      if (!activeJourney) return null;
      const res = await api.post('/locations', {
        journeyId: activeJourney.id,
        latitude,
        longitude,
        accuracy,
      });
      setLatestCoords({ latitude, longitude, accuracy });
      setLastLocationUpdateAt(new Date().toISOString());
      const payload = res.data?.data;
      applyLocationPayload(activeJourney.id, payload);
      return payload;
    },
    [activeJourney, applyLocationPayload]
  );

  const triggerSos = useCallback(
    async ({ undoWindowSeconds = 5 } = {}) => {
      let lat = latestCoords?.latitude ?? null;
      let lng = latestCoords?.longitude ?? null;

      if ((lat == null || lng == null) && navigator.geolocation) {
        try {
          const pos = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 4000,
            });
          });
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
          setLatestCoords({ latitude: lat, longitude: lng, accuracy: pos.coords.accuracy });
        } catch {
          // Proceed even if GPS unavailable so SOS is never blocked!
        }
      }

      const res = await api.post('/sos/trigger', {
        journeyId: activeJourney?.id || null,
        latitude: lat,
        longitude: lng,
        undoWindowSeconds,
      });
      setActiveSosEvent(res.data.data);
      return res.data.data;
    },
    [activeJourney, latestCoords]
  );

  const cancelSos = useCallback(async (eventId) => {
    const res = await api.post(`/sos/${eventId}/cancel`);
    setActiveSosEvent(null);
    return res.data.data;
  }, []);

  const dispatchSosNow = useCallback(async (eventId) => {
    const res = await api.post(`/sos/${eventId}/dispatch`);
    setActiveSosEvent(res.data.data);
    return res.data.data;
  }, []);

  const resolveSos = useCallback(async (eventId) => {
    const res = await api.post(`/sos/${eventId}/resolve`);
    setActiveSosEvent(null);
    await syncSafetyStateRef.current({ force: true });
    return res.data.data;
  }, []);

  const respondCheckIn = useCallback(async (checkInId, response) => {
    const res = await api.post(`/check-ins/${checkInId}/respond`, { response });
    setPendingCheckIn(null);
    const data = res.data.data;
    if (data?.emergencyEvent) {
      setActiveSosEvent(data.emergencyEvent);
    }
    if (data?.checkIn?.nextCheckInAt !== undefined) {
      setActiveJourney((prev) =>
        prev ? { ...prev, nextCheckInAt: data.checkIn.nextCheckInAt } : prev
      );
    }
    await syncSafetyStateRef.current({ force: true });
    return data;
  }, []);

  return (
    <SafetyContext.Provider
      value={{
        realtimeConnected,
        socketConnected: realtimeConnected,
        activeJourney,
        setActiveJourney,
        pendingCheckIn,
        setPendingCheckIn,
        serverOffsetMs,
        activeSosEvent,
        setActiveSosEvent,
        unreadCount,
        setUnreadCount,
        foregroundPush,
        setForegroundPush,
        pushStatus,
        enablePushNotifications,
        geoPermission,
        geoTrackingStatus,
        latestCoords,
        lastLocationUpdateAt,
        geoError,
        syncSafetyState,
        sendLocationManually,
        triggerSos,
        cancelSos,
        dispatchSosNow,
        resolveSos,
        respondCheckIn,
      }}
    >
      {children}
    </SafetyContext.Provider>
  );
}

export function useSafety() {
  const ctx = useContext(SafetyContext);
  if (!ctx) throw new Error('useSafety must be used inside SafetyProvider');
  return ctx;
}
