import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StartJourneyPage from '../pages/StartJourneyPage';
import {
  buildJourneyCompletedSmsMessage,
  buildJourneyStartedSmsMessage,
  buildMultiRecipientSmsUri,
  buildSharedJourneyUrl,
  buildSmsUri,
  isPublicWebUrl,
  openSmsUri,
} from '../utils/smsHelpers';
import { formatDateTime } from '../utils/format';

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockSyncSafetyState = vi.fn();
const mockSetActiveJourney = vi.fn();
const mockNavigate = vi.fn();

let mockSafetyValue = {};
let launchedSmsUris = [];

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../services/api', () => ({
  default: {
    get: (...args) => mockApiGet(...args),
    post: (...args) => mockApiPost(...args),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  extractErrorMessage: (err, fb = 'Request failed') => err?.message || fb,
}));

vi.mock('../context/SafetyContext', () => ({
  useSafety: () => mockSafetyValue,
}));

vi.mock('../components/MapView', () => ({
  default: () => <div data-testid="leaflet-map-view" />,
}));

describe('Journey Start & Journey Completion Manual SMS Workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    launchedSmsUris = [];

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function onAnchorClick() {
      const href = this.getAttribute('href') || '';
      if (href.startsWith('sms:')) {
        launchedSmsUris.push(href);
      }
    });

    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    mockSyncSafetyState.mockResolvedValue(undefined);
    mockSafetyValue = {
      activeJourney: null,
      setActiveJourney: mockSetActiveJourney,
      pendingCheckIn: null,
      socketConnected: true,
      geoPermission: 'granted',
      geoTrackingStatus: 'watching',
      latestCoords: null,
      lastLocationUpdateAt: null,
      geoError: '',
      syncSafetyState: mockSyncSafetyState,
      triggerSos: vi.fn(),
    };

    mockApiGet.mockImplementation(async (url) => {
      if (url === '/contacts') {
        return {
          data: {
            data: [
              {
                id: 'c-1',
                name: 'Amma',
                relationship: 'Mother',
                phone: '+91 98450 11111',
                isPrimary: true,
              },
              {
                id: 'c-2',
                name: 'Akka',
                relationship: 'Sister',
                phone: '9845022222',
                isPrimary: false,
              },
              {
                id: 'c-3',
                name: 'Unrelated Contact',
                relationship: 'Neighbor',
                phone: '9845099999',
                isPrimary: false,
              },
            ],
          },
        };
      }
      return { data: { data: [] } };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('smsHelpers Journey Builders & Public Link Guards', () => {
    it('builds Journey Started SMS with source, destination, mode, start time, expected arrival, and public tracking link', () => {
      const startedAt = '2026-12-19T04:00:00.000Z';
      const expectedArrivalAt = '2026-12-19T04:30:00.000Z';
      const trackingUrl = buildSharedJourneyUrl('tok_sec_123', {
        publicAppUrl: 'https://herzone.example.com',
      });
      expect(trackingUrl).toBe('https://herzone.example.com/shared/tok_sec_123');

      const msg = buildJourneyStartedSmsMessage({
        journey: {
          originAddress: 'Ujire Bus Stand',
          destinationAddress: 'Dharmasthala Temple',
          travelMode: 'CAR',
          startedAt,
          expectedArrivalAt,
        },
        trackingUrl,
      });

      expect(msg).toContain('HERZONE – JOURNEY STARTED');
      expect(msg).toContain('From: Ujire Bus Stand');
      expect(msg).toContain('To: Dharmasthala Temple');
      expect(msg).toContain('Travel Mode: Driving');
      expect(msg).toContain(`Started At: ${formatDateTime(startedAt)}`);
      expect(msg).toContain(`Expected Arrival: ${formatDateTime(expectedArrivalAt)}`);
      expect(msg).toContain('https://herzone.example.com/shared/tok_sec_123');
      expect(msg).toContain('Please keep an eye on my journey.');
    });

    it('rejects localhost and private network URLs for external SMS recipients', () => {
      expect(isPublicWebUrl('http://localhost:5173')).toBe(false);
      expect(isPublicWebUrl('http://127.0.0.1:5173')).toBe(false);
      expect(isPublicWebUrl('http://192.168.1.12:5173')).toBe(false);
      expect(isPublicWebUrl('https://herzone-b91aa.web.app')).toBe(true);

      const blockedUrl = buildSharedJourneyUrl('tok_abc', {
        publicAppUrl: 'http://localhost:5173',
      });
      expect(blockedUrl).toBe('');

      const msg = buildJourneyStartedSmsMessage({
        journey: {
          originAddress: 'Origin',
          destinationAddress: 'Dest',
          travelMode: 'WALKING',
          startedAt: '2026-12-19T04:00:00.000Z',
          expectedDurationMinutes: 20,
        },
        trackingUrl: blockedUrl,
      });
      expect(msg).not.toContain('localhost');
      expect(msg).toContain('VITE_PUBLIC_APP_URL');
    });

    it('builds Journey Completed SMS with accurate details and handles CANCELLED status honestly', () => {
      const startedAt = '2026-12-19T04:00:00.000Z';
      const endedAt = '2026-12-19T04:24:00.000Z';

      const completedMsg = buildJourneyCompletedSmsMessage({
        journey: {
          originAddress: 'Ujire',
          destinationAddress: 'Dharmasthala',
          startedAt,
          endedAt,
          status: 'COMPLETED',
        },
      });
      expect(completedMsg).toContain('HERZONE – JOURNEY COMPLETED');
      expect(completedMsg).toContain('I have safely reached my destination.');
      expect(completedMsg).toContain('From: Ujire');
      expect(completedMsg).toContain('Destination: Dharmasthala');
      expect(completedMsg).toContain(`Started At: ${formatDateTime(startedAt)}`);
      expect(completedMsg).toContain(`Reached At: ${formatDateTime(endedAt)}`);
      expect(completedMsg).toContain('My journey has been completed safely.');

      const cancelledMsg = buildJourneyCompletedSmsMessage({
        journey: {
          originAddress: 'Ujire',
          destinationAddress: 'Dharmasthala',
          startedAt,
          endedAt,
          status: 'CANCELLED',
        },
      });
      expect(cancelledMsg).not.toContain('safely reached my destination');
      expect(cancelledMsg).toContain('HERZONE – JOURNEY ENDED');
    });

    it('encodes single and multi-recipient sms URIs accurately and degrades gracefully when unavailable', () => {
      const uri = buildMultiRecipientSmsUri({
        phones: ['9845011111', '+91 98450-22222', '9845011111'],
        message: 'HERZONE – JOURNEY COMPLETED\nFrom: Ujire, IN',
      });
      expect(uri.startsWith('sms:+919845011111,+919845022222?body=')).toBe(true);
      expect(decodeURIComponent(uri.split('?body=')[1])).toBe(
        'HERZONE – JOURNEY COMPLETED\nFrom: Ujire, IN'
      );

      expect(openSmsUri('')).toEqual({
        attempted: false,
        reason: 'No valid recipient phone number available for SMS.',
      });
      const single = buildSmsUri({ phone: '9845022222', message: 'Hello & Test' });
      expect(single).toBe('sms:+919845022222?body=Hello%20%26%20Test');
    });
  });

  describe('StartJourneyPage Start & Stop Journey SMS Workflows', () => {
    function fillAndSubmitStartForm(utils) {
      fireEvent.change(utils.getByLabelText(/From Location/i), { target: { value: 'Ujire' } });
      fireEvent.change(utils.getByLabelText(/Origin Latitude/i), { target: { value: '12.9981' } });
      fireEvent.change(utils.getByLabelText(/Origin Longitude/i), { target: { value: '75.2742' } });
      fireEvent.change(utils.getByRole('combobox', { name: /To Location/i }), {
        target: { value: 'Dharmasthala' },
      });
      fireEvent.change(utils.getByLabelText(/Destination Latitude/i), {
        target: { value: '12.9498' },
      });
      fireEvent.change(utils.getByLabelText(/Destination Longitude/i), {
        target: { value: '75.3834' },
      });
    }

    it('redirects to native SMS after successful Start Journey with selected contact, real details, public link, and persists state', async () => {
      vi.stubEnv('VITE_PUBLIC_APP_URL', 'https://herzone.example.com');
      const startedAt = '2026-12-19T04:00:00.000Z';
      const expectedArrivalAt = '2026-12-19T04:25:00.000Z';

      let resolvePost;
      mockApiPost.mockImplementation((url) => {
        if (url === '/maps/route') {
          return Promise.reject(new Error('route skip'));
        }
        if (url === '/journeys') {
          return new Promise((r) => {
            resolvePost = r;
          });
        }
        return Promise.resolve({ data: { data: null } });
      });

      const view = render(
        <MemoryRouter>
          <StartJourneyPage />
        </MemoryRouter>
      );

      await waitFor(() => expect(screen.getByText('Amma')).toBeInTheDocument());
      // Select Akka too (multiple contacts selected; Unrelated Contact remains unchecked)
      fireEvent.click(screen.getByText('Akka'));
      fillAndSubmitStartForm(view);

      const startBtn = screen.getByRole('button', { name: /Start Journey/i });
      fireEvent.click(startBtn);
      // Rapid second click must be blocked while starting
      fireEvent.click(startBtn);

      const journeyPostCalls = mockApiPost.mock.calls.filter(([u]) => u === '/journeys');
      expect(journeyPostCalls).toHaveLength(1);

      const startedJourney = {
        id: 'j-start-1',
        originAddress: 'Ujire',
        originLat: 12.9981,
        originLng: 75.2742,
        destinationAddress: 'Dharmasthala',
        destinationLat: 12.9498,
        destinationLng: 75.3834,
        travelMode: 'CAR',
        startedAt,
        expectedArrivalAt,
        expectedDurationMinutes: 25,
        status: 'ACTIVE',
        riskLevel: 'LOW',
        riskScore: 0,
        isLocationSharingActive: true,
        journeyContacts: [
          {
            id: 'jc-1',
            shareToken: 'share_tok_amma',
            contact: { id: 'c-1', name: 'Amma', phone: '+91 98450 11111', relationship: 'Mother' },
          },
          {
            id: 'jc-2',
            shareToken: 'share_tok_akka',
            contact: { id: 'c-2', name: 'Akka', phone: '9845022222', relationship: 'Sister' },
          },
        ],
      };

      resolvePost({ data: { data: startedJourney } });

      await waitFor(() => {
        expect(mockSetActiveJourney).toHaveBeenCalledWith(startedJourney);
      });

      // Only 1 automatic SMS redirection is attempted (no simultaneous multi-app launch)
      expect(launchedSmsUris).toHaveLength(1);
      expect(launchedSmsUris[0].startsWith('sms:+919845011111?body=')).toBe(true);
      const decoded = decodeURIComponent(launchedSmsUris[0].split('?body=')[1]);
      expect(decoded).toContain('HERZONE – JOURNEY STARTED');
      expect(decoded).toContain('From: Ujire');
      expect(decoded).toContain('To: Dharmasthala');
      expect(decoded).toContain('Travel Mode: Driving');
      expect(decoded).toContain('https://herzone.example.com/shared/share_tok_amma');
      expect(decoded).not.toContain('localhost');

      // Re-render with activeJourney set (simulating returning from native SMS app)
      mockSafetyValue = { ...mockSafetyValue, activeJourney: startedJourney };
      view.rerender(
        <MemoryRouter>
          <StartJourneyPage />
        </MemoryRouter>
      );

      // Both selected contacts have individual manual SMS + Copy fallback controls; Unrelated Contact is absent
      const region = screen.getByRole('region', { name: /Journey Started Manual SMS/i });
      expect(region).toBeInTheDocument();
      const ammaSms = screen.getByRole('link', { name: /Open SMS for Amma/i });
      const akkaSms = screen.getByRole('link', { name: /Open SMS for Akka/i });
      expect(ammaSms.getAttribute('href')).toContain('sms:+919845011111?body=');
      expect(akkaSms.getAttribute('href')).toContain('sms:+919845022222?body=');
      expect(decodeURIComponent(akkaSms.getAttribute('href').split('?body=')[1])).toContain(
        'https://herzone.example.com/shared/share_tok_akka'
      );
      expect(screen.queryByRole('link', { name: /Open SMS for Unrelated Contact/i })).not.toBeInTheDocument();

      // Copy fallback works even if SMS app cannot open
      const copyButtons = screen.getAllByRole('button', { name: /Copy SMS/i });
      fireEvent.click(copyButtons[0]);
      await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));

      // Active journey telemetry persists after returning from SMS app
      expect(screen.getByText('Active Journey')).toBeInTheDocument();
    });

    it('does NOT trigger SMS redirection when journey start fails', async () => {
      mockApiPost.mockImplementation((url) => {
        if (url === '/journeys') return Promise.reject(new Error('Network error starting journey'));
        return Promise.reject(new Error('ignored'));
      });

      const view = render(
        <MemoryRouter>
          <StartJourneyPage />
        </MemoryRouter>
      );

      await waitFor(() => expect(screen.getByText('Amma')).toBeInTheDocument());
      fillAndSubmitStartForm(view);
      fireEvent.click(screen.getByRole('button', { name: /Start Journey/i }));

      await waitFor(() => {
        expect(screen.getByText(/Network error starting journey/i)).toBeInTheDocument();
      });
      expect(launchedSmsUris).toHaveLength(0);
      expect(mockSetActiveJourney).not.toHaveBeenCalled();
    });

    it('preserves journey data, stops GPS, redirects to completion SMS for all selected contacts, and prevents duplicate stops', async () => {
      const startedAt = '2026-12-19T04:00:00.000Z';
      const endedAt = '2026-12-19T04:28:00.000Z';
      const activeJrn = {
        id: 'j-stop-1',
        originAddress: 'Mangaluru Central',
        originLat: 12.86,
        originLng: 74.84,
        destinationAddress: 'Ujire SDM College',
        destinationLat: 12.99,
        destinationLng: 75.27,
        travelMode: 'CAR',
        status: 'ACTIVE',
        startedAt,
        expectedArrivalAt: '2026-12-19T05:00:00.000Z',
        isLocationSharingActive: true,
        riskLevel: 'LOW',
        riskScore: 0,
        journeyContacts: [
          {
            id: 'jc-1',
            shareToken: 't1',
            contact: { id: 'c-1', name: 'Amma', phone: '+91 98450 11111', relationship: 'Mother' },
          },
          {
            id: 'jc-2',
            shareToken: 't2',
            contact: { id: 'c-2', name: 'Akka', phone: '9845022222', relationship: 'Sister' },
          },
        ],
      };

      mockSafetyValue = { ...mockSafetyValue, activeJourney: activeJrn };

      let resolveStop;
      mockApiPost.mockImplementation((url) => {
        if (url === '/journeys/j-stop-1/stop') {
          return new Promise((r) => {
            resolveStop = r;
          });
        }
        return Promise.resolve({ data: { data: null } });
      });

      render(
        <MemoryRouter>
          <StartJourneyPage />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByRole('button', { name: /Stop Journey/i }));
      const confirmBtn = screen.getByRole('button', { name: /Confirm Stop Journey/i });
      fireEvent.click(confirmBtn);
      fireEvent.click(confirmBtn);

      expect(mockApiPost.mock.calls.filter(([u]) => u === '/journeys/j-stop-1/stop')).toHaveLength(1);

      resolveStop({
        data: {
          data: {
            ...activeJrn,
            status: 'COMPLETED',
            isLocationSharingActive: false,
            endedAt,
          },
        },
      });

      await waitFor(() => {
        expect(screen.getByText(/Journey Completed — Send Manual SMS/i)).toBeInTheDocument();
      });

      expect(mockSetActiveJourney).toHaveBeenCalledWith(null);
      expect(mockSyncSafetyState).toHaveBeenCalledWith({ force: true });

      expect(launchedSmsUris).toHaveLength(1);
      expect(launchedSmsUris[0].startsWith('sms:+919845011111,+919845022222?body=')).toBe(true);
      const decoded = decodeURIComponent(launchedSmsUris[0].split('?body=')[1]);
      expect(decoded).toContain('HERZONE – JOURNEY COMPLETED');
      expect(decoded).toContain('From: Mangaluru Central');
      expect(decoded).toContain('Destination: Ujire SDM College');
      expect(decoded).toContain(`Started At: ${formatDateTime(startedAt)}`);
      expect(decoded).toContain(`Reached At: ${formatDateTime(endedAt)}`);

      // Multi-contact group link + individual per-contact SMS buttons + copy fallback all exist
      expect(screen.getByRole('link', { name: /Open SMS for All Selected Contacts/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Open completion SMS for Amma/i })).toHaveAttribute(
        'href',
        expect.stringContaining('sms:+919845011111?body=')
      );
      expect(screen.getByRole('link', { name: /Open completion SMS for Akka/i })).toHaveAttribute(
        'href',
        expect.stringContaining('sms:+919845022222?body=')
      );
      fireEvent.click(screen.getByRole('button', { name: /Copy Completion Message/i }));
      await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(decoded));

      // Navigates to history cleanly when finished
      fireEvent.click(screen.getByRole('button', { name: /View Journey History/i }));
      expect(mockNavigate).toHaveBeenCalledWith('/history');
    });

    it('does NOT trigger completion SMS or clear activeJourney if stop journey API fails', async () => {
      mockSafetyValue = {
        ...mockSafetyValue,
        activeJourney: {
          id: 'j-stop-fail',
          originAddress: 'Origin',
          originLat: 12.9,
          originLng: 75.2,
          destinationAddress: 'Destination',
          destinationLat: 12.95,
          destinationLng: 75.38,
          travelMode: 'CAR',
          status: 'ACTIVE',
          startedAt: '2026-12-19T04:00:00.000Z',
          expectedArrivalAt: '2026-12-19T04:30:00.000Z',
          isLocationSharingActive: true,
          riskLevel: 'LOW',
          riskScore: 0,
          journeyContacts: [
            { id: 'jc-1', contact: { id: 'c-1', name: 'Amma', phone: '9845011111' } },
          ],
        },
      };

      mockApiPost.mockImplementation((url) => {
        if (url === '/journeys/j-stop-fail/stop') {
          return Promise.reject(new Error('Failed to save completion status'));
        }
        return Promise.reject(new Error('ignored route preview'));
      });

      render(
        <MemoryRouter>
          <StartJourneyPage />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByRole('button', { name: /Stop Journey/i }));
      fireEvent.click(screen.getByRole('button', { name: /Confirm Stop Journey/i }));

      await waitFor(() => {
        expect(screen.getByText(/Failed to save completion status/i)).toBeInTheDocument();
      });

      expect(launchedSmsUris).toHaveLength(0);
      expect(mockSetActiveJourney).not.toHaveBeenCalled();
      expect(screen.queryByText(/Journey Completed — Send Manual SMS/i)).not.toBeInTheDocument();
    });
  });
});
