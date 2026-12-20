import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  History,
  MapPin,
  Navigation,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import './LandingPage.css';

export default function LandingPage() {
  const { isAuthenticated } = useAuth();

  const features = [
    {
      icon: Navigation,
      title: 'Live Location Sharing',
      desc: 'Share your live coordinates with selected trusted contacts strictly while your journey is active.',
    },
    {
      icon: ShieldCheck,
      title: 'Two-Minute Safety Check-ins',
      desc: 'If your expected arrival passes or an abnormality is detected, respond within two minutes or alerts escalate automatically.',
    },
    {
      icon: ShieldAlert,
      title: 'Emergency SOS',
      desc: 'Trigger an immediate emergency event with a brief accidental-tap undo window and contact notification logs.',
      danger: true,
    },
    {
      icon: Users,
      title: 'Trusted Emergency Contacts',
      desc: 'Choose specific contacts for each trip and manage primary responders in one place.',
    },
    {
      icon: MapPin,
      title: 'Adaptive Journey Monitoring',
      desc: 'Detect potential route deviations and prolonged unexpected stops using configurable thresholds.',
    },
    {
      icon: History,
      title: 'Journey & Alert History',
      desc: 'Review completed trips, safety check-in records, and notification delivery statuses.',
    },
  ];

  const steps = [
    {
      icon: MapPin,
      title: 'Plan your journey',
      desc: 'Set your starting point, destination, travel mode, and expected arrival window.',
    },
    {
      icon: Users,
      title: 'Select trusted contacts',
      desc: 'Choose which emergency contacts may view your active journey updates.',
    },
    {
      icon: Navigation,
      title: 'Share while traveling',
      desc: 'Location updates stream securely via Cloud Firestore to only your selected contacts while active.',
    },
    {
      icon: CheckCircle2,
      title: 'Arrive & auto-stop',
      desc: 'Ending your journey stops location sharing and cancels pending check-in timers.',
    },
  ];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="hz-landing-nav">
        <div className="hz-landing-container hz-landing-header-inner">
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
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
            </div>
          </Link>

          <nav className="hz-landing-links" aria-label="Landing Navigation">
            <a href="#features" style={{ fontSize: 13, fontWeight: 500, color: 'var(--hz-text-secondary)' }}>
              Features
            </a>
            <a href="#how-it-works" style={{ fontSize: 13, fontWeight: 500, color: 'var(--hz-text-secondary)' }}>
              How It Works
            </a>
            <a href="#privacy" style={{ fontSize: 13, fontWeight: 500, color: 'var(--hz-text-secondary)' }}>
              Privacy &amp; Limitations
            </a>
          </nav>

          <div className="hz-landing-actions">
            {isAuthenticated ? (
              <Link to="/dashboard" className="hz-btn hz-btn-primary">
                <span>Go to Dashboard</span>
                <ArrowRight size={16} />
              </Link>
            ) : (
              <>
                <Link to="/auth" className="hz-btn hz-btn-secondary">
                  Login
                </Link>
                <Link to="/auth?mode=register" className="hz-btn hz-btn-primary">
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main style={{ flex: 1 }}>
        <section className="hz-landing-hero">
          <div className="hz-landing-hero-grid">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <span className="hz-badge hz-badge-primary" style={{ alignSelf: 'flex-start' }}>
                <ShieldCheck size={14} />
                <span>Privacy-Preserving Adaptive Travel Safety</span>
              </span>

              <h1 className="hz-landing-hero-title">
                Your Journey. Your Safety. Our Priority.
              </h1>

              <p style={{ fontSize: 16, color: 'var(--hz-text-secondary)', maxWidth: 540 }}>
                HerZone helps you plan safer trips with live active-journey location sharing,
                trusted emergency contacts, automated two-minute safety check-ins, and one-tap SOS
                alerting.
              </p>

              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', paddingTop: 4 }}>
                <Link
                  to={isAuthenticated ? '/dashboard' : '/auth?mode=register'}
                  className="hz-btn hz-btn-primary"
                  style={{ padding: '12px 24px' }}
                >
                  <span>{isAuthenticated ? 'Open Dashboard' : 'Get Started'}</span>
                  <ArrowRight size={17} />
                </Link>
                <a href="#features" className="hz-btn hz-btn-secondary" style={{ padding: '12px 24px' }}>
                  Explore Features
                </a>
              </div>
            </div>

            <div className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontWeight: 600, fontFamily: 'var(--hz-font-display)' }}>
                  Active Journey Protection Model
                </span>
                <span className="hz-badge hz-badge-success">Consent-First</span>
              </div>

              <div className="hz-card-sub" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Navigation size={20} color="var(--hz-royal-lavender)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Scoped Live Location Sharing</div>
                  <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                    Active only between Start Journey and Stop Journey
                  </div>
                </div>
              </div>

              <div className="hz-card-sub" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Clock size={20} color="var(--hz-royal-lavender)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Backend 2-Minute Check-in Escalation</div>
                  <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                    Server-enforced timer triggers alerts if unanswered
                  </div>
                </div>
              </div>

              <div className="hz-card-sub" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <ShieldAlert size={20} color="var(--hz-emergency-red)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Transparent Emergency Logging</div>
                  <div style={{ fontSize: 12, color: 'var(--hz-text-secondary)' }}>
                    Records real notification delivery status for every contact
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="hz-landing-section hz-landing-section-white">
          <div className="hz-landing-container" style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
            <div>
              <h2 style={{ fontSize: 26, fontWeight: 600 }}>Designed for calm, dependable protection</h2>
              <p style={{ color: 'var(--hz-text-secondary)', marginTop: 6 }}>
                Essential safety tools built to keep you in control of your route, privacy, and emergency circle.
              </p>
            </div>

            <div className="hz-grid-3">
              {features.map((f) => {
                const Icon = f.icon;
                return (
                  <article key={f.title} className="hz-card-sub" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <span
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 10,
                        background: f.danger ? 'var(--hz-error-95)' : 'var(--hz-primary-90)',
                        color: f.danger ? 'var(--hz-emergency-red)' : 'var(--hz-primary-30)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Icon size={20} />
                    </span>
                    <h3 style={{ fontSize: 16 }}>{f.title}</h3>
                    <p style={{ color: 'var(--hz-text-secondary)', fontSize: 14 }}>{f.desc}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="hz-landing-section">
          <div className="hz-landing-container" style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
            <div>
              <h2 style={{ fontSize: 26, fontWeight: 600 }}>How HerZone Works</h2>
              <p style={{ color: 'var(--hz-text-secondary)', marginTop: 6 }}>
                Four clear steps from planning your route to arriving safely.
              </p>
            </div>

            <div className="hz-grid-4">
              {steps.map((s, idx) => {
                const Icon = s.icon;
                return (
                  <div key={s.title} className="hz-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: '50%',
                        background: 'var(--hz-royal-lavender)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Icon size={18} />
                    </span>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--hz-royal-lavender)' }}>
                      STEP {idx + 1}
                    </div>
                    <h3 style={{ fontSize: 15 }}>{s.title}</h3>
                    <p style={{ fontSize: 13, color: 'var(--hz-text-secondary)' }}>{s.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="privacy" className="hz-landing-section hz-landing-section-white">
          <div className="hz-landing-container">
            <div className="hz-alert hz-alert-info" style={{ padding: 20 }}>
              <Shield size={20} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <strong style={{ fontSize: 14 }}>Transparency &amp; Browser Limitations</strong>
                <span>
                  HerZone does not guarantee personal safety or automatically contact police, ambulance, or
                  public emergency services. Browser-based geolocation and real-time alerts require granted
                  location permissions, active internet connectivity, and the application remaining open in
                  the browser.
                </span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="hz-landing-footer">
        <div
          className="hz-landing-container"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            fontSize: 13,
            color: 'var(--hz-text-secondary)',
          }}
        >
          <span>HerZone — A Privacy-Preserving Adaptive Safety Journey and Emergency Response System</span>
          <div style={{ display: 'flex', gap: 16 }}>
            <Link to="/auth" style={{ color: 'var(--hz-royal-lavender)', fontWeight: 500 }}>
              Login
            </Link>
            <Link to="/auth?mode=register" style={{ color: 'var(--hz-royal-lavender)', fontWeight: 500 }}>
              Register
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
