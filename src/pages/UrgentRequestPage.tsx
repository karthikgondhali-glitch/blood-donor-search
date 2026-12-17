import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Droplets,
  Lock,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  BLOOD_COMPONENTS,
  BLOOD_GROUPS,
  type BloodComponent,
  type BloodGroup,
  formatLocalDate,
  getTodayDateTimeBounds,
  type RequestStatus,
  URGENCY_LEVELS,
  type UrgencyLevel,
  validateUrgentRequest,
} from '../lib/bloodRules';
import { sanitizeTelHref } from '../lib/bloodBankRules';
import {
  formatRequestStatusLabel,
  getRequestStatusBadgeClasses,
  type MatchingBloodBank,
} from '../lib/bloodBankTypes';
import type { AuthUser } from '../components/Navbar';

interface UrgentDashboardSummary {
  total: number;
  pending: number;
  fulfilled: number;
  critical: number;
}

interface UrgentRequestItem {
  id: number;
  patient_name: string;
  patient_blood_group: BloodGroup;
  blood_component: BloodComponent;
  units_required: number;
  hospital_name: string;
  hospital_address: string;
  city: string;
  contact_person_name: string;
  contact_phone: string | null;
  contact_locked: boolean;
  required_datetime: string;
  urgency_level: UrgencyLevel;
  additional_info: string;
  status: RequestStatus;
  created_at: string;
  accepted_count: number;
  rejected_count: number;
  my_response: 'Accepted' | 'Rejected' | null;
}

interface MatchingDonorItem {
  id: number;
  name: string;
  blood_group: string;
  city: string;
  availability: string;
  can_donate_platelets: boolean;
  exact_match: boolean;
  response_status: 'Accepted' | 'Rejected' | null;
  responded_at: string | null;
  contact_locked: boolean;
  phone: string | null;
  email: string | null;
}

