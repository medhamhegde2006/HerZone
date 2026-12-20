import api, { extractErrorMessage } from '../services/api';

export const TRAVEL_MODES = [
  { value: 'CAR', label: 'Driving', orsProfile: 'driving-car' },
  { value: 'WALKING', label: 'Walking', orsProfile: 'foot-walking' },
  { value: 'CYCLING', label: 'Two Wheeler', orsProfile: 'cycling-regular' },
];

const PLACE_CACHE_TTL_MS = 5 * 60 * 1000;
const placeSearchCache = new Map();

export function __clearPlaceSearchCache() {
  placeSearchCache.clear();
}

export function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null || Number.isNaN(Number(v)))) {
    return null;
  }
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLng = toRad(Number(lng2) - Number(lng1));
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(Number(lat1))) *
      Math.cos(toRad(Number(lat2))) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Decodes a 5-digit precision polyline string into Leaflet [lat, lng] pairs.
 */
export function decodePolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

/**
 * Queries authenticated backend OpenRouteService Pelias autocomplete proxy.
 */
export async function searchDestinationPlaces({ query, origin = null, signal } = {}) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) {
    return { suggestions: [], error: '' };
  }

  const hasOrigin =
    origin &&
    origin.lat != null &&
    origin.lng != null &&
    !Number.isNaN(Number(origin.lat)) &&
    !Number.isNaN(Number(origin.lng));
  const cacheKey = `${trimmed.toLowerCase()}|${
    hasOrigin ? `${Number(origin.lat).toFixed(2)},${Number(origin.lng).toFixed(2)}` : 'none'
  }`;

  const cached = placeSearchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return { suggestions: cached.items, error: '' };
  }

  try {
    const res = await api.get('/maps/autocomplete', {
      params: {
        q: trimmed,
        ...(hasOrigin ? { lat: Number(origin.lat), lng: Number(origin.lng) } : {}),
      },
      signal,
    });
    const items = (res.data?.data || []).map((item) => ({
      id: item.id,
      primaryText: item.name || item.label,
      secondaryText:
        item.label && item.label !== item.name
          ? item.label
          : [item.locality, item.region, item.country].filter(Boolean).join(', '),
      fullText: item.label || item.name,
      lat: Number(item.lat),
      lng: Number(item.lng),
    }));

    if (placeSearchCache.size >= 50) {
      const oldest = placeSearchCache.keys().next().value;
      if (oldest !== undefined) placeSearchCache.delete(oldest);
    }
    placeSearchCache.set(cacheKey, { items, expiresAt: Date.now() + PLACE_CACHE_TTL_MS });
    return { suggestions: items, error: '' };
  } catch (err) {
    if (err?.code === 'ERR_CANCELED' || err?.name === 'AbortError' || err?.name === 'CanceledError') {
      return { suggestions: [], error: '', aborted: true };
    }
    return {
      suggestions: [],
      error: extractErrorMessage(
        err,
        'Destination search via OpenRouteService failed. You can enter destination coordinates manually.'
      ),
    };
  }
}

/**
 * Reverse geocodes a coordinate pair through the authenticated backend OpenRouteService endpoint.
 */
export async function reverseGeocodeLocation({ lat, lng }) {
  try {
    const res = await api.get('/maps/reverse', {
      params: { lat: Number(lat), lng: Number(lng) },
    });
    return res.data?.data || null;
  } catch {
    return null;
  }
}

/**
 * Calculates a real road/path route through the authenticated backend OpenRouteService Directions proxy.
 * Never fabricates straight-line Haversine distance on error.
 */
export async function calculateOrsRoute({ origin, destination, travelMode, signal }) {
  try {
    const res = await api.post(
      '/maps/route',
      {
        originLat: Number(origin.lat),
        originLng: Number(origin.lng),
        destinationLat: Number(destination.lat),
        destinationLng: Number(destination.lng),
        travelMode,
      },
      { signal }
    );
    const data = res.data?.data;
    if (!data || typeof data.distanceMeters !== 'number') {
      throw new Error('OpenRouteService returned an incomplete route response.');
    }
    return data;
  } catch (err) {
    if (err?.code === 'ERR_CANCELED' || err?.name === 'AbortError' || err?.name === 'CanceledError') {
      const abortErr = new Error('Route calculation aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw new Error(extractErrorMessage(err, 'OpenRouteService routing failed.'));
  }
}
