import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const routingService = require('../src/services/routingService');
const { decodePolyline } = require('../src/utils/geo');
const { createApp } = require('../src/app');

describe('OpenRouteService backend proxy & security', () => {
  const originalOrsKey = process.env.ORS_API_KEY;
  const originalFetch = global.fetch;

  beforeEach(() => {
    routingService.__clearCachesForTests();
    process.env.ORS_API_KEY = 'test-ors-secret-token';
  });

  afterEach(() => {
    if (originalOrsKey === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = originalOrsKey;
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('throws clear 503 error when ORS_API_KEY is missing without exposing secrets', async () => {
    delete process.env.ORS_API_KEY;
    await expect(
      routingService.autocompleteDestinations({ query: 'Dharmasthala' })
    ).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringMatching(/ORS_API_KEY/i),
    });
  });

  it('queries HeiGIT Pelias autocomplete with boundary.country=IN and caches responses', async () => {
    const mockFetch = vi.fn(async (url, opts) => {
      expect(url).toContain('https://api.heigit.org/pelias/v1/autocomplete');
      expect(url).toContain('boundary.country=IN');
      expect(opts.headers.Authorization).toBe('test-ors-secret-token');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              geometry: { coordinates: [75.3834, 12.9498] },
              properties: {
                id: 'osm:123',
                name: 'Dharmasthala',
                label: 'Dharmasthala, Karnataka, India',
                locality: 'Belthangady',
                region: 'Karnataka',
                country: 'India',
              },
            },
          ],
        }),
      };
    });
    global.fetch = mockFetch;

    const first = await routingService.autocompleteDestinations({
      query: 'Dharmasthala',
      focusLat: 12.9922,
      focusLng: 75.3433,
    });
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      name: 'Dharmasthala',
      label: 'Dharmasthala, Karnataka, India',
      lat: 12.9498,
      lng: 75.3834,
    });

    // Cached hit should avoid duplicate upstream ORS request
    const second = await routingService.autocompleteDestinations({
      query: 'dharmasthala',
      focusLat: 12.9922,
      focusLng: 75.3433,
    });
    expect(second).toEqual(first);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('calculates driving, walking, and cycling routes via HeiGIT ORS Directions and encodes polyline', async () => {
    const requestedProfiles = [];
    global.fetch = vi.fn(async (url, opts) => {
      requestedProfiles.push(url);
      const body = JSON.parse(opts.body);
      expect(body.coordinates).toEqual([
        [75.3433, 12.9922],
        [75.3834, 12.9498],
      ]);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              geometry: {
                coordinates: [
                  [75.3433, 12.9922],
                  [75.362, 12.971],
                  [75.3834, 12.9498],
                ],
              },
              properties: {
                summary: { distance: 8503, duration: 677.6 },
                segments: [{ steps: [{ name: 'NH73' }, { name: 'Temple Road' }] }],
              },
            },
          ],
        }),
      };
    });

    for (const [mode, expectedProfile] of [
      ['CAR', 'driving-car'],
      ['WALKING', 'foot-walking'],
      ['CYCLING', 'cycling-regular'],
    ]) {
      const route = await routingService.calculateRoute({
        originLat: 12.9922,
        originLng: 75.3433,
        destinationLat: 12.9498,
        destinationLng: 75.3834,
        travelMode: mode,
      });
      expect(route.profile).toBe(expectedProfile);
      expect(route.distanceMeters).toBe(8503);
      expect(route.durationMinutes).toBe(11);
      expect(route.coordinates).toHaveLength(3);
      expect(route.coordinates[0]).toEqual([12.9922, 75.3433]);
      expect(decodePolyline(route.encodedPolyline)).toHaveLength(3);
      expect(route.provider).toBe('OpenRouteService');
    }

    expect(requestedProfiles.some((u) => u.includes('/driving-car/geojson'))).toBe(true);
    expect(requestedProfiles.some((u) => u.includes('/foot-walking/geojson'))).toBe(true);
    expect(requestedProfiles.some((u) => u.includes('/cycling-regular/geojson'))).toBe(true);
  });

  it('rejects unsupported transit mode and masks API key in upstream errors', async () => {
    await expect(
      routingService.calculateRoute({
        originLat: 12.99,
        originLng: 75.34,
        destinationLat: 12.94,
        destinationLng: 75.38,
        travelMode: 'PUBLIC_TRANSPORT',
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    global.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        error: { message: 'Invalid key test-ors-secret-token' },
      }),
    }));

    try {
      await routingService.autocompleteDestinations({ query: 'Bengaluru' });
      expect.fail('Expected auth error');
    } catch (err) {
      expect(err.statusCode).toBe(503);
      expect(err.message).not.toContain('test-ors-secret-token');
    }
  });

  it('enforces authentication and input validation on /api/maps endpoints', async () => {
    const app = createApp();
    const unauthRes = await request(app).get('/api/maps/autocomplete?q=Dharmasthala');
    expect([401, 503]).toContain(unauthRes.status);

    const routeUnauth = await request(app)
      .post('/api/maps/route')
      .send({
        originLat: 12.99,
        originLng: 75.34,
        destinationLat: 12.94,
        destinationLng: 75.38,
        travelMode: 'CAR',
      });
    expect([401, 503]).toContain(routeUnauth.status);
  });
});
