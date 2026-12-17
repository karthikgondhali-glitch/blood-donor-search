import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { BloodDropLogo } from './BloodDropLogo';

export interface AuthUser {
  id: number;
  name: string;
  role: 'donor' | 'searcher' | 'blood_bank' | 'admin';
  accountType?: 'user' | 'blood_bank' | 'admin';
  verificationStatus?: 'pending' | 'verified' | 'rejected';
  accountStatus?: 'active' | 'suspended';
}

interface NavbarProps {
  currentPath: string;
  user: AuthUser | null;
  onNavigate: (to: string) => void;
  onLogout: () => void;
}

export function getDashboardPathForUser(user: AuthUser | null): string {
  if (!user) return '/login';
  if (user.role === 'blood_bank') return '/blood-bank/dashboard';
  if (user.role === 'admin') return '/admin/dashboard';
  return '/dashboard';
}

export function Navbar({ currentPath, user, onNavigate, onLogout }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, to: string) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigate(to);
  };

  const navLinks = [
    { label: 'Home', to: '/', active: currentPath === '/' },
    {
      label: 'Find Donors',
      to: '/search',
      active: currentPath.startsWith('/search') || currentPath.startsWith('/donor/'),
    },
    {
      label: 'Find Blood Banks',
      to: '/blood-banks',
      active: currentPath === '/blood-banks' || currentPath.startsWith('/blood-banks/'),
    },
    {
      label: 'Urgent Requests',
      to: '/urgent-request',
      active: currentPath === '/urgent-request',
    },
  ];

  const dashboardPath = getDashboardPathForUser(user);
  const dashboardLabel =
    user?.role === 'blood_bank'
      ? 'Bank Dashboard'
      : user?.role === 'admin'
        ? 'Admin Dashboard'
        : 'Dashboard';

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-rose-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-18 flex items-center justify-between gap-6">
        {/* Zone 1: Brand Lockup */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9F1239] rounded-lg"
        >
          <BloodDropLogo className="w-8 h-8 shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-gray-900">
            LifeShare <span className="text-[#9F1239]">BloodConnect</span>
          </span>
        </a>

        {/* Zone 2: Center Navigation */}
        <nav aria-label="Main navigation" className="hidden xl:flex items-center gap-6">
          {navLinks.map((link) => (
            <a
              key={link.label}
              href={link.to}
              onClick={(e) => handleLinkClick(e, link.to)}
              className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                link.active
                  ? 'text-[#9F1239] border-[#9F1239]'
                  : 'text-gray-600 border-transparent hover:text-[#9F1239] hover:border-rose-200'
              }`}
            >
              {link.label}
            </a>
          ))}
        </nav>

        {/* Zone 3: Primary Action(s) */}
        <div className="hidden xl:flex items-center gap-2.5 shrink-0">
          {user ? (
            <>
              <a
                href={dashboardPath}
                onClick={(e) => handleLinkClick(e, dashboardPath)}
                className="px-4 py-2 text-sm font-medium text-gray-800 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors whitespace-nowrap shrink-0"
              >
                {dashboardLabel}
              </a>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onLogout();
                }}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              <a
                href="/login"
                onClick={(e) => handleLinkClick(e, '/login')}
                className="px-4 py-2 text-sm font-medium text-gray-700 hover:text-[#9F1239] transition-colors whitespace-nowrap shrink-0"
              >
                Login
              </a>
              <a
                href="/blood-bank/register"
                onClick={(e) => handleLinkClick(e, '/blood-bank/register')}
                className="px-4 py-2 text-sm font-medium text-gray-800 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors whitespace-nowrap shrink-0"
              >
                Register Blood Bank
              </a>
              <a
                href="/register/donor"
                onClick={(e) => handleLinkClick(e, '/register/donor')}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors shadow-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                Register as Donor
              </a>
            </>
          )}
        </div>

        {/* Mobile Toggle */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          className="xl:hidden inline-flex items-center justify-center p-2.5 rounded-lg text-gray-700 hover:bg-rose-50 hover:text-[#9F1239] transition-colors cursor-pointer"
        >
          {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="xl:hidden border-t border-rose-100 bg-white px-4 py-4 space-y-2">
          <nav aria-label="Mobile navigation" className="flex flex-col space-y-1">
            {navLinks.map((link) => (
              <a
                key={link.label}
                href={link.to}
                onClick={(e) => handleLinkClick(e, link.to)}
                className={`px-3 py-2.5 rounded-lg text-sm font-medium ${
                  link.active
                    ? 'bg-[#FFF1F2] text-[#9F1239]'
                    : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                {link.label}
              </a>
            ))}
            <a
              href="/blood-bank/login"
              onClick={(e) => handleLinkClick(e, '/blood-bank/login')}
              className="px-3 py-2.5 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Blood Bank Login
            </a>
            <a
              href="/admin"
              onClick={(e) => handleLinkClick(e, '/admin')}
              className="px-3 py-2.5 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Admin Portal
            </a>
          </nav>
          <div className="pt-3 border-t border-gray-100 flex flex-col gap-2">
            {user ? (
              <>
                <a
                  href={dashboardPath}
                  onClick={(e) => handleLinkClick(e, dashboardPath)}
                  className="w-full text-center px-4 py-2.5 text-sm font-medium text-gray-800 border border-gray-300 rounded-full hover:border-[#9F1239]"
                >
                  {dashboardLabel}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onLogout();
                  }}
                  className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] cursor-pointer"
                >
                  Logout
                </button>
              </>
            ) : (
              <>
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="w-full text-center px-4 py-2.5 text-sm font-medium text-gray-800 border border-gray-300 rounded-full hover:border-[#9F1239]"
                >
                  Donor / Searcher Login
                </a>
                <a
                  href="/blood-bank/register"
                  onClick={(e) => handleLinkClick(e, '/blood-bank/register')}
                  className="w-full text-center px-4 py-2.5 text-sm font-medium text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2]"
                >
                  Register Blood Bank
                </a>
                <a
                  href="/register/donor"
                  onClick={(e) => handleLinkClick(e, '/register/donor')}
                  className="w-full text-center px-4 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337]"
                >
                  Register as Donor
                </a>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
