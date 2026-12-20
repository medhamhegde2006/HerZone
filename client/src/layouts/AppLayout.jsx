import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  History,
  LayoutDashboard,
  LogOut,
  MapPinPlus,
  Menu,
  Settings,
  Shield,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSafety } from '../context/SafetyContext';
import { getInitials } from '../utils/format';
import CheckInModal from '../components/CheckInModal';
import SosModal from '../components/SosModal';
import './AppLayout.css';

const PAGE_META = {
  '/dashboard': {
    title: 'Heyyy! Welcome back.',
    subtitle: "Your safety matters. Let's make every journey safer.",
  },
  '/start-journey': {
    title: 'Plan Your Journey',
    subtitle: 'A safer journey starts with a little preparation.',
  },
  '/contacts': {
    title: 'Emergency Contacts',
    subtitle: 'Manage the people you trust during your journeys.',
  },
  '/history': {
    title: 'Journey History',
    subtitle: 'Review your previous journeys, safety check-ins, and events.',
  },
  '/notifications': {
    title: 'Notifications & Check-ins',
    subtitle: 'Real-time safety alerts, journey updates, and check-in history.',
  },
  '/profile': {
    title: 'My Profile',
    subtitle: 'Manage your personal details and emergency identification.',
  },
  '/settings': {
    title: 'Settings',
    subtitle: 'Control your account security, notifications, and privacy preferences.',
  },
};

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { unreadCount } = useSafety();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const meta = PAGE_META[location.pathname] || PAGE_META['/dashboard'];

  const handleLogout = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/start-journey', label: 'Start Journey', icon: MapPinPlus },
    { to: '/contacts', label: 'Emergency Contacts', icon: Users },
    { to: '/history', label: 'Journey History', icon: History },
    { to: '/notifications', label: 'Notifications', icon: Bell, badge: unreadCount },
    { to: '/profile', label: 'Profile', icon: User },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const renderAvatar = (size = 40) => (
    <span className="hz-avatar" style={{ width: size, height: size }}>
      {user?.profilePhotoUrl ? (
        <img src={user.profilePhotoUrl} alt={user.fullName} />
      ) : (
        getInitials(user?.fullName)
      )}
    </span>
  );

  return (
    <div className="hz-shell">
      {mobileMenuOpen && (
        <div
          className="hz-sidebar-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`hz-sidebar ${mobileMenuOpen ? 'open' : ''}`}
        aria-label="Primary Navigation"
      >
        <div className="hz-sidebar-top">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <NavLink
              to="/dashboard"
              className="hz-brand"
              onClick={() => setMobileMenuOpen(false)}
            >
              <span className="hz-brand-icon">
                <Shield size={20} />
              </span>
              <div>
                <div className="hz-brand-title">HerZone</div>
                <div className="hz-brand-subtitle">Adaptive Safety</div>
              </div>
            </NavLink>

            <button
              type="button"
              className="hz-icon-btn hz-mobile-only"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
            >
              <X size={18} />
            </button>
          </div>

          <nav className="hz-nav">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) => `hz-nav-link ${isActive ? 'active' : ''}`}
                >
                  <span className="hz-nav-link-inner">
                    <Icon size={18} />
                    <span>{item.label}</span>
                  </span>
                  {item.badge > 0 && (
                    <span className="hz-nav-badge tabular-nums">{item.badge}</span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="hz-sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 6px' }}>
            {renderAvatar(38)}
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 13,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {user?.fullName}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--hz-text-secondary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {user?.email}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="hz-nav-link"
            style={{ border: 'none', background: 'transparent', width: '100%', cursor: 'pointer' }}
          >
            <span className="hz-nav-link-inner">
              <LogOut size={18} />
              <span>Logout</span>
            </span>
          </button>
        </div>
      </aside>

      <div className="hz-main-col">
        <header className="hz-topbar">
          <div className="hz-topbar-inner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <button
                type="button"
                className="hz-icon-btn hz-mobile-only"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
              >
                <Menu size={20} />
              </button>
              <div style={{ minWidth: 0 }}>
                <h1 className="hz-topbar-title">{meta.title}</h1>
                <p className="hz-topbar-subtitle">{meta.subtitle}</p>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
              <button
                type="button"
                className="hz-icon-btn"
                aria-label={`View ${unreadCount} unread notifications`}
                onClick={() => navigate('/notifications')}
              >
                <Bell size={18} />
                {unreadCount > 0 && <span className="hz-notif-dot" aria-hidden="true" />}
              </button>

              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="hz-profile-pill"
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                >
                  {renderAvatar(32)}
                  <span className="hz-profile-pill-name">{user?.fullName}</span>
                  <ChevronDown size={15} color="var(--hz-muted-grey)" />
                </button>

                {profileMenuOpen && (
                  <div className="hz-dropdown" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="hz-dropdown-item"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate('/profile');
                      }}
                    >
                      <User size={16} color="var(--hz-royal-lavender)" />
                      <span>View Profile</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="hz-dropdown-item"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate('/settings');
                      }}
                    >
                      <Settings size={16} color="var(--hz-royal-lavender)" />
                      <span>Safety Settings</span>
                    </button>
                    <div style={{ borderTop: '1px solid var(--hz-neutral-90)', margin: '4px 0' }} />
                    <button
                      type="button"
                      role="menuitem"
                      className="hz-dropdown-item"
                      onClick={handleLogout}
                    >
                      <LogOut size={16} />
                      <span>Logout</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="hz-content">
          <div className="hz-content-inner">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Global Real-time Safety Overlays */}
      <CheckInModal />
      <SosModal />
    </div>
  );
}
