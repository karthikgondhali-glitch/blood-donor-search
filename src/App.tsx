import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Footer } from './components/Footer';
import { getDashboardPathForUser, Navbar, type AuthUser } from './components/Navbar';
import {
  subscribeForegroundPushAlerts,
  type ForegroundUrgentAlert,
} from './lib/firebasePushClient';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { BloodBankDashboardPage } from './pages/BloodBankDashboardPage';
import { BloodBankDetailsPage } from './pages/BloodBankDetailsPage';
import { BloodBankLoginPage } from './pages/BloodBankLoginPage';
import { BloodBankRegisterPage } from './pages/BloodBankRegisterPage';
import { BloodBankSearchPage } from './pages/BloodBankSearchPage';
import { DashboardPage } from './pages/DashboardPage';
import { DonorDetailsPage } from './pages/DonorDetailsPage';
import { HomePage, type PlatformStats } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RegisterDonorPage } from './pages/RegisterDonorPage';
import { RegisterSearcherPage } from './pages/RegisterSearcherPage';
import { SearchPage } from './pages/SearchPage';
import { UrgentRequestPage } from './pages/UrgentRequestPage';

interface FlashMessage {
  type: 'success' | 'error';
  text: string;
}

export default function App() {
  const [locationUrl, setLocationUrl] = useState(
    () => `${window.location.pathname}${window.location.search}${window.location.hash}`
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [flash, setFlash] = useState<FlashMessage | null>(null);
  const [pushAlert, setPushAlert] = useState<ForegroundUrgentAlert | null>(null);
  const [pushListenerVersion, setPushListenerVersion] = useState(0);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch('/api/stats');
      if (!res.ok) throw new Error('Unable to load donor statistics.');
      const data = (await res.json()) as PlatformStats;
      setStats(data);
      setStatsError(null);
    } catch {
      setStatsError('Live statistics temporarily unavailable.');
    }
  }, []);

  const loadCurrentUser = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { user: AuthUser | null };
        setUser(data.user);
      }
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void loadStats();
    void loadCurrentUser();
  }, [loadStats, loadCurrentUser]);

  useEffect(() => {
    const onPopState = () => {
      setLocationUrl(`${window.location.pathname}${window.location.search}${window.location.hash}`);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Listen for foreground FCM messages even when logged out so subscribed
  // browsers still receive matching urgent blood alerts while visiting the site.
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    void subscribeForegroundPushAlerts((alert) => {
      if (!active) return;
      const current = userRef.current;
      // Keep donor and blood bank foreground alerts strictly separated when signed in.
      if (current?.role === 'blood_bank' && alert.audience === 'donor') return;
      if ((current?.role === 'donor' || current?.role === 'searcher') && alert.audience === 'blood_bank') {
        return;
      }
      setPushAlert(alert);
    }).then((unsub) => {
      if (active) {
        unsubscribe = unsub;
      } else {
        unsub();
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [pushListenerVersion]);

  const showFlash = useCallback((type: 'success' | 'error', text: string) => {
    setFlash({ type, text });
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    if (to === '/logout') {
      void (async () => {
        // Intentionally preserve FCM token and service worker registration on
        // logout so donors keep receiving matching urgent blood push alerts.
        await fetch('/api/auth/logout', { method: 'POST' });
        setUser(null);
        setFlash({ type: 'success', text: 'You have logged out successfully.' });
        window.history.pushState({}, '', '/');
        setLocationUrl('/');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })();
      return;
    }

    const [pathAndQuery, hash] = to.split('#');
    const target = to || '/';
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== target) {
      if (options?.replace) {
        window.history.replaceState({}, '', target);
      } else {
        window.history.pushState({}, '', target);
      }
    }
    setLocationUrl(target);

    if (hash) {
      setTimeout(() => {
        const el = document.getElementById(hash);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else if (!pathAndQuery.startsWith('/search')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0 });
    }
  }, []);

  const handleLogout = useCallback(() => {
    navigate('/logout');
  }, [navigate]);

  const handleLoginSuccess = useCallback(
    (loggedInUser: AuthUser, message: string, nextPath: string) => {
      setUser(loggedInUser);
      setFlash({ type: 'success', text: message });
      const resolvedNext =
        !nextPath || nextPath === '/dashboard' ? getDashboardPathForUser(loggedInUser) : nextPath;
      navigate(resolvedNext);
    },
    [navigate]
  );

  const [pathOnly, rest = ''] = locationUrl.split('?');
  const pathname = pathOnly.split('#')[0] || '/';
  const queryString = rest.split('#')[0] || '';
  const donorMatch = /^\/donor\/(\d+)$/.exec(pathname);
  const bloodBankMatch = /^\/blood-banks\/(\d+)$/.exec(pathname);
  const isAdminRoute =
    pathname === '/admin' ||
    pathname === '/admin/login' ||
    pathname === '/admin/setup' ||
    pathname === '/admin/dashboard';

  return (
    <div className="min-h-screen flex flex-col bg-white text-gray-800">
      <Navbar
        currentPath={pathname}
        user={user}
        onNavigate={navigate}
        onLogout={handleLogout}
      />

      {pushAlert && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 rounded-xl text-sm bg-[#9F1239] text-white shadow-sm"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-100 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">{pushAlert.title}</p>
                <p className="text-rose-100 text-xs sm:text-sm mt-0.5">{pushAlert.body}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
              <a
                href={pushAlert.url}
                onClick={(e) => {
                  e.preventDefault();
                  const target = pushAlert.url;
                  setPushAlert(null);
                  navigate(target);
                }}
                className="px-4 py-1.5 text-xs font-semibold bg-white text-[#9F1239] rounded-full hover:bg-rose-50 transition-colors whitespace-nowrap"
              >
                View Request
              </a>
              <button
                type="button"
                onClick={() => setPushAlert(null)}
                aria-label="Dismiss urgent alert"
                className="text-xs font-semibold text-rose-100 hover:text-white underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {flash && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="status"
            className={`flex items-center justify-between gap-4 px-4 py-3 rounded-xl text-sm font-medium border ${
              flash.type === 'success'
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                : 'bg-rose-50 text-rose-900 border-rose-200'
            }`}
          >
            <span>{flash.text}</span>
            <button
              type="button"
              onClick={() => setFlash(null)}
              aria-label="Dismiss message"
              className="text-xs font-semibold underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {pathname === '/' && (
          <HomePage stats={stats} statsError={statsError} onNavigate={navigate} />
        )}
        {pathname === '/search' && (
          <SearchPage queryString={queryString} onNavigate={navigate} />
        )}
        {pathname === '/register/donor' && (
          <RegisterDonorPage
            queryString={queryString}
            onNavigate={navigate}
            onFlash={showFlash}
            onStatsRefresh={() => void loadStats()}
            onPushEnabled={() => setPushListenerVersion((v) => v + 1)}
          />
        )}
        {pathname === '/register/searcher' && (
          <RegisterSearcherPage
            queryString={queryString}
            onNavigate={navigate}
            onFlash={showFlash}
          />
        )}
        {pathname === '/login' && (
          <LoginPage
            queryString={queryString}
            onNavigate={navigate}
            onLoginSuccess={handleLoginSuccess}
          />
        )}
        {pathname === '/dashboard' && (
          <DashboardPage
            user={user}
            authChecked={authChecked}
            onNavigate={navigate}
            onFlash={showFlash}
            onStatsRefresh={() => void loadStats()}
            onPushEnabled={() => setPushListenerVersion((v) => v + 1)}
          />
        )}
        {pathname === '/urgent-request' && (
          <UrgentRequestPage user={user} onNavigate={navigate} onFlash={showFlash} />
        )}
        {donorMatch && (
          <DonorDetailsPage
            donorId={donorMatch[1]}
            user={user}
            authChecked={authChecked}
            onNavigate={navigate}
            onFlash={showFlash}
          />
        )}
        {pathname === '/blood-banks' && (
          <BloodBankSearchPage queryString={queryString} onNavigate={navigate} />
        )}
        {bloodBankMatch && (
          <BloodBankDetailsPage
            bankId={bloodBankMatch[1]}
            user={user}
            onNavigate={navigate}
            onFlash={showFlash}
          />
        )}
        {pathname === '/blood-bank/register' && (
          <BloodBankRegisterPage onNavigate={navigate} onFlash={showFlash} />
        )}
        {pathname === '/blood-bank/login' && (
          <BloodBankLoginPage onNavigate={navigate} onLoginSuccess={handleLoginSuccess} />
        )}
        {pathname === '/blood-bank/dashboard' && (
          <BloodBankDashboardPage
            user={user}
            authChecked={authChecked}
            onNavigate={navigate}
            onFlash={showFlash}
            onProfileSynced={() => void loadCurrentUser()}
            onPushEnabled={() => setPushListenerVersion((v) => v + 1)}
          />
        )}
        {isAdminRoute && (
          <AdminDashboardPage
            currentPath={pathname}
            user={user}
            authChecked={authChecked}
            onNavigate={navigate}
            onLoginSuccess={handleLoginSuccess}
            onFlash={showFlash}
          />
        )}
        {pathname !== '/' &&
          pathname !== '/search' &&
          pathname !== '/urgent-request' &&
          pathname !== '/register/donor' &&
          pathname !== '/register/searcher' &&
          pathname !== '/login' &&
          pathname !== '/dashboard' &&
          pathname !== '/blood-banks' &&
          pathname !== '/blood-bank/register' &&
          pathname !== '/blood-bank/login' &&
          pathname !== '/blood-bank/dashboard' &&
          !isAdminRoute &&
          !donorMatch &&
          !bloodBankMatch && (
            <HomePage stats={stats} statsError={statsError} onNavigate={navigate} />
          )}
      </main>

      <Footer user={user} onNavigate={navigate} />
    </div>
  );
}
