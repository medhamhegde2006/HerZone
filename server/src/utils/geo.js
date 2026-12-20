const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Calculate great-circle Haversine distance in meters between two lat/lng points.
 */
function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Decode a standard 5-digit precision encoded polyline string into [{ lat, lng }, ...].
 */
function decodePolyline(encoded) {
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
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function encodeSignedNumber(num) {
  let sgn = num < 0 ? ~(num << 1) : num << 1;
  let encoded = '';
  while (sgn >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>= 5;
  }
  encoded += String.fromCharCode(sgn + 63);
  return encoded;
}

/**
 * Encode [{ lat, lng }, ...] into a compact 5-digit precision polyline string.
 */
function encodePolyline(points) {
  if (!Array.isArray(points) || points.length === 0) return '';
  let lastLat = 0;
  let lastLng = 0;
  let out = '';
  for (const pt of points) {
    if (!pt || Number.isNaN(Number(pt.lat)) || Number.isNaN(Number(pt.lng))) continue;
    const lat = Math.round(Number(pt.lat) * 1e5);
    const lng = Math.round(Number(pt.lng) * 1e5);
    out += encodeSignedNumber(lat - lastLat);
    out += encodeSignedNumber(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

/**
 * Approximate perpendicular distance in meters from point P to line segment A-B
 * using equirectangular local projection (accurate for city/regional distances).
 */
function pointToSegmentDistanceMeters(pLat, pLng, aLat, aLng, bLat, bLng) {
  const refLatRad = toRadians((aLat + bLat) / 2);
  const mPerDegLat = 111132.92;
  const mPerDegLng = 111412.84 * Math.cos(refLatRad);

  const px = (pLng - aLng) * mPerDegLng;
  const py = (pLat - aLat) * mPerDegLat;
  const bx = (bLng - aLng) * mPerDegLng;
  const by = (bLat - aLat) * mPerDegLat;

  const segLenSq = bx * bx + by * by;
  if (segLenSq === 0) {
    return Math.hypot(px, py);
  }
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq));
  const projX = t * bx;
  const projY = t * by;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Minimum distance in meters from a coordinate to a planned route polyline
 * (or straight origin->destination segment if polyline points are unavailable).
 */
function distanceToPlannedRouteMeters(lat, lng, routePoints, fallbackOrigin, fallbackDest) {
  const points = Array.isArray(routePoints) && routePoints.length >= 2
    ? routePoints
    : fallbackOrigin && fallbackDest
      ? [fallbackOrigin, fallbackDest]
      : [];

  if (points.length === 0) return null;
  if (points.length === 1) {
    return haversineDistanceMeters(lat, lng, points[0].lat, points[0].lng);
  }

  let minMeters = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const d = pointToSegmentDistanceMeters(
      lat,
      lng,
      points[i].lat,
      points[i].lng,
      points[i + 1].lat,
      points[i + 1].lng
    );
    if (d < minMeters) minMeters = d;
  }
  return Number.isFinite(minMeters) ? minMeters : null;
}

module.exports = {
  haversineDistanceMeters,
  decodePolyline,
  encodePolyline,
  pointToSegmentDistanceMeters,
  distanceToPlannedRouteMeters,
};
