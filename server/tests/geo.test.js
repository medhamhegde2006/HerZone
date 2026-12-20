import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  haversineDistanceMeters,
  decodePolyline,
  encodePolyline,
  distanceToPlannedRouteMeters,
} = require('../src/utils/geo');
const { computeRiskLevel } = require('../src/services/safetyMonitoringService');
const {
  registerSchema,
  contactSchema,
  createJourneySchema,
  checkInResponseSchema,
} = require('../src/utils/validators');

describe('Geospatial utilities', () => {
  it('computes accurate Haversine distance between two coordinates', () => {
    // ~1.1 km between two points in Bengaluru
    const dist = haversineDistanceMeters(12.9716, 77.5946, 12.9816, 77.5946);
    expect(dist).toBeGreaterThan(1050);
    expect(dist).toBeLessThan(1150);
  });

  it('encodes and decodes 5-digit precision route polyline strings', () => {
    const encoded = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const points = decodePolyline(encoded);
    expect(points).toHaveLength(3);
    expect(points[0].lat).toBeCloseTo(38.5, 4);
    expect(points[0].lng).toBeCloseTo(-120.2, 4);

    const reEncoded = encodePolyline(points);
    const decodedAgain = decodePolyline(reEncoded);
    expect(decodedAgain).toHaveLength(3);
    expect(decodedAgain[2].lat).toBeCloseTo(points[2].lat, 4);
    expect(decodedAgain[2].lng).toBeCloseTo(points[2].lng, 4);
  });

  it('measures perpendicular distance to planned route corridor', () => {
    const route = [
      { lat: 12.97, lng: 77.59 },
      { lat: 12.97, lng: 77.61 },
    ];
    // On-route midpoint
    const onRoute = distanceToPlannedRouteMeters(12.97, 77.6, route);
    expect(onRoute).toBeLessThan(5);

    // ~1.1 km north of route
    const offRoute = distanceToPlannedRouteMeters(12.98, 77.6, route);
    expect(offRoute).toBeGreaterThan(1000);
    expect(offRoute).toBeLessThan(1200);
  });
});

describe('Risk level computation & Zod validators', () => {
  it('maps risk scores to expected severity levels', () => {
    expect(computeRiskLevel(0)).toBe('LOW');
    expect(computeRiskLevel(25)).toBe('MEDIUM');
    expect(computeRiskLevel(50)).toBe('HIGH');
    expect(computeRiskLevel(80)).toBe('CRITICAL');
  });

  it('validates registration passwords match and contact phone numbers', () => {
    const badReg = registerSchema.safeParse({
      fullName: 'Asha',
      email: 'asha@example.com',
      phone: '+91 9876543210',
      password: 'Password123',
      confirmPassword: 'DifferentPassword',
    });
    expect(badReg.success).toBe(false);

    const badPhone = contactSchema.safeParse({
      name: 'Mom',
      phone: '123',
      relationship: 'Mother',
    });
    expect(badPhone.success).toBe(false);

    const validJourney = createJourneySchema.safeParse({
      originAddress: 'Station',
      originLat: 12.97,
      originLng: 77.59,
      destinationAddress: 'Home',
      destinationLat: 12.98,
      destinationLng: 77.60,
      travelMode: 'WALKING',
      expectedDurationMinutes: 20,
      contactIds: ['11111111-1111-4111-8111-111111111111'],
    });
    expect(validJourney.success).toBe(true);

    expect(checkInResponseSchema.safeParse({ response: 'SAFE' }).success).toBe(true);
    expect(checkInResponseSchema.safeParse({ response: 'INVALID' }).success).toBe(false);
  });
});
