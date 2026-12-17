import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  LocateFixed,
  Phone,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AuthUser } from '../components/Navbar';
import { BloodBankInventoryTab } from '../components/BloodBankInventoryTab';
import { BloodBankPushCard } from '../components/BloodBankPushCard';
import {
  formatChangeTypeLabel,
  sanitizeTelHref,
  validateBloodBankProfileUpdate,
  type BloodBankRequestStatus,
} from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  formatRequestStatusLabel,
  getRequestStatusBadgeClasses,
  type BloodBankDashboardSummary,
  type BloodBankNotificationItem,
  type BloodBankProfile,
  type BloodBankRequestItem,
  type EnrichedInventoryItem,
  type InventoryHistoryItem,
} from '../lib/bloodBankTypes';

interface BloodBankDashboardPageProps {
  user: AuthUser | null;
  authChecked: boolean;
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
  onProfileSynced: () => void;
  onPushEnabled?: () => void;
}

type DashboardTab = 'inventory' | 'requests' | 'history' | 'notifications' | 'profile';
type RequestFilter = 'all' | BloodBankRequestStatus;

export function BloodBankDashboardPage({
  user,
  authChecked,
  onNavigate,
  onFlash,
  onProfileSynced,
  onPushEnabled,
}: BloodBankDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('inventory');
  const [profile, setProfile] = useState<BloodBankProfile | null>(null);
  const [summary, setSummary] = useState<BloodBankDashboardSummary | null>(null);
  const [inventory, setInventory] = useState<EnrichedInventoryItem[]>([]);
  const [requests, setRequests] = useState<BloodBankRequestItem[]>([]);
  const [history, setHistory] = useState<InventoryHistoryItem[]>([]);
  const [notifications, setNotifications] = useState<BloodBankNotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [requestFilter, setRequestFilter] = useState<RequestFilter>('all');
  const [staffNotes, setStaffNotes] = useState<Record<number, string>>({});
  const [actionBusyId, setActionBusyId] = useState<number | null>(null);

  // Profile edit form state
  const [pName, setPName] = useState('');
  const [pPerson, setPPerson] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pAddress, setPAddress] = useState('');
  const [pCity, setPCity] = useState('');
  const [pState, setPState] = useState('');
  const [pPincode, setPPincode] = useState('');
  const [pLat, setPLat] = useState('');
  const [pLng, setPLng] = useState('');
  const [pHours, setPHours] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/blood-bank/dashboard');
      if (res.status === 401 || res.status === 403) {
        onFlash('error', 'Please sign in with an active blood bank account.');
        onNavigate('/blood-bank/login', { replace: true });
        return;
      }
      if (!res.ok) {
        onFlash('error', 'Unable to load blood bank dashboard.');
        return;
      }
      const data = (await res.json()) as {
        profile: BloodBankProfile;
        summary: BloodBankDashboardSummary;
        inventory: EnrichedInventoryItem[];
        requests: BloodBankRequestItem[];
        history: InventoryHistoryItem[];
        notifications: BloodBankNotificationItem[];
      };
      setProfile(data.profile);
      setSummary(data.summary);
      setInventory(data.inventory);
      setRequests(data.requests);
      setHistory(data.history);
      setNotifications(data.notifications);

      setPName(data.profile.name);
      setPPerson(data.profile.authorized_person);
      setPPhone(data.profile.phone);
      setPAddress(data.profile.address);
      setPCity(data.profile.city);
      setPState(data.profile.state);
      setPPincode(data.profile.pincode);
      setPLat(String(data.profile.latitude));
      setPLng(String(data.profile.longitude));
      setPHours(data.profile.operating_hours || '');
    } catch {
      onFlash('error', 'Network error while loading blood bank dashboard.');
    } finally {
      setLoading(false);
    }
  }, [onFlash, onNavigate]);

  useEffect(() => {
    if (!authChecked) return;
    if (!user || user.role !== 'blood_bank') {
      onFlash('error', 'Please sign in with a registered blood bank account.');
      onNavigate('/blood-bank/login', { replace: true });
      return;
    }
    void loadDashboard();
  }, [authChecked, user, loadDashboard, onFlash, onNavigate]);

  const handleRequestAction = async (
    requestId: number,
    action: 'approve_reserve' | 'reject' | 'issue_complete' | 'cancel_reservation'
  ) => {
    setActionBusyId(requestId);
    try {
      const res = await fetch(`/api/blood-bank/requests/${requestId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, staff_note: (staffNotes[requestId] ?? '').trim() }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Could not process blood request.');
        return;
      }
      onFlash('success', data.message ?? 'Blood request updated.');
      await loadDashboard();
    } catch {
      onFlash('error', 'Network error while updating request.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleMarkNotificationRead = async (notif: BloodBankNotificationItem) => {
    if (!notif.is_read) {
      await fetch('/api/blood-bank/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: notif.id }),
      });
    }
    if (notif.request_id) {
      setActiveTab('requests');
      setRequestFilter('all');
    }
    await loadDashboard();
  };

  const handleMarkAllRead = async () => {
    const res = await fetch('/api/blood-bank/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true }),
    });
    if (res.ok) {
      onFlash('success', 'All notifications marked as read.');
      await loadDashboard();
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const payload = {
      name: pName,
      authorized_person: pPerson,
      phone: pPhone,
      address: pAddress,
      city: pCity,
      state: pState,
      pincode: pPincode,
      latitude: pLat,
      longitude: pLng,
      operating_hours: pHours,
    };
    const check = validateBloodBankProfileUpdate(payload);
    if (!check.valid) {
      setProfileError(check.error ?? 'Please check the profile fields.');
      return;
    }

    setSavingProfile(true);
    try {
      const res = await fetch('/api/blood-bank/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setProfileError(data.error ?? 'Unable to update profile.');
        return;
      }
      onFlash('success', data.message ?? 'Profile updated successfully.');
      onProfileSynced();
      await loadDashboard();
    } catch {
      setProfileError('Network error while saving profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDetectProfileLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setProfileError('Geolocation is unavailable in this browser. Enter coordinates manually.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPLat(pos.coords.latitude.toFixed(6));
        setPLng(pos.coords.longitude.toFixed(6));
      },
      () => {
        setProfileError('Could not access current location. Enter coordinates manually.');
      },
      { timeout: 8000 }
    );
  };

  if (loading || !profile || !summary) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-14 text-center text-sm text-gray-500">
        Loading blood bank dashboard...
      </div>
    );
  }

  const isVerified = profile.verification_status === 'verified' && profile.account_status === 'active';
  const filteredRequests = requests.filter((r) =>
    requestFilter === 'all' ? true : r.request_status === requestFilter
  );

  const tabs: Array<{ id: DashboardTab; label: string; count?: number }> = [
    { id: 'inventory', label: 'Inventory' },
    { id: 'requests', label: 'Requests', count: summary.pendingRequests || undefined },
    { id: 'history', label: 'History' },
    { id: 'notifications', label: 'Notifications', count: summary.unreadNotifications || undefined },
    { id: 'profile', label: 'Profile & Alerts' },
  ];

  return (
    <div className="bg-gray-50/40 min-h-full">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
        {/* Header */}
        <div className="bg-white border border-rose-100 rounded-2xl p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-2xl font-bold text-gray-900">{profile.name}</h1>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-md border ${
                    isVerified
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : profile.verification_status === 'rejected'
                        ? 'bg-red-50 text-red-800 border-red-200'
                        : 'bg-amber-50 text-amber-900 border-amber-200'
                  }`}
                >
                  {isVerified ? (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isVerified
                      ? 'Verified Blood Bank'
                      : profile.verification_status === 'rejected'
                        ? 'Verification Rejected'
                        : 'Pending Verification'}
                  </span>
                </span>
              </div>
              <p className="mt-1 text-xs sm:text-sm text-gray-600">
                License <span className="font-semibold text-gray-800">{profile.registration_number}</span>{' '}
                · {profile.city}, {profile.state} · {profile.authorized_person}
              </p>
            </div>
          </div>
          <div className="text-xs text-gray-600 lg:text-right">
            <p className="font-medium text-gray-800">Inventory Freshness</p>
            <p
              className={`mt-0.5 tabular-nums ${
                summary.freshness.isOutdated ? 'text-amber-800 font-semibold' : 'text-emerald-800 font-medium'
              }`}
            >
              {summary.freshness.label}
            </p>
          </div>
        </div>

        {/* Verification Status Banner */}
        {!isVerified && (
          <div
            role="status"
            className={`p-4 rounded-xl border text-sm flex items-start gap-3 ${
              profile.verification_status === 'rejected'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {profile.verification_status === 'rejected'
                  ? 'Your registration application was not approved.'
                  : 'Your blood bank registration is awaiting administrator verification.'}
              </p>
              <p className="mt-0.5">
                {profile.review_note
                  ? `Administrator note: ${profile.review_note}`
                  : 'While unverified, your facility is hidden from public search and cannot publish inventory updates or process requests.'}
              </p>
            </div>
          </div>
        )}

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-500">Total Available Units</p>
            <p
              className="mt-2 font-display text-3xl font-bold text-[#9F1239] tabular-nums"
              data-testid="bb-kpi-available"
            >
              {summary.totalAvailableUnits}
            </p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-500">Reserved Units</p>
            <p
              className="mt-2 font-display text-3xl font-bold text-blue-700 tabular-nums"
              data-testid="bb-kpi-reserved"
            >
              {summary.totalReservedUnits}
            </p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-500">Pending Requests</p>
            <p
              className="mt-2 font-display text-3xl font-bold text-amber-700 tabular-nums"
              data-testid="bb-kpi-pending"
            >
              {summary.pendingRequests}
            </p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-500">Approved / Completed</p>
            <p
              className="mt-2 font-display text-3xl font-bold text-emerald-700 tabular-nums"
              data-testid="bb-kpi-completed"
            >
              {summary.approvedRequests} / {summary.completedRequests}
            </p>
          </div>
        </div>

        {/* Segmented Tab Bar */}
        <div
          role="tablist"
          aria-label="Blood bank dashboard sections"
          className="flex flex-wrap gap-1 p-1 bg-gray-200/70 rounded-xl w-fit max-w-full"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                  active ? 'bg-white text-[#9F1239] shadow-2xs' : 'text-gray-700 hover:text-gray-900'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className="text-xs tabular-nums font-bold px-1.5 py-0.5 rounded bg-[#FFF1F2] text-[#9F1239]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Inventory Tab */}
        {activeTab === 'inventory' && (
          <BloodBankInventoryTab
            inventory={inventory}
            isVerified={isVerified}
            onUpdated={async (msg) => {
              onFlash('success', msg);
              await loadDashboard();
            }}
            onFlash={onFlash}
          />
        )}

        {/* Requests Tab */}
        {activeTab === 'requests' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-gray-900">
                  Incoming Blood Requests
                </h2>
                <p className="text-xs text-gray-600 mt-0.5">
                  Units are never deducted automatically on submission. Confirm stock and crossmatch readiness before reserving or issuing.
                </p>
              </div>
              <div className="flex flex-wrap gap-1 p-1 bg-white border border-gray-200 rounded-xl w-fit">
                {(['all', 'pending', 'approved', 'completed', 'rejected', 'cancelled'] as RequestFilter[]).map(
                  (f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setRequestFilter(f)}
                      className={`px-3 py-1 text-xs font-semibold rounded-lg capitalize cursor-pointer ${
                        requestFilter === f
                          ? 'bg-[#FFF1F2] text-[#9F1239]'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {f}
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredRequests.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-sm text-gray-600">
                {requests.length === 0
                  ? 'No blood requests have been sent to your blood bank yet.'
                  : 'No requests match the selected status filter.'}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredRequests.map((reqItem) => {
                  const busy = actionBusyId === reqItem.id;
                  return (
                    <article
                      key={reqItem.id}
                      data-testid={`bb-request-card-${reqItem.id}`}
                      className="bg-white border border-gray-200 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${getRequestStatusBadgeClasses(
                                reqItem.request_status
                              )}`}
                            >
                              {formatRequestStatusLabel(reqItem.request_status)}
                            </span>
                            <span className="text-xs font-semibold text-[#9F1239]">
                              {reqItem.urgency_level} Urgency
                            </span>
                            <span className="text-xs text-gray-500 tabular-nums">
                              Request #{reqItem.id} · {formatDateTimeShort(reqItem.created_at)}
                            </span>
                          </div>
                          <h3 className="font-display text-lg font-bold text-gray-900">
                            {reqItem.patient_name} — {reqItem.hospital}
                          </h3>
                          <p className="text-xs sm:text-sm text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>Contact: {reqItem.contact_person}</span>
                            <a
                              href={sanitizeTelHref(reqItem.contact_phone)}
                              className="inline-flex items-center gap-1 font-semibold text-[#9F1239] hover:underline tabular-nums"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>{reqItem.contact_phone}</span>
                            </a>
                          </p>
                        </div>

                        <div className="sm:text-right shrink-0">
                          <p className="font-display text-2xl font-bold text-[#9F1239]">
                            {reqItem.blood_group}
                          </p>
                          <p className="text-xs font-medium text-gray-700 tabular-nums">
                            {reqItem.units_required}{' '}
                            {reqItem.units_required === 1 ? 'unit' : 'units'} ·{' '}
                            {reqItem.blood_component}
                          </p>
                        </div>
                      </div>

                      {reqItem.notes && (
                        <p className="text-xs text-gray-700 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                          <strong className="text-gray-900">Requester note:</strong> {reqItem.notes}
                        </p>
                      )}

                      {reqItem.staff_note && (
                        <p className="text-xs text-gray-700 bg-[#FFF1F2]/60 border border-rose-100 rounded-lg px-3 py-2">
                          <strong className="text-gray-900">Staff note:</strong> {reqItem.staff_note}
                        </p>
                      )}

                      {isVerified &&
                        (reqItem.request_status === 'pending' ||
                          reqItem.request_status === 'approved') && (
                          <div className="pt-3 border-t border-gray-100 flex flex-col lg:flex-row lg:items-center gap-3">
                            <input
                              type="text"
                              aria-label={`Staff note for request #${reqItem.id}`}
                              maxLength={300}
                              value={staffNotes[reqItem.id] ?? ''}
                              onChange={(e) =>
                                setStaffNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                              }
                              placeholder="Optional staff note (e.g., crossmatch tag, collection window)"
                              className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                            />
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {reqItem.request_status === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRequestAction(reqItem.id, 'approve_reserve')}
                                    className="px-4 py-2 text-xs font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    {busy ? 'Processing...' : 'Approve & Reserve'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRequestAction(reqItem.id, 'reject')}
                                    className="px-4 py-2 text-xs font-semibold text-gray-700 border border-gray-300 rounded-full hover:bg-gray-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              {reqItem.request_status === 'approved' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRequestAction(reqItem.id, 'issue_complete')}
                                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-full hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    {busy ? 'Issuing...' : 'Issue & Complete'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleRequestAction(reqItem.id, 'cancel_reservation')
                                    }
                                    className="px-4 py-2 text-xs font-semibold text-gray-700 border border-gray-300 rounded-full hover:bg-gray-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    Cancel Reservation
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                    </article>
                  );
                })}
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Always complete mandatory laboratory grouping, screening, and physical crossmatching before issuing blood components.
              </span>
            </div>
          </section>
        )}

        {/* History Tab */}
        {activeTab === 'history' && (
          <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100">
              <h2 className="font-display text-lg font-bold text-gray-900">
                Inventory Update History
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Audit log of manual adjustments, donations, reservations, releases, and issued units.
              </p>
            </div>
            {history.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-600">
                No inventory updates have been recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                      <th className="px-4 py-3">Date &amp; Time</th>
                      <th className="px-4 py-3">Group</th>
                      <th className="px-4 py-3">Change</th>
                      <th className="px-4 py-3 text-right">Prev</th>
                      <th className="px-4 py-3 text-right">Delta</th>
                      <th className="px-4 py-3 text-right">Updated</th>
                      <th className="px-4 py-3">Updated By</th>
                      <th className="px-4 py-3">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {history.map((h) => (
                      <tr key={h.id} className="hover:bg-gray-50/70">
                        <td className="px-4 py-3 tabular-nums text-gray-600 whitespace-nowrap">
                          {formatDateTimeShort(h.created_at)}
                        </td>
                        <td className="px-4 py-3 font-display font-bold text-[#9F1239]">
                          {h.blood_group}
                        </td>
                        <td className="px-4 py-3 text-gray-800 font-medium whitespace-nowrap">
                          {formatChangeTypeLabel(h.change_type)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                          {h.previous_units}
                        </td>
                        <td
                          className={`px-4 py-3 text-right tabular-nums font-semibold ${
                            h.units_changed > 0
                              ? 'text-emerald-700'
                              : h.units_changed < 0
                                ? 'text-red-700'
                                : 'text-gray-600'
                          }`}
                        >
                          {h.units_changed > 0 ? `+${h.units_changed}` : h.units_changed}
                          {h.reserved_delta !== 0 && (
                            <span className="block text-[11px] text-blue-700 font-normal">
                              res {h.reserved_delta > 0 ? `+${h.reserved_delta}` : h.reserved_delta}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold text-gray-900">
                          {h.updated_units}
                        </td>
                        <td className="px-4 py-3 text-gray-600 text-xs">{h.updated_by}</td>
                        <td className="px-4 py-3 text-gray-600 text-xs max-w-xs">{h.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Notifications Tab */}
        {activeTab === 'notifications' && (
          <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-[#9F1239]" />
                <h2 className="font-display text-lg font-bold text-gray-900">
                  Notification Centre
                </h2>
              </div>
              {summary.unreadNotifications > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="text-xs font-semibold text-[#9F1239] hover:underline cursor-pointer"
                >
                  Mark all as read
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-600">
                No notifications yet. Incoming blood requests and verification updates appear here.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {notifications.map((n) => (
                  <li
                    key={n.id}
                    className={`px-6 py-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 ${
                      n.is_read ? 'bg-white' : 'bg-[#FFF1F2]/50'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-gray-900">{n.title}</p>
                        {!n.is_read && (
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#9F1239] text-white">
                            New
                          </span>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-gray-600">{n.message}</p>
                      <p className="text-xs text-gray-400 tabular-nums">
                        {formatDateTimeShort(n.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationRead(n)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#9F1239] border border-rose-200 rounded-full hover:bg-[#FFF1F2] cursor-pointer"
                      >
                        {n.is_read && !n.request_id ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Read</span>
                          </>
                        ) : (
                          <span>{n.request_id ? 'Open Request' : 'Mark Read'}</span>
                        )}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Profile & Alerts Tab */}
        {activeTab === 'profile' && (
          <div className="space-y-6">
            <section className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs">
              <h2 className="font-display text-lg font-bold text-gray-900">
                Facility Profile Management
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Official email and registration/license number are locked after registration.
              </p>

              {profileError && (
                <div
                  role="alert"
                  className="mt-4 p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl"
                >
                  {profileError}
                </div>
              )}

              <form noValidate onSubmit={handleSaveProfile} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">
                      Registration / License Number (Read-only)
                    </label>
                    <p className="px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 font-medium">
                      {profile.registration_number}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 mb-1">
                      Official Email (Read-only)
                    </label>
                    <p className="px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 font-medium">
                      {profile.email}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="prof-name" className="block text-sm font-semibold text-gray-800 mb-1">
                      Blood Bank Name *
                    </label>
                    <input
                      id="prof-name"
                      type="text"
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-person" className="block text-sm font-semibold text-gray-800 mb-1">
                      Authorized Person *
                    </label>
                    <input
                      id="prof-person"
                      type="text"
                      value={pPerson}
                      onChange={(e) => setPPerson(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-phone" className="block text-sm font-semibold text-gray-800 mb-1">
                      Contact Number *
                    </label>
                    <input
                      id="prof-phone"
                      type="tel"
                      value={pPhone}
                      onChange={(e) => setPPhone(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-hours" className="block text-sm font-semibold text-gray-800 mb-1">
                      Operating Hours
                    </label>
                    <input
                      id="prof-hours"
                      type="text"
                      value={pHours}
                      onChange={(e) => setPHours(e.target.value)}
                      placeholder="e.g., Open 24 hours"
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="prof-address" className="block text-sm font-semibold text-gray-800 mb-1">
                      Complete Address *
                    </label>
                    <input
                      id="prof-address"
                      type="text"
                      value={pAddress}
                      onChange={(e) => setPAddress(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-city" className="block text-sm font-semibold text-gray-800 mb-1">
                      City *
                    </label>
                    <input
                      id="prof-city"
                      type="text"
                      value={pCity}
                      onChange={(e) => setPCity(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-state" className="block text-sm font-semibold text-gray-800 mb-1">
                      State *
                    </label>
                    <input
                      id="prof-state"
                      type="text"
                      value={pState}
                      onChange={(e) => setPState(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-pincode" className="block text-sm font-semibold text-gray-800 mb-1">
                      PIN Code *
                    </label>
                    <input
                      id="prof-pincode"
                      type="text"
                      value={pPincode}
                      onChange={(e) => setPPincode(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={handleDetectProfileLocation}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] cursor-pointer"
                    >
                      <LocateFixed className="w-3.5 h-3.5" />
                      <span>Use Current Location</span>
                    </button>
                  </div>
                  <div>
                    <label htmlFor="prof-lat" className="block text-sm font-semibold text-gray-800 mb-1">
                      Latitude *
                    </label>
                    <input
                      id="prof-lat"
                      type="number"
                      step="any"
                      value={pLat}
                      onChange={(e) => setPLat(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-lng" className="block text-sm font-semibold text-gray-800 mb-1">
                      Longitude *
                    </label>
                    <input
                      id="prof-lng"
                      type="number"
                      step="any"
                      value={pLng}
                      onChange={(e) => setPLng(e.target.value)}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                    />
                  </div>
                </div>
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 cursor-pointer"
                  >
                    {savingProfile ? 'Saving...' : 'Save Profile Changes'}
                  </button>
                </div>
              </form>
            </section>

            <BloodBankPushCard onFlash={onFlash} onEnabled={onPushEnabled} />
          </div>
        )}
      </div>
    </div>
  );
}
