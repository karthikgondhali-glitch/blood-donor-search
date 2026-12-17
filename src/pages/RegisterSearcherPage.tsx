import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { buildAuthRedirectUrl, validateSearcherRegistration } from '../lib/bloodRules';

interface RegisterSearcherPageProps {
  queryString: string;
  onNavigate: (to: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

export function RegisterSearcherPage({
  queryString,
  onNavigate,
  onFlash,
}: RegisterSearcherPageProps) {
  const rawNext = new URLSearchParams(queryString).get('next');
  const loginRedirectUrl = buildAuthRedirectUrl('/login', rawNext);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validateSearcherRegistration({ name, email, password });
    if (!check.valid) {
      setError(check.error ?? 'Please check your input fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register/searcher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Registration failed.');
        return;
      }
      onFlash('success', data.message ?? 'Search user registration successful! Please login.');
      onNavigate(loginRedirectUrl);
    } catch {
      setError('Network error while registering. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 py-10">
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
          Register as Search User
        </h1>
        <p className="mt-2 text-sm text-gray-600 text-center">
          Create an account to securely view verified donor contact information.
        </p>

        {error && (
          <div role="alert" className="mt-5 p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="searcher-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Full Name
            </label>
            <input
              id="searcher-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Meera Patel"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="searcher-email" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Email Address
            </label>
            <input
              id="searcher-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@domain.com"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="searcher-password" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Password
            </label>
            <input
              id="searcher-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 py-3 px-6 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {submitting ? 'Creating Account...' : 'Register as Search User'}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-gray-600">
          Already registered?{' '}
          <a
            href={loginRedirectUrl}
            onClick={(e) => {
              e.preventDefault();
              onNavigate(loginRedirectUrl);
            }}
            className="font-semibold text-[#9F1239] hover:underline"
          >
            Login here
          </a>
        </p>
      </div>
    </div>
  );
}
