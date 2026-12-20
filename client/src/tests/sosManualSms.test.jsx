import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SosModal from '../components/SosModal';
import {
  buildEmergencySmsMessage,
  buildSmsUri,
  formatSmsRecipientPhone,
} from '../utils/smsHelpers';

const mockApiGet = vi.fn();
let mockSafetyValue = {};

vi.mock('../services/api', () => ({
  default: {
    get: (...args) => mockApiGet(...args),
  },
}));

vi.mock('../context/SafetyContext', () => ({
  useSafety: () => mockSafetyValue,
}));

describe('Manual SMS App Redirection (smsHelpers & SosModal)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSafetyValue = {
      activeSosEvent: null,
      activeJourney: null,
      latestCoords: null,
      cancelSos: vi.fn(),
      dispatchSosNow: vi.fn(),
      resolveSos: vi.fn(),
    };
    mockApiGet.mockResolvedValue({ data: { data: [] } });
  });

  describe('smsHelpers', () => {
    it('formats Indian +91 and 10-digit numbers cleanly and rejects invalid values', () => {
      expect(formatSmsRecipientPhone('+91 98450-12345')).toBe('+919845012345');
      expect(formatSmsRecipientPhone('9845012345')).toBe('+919845012345');
      expect(formatSmsRecipientPhone('919845012345')).toBe('+919845012345');
      expect(formatSmsRecipientPhone('+1 (415) 555-0100')).toBe('+14155550100');
      expect(formatSmsRecipientPhone('123')).toBe('');
      expect(formatSmsRecipientPhone('')).toBe('');
    });

    it('builds emergency SMS message with OpenStreetMap URL when GPS coordinates are present', () => {
      const msg = buildEmergencySmsMessage({
        latitude: 12.9981,
        longitude: 75.2742,
        triggerType: 'MANUAL_SOS',
      });
      expect(msg).toContain('HERZONE EMERGENCY ALERT');
      expect(msg).toContain('I need help. My safety journey may be at risk.');
      expect(msg).toContain('https://www.openstreetmap.org/?mlat=12.9981&mlon=75.2742');
      expect(msg).toContain('Please contact me immediately.');
    });

    it('indicates location is unavailable instead of generating fake coordinates when GPS is missing', () => {
      const msg = buildEmergencySmsMessage({ latitude: null, longitude: null });
      expect(msg).toContain('HERZONE EMERGENCY ALERT');
      expect(msg).toContain('Unavailable');
      expect(msg).not.toContain('openstreetmap.org/?mlat=');
      expect(msg).toContain('Please contact me immediately.');
    });

    it('builds a properly URL-encoded sms: URI', () => {
      const message = buildEmergencySmsMessage({ latitude: 12.95, longitude: 75.38 });
      const uri = buildSmsUri({ phone: '+91 98765 43210', message });
      expect(uri.startsWith('sms:+919876543210?body=')).toBe(true);
      const encodedBody = uri.slice('sms:+919876543210?body='.length);
      expect(decodeURIComponent(encodedBody)).toBe(message);
    });
  });

  describe('SosModal manual SMS & untouched Call buttons', () => {
    it('renders SMS link alongside untouched tel: Call link from delivery logs and shows manual fallback banner on click', () => {
      mockSafetyValue.activeSosEvent = {
        id: 'sos-1',
        status: 'ACTIVE',
        triggerType: 'MANUAL_SOS',
        latitude: 12.9981,
        longitude: 75.2742,
        deliveryLogs: {
          attempts: [
            {
              contactId: 'c-1',
              contactName: 'Amma',
              phone: '+91 9845012345',
              emailResult: { status: 'SENT' },
              smsResult: { status: 'MANUAL_REQUIRED' },
            },
          ],
        },
      };

      render(<SosModal />);

      const callLink = screen.getByRole('link', { name: /call/i });
      expect(callLink.getAttribute('href')).toBe('tel:+91 9845012345');

      const smsLink = screen.getByRole('link', { name: /sms/i });
      const href = smsLink.getAttribute('href') || '';
      expect(href.startsWith('sms:+919845012345?body=')).toBe(true);
      expect(decodeURIComponent(href.split('?body=')[1])).toContain(
        'https://www.openstreetmap.org/?mlat=12.9981&mlon=75.2742'
      );
      expect(screen.getByText(/Email: SENT · SMS: Manual App/i)).toBeInTheDocument();

      smsLink.addEventListener('click', (e) => e.preventDefault());
      fireEvent.click(smsLink);
      expect(screen.getByText(/Please tap Send inside your messaging app/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Copy Alert Message/i })).toBeInTheDocument();
    });

    it('targets primary contacts on Dashboard SOS and only selected contacts on Active Journey SOS when logs are absent', async () => {
      mockApiGet.mockResolvedValue({
        data: {
          data: [
            { id: 'c-p', name: 'Primary Mom', phone: '9845011111', relationship: 'Mother', isPrimary: true },
            { id: 'c-o', name: 'Other Friend', phone: '9845022222', relationship: 'Friend', isPrimary: false },
          ],
        },
      });

      mockSafetyValue.activeSosEvent = {
        id: 'sos-dash',
        status: 'ACTIVE',
        triggerType: 'MANUAL_SOS',
        journeyId: null,
        latitude: null,
        longitude: null,
        deliveryLogs: { attempts: [] },
      };

      const { rerender } = render(<SosModal />);

      await waitFor(() => {
        expect(screen.getByText(/Primary Mom/)).toBeInTheDocument();
      });
      expect(screen.queryByText(/Other Friend/)).not.toBeInTheDocument();

      const smsLink = screen.getByRole('link', { name: /sms/i });
      const decoded = decodeURIComponent((smsLink.getAttribute('href') || '').split('?body=')[1]);
      expect(decoded).toContain('Unavailable');

      // Now simulate Active Journey SOS targeting only c-o
      mockSafetyValue.activeJourney = {
        id: 'j-1',
        journeyContacts: [{ contact: { id: 'c-o', name: 'Other Friend', phone: '9845022222', relationship: 'Friend' } }],
      };
      mockSafetyValue.activeSosEvent = {
        id: 'sos-jrn',
        status: 'ACTIVE',
        triggerType: 'MANUAL_SOS',
        journeyId: 'j-1',
        latitude: 12.95,
        longitude: 75.38,
        deliveryLogs: { attempts: [] },
      };

      rerender(<SosModal />);

      expect(screen.getByText(/Other Friend/)).toBeInTheDocument();
      expect(screen.queryByText(/Primary Mom/)).not.toBeInTheDocument();
    });
  });
});
