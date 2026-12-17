import { useEffect, useState } from 'react';
import { Phone } from 'lucide-react';
import type { AuthUser } from '../components/Navbar';

interface DonorDetail {
  id: number;
  name: string;
  email: string;
  blood_group: string;
  city: string;
  phone: string;
  availability: 'Available' | 'Unavailable';
}

interface DonorDetailsPageProps {
  donorId: string;
  user: AuthUser | null;
  authChecked: boolean;
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

export function DonorDetailsPage({
  donorId,
  user,
  authChecked,
  onNavigate,
  onFlash,
}: DonorDetailsPageProps) {
  const [donor, setDonor] = useState<DonorDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authChecked) return;
    if (!user) {
      onFlash('error', 'Please login to view donor contact details.');
      onNavigate(`/login?next=${encodeURIComponent(`/donor/${donorId}`)}`, { replace: true });
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/donors/${encodeURIComponent(donorId)}`);
        if (res.status === 401) {
          if (!cancelled) {
            onFlash('error', 'Please login to view donor contact details.');
            onNavigate(`/login?next=${encodeURIComponent(`/donor/${donorId}`)}`, { replace: true });
          }
          return;
        }
        if (!res.ok) {
          if (!cancelled) {
            onFlash('error', 'Donor record not found.');
            onNavigate('/search', { replace: true });
          }
          return;
        }
        const data = (await res.json()) as { donor: DonorDetail };
        if (!cancelled) setDonor(data.donor);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authChecked, donorId, user, onNavigate, onFlash]);

  if (loading || !donor) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center text-sm text-gray-500">
        Loading donor contact details...
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto px-4 py-10">
      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl font-bold text-gray-900">Donor Contact Details</h1>
        <p className="mt-1.5 text-sm text-gray-600">
          Access granted under authenticated application terms.
        </p>

        <dl className="mt-6 divide-y divide-gray-100 border-t border-gray-200 text-sm">
          <div className="py-3.5 flex justify-between gap-4">
            <dt className="font-semibold text-gray-600">Name</dt>
            <dd className="text-gray-900 font-medium">{donor.name}</dd>
          </div>
          <div className="py-3.5 flex justify-between gap-4">
            <dt className="font-semibold text-gray-600">Blood Group</dt>
            <dd className="font-display font-bold text-lg text-[#9F1239]">{donor.blood_group}</dd>
          </div>
          <div className="py-3.5 flex justify-between gap-4">
            <dt className="font-semibold text-gray-600">City</dt>
            <dd className="text-gray-900">{donor.city}</dd>
          </div>
          <div className="py-3.5 flex justify-between gap-4">
            <dt className="font-semibold text-gray-600">Phone Number</dt>
            <dd className="font-semibold text-[#9F1239] tabular-nums">{donor.phone}</dd>
          </div>
          <div className="py-3.5 flex justify-between gap-4">
            <dt className="font-semibold text-gray-600">Email Address</dt>
            <dd className="text-gray-900">{donor.email}</dd>
          </div>
          <div className="py-3.5 flex justify-between gap-4 items-center">
            <dt className="font-semibold text-gray-600">Availability Status</dt>
            <dd>
              <span
                className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-md ${
                  donor.availability === 'Available'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {donor.availability}
              </span>
            </dd>
          </div>
        </dl>

        <div className="mt-7 flex flex-wrap gap-3">
          <a
            href="/search"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/search');
            }}
            className="px-5 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors"
          >
            Back to Search Results
          </a>
          <a
            href={`tel:${donor.phone}`}
            className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors"
          >
            <Phone className="w-4 h-4" />
            <span>Call Now</span>
          </a>
        </div>
      </div>
    </div>
  );
}
