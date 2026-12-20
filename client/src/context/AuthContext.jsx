import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile as updateFirebaseAuthProfile,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../config/firebase';
import api, { clearTokens } from '../services/api';

const AuthContext = createContext(null);

function buildFallbackUser(fbUser) {
  if (!fbUser) return null;
  return {
    uid: fbUser.uid,
    id: fbUser.uid,
    email: fbUser.email || '',
    fullName: fbUser.displayName || fbUser.email?.split('@')[0] || 'HerZone User',
    phone: '',
    isVerified: fbUser.emailVerified,
    profileSynced: false,
  };
}

export function AuthProvider({ children }) {
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncWarning, setSyncWarning] = useState('');
  const registeringRef = useRef(false);

  const fetchBackendSession = useCallback(async (fbUser) => {
    if (!fbUser) {
      setUser(null);
      setSyncWarning('');
      return null;
    }

    try {
      const res = await api.get('/auth/session');
      const profile = { ...res.data.data, profileSynced: true };
      setUser(profile);
      setSyncWarning('');
      return profile;
    } catch (err) {
      const status = err?.response?.status;
      if (status === 503 || !err?.response) {
        setSyncWarning(
          err?.response?.data?.message ||
            'Backend Firestore profile sync is unavailable until Firebase Admin credentials are configured.'
        );
      }
      const fallback = buildFallbackUser(fbUser);
      setUser(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    clearTokens();

    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && registeringRef.current) {
        setLoading(false);
        return;
      }
      setFirebaseUser(fbUser);
      if (fbUser) {
        await fetchBackendSession(fbUser);
      } else {
        setUser(null);
        setSyncWarning('');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [fetchBackendSession]);

  const register = async ({ fullName, email, phone, password }) => {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured in client/.env.');
    }

    registeringRef.current = true;
    try {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateFirebaseAuthProfile(credential.user, { displayName: fullName });

      try {
        const res = await api.post('/auth/sync-profile', {
          fullName,
          phone,
        });
        const synced = { ...res.data.data, profileSynced: true };
        setFirebaseUser(credential.user);
        setUser(synced);
        setSyncWarning('');
        return synced;
      } catch (err) {
        setSyncWarning(
          err?.response?.data?.message ||
            'Account created in Firebase Auth, but Firestore profile sync is pending backend configuration.'
        );
        const fallback = { ...buildFallbackUser(credential.user), fullName, phone };
        setFirebaseUser(credential.user);
        setUser(fallback);
        return fallback;
      }
    } finally {
      registeringRef.current = false;
    }
  };

  const login = async ({ email, password, rememberMe = true }) => {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured in client/.env.');
    }

    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return fetchBackendSession(credential.user);
  };

  const logout = async () => {
    try {
      if (auth?.currentUser) {
        await api.post('/auth/logout').catch(() => {});
      }
    } finally {
      if (auth) {
        await signOut(auth);
      }
      clearTokens();
      setFirebaseUser(null);
      setUser(null);
      setSyncWarning('');
    }
  };

  const resetPassword = async (email) => {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured in client/.env.');
    }
    await sendPasswordResetEmail(auth, email);
  };

  const changePassword = async ({ currentPassword, newPassword }) => {
    if (!auth?.currentUser || !auth.currentUser.email) {
      throw new Error('You must be signed in to change your password.');
    }
    const cred = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, cred);
    await updatePassword(auth.currentUser, newPassword);
  };

  const refreshProfile = useCallback(async () => {
    if (!auth?.currentUser) return null;
    return fetchBackendSession(auth.currentUser);
  }, [fetchBackendSession]);

  const updateProfile = async (payload) => {
    const res = await api.put('/auth/profile', payload);
    if (auth?.currentUser && payload.fullName) {
      await updateFirebaseAuthProfile(auth.currentUser, { displayName: payload.fullName }).catch(() => {});
    }
    const updated = { ...res.data.data, profileSynced: true };
    setUser(updated);
    return updated;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        setUser,
        loading,
        syncWarning,
        isAuthenticated: Boolean(firebaseUser),
        register,
        login,
        logout,
        resetPassword,
        changePassword,
        refreshProfile,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
