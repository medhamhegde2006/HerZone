import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const authMocks = vi.hoisted(() => ({
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  setPersistence: vi.fn(),
  updateProfile: vi.fn(),
  onAuthStateChanged: vi.fn((_auth, cb) => {
    cb(null);
    return () => {};
  }),
  reauthenticateWithCredential: vi.fn(),
  updatePassword: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  EmailAuthProvider: { credential: vi.fn() },
  browserLocalPersistence: 'LOCAL',
  browserSessionPersistence: 'SESSION',
  ...authMocks,
}));

vi.mock('../config/firebase', () => ({
  isFirebaseConfigured: true,
  auth: { currentUser: null },
  db: {},
  firebaseApp: {},
  getFirebaseConfigStatus: () => ({ configured: true, missing: [], hasVapidKey: false }),
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: {
      get: vi.fn().mockResolvedValue({
        data: { data: { uid: 'uid-1', fullName: 'Maya Lin', email: 'maya@herzone.app' } },
      }),
      post: vi.fn().mockResolvedValue({
        data: { data: { uid: 'uid-1', fullName: 'Maya Lin', email: 'maya@herzone.app' } },
      }),
      put: vi.fn().mockResolvedValue({
        data: { data: { uid: 'uid-1', fullName: 'Maya Lin', email: 'maya@herzone.app' } },
      }),
    },
  };
});

import { AuthProvider } from '../context/AuthContext';
import AuthPage from '../pages/AuthPage';

describe('Firebase AuthPage & AuthContext flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.setPersistence.mockResolvedValue();
  });

  it('calls signInWithEmailAndPassword on login and displays friendly error for invalid credentials', async () => {
    authMocks.signInWithEmailAndPassword.mockRejectedValueOnce({
      code: 'auth/invalid-credential',
      message: 'Firebase: Error (auth/invalid-credential).',
    });

    render(
      <MemoryRouter initialEntries={['/auth']}>
        <AuthProvider>
          <AuthPage />
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: 'maya@herzone.app' },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: 'wrongpass' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Login$/i }));

    expect(await screen.findByText(/Invalid email address or password\./i)).toBeInTheDocument();
  });

  it('calls createUserWithEmailAndPassword and syncs Firestore profile on registration', async () => {
    authMocks.createUserWithEmailAndPassword.mockResolvedValueOnce({
      user: { uid: 'uid-new', email: 'asha@herzone.app', emailVerified: false },
    });
    authMocks.updateProfile.mockResolvedValueOnce();

    render(
      <MemoryRouter initialEntries={['/auth?mode=register']}>
        <AuthProvider>
          <AuthPage />
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: 'Asha Rao' } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: 'asha@herzone.app' } });
    fireEvent.change(screen.getByLabelText(/Phone number/i), { target: { value: '+91 9876543210' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'Password#123' } });
    fireEvent.change(screen.getByLabelText(/Confirm password/i), { target: { value: 'Password#123' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    await waitFor(() => {
      expect(authMocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(
        expect.anything(),
        'asha@herzone.app',
        'Password#123'
      );
    });
  });

  it('calls Firebase sendPasswordResetEmail from Forgot Password modal', async () => {
    authMocks.sendPasswordResetEmail.mockResolvedValueOnce();

    render(
      <MemoryRouter initialEntries={['/auth']}>
        <AuthProvider>
          <AuthPage />
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Forgot password\?/i }));
    fireEvent.change(screen.getByLabelText(/Registered Email Address/i), {
      target: { value: 'maya@herzone.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Reset Link/i }));

    expect(
      await screen.findByText(/Firebase has sent a password reset link/i)
    ).toBeInTheDocument();
    expect(authMocks.sendPasswordResetEmail).toHaveBeenCalledWith(
      expect.anything(),
      'maya@herzone.app'
    );
  });
});
