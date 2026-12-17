import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { buildAuthRedirectUrl, isSafeNextPath } from '../lib/bloodRules';
import type { AuthUser } from '../components/Navbar';

interface LoginPageProps {
  queryString: string;
  onNavigate: (to: string) => void;
  onLoginSuccess: (user: AuthUser, message: string, nextPath: string) => void;
}

export function LoginPage({ queryString, onNavigate, onLoginSuccess }: LoginPageProps) {
  const params = new URLSearchParams(queryString);
  const rawNext = params.get('next');
  const nextPath = isSafeNextPath(rawNext);
  const isReturningToDonor = Boolean(rawNext && nextPath.startsWith('/donor/'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { user?: AuthUser; message?: string; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error ?? 'Invalid email or password.');
        return;
      }
      onLoginSuccess(data.user, data.message ?? `Welcome back, ${data.user.name}!`, nextPath);
    } catch {
      setError('Network error while signing in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="mb-4">
        <a
          href="/search"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/search');
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-[#9F1239] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Donor Search</span>
        </a>
      </div>

      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl font-bold text-gray-900 text-center">
          Account Login
        </h1>
        <p className="mt-2 text-sm text-gray-600 text-center">
          {isReturningToDonor
            ? 'Sign in as a donor or search user to view the donor’s contact details.'
            : 'Sign in as a registered donor or search user to manage availability or view contact details.'}
        </p>

        {error && (
          <div role="alert" className="mt-5 p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Email Address
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter email"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 py-3 px-6 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {submitting ? 'Signing In...' : 'Login'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-gray-100 text-center text-sm text-gray-600">
          <p className="mb-2">Don&apos;t have an account?</p>
          <div className="flex items-center justify-center gap-3">
            <a
              href={buildAuthRedirectUrl('/register/donor', rawNext)}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(buildAuthRedirectUrl('/register/donor', rawNext));
              }}
              className="font-semibold text-[#9F1239] hover:underline"
            >
              Register as Donor
            </a>
            <span aria-hidden="true" className="text-gray-300">|</span>
            <a
              href={buildAuthRedirectUrl('/register/searcher', rawNext)}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(buildAuthRedirectUrl('/register/searcher', rawNext));
              }}
              className="font-semibold text-[#9F1239] hover:underline"
            >
              Register as Searcher
            </a>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-100 text-center text-xs text-gray-600 space-y-1.5">
          <p className="font-medium text-gray-700">Blood bank staff or administrator?</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href="/blood-bank/login"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-bank/login');
              }}
              className="font-semibold text-[#9F1239] hover:underline"
            >
              Blood Bank Login
            </a>
            <span aria-hidden="true" className="text-gray-300">|</span>
            <a
              href="/blood-bank/register"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-bank/register');
              }}
              className="font-semibold text-[#9F1239] hover:underline"
            >
              Register Blood Bank
            </a>
            <span aria-hidden="true" className="text-gray-300">|</span>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/admin');
              }}
              className="font-medium text-gray-600 hover:text-[#9F1239] hover:underline"
            >
              Admin Portal
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
