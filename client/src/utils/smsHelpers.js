import { formatDateTime, formatTravelMode } from './format';

/**
 * Utilities for formatting recipient phone numbers, emergency & journey SMS alert text,
 * public shared-tracking URLs, and `sms:` URIs for manual device SMS application redirection.
 */

const INDIAN_10_DIGIT_RE = /^[6-9]\d{9}$/;
const INDIAN_12_DIGIT_RE = /^91[6-9]\d{9}$/;
const PRIVATE_IPV4_RE = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

/**
 * Checks whether a candidate URL uses a publicly reachable HTTP(S) origin
 * (rejecting localhost, loopback, link-local, and RFC1918 private addresses).
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isPublicWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      PRIVATE_IPV4_RE.test(host)
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the public application origin from `VITE_PUBLIC_APP_URL` or current window origin,
 * returning an empty string if only localhost/private addresses are available.
 *
 * @param {string} [explicitPublicUrl]
 * @returns {string}
 */
export function resolvePublicAppUrl(explicitPublicUrl) {
  const envPublicUrl =
    typeof explicitPublicUrl === 'string'
      ? explicitPublicUrl
      : import.meta.env?.VITE_PUBLIC_APP_URL || '';

  const candidates = [
    envPublicUrl,
    typeof window !== 'undefined' ? window.location?.origin || '' : '',
  ];

  for (const candidate of candidates) {
    if (isPublicWebUrl(candidate)) {
      return new URL(candidate.trim()).origin;
    }
  }

  return '';
}

/**
 * Builds the external shared-journey URL from an existing `shareToken`,
 * ensuring localhost/private origins are never embedded in external SMS messages.
 *
 * @param {string} shareToken
 * @param {object} [options]
 * @param {string} [options.publicAppUrl]
 * @returns {string}
 */
export function buildSharedJourneyUrl(shareToken, { publicAppUrl } = {}) {
  if (typeof shareToken !== 'string' || !shareToken.trim()) {
    return '';
  }

  const origin = resolvePublicAppUrl(publicAppUrl);
  if (!origin) {
    return '';
  }

  return `${origin}/shared/${encodeURIComponent(shareToken.trim())}`;
}

