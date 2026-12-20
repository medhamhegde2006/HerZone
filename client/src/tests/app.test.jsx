import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { SafetyProvider } from '../context/SafetyContext';
import { AppRoutes } from '../App';
import {
  auth,
  db,
  firebaseApp,
  getFirebaseConfigStatus,
  isFirebaseConfigured,
} from '../config/firebase';

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <SafetyProvider>
          <AppRoutes />
        </SafetyProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('HerZone routing and public pages', () => {
  it('renders Landing Page at / with HerZone branding and navigation', () => {
    renderAt('/');
    expect(screen.getByText(/Your Journey\. Your Safety\. Our Priority\./i)).toBeInTheDocument();
    expect(screen.getAllByText(/HerZone/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Privacy-Preserving Adaptive Travel Safety/i)).toBeInTheDocument();
  });

  it('renders Login and Registration page at /auth', async () => {
    renderAt('/auth');
    expect(await screen.findByText(/Sign in to HerZone/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Email address/i)).toBeInTheDocument();
  });

  it('redirects unauthenticated access to /dashboard back to /auth', async () => {
    localStorage.clear();
    sessionStorage.clear();
    renderAt('/dashboard');
    expect(await screen.findByText(/Sign in to HerZone/i)).toBeInTheDocument();
  });

  it('renders public shared journey route at /shared/:shareToken', async () => {
    renderAt('/shared/sample-token-123');
    expect(await screen.findByText(/Authorized Trusted Contact View/i)).toBeInTheDocument();
  });

  it('reports Firebase client SDK configuration status and initializes cleanly when configured', () => {
    const status = getFirebaseConfigStatus();
    expect(typeof status.configured).toBe('boolean');
    expect(Array.isArray(status.missing)).toBe(true);
    expect(status.configured).toBe(isFirebaseConfigured);
    if (isFirebaseConfigured) {
      expect(firebaseApp).toBeTruthy();
      expect(auth).toBeTruthy();
      expect(db).toBeTruthy();
    }
  });
});
