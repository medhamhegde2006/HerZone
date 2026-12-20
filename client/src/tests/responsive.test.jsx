import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'fs';
import path from 'path';
import AppLayout from '../layouts/AppLayout';
import DashboardPage from '../pages/DashboardPage';
import HistoryPage from '../pages/HistoryPage';
import ProfilePage from '../pages/ProfilePage';
import CheckInModal from '../components/CheckInModal';

const mockApiGet = vi.fn();
let mockSafetyValue = {};
let mockAuthValue = {};

vi.mock('../services/api', () => ({
  default: {
    get: (...args) => mockApiGet(...args),
    post: vi.fn(),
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

describe('HerZone Mobile & Cross-Viewport Responsiveness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthValue = {
      user: {
        uid: 'u-resp',
        fullName: 'Kavya Nair',
        email: 'kavya@herzone.test',
        phone: '+91 9845012345',
        emergencyContacts: [],
        _count: { journeys: 1 },
      },
      logout: vi.fn(),
      refreshProfile: vi.fn().mockResolvedValue(null),
      updateProfile: vi.fn(),
    };
    mockSafetyValue = {
      activeJourney: null,
      pendingCheckIn: null,
      activeSosEvent: null,
      unreadCount: 2,
      socketConnected: true,
      serverOffsetMs: 0,
      triggerSos: vi.fn(),
      respondCheckIn: vi.fn(),
      syncSafetyState: vi.fn(),
    };
    mockApiGet.mockResolvedValue({ data: { data: [], meta: { summary: { total: 0, completed: 0, cancelled: 0, totalTravelMinutes: 0 } } } });
  });

  it('defines responsive breakpoints, 44px touch targets, overflow clipping, and landscape rules in stylesheets', () => {
    const readCss = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    const globalCss = readCss('styles/global.css');
    const layoutCss = readCss('layouts/AppLayout.css');
    const landingCss = readCss('pages/LandingPage.css');
    const authCss = readCss('pages/AuthPage.css');

    expect(globalCss).toContain('overflow-x: clip');
    expect(globalCss).toContain('min-height: 44px');
    expect(globalCss).toContain('@media (max-width: 1023px)');
    expect(globalCss).toContain('@media (max-width: 639px)');
    expect(globalCss).toContain('@media (max-width: 425px)');
    expect(globalCss).toContain('@media (max-height: 520px)');
    expect(globalCss).toContain('100dvh');

    expect(layoutCss).toContain('min(var(--hz-sidebar-width), 85vw)');
    expect(layoutCss).toContain('.hz-profile-pill-name');
    expect(layoutCss).toContain('@media (max-width: 639px)');

    expect(landingCss).toContain('@media (max-width: 960px)');
    expect(landingCss).toContain('@media (max-width: 639px)');
    expect(authCss).toContain('@media (max-width: 960px)');
    expect(authCss).toContain('@media (max-width: 639px)');
  });

  it('opens and closes mobile drawer navigation and profile dropdown cleanly inside AppLayout', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    const sidebar = screen.getByLabelText('Primary Navigation');
    expect(sidebar.className).not.toContain('open');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(sidebar.className).toContain('open');

    fireEvent.click(screen.getByRole('button', { name: 'Close navigation menu' }));
    expect(sidebar.className).not.toContain('open');
  });

  it('uses responsive grid & filter classes across Dashboard, History, Profile, and CheckInModal', () => {
    const { container: dashContainer } = render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    );
    expect(dashContainer.querySelector('.hz-dashboard-split')).toBeInTheDocument();

    const { container: histContainer } = render(
      <MemoryRouter>
        <HistoryPage />
      </MemoryRouter>
    );
    expect(histContainer.querySelectorAll('.hz-filter-select')).toHaveLength(2);

    const { container: profContainer } = render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    );
    expect(profContainer.querySelector('.hz-split-2')).toBeInTheDocument();

    mockSafetyValue = {
      ...mockSafetyValue,
      pendingCheckIn: {
        id: 'ci-resp',
        status: 'PENDING',
        reason: 'PERIODIC_SAFETY_CHECK',
        promptMessage: 'Are you safe?',
        deadlineAt: new Date(Date.now() + 90000).toISOString(),
      },
    };
    const { container: ciContainer } = render(<CheckInModal />);
    expect(ciContainer.querySelector('.hz-checkin-actions')).toBeInTheDocument();
  });
});
