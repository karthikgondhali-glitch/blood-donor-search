import { useState } from 'react';
import { ArrowLeft, Building2, CheckCircle2, LocateFixed, ShieldCheck } from 'lucide-react';
import { validateBloodBankRegistration } from '../lib/bloodBankRules';

interface BloodBankRegisterPageProps {
  onNavigate: (to: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

export function BloodBankRegisterPage({ onNavigate, onFlash }: BloodBankRegisterPageProps) {
  const [name, setName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [authorizedPerson, setAuthorizedPerson] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [pincode, setPincode] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [operatingHours, setOperatingHours] = useState('');
  const [password, setPassword] = useState('');

  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedName, setSubmittedName] = useState<string | null>(null);

  const handleUseCurrentLocation = () => {
    setLocationError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Geolocation is not available in this browser. Enter coordinates manually.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(6));
        setLongitude(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setLocationError('Could not retrieve your current location. Enter latitude and longitude manually.');
        setLocating(false);
      },
      { timeout: 8000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload = {
      name,
      registration_number: registrationNumber,
      authorized_person: authorizedPerson,
      email,
      phone,
      address,
      city,
      state: stateName,
      pincode,
      latitude,
      longitude,
      operating_hours: operatingHours,
      password,
    };

    const check = validateBloodBankRegistration(payload);
    if (!check.valid) {
      setFormError(check.error ?? 'Please complete all required fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/blood-bank/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setFormError(data.error ?? 'Unable to submit blood bank registration.');
        return;
      }
      setSubmittedName(name.trim());
      onFlash(
        'success',
        data.message ??
          'Blood bank registration submitted. Your facility will remain unlisted until verified.'
      );
    } catch {
      setFormError('Network error while submitting registration. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedName) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14">
        <div className="bg-white border border-rose-200 rounded-2xl p-8 shadow-xs text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-gray-900">
            Registration Submitted
          </h1>
          <p className="text-sm text-gray-600 leading-relaxed">
            <strong className="text-gray-900">{submittedName}</strong> is currently marked{' '}
            <strong className="text-amber-800">Pending Verification</strong>. Your facility will not
            appear in public blood bank searches until an administrator reviews and approves your
            license details.
          </p>
          <p className="text-xs text-gray-500">
            You can sign in now to monitor your verification status and update facility contact details.
          </p>
          <div className="pt-3 flex flex-wrap items-center justify-center gap-3">
            <a
              href="/blood-bank/login"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-bank/login');
              }}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors"
            >
              Go to Blood Bank Login
            </a>
            <a
              href="/blood-banks"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-banks');
              }}
              className="px-5 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors"
            >
              Browse Verified Banks
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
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
        <div className="flex items-start gap-3 pb-5 border-b border-rose-100">
          <div className="w-10 h-10 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-gray-900">
              Register a Blood Bank
            </h1>
            <p className="mt-1 text-sm text-gray-600">
              Submit your licensed facility details for administrator verification. Newly registered
              blood banks stay hidden from public search until approved.
            </p>
          </div>
        </div>

        <div className="mt-5 p-3.5 rounded-xl bg-[#FFF1F2]/70 border border-rose-100 text-xs sm:text-sm text-gray-700 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#9F1239] shrink-0 mt-0.5" />
          <span>
            Blood bank accounts are completely separate from donor and searcher accounts. Initial
            inventory starts unconfirmed at 0 units across all 8 blood groups.
          </span>
        </div>

        {formError && (
          <div
            role="alert"
            className="mt-5 p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl"
          >
            {formError}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="bb-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Blood Bank Name *
              </label>
              <input
                id="bb-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Official licensed blood bank name"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-reg" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Registration / License Number *
              </label>
              <input
                id="bb-reg"
                type="text"
                required
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="e.g., KA/BB/2026-1042"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-person" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Authorized Person&apos;s Name *
              </label>
              <input
                id="bb-person"
                type="text"
                required
                value={authorizedPerson}
                onChange={(e) => setAuthorizedPerson(e.target.value)}
                placeholder="Medical officer or manager"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-email" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Official Email Address *
              </label>
              <input
                id="bb-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="bloodbank@hospital.org"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-phone" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Contact Number *
              </label>
              <input
                id="bb-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="24/7 desk or hospital phone"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="bb-address" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Complete Address *
              </label>
              <input
                id="bb-address"
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Building, street, floor, and landmark"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-city" className="block text-sm font-semibold text-gray-800 mb-1.5">
                City *
              </label>
              <input
                id="bb-city"
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g., Bengaluru"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-state" className="block text-sm font-semibold text-gray-800 mb-1.5">
                State *
              </label>
              <input
                id="bb-state"
                type="text"
                required
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                placeholder="e.g., Karnataka"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-pincode" className="block text-sm font-semibold text-gray-800 mb-1.5">
                PIN Code *
              </label>
              <input
                id="bb-pincode"
                type="text"
                required
                value={pincode}
                onChange={(e) => setPincode(e.target.value)}
                placeholder="e.g., 560001"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="bb-hours" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Operating Hours (optional)
              </label>
              <input
                id="bb-hours"
                type="text"
                maxLength={120}
                value={operatingHours}
                onChange={(e) => setOperatingHours(e.target.value)}
                placeholder="e.g., Open 24 hours or Mon–Sat 8 AM – 8 PM"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <p className="text-sm font-semibold text-gray-900">Location Coordinates *</p>
                <p className="text-xs text-gray-500">
                  Used for nearby distance search and external map directions.
                </p>
              </div>
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locating}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span>{locating ? 'Detecting...' : 'Use Current Location'}</span>
              </button>
            </div>
            {locationError && (
              <p className="mb-2.5 text-xs text-amber-800 font-medium">{locationError}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="bb-lat" className="block text-xs font-semibold text-gray-700 mb-1">
                  Latitude (-90 to 90) *
                </label>
                <input
                  id="bb-lat"
                  type="number"
                  step="any"
                  required
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  placeholder="e.g., 12.971599"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <div>
                <label htmlFor="bb-lng" className="block text-xs font-semibold text-gray-700 mb-1">
                  Longitude (-180 to 180) *
                </label>
                <input
                  id="bb-lng"
                  type="number"
                  step="any"
                  required
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="e.g., 77.594566"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <label htmlFor="bb-password" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Account Password *
            </label>
            <input
              id="bb-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <p className="text-xs text-gray-600">
              Already registered?{' '}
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
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="px-7 py-3 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Submitting Registration...' : 'Submit for Verification'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
