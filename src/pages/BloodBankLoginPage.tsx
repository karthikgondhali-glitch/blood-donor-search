import { useState } from 'react';
import { ArrowLeft, Building2 } from 'lucide-react';
import type { AuthUser } from '../components/Navbar';

interface BloodBankLoginPageProps {
  onNavigate: (to: string) => void;
  onLoginSuccess: (user: AuthUser, message: string, nextPath: string) => void;
}

export function BloodBankLoginPage({ onNavigate, onLoginSuccess }: BloodBankLoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password.trim()) {
      setError('Please enter both your registered email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/blood-bank/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { user?: AuthUser; message?: string; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error ?? 'Invalid blood bank email or password.');
        return;
      }
      onLoginSuccess(data.user, data.message ?? `Welcome, ${data.user.name}!`, '/blood-bank/dashboard');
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
          href="/blood-banks"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/blood-banks');
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-[#9F1239] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Find Blood Banks</span>
        </a>
      </div>

      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mx-auto mb-3">
          <Building2 className="w-5 h-5" />
        </div>
        <h1 className="font-display text-2xl font-bold text-gray-900 text-center">
          Blood Bank Login
        </h1>
        <p className="mt-2 text-sm text-gray-600 text-center">
          Separate staff portal for registered blood banks to manage inventory, incoming requests,
          and facility details.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-5 p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-lg"
          >
            {error}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="bb-login-email" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Official Email Address
            </label>
            <input
              id="bb-login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="bloodbank@hospital.org"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="bb-login-password" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Password
            </label>
            <input
              id="bb-login-password"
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
            {submitting ? 'Signing In...' : 'Sign In to Blood Bank Portal'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-gray-100 text-center text-sm text-gray-600 space-y-2.5">
          <p>
            Need to register a facility?{' '}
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
          </p>
          <div className="flex items-center justify-center gap-3 text-xs">
            <a
              href="/login"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/login');
              }}
              className="font-medium text-gray-600 hover:text-[#9F1239] hover:underline"
            >
              Donor / Searcher Login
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
