import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Lock, Shield, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage } from '../services/api';
import './AuthPage.css';

export default function AuthPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode = searchParams.get('mode') === 'register' ? 'register' : 'login';
  const [mode, setMode] = useState(initialMode);

  const { login, register, resetPassword } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from?.pathname || '/dashboard';

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showLoginPass, setShowLoginPass] = useState(false);

  // Register form state
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegPass, setShowRegPass] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Forgot password modal state (Firebase email reset)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  useEffect(() => {
    setMode(searchParams.get('mode') === 'register' ? 'register' : 'login');
    setError('');
  }, [searchParams]);

  const switchMode = (next) => {
    setMode(next);
    setError('');
    setSearchParams(next === 'register' ? { mode: 'register' } : {});
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!loginEmail.trim() || !loginPassword) {
      setError('Please enter your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: loginEmail.trim(), password: loginPassword, rememberMe });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (regPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await register({
        fullName: fullName.trim(),
        email: regEmail.trim(),
        phone: phone.trim(),
        password: regPassword,
        confirmPassword,
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendResetEmail = async (e) => {
    e.preventDefault();
    setForgotErr('');
    setForgotMsg('');
    setForgotBusy(true);
    try {
      await resetPassword(forgotEmail.trim());
      setForgotMsg(
        'If an account matches that email, Firebase has sent a password reset link. Check your inbox.'
      );
    } catch (err) {
      setForgotErr(extractErrorMessage(err));
    } finally {
      setForgotBusy(false);
    }
  };

  return (
    <div className="hz-auth-shell">
      <section className="hz-auth-left">
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: 12, alignSelf: 'flex-start' }}>
          <span
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: 'var(--hz-royal-lavender)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Shield size={20} />
          </span>
          <div>
            <div style={{ fontFamily: 'var(--hz-font-display)', fontWeight: 600, fontSize: 18 }}>
              HerZone
            </div>
            <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>Adaptive Safety</div>
          </div>
        </Link>

        <div style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div>
            <h1 className="hz-auth-hero-title">
              {mode === 'login' ? 'Welcome Back!' : 'Join HerZone'}
            </h1>
            <p style={{ fontSize: 16, color: 'var(--hz-text-secondary)', marginTop: 8 }}>
              Your safety journey starts here. Private, consent-first travel monitoring with your trusted circle.
            </p>
          </div>

          <div className="hz-card-sub" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <ShieldCheck size={18} color="var(--hz-success-green)" />
              <span style={{ fontWeight: 600, fontSize: 14 }}>Privacy-Preserving Architecture</span>
            </div>
            <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>
              Location updates are collected and shared with your selected contacts strictly while a journey is active.
            </p>
          </div>
        </div>

        <div style={{ fontSize: 12, color: 'var(--hz-muted-grey)' }}>
          Protected with bcrypt password hashing and JWT session authentication.
        </div>
      </section>

      <main className="hz-auth-right">
        <div className="hz-card hz-auth-card">
          {mode === 'login' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <h2 style={{ fontSize: 22 }}>Sign in to HerZone</h2>
                <p style={{ color: 'var(--hz-text-secondary)', marginTop: 4 }}>
                  Access your dashboard, contacts, and live journey tools.
                </p>
              </div>

              {error && (
                <div className="hz-alert hz-alert-error" role="alert">
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="hz-field">
                  <label htmlFor="login-email" className="hz-label">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    className="hz-input"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>

                <div className="hz-field">
                  <label htmlFor="login-password" className="hz-label">
                    Password
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="login-password"
                      type={showLoginPass ? 'text' : 'password'}
                      className="hz-input"
                      style={{ paddingRight: 48 }}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showLoginPass ? 'Hide password' : 'Show password'}
                      onClick={() => setShowLoginPass((v) => !v)}
                      style={{
                        position: 'absolute',
                        right: 2,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: 44,
                        height: 44,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--hz-muted-grey)',
                      }}
                    >
                      {showLoginPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>Remember me</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      setForgotEmail(loginEmail);
                      setForgotErr('');
                      setForgotMsg('');
                      setForgotOpen(true);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--hz-royal-lavender)',
                      fontWeight: 600,
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    Forgot password?
                  </button>
                </div>

                <button type="submit" className="hz-btn hz-btn-primary" disabled={submitting}>
                  <Lock size={16} />
                  <span>{submitting ? 'Signing in...' : 'Login'}</span>
                </button>
              </form>

              <p style={{ textAlign: 'center', fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--hz-royal-lavender)',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Create Account
                </button>
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <h2 style={{ fontSize: 22 }}>Create your account</h2>
                <p style={{ color: 'var(--hz-text-secondary)', marginTop: 4 }}>
                  Set up your private safety profile in under a minute.
                </p>
              </div>

              {error && (
                <div className="hz-alert hz-alert-error" role="alert">
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleRegisterSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="hz-field">
                  <label htmlFor="reg-name" className="hz-label">
                    Full name
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    className="hz-input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Maya Lin"
                    required
                  />
                </div>

                <div className="hz-field">
                  <label htmlFor="reg-email" className="hz-label">
                    Email address
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    className="hz-input"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>

                <div className="hz-field">
                  <label htmlFor="reg-phone" className="hz-label">
                    Phone number
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    className="hz-input"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    required
                  />
                </div>

                <div className="hz-field">
                  <label htmlFor="reg-password" className="hz-label">
                    Password
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="reg-password"
                      type={showRegPass ? 'text' : 'password'}
                      className="hz-input"
                      style={{ paddingRight: 48 }}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      aria-label={showRegPass ? 'Hide password' : 'Show password'}
                      onClick={() => setShowRegPass((v) => !v)}
                      style={{
                        position: 'absolute',
                        right: 2,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: 44,
                        height: 44,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--hz-muted-grey)',
                      }}
                    >
                      {showRegPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div className="hz-field">
                  <label htmlFor="reg-confirm" className="hz-label">
                    Confirm password
                  </label>
                  <input
                    id="reg-confirm"
                    type="password"
                    className="hz-input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    required
                  />
                </div>

                <button type="submit" className="hz-btn hz-btn-primary" style={{ marginTop: 4 }} disabled={submitting}>
                  <span>{submitting ? 'Creating account...' : 'Create Account'}</span>
                </button>
              </form>

              <p style={{ textAlign: 'center', fontSize: 13, color: 'var(--hz-text-secondary)' }}>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--hz-royal-lavender)',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Sign in
                </button>
              </p>
            </div>
          )}
        </div>
      </main>

      {forgotOpen && (
        <div className="hz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="forgot-title">
          <div className="hz-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 id="forgot-title" style={{ fontSize: 18 }}>
                Reset Password
              </h3>
              <button
                type="button"
                aria-label="Close reset password dialog"
                onClick={() => setForgotOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, minWidth: 44, minHeight: 44 }}
              >
                ×
              </button>
            </div>

            {forgotErr && <div className="hz-alert hz-alert-error">{forgotErr}</div>}
            {forgotMsg && <div className="hz-alert hz-alert-success">{forgotMsg}</div>}

            <form onSubmit={handleSendResetEmail} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="hz-field">
                <label htmlFor="forgot-email" className="hz-label">
                  Registered Email Address
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  className="hz-input"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  required
                />
              </div>
              <p style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                Firebase Authentication will send a password reset link to your registered email address.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="hz-btn hz-btn-secondary" onClick={() => setForgotOpen(false)}>
                  Close
                </button>
                <button type="submit" className="hz-btn hz-btn-primary" disabled={forgotBusy}>
                  {forgotBusy ? 'Sending...' : 'Send Reset Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