interface UrgentRequestPageProps {
  user: AuthUser | null;
  onNavigate: (to: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

type RequestFilter = 'All' | 'Pending' | 'Donor Accepted' | 'Fulfilled' | 'Critical';

export function UrgentRequestPage({ user, onNavigate, onFlash }: UrgentRequestPageProps) {
  const [summary, setSummary] = useState<UrgentDashboardSummary>({
    total: 0,
    pending: 0,
    fulfilled: 0,
    critical: 0,
  });
  const [requests, setRequests] = useState<UrgentRequestItem[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [filter, setFilter] = useState<RequestFilter>('All');

  // Form State
  const [patientName, setPatientName] = useState('');
  const [patientBloodGroup, setPatientBloodGroup] = useState('');
  const [bloodComponent, setBloodComponent] = useState<string>('Whole Blood');
  const [unitsRequired, setUnitsRequired] = useState('1');
  const [hospitalName, setHospitalName] = useState('');
  const [hospitalAddress, setHospitalAddress] = useState('');
  const [city, setCity] = useState('');
  const [contactPersonName, setContactPersonName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [requiredDatetime, setRequiredDatetime] = useState('');
  const [todayDate, setTodayDate] = useState(() => formatLocalDate());
  const [urgencyLevel, setUrgencyLevel] = useState<UrgencyLevel>('Critical');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { min: minDateTime, max: maxDateTime } = getTodayDateTimeBounds(todayDate);
  const isNonTodayDate =
    requiredDatetime.length >= 10 && requiredDatetime.slice(0, 10) !== todayDate;
  const [todayYear, todayMonth, todayDay] = todayDate.split('-').map(Number);
  const todayLabel = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(todayYear, todayMonth - 1, todayDay));

  // Matching Results State
  const [activeRequest, setActiveRequest] = useState<UrgentRequestItem | null>(null);
  const [compatibleGroups, setCompatibleGroups] = useState<BloodGroup[]>([]);
  const [matchingDonors, setMatchingDonors] = useState<MatchingDonorItem[]>([]);
  const [matchingBloodBanks, setMatchingBloodBanks] = useState<MatchingBloodBank[]>([]);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [respondingId, setRespondingId] = useState<number | null>(null);
  const [sendingBankId, setSendingBankId] = useState<number | null>(null);

  const loadUrgentDashboard = useCallback(async () => {
    setLoadingRequests(true);
    try {
      const res = await fetch('/api/urgent-requests');
      if (!res.ok) throw new Error('Unable to load urgent requests.');
      const data = (await res.json()) as {
        summary: UrgentDashboardSummary;
        requests: UrgentRequestItem[];
      };
      setSummary(data.summary);
      setRequests(data.requests);
    } catch {
      onFlash('error', 'Failed to load urgent blood requests.');
    } finally {
      setLoadingRequests(false);
    }
  }, [onFlash]);

  useEffect(() => {
    void loadUrgentDashboard();
  }, [loadUrgentDashboard]);

  const loadMatchesForRequest = async (requestId: number) => {
    setLoadingMatches(true);
    try {
      const res = await fetch(`/api/urgent-requests/${requestId}/matches`);
      const data = (await res.json()) as {
        request?: UrgentRequestItem;
        compatibleGroups?: BloodGroup[];
        matchingDonors?: MatchingDonorItem[];
        matchingBloodBanks?: MatchingBloodBank[];
        error?: string;
      };
      if (!res.ok || !data.request) {
        onFlash('error', data.error ?? 'Could not load matching donors.');
        return;
      }
      setActiveRequest(data.request);
      setCompatibleGroups(data.compatibleGroups ?? []);
      setMatchingDonors(data.matchingDonors ?? []);
      setMatchingBloodBanks(data.matchingBloodBanks ?? []);
      setTimeout(() => {
        document.getElementById('matching-donors-section')?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } catch {
      onFlash('error', 'Network error while fetching matching donors.');
    } finally {
      setLoadingMatches(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload = {
      patient_name: patientName,
      patient_blood_group: patientBloodGroup,
      blood_component: bloodComponent,
      units_required: Number(unitsRequired),
      hospital_name: hospitalName,
      hospital_address: hospitalAddress,
      city,
      contact_person_name: contactPersonName,
      contact_phone: contactPhone,
      required_datetime: requiredDatetime,
      urgency_level: urgencyLevel,
      additional_info: additionalInfo,
    };

    const now = new Date();
    const currentToday = formatLocalDate(now);
    if (currentToday !== todayDate) {
      setTodayDate(currentToday);
    }

    const check = validateUrgentRequest(payload, currentToday);
    if (!check.valid) {
      setFormError(check.error ?? 'Please complete all required fields.');
      document.getElementById('urgent-request-form')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/urgent-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          timezone_offset_minutes: now.getTimezoneOffset(),
        }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: string;
        request?: UrgentRequestItem;
        compatibleGroups?: BloodGroup[];
        matchingDonors?: MatchingDonorItem[];
        matchingBloodBanks?: MatchingBloodBank[];
        notificationSummary?: {
          configured: boolean;
          eligibleDonorCount: number;
          tokenCount: number;
          sentCount: number;
          failedCount: number;
        };
      };

      if (!res.ok || !data.request) {
        setFormError(data.error ?? 'Failed to submit urgent blood request.');
        return;
      }

      let successText = data.message ?? 'Urgent blood request submitted.';
      const notif = data.notificationSummary;
      if (notif?.configured) {
        if (notif.sentCount > 0) {
          successText = `Urgent blood request submitted. Push alert sent to ${notif.sentCount} matching available ${data.request.patient_blood_group} donor ${
            notif.sentCount === 1 ? 'device' : 'devices'
          }.`;
        } else {
          successText = `Urgent blood request submitted. No available ${data.request.patient_blood_group} donors currently have push alerts enabled.`;
        }
      }

      onFlash('success', successText);
      setActiveRequest(data.request);
      setCompatibleGroups(data.compatibleGroups ?? []);
      setMatchingDonors(data.matchingDonors ?? []);
      setMatchingBloodBanks(data.matchingBloodBanks ?? []);

      // Reset form inputs
      setPatientName('');
      setPatientBloodGroup('');
      setBloodComponent('Whole Blood');
      setUnitsRequired('1');
      setHospitalName('');
      setHospitalAddress('');
      setCity('');
      setContactPersonName('');
      setContactPhone('');
      setRequiredDatetime('');
      setUrgencyLevel('Critical');
      setAdditionalInfo('');

      await loadUrgentDashboard();
      setTimeout(() => {
        document.getElementById('matching-donors-section')?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
    } catch {
      setFormError('Network error while submitting urgent request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDonorRespond = async (requestId: number, responseStatus: 'Accepted' | 'Rejected') => {
    setRespondingId(requestId);
    try {
      const res = await fetch(`/api/urgent-requests/${requestId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_status: responseStatus }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Unable to record response.');
        return;
      }
      onFlash('success', data.message ?? 'Response recorded.');
      await loadUrgentDashboard();
      if (activeRequest?.id === requestId) {
        await loadMatchesForRequest(requestId);
      }
    } catch {
      onFlash('error', 'Network error while updating response.');
    } finally {
      setRespondingId(null);
    }
  };

  const handleMarkFulfilled = async (requestId: number) => {
    setRespondingId(requestId);
    try {
      const res = await fetch(`/api/urgent-requests/${requestId}/fulfill`, {
        method: 'POST',
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Unable to update request status.');
        return;
      }
      onFlash('success', data.message ?? 'Request marked as Fulfilled.');
      await loadUrgentDashboard();
      if (activeRequest?.id === requestId) {
        await loadMatchesForRequest(requestId);
      }
    } catch {
      onFlash('error', 'Network error while updating request.');
    } finally {
      setRespondingId(null);
    }
  };

  const handleSendToBloodBank = async (bank: MatchingBloodBank) => {
    if (!activeRequest) return;
    setSendingBankId(bank.id);
    try {
      const res = await fetch('/api/blood-bank-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blood_bank_id: bank.id,
          urgent_request_id: activeRequest.id,
        }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Could not send request to this blood bank.');
        return;
      }
      onFlash(
        'success',
        data.message ??
          `Request sent to ${bank.name}. Inventory is reserved only after staff confirmation.`
      );
      await loadMatchesForRequest(activeRequest.id);
    } catch {
      onFlash('error', 'Network error while sending request to blood bank.');
    } finally {
      setSendingBankId(null);
    }
  };

  const filteredRequests = requests.filter((r) => {
    if (filter === 'All') return true;
    if (filter === 'Critical') return r.urgency_level === 'Critical' && r.status !== 'Fulfilled';
    return r.status === filter;
  });

  return (
    <div className="bg-white">
      {/* Emergency Hero Banner */}
      <section className="bg-gradient-to-r from-[#9F1239] via-[#B91C1C] to-[#DC2626] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-rose-100 mb-3">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span>Emergency Blood Coordination</span>
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight [text-wrap:balance]">
                Urgent Blood Request &amp; Donor Matching
              </h1>
              <p className="mt-3 text-sm sm:text-base text-rose-50 leading-relaxed">
                Submit an urgent hospital blood or component request to immediately match available, compatible donors in your city.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <a
                href="#urgent-request-form"
                className="px-6 py-3 text-sm font-semibold bg-white text-[#9F1239] rounded-full hover:bg-rose-50 transition-colors whitespace-nowrap"
              >
                Submit Urgent Request
              </a>
              <a
                href="#urgent-dashboard"
                className="px-6 py-3 text-sm font-semibold border border-white/60 text-white rounded-full hover:bg-white/10 transition-colors whitespace-nowrap"
              >
                View Request Dashboard
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Urgent Request Dashboard Summary Cards */}
      <section id="urgent-dashboard" className="scroll-mt-24 bg-[#FFF1F2]/70 border-b border-rose-100 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-rose-100 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Total Urgent Requests</p>
              <p
                className="mt-2 font-display text-3xl font-bold text-gray-900 tabular-nums"
                data-testid="urgent-total-count"
              >
                {summary.total}
              </p>
            </div>
            <div className="bg-white border border-rose-100 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Pending Requests</p>
              <p
                className="mt-2 font-display text-3xl font-bold text-[#B91C1C] tabular-nums"
                data-testid="urgent-pending-count"
              >
                {summary.pending}
              </p>
            </div>
            <div className="bg-white border border-rose-100 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Fulfilled Requests</p>
              <p
                className="mt-2 font-display text-3xl font-bold text-emerald-700 tabular-nums"
                data-testid="urgent-fulfilled-count"
              >
                {summary.fulfilled}
              </p>
            </div>
            <div className="bg-white border border-rose-200 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-[#9F1239]">Critical Requests</p>
              <p
                className="mt-2 font-display text-3xl font-bold text-[#DC2626] tabular-nums"
                data-testid="urgent-critical-count"
              >
                {summary.critical}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        {/* Urgent Blood Request Form */}
        <section id="urgent-request-form" className="scroll-mt-24 bg-white border border-rose-200 rounded-2xl p-6 sm:p-8 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-rose-100">
            <div>
              <h2 className="font-display text-2xl font-bold text-gray-900">
                Submit Urgent Blood Request
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                All fields marked with * are required to match compatible local donors accurately.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#9F1239]">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Hospital crossmatch required prior to transfusion</span>
            </div>
          </div>

          {formError && (
            <div role="alert" className="mt-6 p-4 text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl">
              {formError}
            </div>
          )}

          <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-6">
            {/* Patient & Component Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="ur-patient-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Patient Name *
                </label>
                <input
                  id="ur-patient-name"
                  type="text"
                  required
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="Full name"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div>
                <label htmlFor="ur-blood-group" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Patient Blood Group *
                </label>
                <select
                  id="ur-blood-group"
                  required
                  value={patientBloodGroup}
                  onChange={(e) => setPatientBloodGroup(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                >
                  <option value="">-- Select Blood Group --</option>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ur-component" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Required Blood Component *
                </label>
                <select
                  id="ur-component"
                  required
                  value={bloodComponent}
                  onChange={(e) => setBloodComponent(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                >
                  {BLOOD_COMPONENTS.map((comp) => (
                    <option key={comp} value={comp}>
                      {comp}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ur-units" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Units Required *
                </label>
                <input
                  id="ur-units"
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={unitsRequired}
                  onChange={(e) => setUnitsRequired(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>
            </div>

            {/* Hospital & Location */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label htmlFor="ur-hospital-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Hospital Name *
                </label>
                <input
                  id="ur-hospital-name"
                  type="text"
                  required
                  value={hospitalName}
                  onChange={(e) => setHospitalName(e.target.value)}
                  placeholder="e.g., St. Martha Hospital"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div>
                <label htmlFor="ur-hospital-address" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Hospital Address *
                </label>
                <input
                  id="ur-hospital-address"
                  type="text"
                  required
                  value={hospitalAddress}
                  onChange={(e) => setHospitalAddress(e.target.value)}
                  placeholder="Street, ward, or landmark"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div>
                <label htmlFor="ur-city" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  City / Location *
                </label>
                <input
                  id="ur-city"
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g., Bengaluru"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>
            </div>

            {/* Contact, Timing & Urgency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="ur-contact-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Contact Person Name *
                </label>
                <input
                  id="ur-contact-name"
                  type="text"
                  required
                  value={contactPersonName}
                  onChange={(e) => setContactPersonName(e.target.value)}
                  placeholder="Coordinator or family member"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div>
                <label htmlFor="ur-contact-phone" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Contact Phone Number *
                </label>
                <input
                  id="ur-contact-phone"
                  type="tel"
                  required
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div>
                <label htmlFor="ur-required-datetime" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Required Date and Time *
                </label>
                <input
                  id="ur-required-datetime"
                  type="datetime-local"
                  required
                  min={minDateTime}
                  max={maxDateTime}
                  aria-describedby="ur-required-datetime-hint"
                  aria-invalid={isNonTodayDate}
                  value={requiredDatetime}
                  onFocus={() => {
                    const current = formatLocalDate();
                    if (current !== todayDate) setTodayDate(current);
                  }}
                  onChange={(e) => {
                    const next = e.target.value;
                    setRequiredDatetime(next);
                    if (formError && next.slice(0, 10) === todayDate) {
                      setFormError(null);
                    }
                  }}
                  className={`w-full px-3.5 py-2.5 border rounded-lg text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-rose-200 ${
                    isNonTodayDate
                      ? 'border-[#DC2626] text-red-900 focus:border-[#DC2626]'
                      : 'border-gray-300 focus:border-[#DC2626]'
                  }`}
                />
                <p
                  id="ur-required-datetime-hint"
                  className={`mt-1 text-xs ${isNonTodayDate ? 'text-[#DC2626] font-medium' : 'text-gray-500'}`}
                >
                  Only today&apos;s date ({todayLabel}) can be selected.
                </p>
              </div>

              <div>
                <label htmlFor="ur-urgency" className="block text-sm font-semibold text-gray-800 mb-1.5">
                  Urgency Level *
                </label>
                <select
                  id="ur-urgency"
                  required
                  value={urgencyLevel}
                  onChange={(e) => setUrgencyLevel(e.target.value as UrgencyLevel)}
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
                >
                  {URGENCY_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="ur-additional-info" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Additional Medical Information
              </label>
              <textarea
                id="ur-additional-info"
                rows={3}
                value={additionalInfo}
                onChange={(e) => setAdditionalInfo(e.target.value)}
                placeholder="Ward/ICU details, crossmatch instructions, or special screening notes (optional)"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#DC2626] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2">
              <p className="text-xs text-gray-600 max-w-xl">
                Note: Blood group compatibility alone does not guarantee transfusion safety. Hospital verification and physical crossmatching are required before transfusion.
              </p>
              <button
                type="submit"
                disabled={submitting || user?.role === 'blood_bank'}
                className="inline-flex items-center justify-center gap-2 px-8 py-3.5 text-sm font-semibold text-white bg-[#DC2626] rounded-full hover:bg-[#9F1239] disabled:opacity-60 transition-colors shadow-sm cursor-pointer whitespace-nowrap shrink-0"
              >
                <AlertTriangle className="w-4 h-4" />
                <span>
                  {user?.role === 'blood_bank'
                    ? 'Blood Bank Accounts Cannot Submit'
                    : submitting
                      ? 'Submitting & Matching...'
                      : 'Submit Urgent Request'}
                </span>
              </button>
            </div>
          </form>
        </section>

        {/* Separate Matching Donors Results Section */}
        <section
          id="matching-donors-section"
          className="scroll-mt-24 bg-[#FFF1F2]/50 border border-rose-200 rounded-2xl p-6 sm:p-8"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
            <div>
              <h2 className="font-display text-2xl font-bold text-gray-900">
                Matching Donors &amp; Verified Blood Banks
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                {activeRequest
                  ? `Showing available compatible donors in ${activeRequest.city} and verified blood banks with exact ${activeRequest.patient_blood_group} stock.`
                  : 'Submit an urgent request above or select "View Matches" on any request below to inspect compatible donors and verified blood banks.'}
              </p>
            </div>
            {activeRequest && (
              <span className="text-sm font-semibold text-[#9F1239] tabular-nums">
                {matchingDonors.length} matching {matchingDonors.length === 1 ? 'donor' : 'donors'}
              </span>
            )}
          </div>

          {activeRequest && (
            <div className="mb-6 p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs sm:text-sm text-amber-950 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Clinical Verification &amp; Crossmatching Required</p>
                <p className="mt-0.5 text-amber-900">
                  Blood group compatibility ({compatibleGroups.join(' · ')}) does not guarantee transfusion safety on its own. Hospital laboratory screening and crossmatching are mandatory before transfusion.
                  {activeRequest.blood_component === 'Platelets' &&
                    ' Platelet results are filtered to donors who indicated platelet donation eligibility.'}
                </p>
              </div>
            </div>
          )}

          {loadingMatches ? (
            <p className="py-8 text-sm text-gray-600 text-center">Searching compatible donors...</p>
          ) : !activeRequest ? (
            <div className="bg-white border border-rose-100 rounded-xl p-8 text-center">
              <Users className="w-8 h-8 text-[#9F1239] mx-auto mb-2" />
              <p className="text-sm text-gray-600">
                No request selected yet. Submit the urgent request form or pick a request card below.
              </p>
            </div>
          ) : matchingDonors.length === 0 ? (
            <div className="bg-white border border-rose-100 rounded-xl p-8 text-center space-y-3">
              <p className="text-sm text-gray-700 font-medium">
                No currently available donors matched {activeRequest.blood_component} compatibility in {activeRequest.city}.
              </p>
              <a
                href={`/search?blood_group=${encodeURIComponent(activeRequest.patient_blood_group)}`}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(`/search?blood_group=${encodeURIComponent(activeRequest.patient_blood_group)}`);
                }}
                className="inline-flex items-center justify-center px-5 py-2 text-sm font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#9F1239] hover:text-white transition-colors"
              >
                Search All Cities
              </a>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {matchingDonors.map((donor) => (
                <div
                  key={donor.id}
                  className="bg-white border border-rose-100 rounded-xl p-5 shadow-2xs flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-lg font-bold text-gray-900">{donor.name}</h3>
                        <p className="mt-0.5 text-xs text-gray-600 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#9F1239]" />
                          <span>{donor.city}</span>
                          <span aria-hidden="true">·</span>
                          <span>{donor.exact_match ? 'Exact Blood Group' : 'Compatible Group'}</span>
                          {donor.can_donate_platelets && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Platelet Eligible</span>
                            </>
                          )}
                        </p>
                      </div>
                      <span className="font-display text-xl font-bold text-[#9F1239] shrink-0">
                        {donor.blood_group}
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 text-sm">
                      {donor.contact_locked ? (
                        <div className="flex items-center justify-between gap-2 text-gray-600">
                          <span className="inline-flex items-center gap-1.5 text-xs">
                            <Lock className="w-3.5 h-3.5 text-gray-500" />
                            <span>Contact details protected</span>
                          </span>
                          <a
                            href="/login?next=%2Furgent-request"
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate('/login?next=%2Furgent-request');
                            }}
                            className="text-xs font-semibold text-[#9F1239] hover:underline"
                          >
                            Sign in to view
                          </a>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <p className="text-gray-800 font-medium tabular-nums flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5 text-[#9F1239]" />
                            <span>{donor.phone}</span>
                          </p>
                          <p className="text-xs text-gray-600">{donor.email}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    {donor.response_status && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md ${
                          donor.response_status === 'Accepted'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-gray-100 text-gray-700 border border-gray-200'
                        }`}
                      >
                        {donor.response_status === 'Accepted' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        <span>Donor {donor.response_status}</span>
                      </span>
                    )}
                    <div className="flex items-center gap-2 ml-auto">
                      <a
                        href={`/donor/${donor.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate(`/donor/${donor.id}`);
                        }}
                        className="px-4 py-1.5 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#9F1239] hover:text-white transition-colors"
                      >
                        View Profile
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Verified Matching Blood Banks (Exact Blood Group) */}
          {activeRequest && !loadingMatches && (
            <div className="mt-8 pt-7 border-t border-rose-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#9F1239] shrink-0" />
                  <div>
                    <h3 className="font-display text-lg font-bold text-gray-900">
                      Verified Matching Blood Banks (Exact {activeRequest.patient_blood_group} Group)
                    </h3>
                    <p className="text-xs text-gray-600">
                      Only verified, active blood banks with reported {activeRequest.patient_blood_group}{' '}
                      available units are listed. Sending a request does not auto-deduct stock.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#9F1239] tabular-nums">
                  {matchingBloodBanks.length}{' '}
                  {matchingBloodBanks.length === 1 ? 'blood bank' : 'blood banks'}
                </span>
              </div>

              {matchingBloodBanks.length === 0 ? (
                <div className="bg-white border border-rose-100 rounded-xl p-6 text-center space-y-2.5">
                  <p className="text-sm text-gray-700 font-medium">
                    No verified blood banks currently report available {activeRequest.patient_blood_group} stock.
                  </p>
                  <a
                    href={`/blood-banks?blood_group=${encodeURIComponent(activeRequest.patient_blood_group)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(
                        `/blood-banks?blood_group=${encodeURIComponent(activeRequest.patient_blood_group)}`
                      );
                    }}
                    className="inline-flex items-center justify-center px-4 py-1.5 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2]"
                  >
                    Browse All Blood Banks
                  </a>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {matchingBloodBanks.map((bank) => {
                    const sent = bank.sent_request;
                    const canSend =
                      user?.role !== 'blood_bank' &&
                      (!sent || sent.request_status === 'rejected' || sent.request_status === 'cancelled');
                    const isSending = sendingBankId === bank.id;
                    return (
                      <div
                        key={bank.id}
                        data-testid={`matching-bank-card-${bank.id}`}
                        className="bg-white border border-rose-100 rounded-xl p-5 shadow-2xs flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 mb-1">
                                <ShieldCheck className="w-3 h-3" />
                                <span>Verified</span>
                              </span>
                              <h4 className="font-display text-base font-bold text-gray-900">
                                {bank.name}
                              </h4>
                              <p className="text-xs text-gray-600 flex items-center gap-1 mt-0.5">
                                <MapPin className="w-3.5 h-3.5 text-[#9F1239] shrink-0" />
                                <span>
                                  {bank.city}, {bank.state}
                                  {bank.same_city ? ' · Same City' : ''}
                                </span>
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-display text-xl font-bold text-[#9F1239] tabular-nums">
                                {bank.matching_group_units ?? 0}
                              </p>
                              <p className="text-[11px] text-gray-500">
                                {activeRequest.patient_blood_group} units
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-gray-100">
                            <a
                              href={sanitizeTelHref(bank.phone)}
                              className="inline-flex items-center gap-1 font-semibold text-gray-800 hover:text-[#9F1239] tabular-nums"
                            >
                              <Phone className="w-3.5 h-3.5 text-[#9F1239]" />
                              <span>{bank.phone}</span>
                            </a>
                            <span
                              className={
                                bank.freshness.isOutdated
                                  ? 'text-amber-800 font-semibold'
                                  : 'text-gray-500'
                              }
                            >
                              {bank.freshness.label}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <a
                            href={`/blood-banks/${bank.id}`}
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate(`/blood-banks/${bank.id}`);
                            }}
                            className="px-3.5 py-1.5 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2]"
                          >
                            View Bank
                          </a>

                          <div className="flex items-center gap-2 ml-auto">
                            {sent && (
                              <span
                                className={`text-xs font-semibold px-2.5 py-1 rounded-md border ${getRequestStatusBadgeClasses(
                                  sent.request_status
                                )}`}
                              >
                                {formatRequestStatusLabel(sent.request_status)}
                              </span>
                            )}
                            {canSend && (
                              <button
                                type="button"
                                disabled={isSending}
                                onClick={() => void handleSendToBloodBank(bank)}
                                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                              >
                                {isSending ? 'Sending...' : 'Send Request to Blood Bank'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Recent Urgent Requests Feed */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-gray-900">
                Recent Urgent Requests
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                Live requests stored in the database. Donors can accept or decline directly.
              </p>
            </div>

            <div className="flex flex-wrap gap-1 p-1 bg-gray-100 rounded-xl" role="tablist" aria-label="Filter urgent requests">
              {(['All', 'Pending', 'Donor Accepted', 'Fulfilled', 'Critical'] as RequestFilter[]).map(
                (tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab}
                    onClick={() => setFilter(tab)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      filter === tab
                        ? 'bg-white text-[#9F1239] shadow-2xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {tab}
                  </button>
                )
              )}
            </div>
          </div>

          {loadingRequests ? (
            <p className="py-8 text-sm text-gray-500 text-center">Loading urgent blood requests...</p>
          ) : filteredRequests.length === 0 ? (
            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-8 text-center text-sm text-gray-600">
              No urgent requests match the selected filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {filteredRequests.map((reqItem) => {
                const isCritical = reqItem.urgency_level === 'Critical';
                const isFulfilled = reqItem.status === 'Fulfilled';
                const isAccepted = reqItem.status === 'Donor Accepted';

                return (
                  <article
                    key={reqItem.id}
                    data-testid={`urgent-request-card-${reqItem.id}`}
                    className="bg-white border border-rose-100 rounded-2xl p-6 shadow-xs flex flex-col justify-between gap-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600 mb-1.5">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md border ${
                                isCritical
                                  ? 'bg-red-50 text-[#DC2626] border-red-200'
                                  : reqItem.urgency_level === 'High'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-gray-50 text-gray-700 border-gray-200'
                              }`}
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>{reqItem.urgency_level}</span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md border ${
                                isFulfilled
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : isAccepted
                                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                                  : 'bg-rose-50 text-[#9F1239] border-rose-200'
                              }`}
                            >
                              {isFulfilled ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <Clock className="w-3 h-3" />
                              )}
                              <span>{reqItem.status}</span>
                            </span>
                          </div>
                          <h3 className="font-display text-lg font-bold text-gray-900">
                            {reqItem.patient_name}
                          </h3>
                          <p className="text-sm text-gray-700 font-medium">
                            {reqItem.hospital_name}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="font-display text-2xl font-bold text-[#9F1239]">
                            {reqItem.patient_blood_group}
                          </span>
                          <p className="text-xs text-gray-600 tabular-nums">
                            {reqItem.units_required} {reqItem.units_required === 1 ? 'unit' : 'units'}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-gray-600 pt-3 border-t border-gray-100">
                        <p className="flex items-center gap-1.5">
                          <Droplets className="w-3.5 h-3.5 text-[#9F1239] shrink-0" />
                          <span>{reqItem.blood_component}</span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#9F1239] shrink-0" />
                          <span>
                            {reqItem.hospital_address}, {reqItem.city}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#9F1239] shrink-0" />
                          <span className="tabular-nums">
                            Needed: {reqItem.required_datetime.replace('T', ' ')}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 text-[#9F1239] shrink-0" />
                          <span>
                            {reqItem.contact_person_name}
                            {reqItem.contact_locked ? ' (Sign in for phone)' : ` · ${reqItem.contact_phone}`}
                          </span>
                        </p>
                      </div>

                      {reqItem.additional_info && (
                        <p className="mt-3 text-xs text-gray-600 bg-gray-50 rounded-lg px-3 py-2">
                          {reqItem.additional_info}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void loadMatchesForRequest(reqItem.id)}
                        className="px-4 py-2 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                      >
                        View Matches
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isFulfilled && user?.role === 'donor' && (
                          <>
                            <button
                              type="button"
                              disabled={respondingId === reqItem.id}
                              onClick={() => void handleDonorRespond(reqItem.id, 'Accepted')}
                              className={`px-4 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer ${
                                reqItem.my_response === 'Accepted'
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-[#9F1239] text-white hover:bg-[#881337]'
                              }`}
                            >
                              {reqItem.my_response === 'Accepted' ? 'Accepted' : 'Accept Request'}
                            </button>
                            <button
                              type="button"
                              disabled={respondingId === reqItem.id}
                              onClick={() => void handleDonorRespond(reqItem.id, 'Rejected')}
                              className={`px-4 py-2 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                                reqItem.my_response === 'Rejected'
                                  ? 'bg-gray-200 text-gray-800 border-gray-300'
                                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                              }`}
                            >
                              {reqItem.my_response === 'Rejected' ? 'Rejected' : 'Reject'}
                            </button>
                          </>
                        )}

                        {!isFulfilled && !user && (
                          <a
                            href="/login?next=%2Furgent-request"
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate('/login?next=%2Furgent-request');
                            }}
                            className="px-4 py-2 text-xs font-semibold text-gray-700 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors"
                          >
                            Donor Login to Respond
                          </a>
                        )}

                        {!isFulfilled && user && user.role !== 'blood_bank' && (
                          <button
                            type="button"
                            disabled={respondingId === reqItem.id}
                            onClick={() => void handleMarkFulfilled(reqItem.id)}
                            className="px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full hover:bg-emerald-100 transition-colors cursor-pointer"
                          >
                            Mark Fulfilled
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
