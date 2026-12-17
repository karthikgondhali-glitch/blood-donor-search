import { useEffect, useState } from 'react';
import type { AuthUser } from '../components/Navbar';
import { PushNotificationCard } from '../components/PushNotificationCard';
import type { BloodBankRequestStatus } from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  formatRequestStatusLabel,
  getRequestStatusBadgeClasses,
} from '../lib/bloodBankTypes';

interface MyBloodBankRequest {
  id: number;
  blood_bank_id: number;
  blood_bank_name: string;
  blood_bank_city: string;
  blood_group: string;
  blood_component: string;
  units_required: number;
  hospital: string;
  request_status: BloodBankRequestStatus;
  staff_note: string;
  created_at: string;
}

interface DonorProfile {
  name: string;
  email: string;
  donor_id: number;
  blood_group: string;
  city: string;
  phone: string;
  availability: 'Available' | 'Unavailable';
  can_donate_platelets: number;
}

interface SearcherProfile {
  id: number;
  name: string;
  email: string;
  role: string;
}

interface DashboardPageProps {
  user: AuthUser | null;
  authChecked: boolean;
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
  onStatsRefresh: () => void;
  onPushEnabled?: () => void;
}

export function DashboardPage({
  user,
  authChecked,
  onNavigate,
  onFlash,
  onStatsRefresh,
  onPushEnabled,
}: DashboardPageProps) {
  const [role, setRole] = useState<'donor' | 'searcher' | null>(null);
  const [donorProfile, setDonorProfile] = useState<DonorProfile | null>(null);
  const [searcherProfile, setSearcherProfile] = useState<SearcherProfile | null>(null);
  const [availability, setAvailability] = useState<'Available' | 'Unavailable'>('Available');
  const [canDonatePlatelets, setCanDonatePlatelets] = useState(false);
  const [bankRequests, setBankRequests] = useState<MyBloodBankRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!authChecked) return;
    if (!user) {
      onFlash('error', 'Please log in to access the dashboard.');
      onNavigate('/login', { replace: true });
      return;
    }
    if (user.role === 'blood_bank') {
      onNavigate('/blood-bank/dashboard', { replace: true });
      return;
    }
    if (user.role === 'admin') {
      onNavigate('/admin', { replace: true });
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [res, reqRes] = await Promise.all([
          fetch('/api/dashboard'),
          fetch('/api/my-blood-bank-requests'),
        ]);
        if (res.status === 401) {
          if (!cancelled) {
            onFlash('error', 'Please log in to access the dashboard.');
            onNavigate('/login', { replace: true });
          }
          return;
        }
        const data = (await res.json()) as {
          role: 'donor' | 'searcher';
          profile: DonorProfile | SearcherProfile;
        };
        if (cancelled) return;
        setRole(data.role);
        if (data.role === 'donor') {
          const dp = data.profile as DonorProfile;
          setDonorProfile(dp);
          setAvailability(dp.availability);
          setCanDonatePlatelets(Boolean(dp.can_donate_platelets));
        } else {
          setSearcherProfile(data.profile as SearcherProfile);
        }
        if (reqRes.ok) {
          const rData = (await reqRes.json()) as { requests?: MyBloodBankRequest[] };
          if (!cancelled) setBankRequests(rData.requests ?? []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authChecked, user, onNavigate, onFlash]);

  const handleAvailabilitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/donor/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ availability, can_donate_platelets: canDonatePlatelets }),
      });
      const data = (await res.json()) as {
        message?: string;
        availability?: 'Available' | 'Unavailable';
        can_donate_platelets?: boolean;
        error?: string;
      };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Failed to update availability.');
        return;
      }
      if (donorProfile && data.availability) {
        setDonorProfile({
          ...donorProfile,
          availability: data.availability,
          can_donate_platelets: data.can_donate_platelets ? 1 : 0,
        });
      }
      onStatsRefresh();
      onFlash('success', data.message ?? 'Your availability status has been updated.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center text-sm text-gray-500">
        Loading your dashboard...
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
          Welcome to your Dashboard, {user?.name}
        </h1>
        <p className="mt-1.5 text-sm text-gray-600">
          Account Category:{' '}
          <strong className="text-gray-900 capitalize">{role} Account</strong>
        </p>
      </div>

      {role === 'donor' && donorProfile ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-xs">
            <h2 className="font-display text-xl font-bold text-gray-900 mb-4">Donor Details</h2>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-600">Blood Group</dt>
                <dd className="font-display font-bold text-[#9F1239]">{donorProfile.blood_group}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-600">City</dt>
                <dd className="text-gray-900">{donorProfile.city}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-600">Phone</dt>
                <dd className="text-gray-900 tabular-nums">{donorProfile.phone}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-600">Email</dt>
                <dd className="text-gray-900">{donorProfile.email}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <dt className="font-semibold text-gray-600">Platelet Donation</dt>
                <dd className="text-gray-900">
                  {donorProfile.can_donate_platelets ? 'Eligible' : 'Whole Blood Only'}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="font-semibold text-gray-600">Current Status</dt>
                <dd>
                  <span
                    className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-md ${
                      donorProfile.availability === 'Available'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {donorProfile.availability}
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-xs">
            <h2 className="font-display text-xl font-bold text-gray-900 mb-2">Update Availability</h2>
            <p className="text-sm text-gray-600 mb-5">
              Toggle your status to control whether people searching for blood see you as available.
            </p>
            <form onSubmit={handleAvailabilitySubmit} className="space-y-4">
              <div>
                <label htmlFor="dashboard-availability" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Set Status
                </label>
                <select
                  id="dashboard-availability"
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value as 'Available' | 'Unavailable')}
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                >
                  <option value="Available">Available</option>
                  <option value="Unavailable">Unavailable</option>
                </select>
              </div>
              <div>
                <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                  <input
                    id="dashboard-platelets"
                    type="checkbox"
                    checked={canDonatePlatelets}
                    onChange={(e) => setCanDonatePlatelets(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-[#9F1239] focus:ring-rose-200"
                  />
                  <span>Available for platelet (apheresis) requests</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-3 items-center">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {saving ? 'Updating...' : 'Update Status'}
                </button>
                <a
                  href="/urgent-request"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/urgent-request');
                  }}
                  className="text-sm font-semibold text-[#9F1239] hover:underline"
                >
                  View Urgent Requests
                </a>
              </div>
            </form>
          </div>
          </div>

          <PushNotificationCard
            bloodGroup={donorProfile.blood_group}
            availability={donorProfile.availability}
            onFlash={onFlash}
            onEnabled={onPushEnabled}
          />
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-xs">
          <h2 className="font-display text-xl font-bold text-gray-900">Search Utility Hub</h2>
          <p className="mt-2 text-sm text-gray-600 max-w-2xl">
            Signed in as {searcherProfile?.email}. As a search user, you can filter registered donors and view verified contact details to coordinate urgent blood needs.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a
              href="/search"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/search');
              }}
              className="inline-flex items-center justify-center px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors"
            >
              Search for Active Donors
            </a>
            <a
              href="/blood-banks"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-banks');
              }}
              className="inline-flex items-center justify-center px-6 py-2.5 text-sm font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] transition-colors"
            >
              Find Blood Banks
            </a>
          </div>
        </div>
      )}

      {bankRequests.length > 0 && (
        <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-gray-900">
              Your Blood Bank Requests
            </h2>
            <a
              href="/blood-banks"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/blood-banks');
              }}
              className="text-xs font-semibold text-[#9F1239] hover:underline"
            >
              Find Blood Banks
            </a>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                  <th className="px-4 py-3">Blood Bank</th>
                  <th className="px-4 py-3">Group / Units</th>
                  <th className="px-4 py-3">Hospital</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {bankRequests.map((reqItem) => (
                  <tr key={reqItem.id}>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      <a
                        href={`/blood-banks/${reqItem.blood_bank_id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate(`/blood-banks/${reqItem.blood_bank_id}`);
                        }}
                        className="hover:text-[#9F1239] hover:underline"
                      >
                        {reqItem.blood_bank_name}
                      </a>
                      <span className="block text-xs text-gray-500">{reqItem.blood_bank_city}</span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <span className="font-bold text-[#9F1239]">{reqItem.blood_group}</span> ·{' '}
                      {reqItem.units_required} {reqItem.units_required === 1 ? 'unit' : 'units'}
                    </td>
                    <td className="px-4 py-3 text-gray-700">{reqItem.hospital}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-md border ${getRequestStatusBadgeClasses(
                          reqItem.request_status
                        )}`}
                      >
                        {formatRequestStatusLabel(reqItem.request_status)}
                      </span>
                      {reqItem.staff_note && (
                        <span className="block text-xs text-gray-500 mt-1">{reqItem.staff_note}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 tabular-nums whitespace-nowrap">
                      {formatDateTimeShort(reqItem.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
