import axios from 'axios';
import { auth } from '../config/firebase';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

export function clearTokens() {
  // Legacy cleanup helper retained during transition; Firebase Auth manages session storage
  localStorage.removeItem('herzone_access_token');
  localStorage.removeItem('herzone_refresh_token');
  sessionStorage.removeItem('herzone_access_token');
  sessionStorage.removeItem('herzone_refresh_token');
}

export async function getCurrentIdToken(forceRefresh = false) {
  if (!auth?.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export function getAccessToken() {
  return auth?.currentUser?.accessToken || null;
}

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 35000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const inFlightGetRequests = new Map();
const rawGet = api.get.bind(api);

api.get = function deduplicatedGet(url, config = undefined) {
  const key = `${url}::${JSON.stringify(config?.params || {})}`;
  if (inFlightGetRequests.has(key)) {
    return inFlightGetRequests.get(key);
  }
  const reqPromise = rawGet(url, config).finally(() => {
    inFlightGetRequests.delete(key);
  });
  inFlightGetRequests.set(key, reqPromise);
  return reqPromise;
};

api.interceptors.request.use(async (config) => {
  if (config._retry && config.headers?.Authorization) {
    return config;
  }
  const idToken = await getCurrentIdToken(false);
  if (idToken) {
    config.headers.Authorization = `Bearer ${idToken}`;
  }
  return config;
});

function computeRetryDelayMs(error, attempt) {
  const headerVal = error?.response?.headers?.['retry-after'];
  const bodyRetry = error?.response?.data?.retryAfterSeconds;
  let parsedMs = 0;
  if (headerVal) {
    const asNum = Number(headerVal);
    if (!Number.isNaN(asNum)) {
      parsedMs = asNum * 1000;
    }
  } else if (typeof bodyRetry === 'number') {
    parsedMs = bodyRetry * 1000;
  }
  const backoff = Math.min(4000, 600 * 2 ** attempt + Math.floor(Math.random() * 250));
  return parsedMs > 0 ? Math.min(5000, Math.max(backoff, parsedMs)) : backoff;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (
      error.response?.status === 401 &&
      !originalRequest?._retry &&
      auth?.currentUser
    ) {
      originalRequest._retry = true;
      try {
        const freshToken = await getCurrentIdToken(true);
        if (freshToken) {
          originalRequest.headers.Authorization = `Bearer ${freshToken}`;
          return api(originalRequest);
        }
      } catch {
        // Let caller handle auth failure
      }
    }

    const isIdempotentGet = (originalRequest?.method || 'get').toLowerCase() === 'get';
    const retry429Count = originalRequest?._retry429Count || 0;
    if (
      error.response?.status === 429 &&
      originalRequest &&
      isIdempotentGet &&
      retry429Count < 2 &&
      import.meta.env?.MODE !== 'test'
    ) {
      originalRequest._retry429Count = retry429Count + 1;
      const delayMs = computeRetryDelayMs(error, retry429Count);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return api(originalRequest);
    }

    const transientStatus = error.response?.status;
    const isTransientWakeError =
      !error.response ||
      transientStatus === 502 ||
      transientStatus === 503 ||
      transientStatus === 504;
    const retryTransientCount = originalRequest?._retryTransientCount || 0;
    const allowTransientRetry =
      originalRequest &&
      isIdempotentGet &&
      isTransientWakeError &&
      retryTransientCount < 2 &&
      (import.meta.env?.MODE !== 'test' || originalRequest._enableTransientRetryInTest === true);

    if (allowTransientRetry) {
      originalRequest._retryTransientCount = retryTransientCount + 1;
      const delayMs =
        originalRequest._retryDelayMsForTest ??
        Math.min(4000, 1500 * (retryTransientCount + 1));
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      return api(originalRequest);
    }

    return Promise.reject(error);
  }
);

const FIREBASE_AUTH_ERRORS = {
  'auth/email-already-in-use': 'An account with this email address already exists.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'Password must be at least 6 characters (8+ recommended).',
  'auth/invalid-credential': 'Invalid email address or password.',
  'auth/wrong-password': 'Invalid email address or password.',
  'auth/user-not-found': 'No account found for this email address.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/requires-recent-login': 'Please log out and sign in again before changing your password.',
  'auth/network-request-failed': 'Network error connecting to Firebase Authentication.',
};

export function extractErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (err?.code && FIREBASE_AUTH_ERRORS[err.code]) {
    return FIREBASE_AUTH_ERRORS[err.code];
  }
  const data = err?.response?.data;
  if (data?.errors && Array.isArray(data.errors) && data.errors.length > 0) {
    return data.errors.map((e) => e.message).join(' ');
  }
  if (data?.message) {
    return data.message;
  }
  if (!err?.response && err?.message === 'Network Error') {
    return 'Unable to reach the HerZone server (it may be waking up from free-tier sleep). Please wait a moment and try again.';
  }
  return err?.message || fallback;
}

export default api;
