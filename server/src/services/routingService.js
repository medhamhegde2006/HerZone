const { getConfig } = require('../config/env');
const { encodePolyline } = require('../utils/geo');
const { AppError, BadRequestError, ServiceUnavailableError } = require('../utils/errors');

const ORS_PELIAS_BASE = 'https://api.heigit.org/pelias/v1';
const ORS_DIRECTIONS_BASE = 'https://api.heigit.org/openrouteservice/v2/directions';
const ORS_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const TRAVEL_MODE_TO_ORS_PROFILE = Object.freeze({
  CAR: 'driving-car',
  WALKING: 'foot-walking',
  CYCLING: 'cycling-regular',
});

const autocompleteCache = new Map();
const reverseCache = new Map();
const routeCache = new Map();

function readCache(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(cache, key, value, ttlMs = CACHE_TTL_MS) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function __clearCachesForTests() {
  autocompleteCache.clear();
  reverseCache.clear();
  routeCache.clear();
}

function requireOrsApiKey() {
  const { orsApiKey } = getConfig();
  if (!orsApiKey) {
    throw new ServiceUnavailableError(
      'OpenRouteService API key (ORS_API_KEY) is not configured on the server.'
    );
  }
  return orsApiKey;
}

async function fetchOrsJson(url, options = {}) {
  const apiKey = requireOrsApiKey();
  let res;
  try {
    res = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(ORS_TIMEOUT_MS),
      headers: {
        Authorization: apiKey,
        Accept: 'application/json, application/geo+json',
        'User-Agent': 'HerZone-Safety-App/1.0',
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new AppError(
        'OpenRouteService request timed out. Please check your connection and try again.',
        504,
        'ORS_TIMEOUT'
      );
    }
    throw new ServiceUnavailableError(
      'Unable to reach OpenRouteService API. Please try again shortly.'
    );
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const upstreamMsg =
      body?.error?.message || body?.geocoding?.errors?.[0] || `HTTP ${res.status}`;
    const safeMsg = String(upstreamMsg).replaceAll(apiKey, '<REDACTED>');

    if (res.status === 401 || res.status === 403) {
      throw new ServiceUnavailableError(
        'OpenRouteService API authentication failed. Verify ORS_API_KEY in server/.env.'
      );
    }
    if (res.status === 429) {
      throw new AppError(
        'OpenRouteService rate or daily quota limit reached. Please wait a moment and try again.',
        429,
        'ORS_QUOTA_EXCEEDED'
      );
    }
    if (res.status === 400 || res.status === 404 || res.status === 422) {
      throw new BadRequestError(`OpenRouteService rejected request: ${safeMsg}`);
    }
    throw new ServiceUnavailableError(
      `OpenRouteService temporarily unavailable (${res.status}): ${safeMsg}`
    );
  }

  return body;
}

/**
 * Queries OpenRouteService Pelias autocomplete endpoint (boundary restricted to India).
 */
async function autocompleteDestinations({
  query,
  focusLat = null,
  focusLng = null,
  country = 'IN',
  size = 6,
}) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) {
    return [];
  }

  const focusKey =
    focusLat != null && focusLng != null
      ? `${Number(focusLat).toFixed(2)},${Number(focusLng).toFixed(2)}`
      : 'none';
  const cacheKey = `${country}|${focusKey}|${trimmed.toLowerCase()}`;
  const cached = readCache(autocompleteCache, cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    text: trimmed,
    'boundary.country': country,
    size: String(size),
  });
  if (
    focusLat != null &&
    focusLng != null &&
    !Number.isNaN(Number(focusLat)) &&
    !Number.isNaN(Number(focusLng))
  ) {
    params.set('focus.point.lat', String(Number(focusLat)));
    params.set('focus.point.lon', String(Number(focusLng)));
  }

  const data = await fetchOrsJson(`${ORS_PELIAS_BASE}/autocomplete?${params.toString()}`);
  const features = Array.isArray(data?.features) ? data.features : [];

  const results = features
    .filter((f) => Array.isArray(f?.geometry?.coordinates) && f.geometry.coordinates.length >= 2)
    .map((f) => {
      const [lng, lat] = f.geometry.coordinates;
      const props = f.properties || {};
      const name = props.name || props.label || trimmed;
      const label = props.label || name;
      return {
        id: props.id || props.gid || `${lat},${lng}`,
        name,
        label,
        locality: props.locality || props.county || '',
        region: props.region || props.macrocounty || '',
        country: props.country || 'India',
        lat: Number(lat),
        lng: Number(lng),
      };
    });

  writeCache(autocompleteCache, cacheKey, results);
  return results;
}

