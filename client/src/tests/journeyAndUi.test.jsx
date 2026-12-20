import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  TRAVEL_MODES,
  __clearPlaceSearchCache,
  calculateOrsRoute,
  decodePolyline,
  searchDestinationPlaces,
} from '../utils/routeHelpers';
import { formatTravelMode } from '../utils/format';
import ContactsPage from '../pages/ContactsPage';
import NotificationsPage from '../pages/NotificationsPage';
import StartJourneyPage from '../pages/StartJourneyPage';

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockSyncSafetyState = vi.fn();
const mockTriggerSos = vi.fn();

let mockSafetyValue = {};
let mockAuthValue = {};

vi.mock('../services/api', () => ({
  default: {
    get: (...args) => mockApiGet(...args),
    post: (...args) => mockApiPost(...args),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  extractErrorMessage: (err, fb = 'Error') => err?.message || fb,
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

vi.mock('../context/SafetyContext', () => ({
  useSafety: () => mockSafetyValue,
}));

vi.mock('../components/MapView', () => ({
  default: ({ origin, destination, liveLocation, routeCoordinates, routePolyline }) => (
    <div
      data-testid="leaflet-map-view"
      data-has-origin={Boolean(origin)}
      data-has-dest={Boolean(destination)}
      data-has-live={Boolean(liveLocation)}
      data-route-pts={Array.isArray(routeCoordinates) ? routeCoordinates.length : 0}
      data-has-polyline={Boolean(routePolyline)}
    />
  ),
}));

describe('HerZone Frontend Bug Fixes Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearPlaceSearchCache();
    mockAuthValue = {
      user: {
        uid: 'u-1',
        fullName: 'Asha Rao',
        email: 'asha@herzone.test',
        phone: '+91 9800000001',
      },
    };
    mockSafetyValue = {
      activeJourney: null,
      setActiveJourney: vi.fn(),
      pendingCheckIn: null,
      socketConnected: true,
      unreadCount: 0,
      setUnreadCount: vi.fn(),
      respondCheckIn: vi.fn(),
      syncSafetyState: mockSyncSafetyState,
      triggerSos: mockTriggerSos,
      pushStatus: 'prompt',
      enablePushNotifications: vi.fn(),
      foregroundPush: null,
      geoPermission: 'granted',
      geoTrackingStatus: 'watching',
      latestCoords: null,
      lastLocationUpdateAt: null,
      geoError: '',
    };
  });

  it('computes real OpenRouteService distances/durations per travel mode and never fabricates on failure', async () => {
    mockApiPost.mockImplementation(async (_url, body) => ({
      data: {
        data: {
          distanceMeters: body.travelMode === 'WALKING' ? 10392 : 8503,
          durationMinutes: body.travelMode === 'WALKING' ? 125 : 11,
          coordinates: [
            [body.originLat, body.originLng],
            [body.destinationLat, body.destinationLng],
          ],
          encodedPolyline: '_p~iF~ps|U_ulLnnqC',
          profile: body.travelMode === 'WALKING' ? 'foot-walking' : 'driving-car',
          provider: 'OpenRouteService',
        },
      },
    }));

    const walkRoute = await calculateOrsRoute({
      origin: { lat: 12.9922, lng: 75.3433 },
      destination: { lat: 12.9498, lng: 75.3834 },
      travelMode: 'WALKING',
    });
    expect(walkRoute.distanceMeters).toBe(10392);
    expect(walkRoute.durationMinutes).toBe(125);
    expect(walkRoute.provider).toBe('OpenRouteService');
    expect(decodePolyline(walkRoute.encodedPolyline)).toHaveLength(2);

    mockApiPost.mockRejectedValueOnce(new Error('OpenRouteService quota limit reached.'));
    await expect(
      calculateOrsRoute({
        origin: { lat: 12.9922, lng: 75.3433 },
        destination: { lat: 12.9498, lng: 75.3834 },
        travelMode: 'CAR',
      })
    ).rejects.toThrow(/quota limit/i);
  });

  it('queries backend OpenRouteService autocomplete, supports keyboard pick, route preview, and clear', async () => {
    mockApiGet.mockImplementation(async (url, opts) => {
      if (url === '/contacts') return { data: { data: [] } };
      if (url === '/maps/autocomplete') {
        expect(opts.params.q).toBe('Dhar');
        return {
          data: {
            data: [
              {
                id: 'ors:1',
                name: 'Dharmasthala',
                label: 'Dharmasthala, Karnataka, India',
                region: 'Karnataka',
                country: 'India',
                lat: 12.9498,
                lng: 75.3834,
              },
            ],
          },
        };
      }
      return { data: { data: [] } };
    });

    const directSearch = await searchDestinationPlaces({
      query: 'Dhar',
      origin: { lat: 12.9922, lng: 75.3433 },
    });
    expect(directSearch.error).toBe('');
    expect(directSearch.suggestions).toHaveLength(1);
    expect(directSearch.suggestions[0].lat).toBeCloseTo(12.9498, 4);

    render(
      <MemoryRouter>
        <StartJourneyPage />
      </MemoryRouter>
    );

    expect(TRAVEL_MODES.find((m) => m.value === 'CYCLING')).toEqual({
      value: 'CYCLING',
      label: 'Two Wheeler',
      orsProfile: 'cycling-regular',
    });
    expect(formatTravelMode('CYCLING')).toBe('Two Wheeler');
    const twoWheelerOption = screen.getByRole('option', { name: 'Two Wheeler' });
    expect(twoWheelerOption).toHaveValue('CYCLING');
    expect(screen.queryByRole('option', { name: 'Cycling' })).not.toBeInTheDocument();

    const destInput = screen.getByRole('combobox', { name: /To Location/i });
    fireEvent.change(destInput, { target: { value: 'Dhar' } });

    await waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument());
    fireEvent.keyDown(destInput, { key: 'ArrowDown' });
    fireEvent.keyDown(destInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByLabelText(/Destination Latitude/i)).toHaveValue(12.9498);
      expect(screen.getByLabelText(/Destination Longitude/i)).toHaveValue(75.3834);
    });
    expect(screen.getByText(/Place Selected/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear destination/i }));
    expect(destInput).toHaveValue('');
    expect(screen.getByLabelText(/Destination Latitude/i)).toHaveValue(null);
  });

  it('removes manual Send Check-in Prompt button and displays live GPS telemetry + automatic schedule on Active Journey', async () => {
    mockApiGet.mockResolvedValueOnce({ data: { data: [] } });
    mockSafetyValue = {
      ...mockSafetyValue,
      activeJourney: {
        id: 'j-live',
        originAddress: 'Origin Rd',
        originLat: 12.93,
        originLng: 77.62,
        destinationAddress: 'Dharmasthala, Karnataka',
        destinationLat: 12.9498,
        destinationLng: 75.3834,
        travelMode: 'CAR',
        status: 'ACTIVE',
        isLocationSharingActive: true,
        riskLevel: 'LOW',
        riskScore: 0,
        checkInIntervalMinutes: 10,
        nextCheckInAt: new Date(Date.now() + 600000).toISOString(),
        startedAt: new Date().toISOString(),
        expectedArrivalAt: new Date(Date.now() + 3600000).toISOString(),
        journeyContacts: [],
      },
      latestCoords: { latitude: 12.9352, longitude: 77.6245, accuracy: 14 },
      lastLocationUpdateAt: new Date().toISOString(),
    };

    render(
      <MemoryRouter>
        <StartJourneyPage />
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: /Send Check-in Prompt/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Automatic Safety Check-ins/i)).toBeInTheDocument();
    expect(screen.getByText(/Every 10 min/i)).toBeInTheDocument();
    expect(screen.getByText(/Active GPS Watch/i)).toBeInTheDocument();
    expect(screen.getByText(/12\.935200, 77\.624500/)).toBeInTheDocument();
    expect(screen.getByText(/±14 m/)).toBeInTheDocument();
  });

  it('flags contacts matching user own profile without deleting existing data and protects inputs from autofill', async () => {
    mockApiGet.mockResolvedValue({
      data: {
        data: [
          {
            id: 'c-real',
            name: 'Savitha Rao',
            relationship: 'Mother',
            phone: '+91 9822222222',
            email: 'savitha@example.com',
            isPrimary: true,
          },
          {
            id: 'c-self',
            name: 'Asha Rao',
            relationship: 'mother',
            phone: '+91 9833333333',
            email: 'asha@herzone.test',
            isPrimary: false,
          },
        ],
      },
    });

    render(
      <MemoryRouter>
        <ContactsPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Savitha Rao')).toBeInTheDocument();
    expect(screen.getByText(/Matches your profile — verify/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add Emergency Contact/i }));
    expect(screen.getByLabelText(/Trusted Contact Name/i)).toHaveAttribute('autocomplete', 'off');
  });

  it('loads NotificationsPage cleanly without re-fetching when unreadCount updates', async () => {
    mockApiGet.mockResolvedValue({
      data: {
        data: [{ id: 'n-1', type: 'JOURNEY_STARTED', title: 'Journey Started', message: 'Active', deliveryStatus: 'DELIVERED', isRead: false, createdAt: new Date().toISOString() }],
        meta: { summary: { total: 1, unread: 1, checkIns: 0, emergencies: 0 } },
      },
    });

    const { rerender } = render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));

    // Simulate SafetyContext updating unreadCount -> must NOT trigger redundant GET /notifications loop
    mockSafetyValue = { ...mockSafetyValue, unreadCount: 2 };
    rerender(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));
  });
});
