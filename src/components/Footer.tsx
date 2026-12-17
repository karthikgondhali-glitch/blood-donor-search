import { BloodDropLogo } from './BloodDropLogo';
import { getDashboardPathForUser, type AuthUser } from './Navbar';

interface FooterProps {
  user: AuthUser | null;
  onNavigate: (to: string) => void;
}

export function Footer({ user, onNavigate }: FooterProps) {
  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, to: string) => {
    e.preventDefault();
    onNavigate(to);
  };

  const dashboardPath = getDashboardPathForUser(user);

  return (
    <footer className="bg-[#1F2937] text-gray-300 border-t border-gray-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand Summary */}
          <div>
            <a
              href="/"
              onClick={(e) => handleLink(e, '/')}
              className="inline-flex items-center gap-2.5 text-white font-display font-bold text-lg"
            >
              <BloodDropLogo className="w-8 h-8" />
              <span>LifeShare BloodConnect</span>
            </a>
            <p className="mt-4 text-sm text-gray-400 leading-relaxed max-w-sm">
              Connecting voluntary blood donors and verified blood banks with patients and families in need through city-based search and availability updates.
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Quick Links</h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a href="/" onClick={(e) => handleLink(e, '/')} className="hover:text-white transition-colors">
                  Home
                </a>
              </li>
              <li>
                <a href="/search" onClick={(e) => handleLink(e, '/search')} className="hover:text-white transition-colors">
                  Find Donors
                </a>
              </li>
              <li>
                <a href="/urgent-request" onClick={(e) => handleLink(e, '/urgent-request')} className="hover:text-white transition-colors">
                  Urgent Requests
                </a>
              </li>
              <li>
                <a href="/register/donor" onClick={(e) => handleLink(e, '/register/donor')} className="hover:text-white transition-colors">
                  Register as Donor
                </a>
              </li>
              <li>
                <a href="/register/searcher" onClick={(e) => handleLink(e, '/register/searcher')} className="hover:text-white transition-colors">
                  Register as Searcher
                </a>
              </li>
              <li>
                {user ? (
                  <a href={dashboardPath} onClick={(e) => handleLink(e, dashboardPath)} className="hover:text-white transition-colors">
                    Dashboard
                  </a>
                ) : (
                  <a href="/login" onClick={(e) => handleLink(e, '/login')} className="hover:text-white transition-colors">
                    Donor Login
                  </a>
                )}
              </li>
            </ul>
          </div>

          {/* Blood Banks & Verification */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Blood Banks</h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a href="/blood-banks" onClick={(e) => handleLink(e, '/blood-banks')} className="hover:text-white transition-colors">
                  Find Blood Banks
                </a>
              </li>
              <li>
                <a href="/blood-bank/register" onClick={(e) => handleLink(e, '/blood-bank/register')} className="hover:text-white transition-colors">
                  Register Blood Bank
                </a>
              </li>
              <li>
                <a href="/blood-bank/login" onClick={(e) => handleLink(e, '/blood-bank/login')} className="hover:text-white transition-colors">
                  Blood Bank Login
                </a>
              </li>
              <li>
                <a href="/admin" onClick={(e) => handleLink(e, '/admin')} className="hover:text-white transition-colors">
                  Admin Portal
                </a>
              </li>
            </ul>
          </div>

          {/* Contact Information */}
          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-4">Safety &amp; Privacy</h3>
            <p className="text-sm text-gray-400 leading-relaxed">
              Donor phone numbers and emails are protected behind authenticated accounts. Only administrator-verified blood banks appear in public search.
            </p>
            <p className="mt-3 text-sm text-gray-400">
              For medical emergencies, call your nearest hospital blood bank directly. Crossmatching is required before transfusion.
            </p>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-gray-400">
          <p>&copy; 2026 LifeShare BloodConnect. All rights reserved.</p>
          <p>Blood Donor Finder Platform</p>
        </div>
      </div>
    </footer>
  );
}