function computeExpectedArrivalTimestamp(journey) {
  if (journey?.expectedArrivalAt) {
    const parsed = new Date(journey.expectedArrivalAt);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  if (journey?.startedAt && journey?.expectedDurationMinutes != null) {
    const startMs = new Date(journey.startedAt).getTime();
    const durationMin = Number(journey.expectedDurationMinutes);
    if (!Number.isNaN(startMs) && Number.isFinite(durationMin) && durationMin > 0) {
      return new Date(startMs + durationMin * 60000).toISOString();
    }
  }

  return null;
}

/**
 * Builds the prefilled manual SMS message when a journey is successfully started.
 *
 * @param {object} params
 * @param {object} [params.journey]
 * @param {string} [params.trackingUrl]
 * @returns {string}
 */
export function buildJourneyStartedSmsMessage({ journey = {}, trackingUrl = '' } = {}) {
  const source = journey?.originAddress?.trim() || 'Origin unavailable';
  const destination = journey?.destinationAddress?.trim() || 'Destination unavailable';
  const travelMode = formatTravelMode(journey?.travelMode || '') || 'Not specified';
  const startTime = formatDateTime(journey?.startedAt);
  const expectedArrivalTime = formatDateTime(computeExpectedArrivalTimestamp(journey));

  const validPublicTrackingUrl = isPublicWebUrl(trackingUrl) ? trackingUrl.trim() : '';
  const trackingSection = validPublicTrackingUrl
    ? `Track my live journey:\n${validPublicTrackingUrl}`
    : 'Track my live journey:\nLive tracking URL unavailable (configure VITE_PUBLIC_APP_URL with a public domain).';

  return [
    'HERZONE – JOURNEY STARTED',
    '',
    'I have started my journey.',
    '',
    `From: ${source}`,
    `To: ${destination}`,
    `Travel Mode: ${travelMode}`,
    `Started At: ${startTime}`,
    `Expected Arrival: ${expectedArrivalTime}`,
    '',
    trackingSection,
    '',
    'Please keep an eye on my journey.',
  ].join('\n');
}

/**
 * Builds the prefilled manual SMS message when a journey is successfully stopped/completed.
 *
 * @param {object} params
 * @param {object} [params.journey]
 * @param {string} [params.completionStatus]
 * @returns {string}
 */
export function buildJourneyCompletedSmsMessage({ journey = {}, completionStatus } = {}) {
  const status = completionStatus || journey?.status || 'COMPLETED';
  const source = journey?.originAddress?.trim() || 'Origin unavailable';
  const destination = journey?.destinationAddress?.trim() || 'Destination unavailable';
  const startTime = formatDateTime(journey?.startedAt);
  const completionTime = formatDateTime(journey?.endedAt || new Date().toISOString());

  if (status === 'CANCELLED') {
    return [
      'HERZONE – JOURNEY ENDED',
      '',
      'I have ended my active journey early.',
      '',
      `From: ${source}`,
      `Destination: ${destination}`,
      `Started At: ${startTime}`,
      `Ended At: ${completionTime}`,
      '',
      'Live location sharing for this journey has stopped.',
      '',
      'Thank you for looking out for me.',
    ].join('\n');
  }

  return [
    'HERZONE – JOURNEY COMPLETED',
    '',
    'I have safely reached my destination.',
    '',
    `From: ${source}`,
    `Destination: ${destination}`,
    `Started At: ${startTime}`,
    `Reached At: ${completionTime}`,
    '',
    'My journey has been completed safely.',
    '',
    'Thank you for looking out for me.',
  ].join('\n');
}

/**
 * Builds a multi-recipient `sms:` URI when native comma-separated recipients are supported.
 *
 * @param {object} params
 * @param {string[]} [params.phones]
 * @param {string} [params.message]
 * @returns {string}
 */
export function buildMultiRecipientSmsUri({ phones = [], message = '' } = {}) {
  if (!Array.isArray(phones) || phones.length === 0) {
    return '';
  }

  const uniqueFormatted = [...new Set(phones.map(formatSmsRecipientPhone).filter(Boolean))];
  if (uniqueFormatted.length === 0) {
    return '';
  }

  const body = encodeURIComponent(typeof message === 'string' ? message : '');
  return `sms:${uniqueFormatted.join(',')}?body=${body}`;
}

/**
 * Attempts to open the device's default SMS application for a single `sms:` URI
 * without navigating away from or unloading the current SPA route.
 *
 * @param {string} smsUri
 * @returns {{ attempted: boolean, uri?: string, reason?: string }}
 */
export function openSmsUri(smsUri) {
  if (typeof smsUri !== 'string' || !smsUri.startsWith('sms:')) {
    return { attempted: false, reason: 'No valid recipient phone number available for SMS.' };
  }

  if (typeof document === 'undefined') {
    return { attempted: false, reason: 'Document environment unavailable.' };
  }

  let anchor = null;
  try {
    anchor = document.createElement('a');
    anchor.href = smsUri;
    anchor.setAttribute('data-herzone-sms-redirect', 'true');
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    return { attempted: true, uri: smsUri };
  } catch {
    return { attempted: false, reason: 'Browser prevented automatic SMS app opening.' };
  } finally {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
  }
}

/**
 * Normalizes a phone number for `sms:` URI usage while preserving international prefixes
 * and normalizing standard 10-digit/12-digit Indian mobile numbers to `+91...`.
 *
 * @param {string} rawPhone
 * @returns {string}
 */
export function formatSmsRecipientPhone(rawPhone) {
  if (typeof rawPhone !== 'string') {
    return '';
  }

  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return '';
  }

  const hasLeadingPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');

  if (digits.length < 7 || digits.length > 15) {
    return '';
  }

  if (INDIAN_10_DIGIT_RE.test(digits)) {
    return `+91${digits}`;
  }

  if (INDIAN_12_DIGIT_RE.test(digits)) {
    return `+${digits}`;
  }

  return hasLeadingPlus ? `+${digits}` : digits;
}

/**
 * Builds the prefilled emergency SMS message with latest coordinates and an OpenStreetMap link,
 * or explicitly states when GPS coordinates are unavailable.
 *
 * @param {object} params
 * @param {number|string|null|undefined} [params.latitude]
 * @param {number|string|null|undefined} [params.longitude]
 * @param {string} [params.triggerType]
 * @returns {string}
 */
export function buildEmergencySmsMessage({ latitude, longitude, triggerType } = {}) {
  const hasLat = latitude !== null && latitude !== undefined && latitude !== '' && Number.isFinite(Number(latitude));
  const hasLng = longitude !== null && longitude !== undefined && longitude !== '' && Number.isFinite(Number(longitude));

  const description =
    triggerType === 'MISSED_CHECKIN'
      ? 'I missed a safety check-in. My safety journey may be at risk.'
      : 'I need help. My safety journey may be at risk.';

  const locationBlock =
    hasLat && hasLng
      ? `My current location (${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}):\nhttps://www.openstreetmap.org/?mlat=${Number(latitude)}&mlon=${Number(longitude)}`
      : 'My current location:\nUnavailable (GPS coordinates could not be obtained).';

  return [
    'HERZONE EMERGENCY ALERT',
    '',
    description,
    '',
    locationBlock,
    '',
    'Please contact me immediately.',
  ].join('\n');
}

/**
 * Constructs a properly URL-encoded `sms:` URI for opening the native SMS app.
 *
 * @param {object} params
 * @param {string} params.phone
 * @param {string} params.message
 * @returns {string}
 */
export function buildSmsUri({ phone, message } = {}) {
  const formattedPhone = formatSmsRecipientPhone(phone);
  if (!formattedPhone) {
    return '';
  }

  const body = encodeURIComponent(typeof message === 'string' ? message : '');
  return `sms:${formattedPhone}?body=${body}`;
}