/**
 * Reverse geocodes GPS coordinates via OpenRouteService Pelias reverse endpoint.
 */
async function reverseGeocode({ lat, lng }) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  const cacheKey = `${numLat.toFixed(4)},${numLng.toFixed(4)}`;
  const cached = readCache(reverseCache, cacheKey);
  if (cached !== null) return cached;

  const params = new URLSearchParams({
    'point.lat': String(numLat),
    'point.lon': String(numLng),
    size: '1',
  });

  const data = await fetchOrsJson(`${ORS_PELIAS_BASE}/reverse?${params.toString()}`);
  const first = data?.features?.[0];
  if (!first) {
    return null;
  }

  const props = first.properties || {};
  const result = {
    name: props.name || props.label || 'Current Location',
    label: props.label || props.name || `Current Location (${numLat.toFixed(4)}, ${numLng.toFixed(4)})`,
    region: props.region || '',
    country: props.country || '',
    lat: numLat,
    lng: numLng,
  };

  writeCache(reverseCache, cacheKey, result, 10 * 60 * 1000);
  return result;
}

/**
 * Calculates a real road/path route using OpenRouteService Directions v2 GeoJSON endpoint.
 * Never fabricates straight-line Haversine distance when routing fails.
 */
async function calculateRoute({
  originLat,
  originLng,
  destinationLat,
  destinationLng,
  travelMode = 'CAR',
}) {
  const profile = TRAVEL_MODE_TO_ORS_PROFILE[travelMode];
  if (!profile) {
    throw new BadRequestError(
      `Unsupported travel mode "${travelMode}". Supported OpenRouteService modes are Driving (CAR), Walking (WALKING), and Cycling (CYCLING).`
    );
  }

  const oLat = Number(originLat);
  const oLng = Number(originLng);
  const dLat = Number(destinationLat);
  const dLng = Number(destinationLng);

  const cacheKey = `${profile}|${oLat.toFixed(4)},${oLng.toFixed(4)}->${dLat.toFixed(4)},${dLng.toFixed(4)}`;
  const cached = readCache(routeCache, cacheKey);
  if (cached) return cached;

  const data = await fetchOrsJson(`${ORS_DIRECTIONS_BASE}/${profile}/geojson`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      coordinates: [
        [oLng, oLat],
        [dLng, dLat],
      ],
    }),
  });

  const feature = data?.features?.[0];
  const summary = feature?.properties?.summary;
  const rawCoords = feature?.geometry?.coordinates;

  if (
    !feature ||
    !summary ||
    typeof summary.distance !== 'number' ||
    !Array.isArray(rawCoords) ||
    rawCoords.length < 2
  ) {
    throw new BadRequestError(
      `OpenRouteService found no ${profile} route between these coordinates.`
    );
  }

  // ORS returns GeoJSON [lng, lat]; Leaflet and geo utilities expect [lat, lng] / { lat, lng }
  const coordinates = rawCoords.map(([lng, lat]) => [Number(lat), Number(lng)]);
  const encodedPolyline = encodePolyline(coordinates.map(([lat, lng]) => ({ lat, lng })));

  const streetNames = (feature.properties?.segments?.[0]?.steps || [])
    .map((s) => s?.name)
    .filter((n) => n && n !== '-');
  const uniqueStreets = [...new Set(streetNames)].slice(0, 2);

  const result = {
    distanceMeters: Math.round(summary.distance),
    durationSeconds: Math.round(summary.duration || 0),
    durationMinutes:
      summary.duration > 0 ? Math.max(1, Math.round(summary.duration / 60)) : null,
    coordinates,
    encodedPolyline,
    summary: uniqueStreets.join(' → '),
    profile,
    provider: 'OpenRouteService',
  };

  writeCache(routeCache, cacheKey, result);
  return result;
}

module.exports = {
  TRAVEL_MODE_TO_ORS_PROFILE,
  autocompleteDestinations,
  reverseGeocode,
  calculateRoute,
  __clearCachesForTests,
};
