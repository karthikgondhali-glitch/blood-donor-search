import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Pencil,
  RotateCcw,
  Search,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { BLOOD_GROUPS, formatLocalDate } from '../lib/bloodRules';
import {
  DONOR_GENDERS,
  MAX_DONOR_AGE,
  MIN_ADMIN_DONOR_PASSWORD_LENGTH,
  MIN_DONOR_AGE,
  validateAdminDonorInput,
  type AdminDonorFormInput,
  type AdminDonorRecord,
  type AdminDonorSummary,
} from '../lib/adminDonorRules';
import { formatDateTimeShort } from '../lib/bloodBankTypes';

interface AdminDonorsTabProps {
  openAddPending: boolean;
  onConsumeOpenAdd: () => void;
  refreshSignal: number;
  onFlash: (type: 'success' | 'error', text: string) => void;
  onDonorChanged: () => void;
}

interface DonorFormState {
  name: string;
  email: string;
  phone: string;
  password: string;
  blood_group: string;
  age: string;
  gender: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  availability: string;
  last_donation_date: string;
  can_donate_platelets: boolean;
}

const EMPTY_FORM: DonorFormState = {
  name: '',
  email: '',
  phone: '',
  password: '',
  blood_group: '',
  age: '',
  gender: '',
  address: '',
  city: '',
  state: '',
  pincode: '',
  availability: 'Available',
  last_donation_date: '',
  can_donate_platelets: false,
};

function donorToFormState(donor: AdminDonorRecord): DonorFormState {
  return {
    name: donor.name,
    email: donor.email,
    phone: donor.phone,
    password: '',
    blood_group: donor.blood_group,
    age: donor.age === null ? '' : String(donor.age),
    gender: donor.gender || '',
    address: donor.address || '',
    city: donor.city,
    state: donor.state || '',
    pincode: donor.pincode || '',
    availability: donor.account_status === 'deactivated' ? 'Unavailable' : donor.availability,
    last_donation_date: donor.last_donation_date ?? '',
    can_donate_platelets: donor.can_donate_platelets,
  };
}

export function AdminDonorsTab({
  openAddPending,
  onConsumeOpenAdd,
  refreshSignal,
  onFlash,
  onDonorChanged,
}: AdminDonorsTabProps) {
  const [donors, setDonors] = useState<AdminDonorRecord[]>([]);
  const [summary, setSummary] = useState<AdminDonorSummary>({
    total: 0,
    active: 0,
    available: 0,
    deactivated: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [cityInput, setCityInput] = useState('');
  const [debouncedCity, setDebouncedCity] = useState('');
  const [bloodGroupFilter, setBloodGroupFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState('');

  // Add / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingDonor, setEditingDonor] = useState<AdminDonorRecord | null>(null);
  const [form, setForm] = useState<DonorFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  // Remove (deactivate) confirmation modal
  const [removeTarget, setRemoveTarget] = useState<AdminDonorRecord | null>(null);
  const [removeReason, setRemoveReason] = useState('');
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  // Reactivate confirmation modal
  const [reactivateTarget, setReactivateTarget] = useState<AdminDonorRecord | null>(null);
  const [reactivateError, setReactivateError] = useState<string | null>(null);

  const todayDate = formatLocalDate(new Date());

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedCity(cityInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [cityInput]);

  const loadDonors = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (bloodGroupFilter) params.set('blood_group', bloodGroupFilter);
      if (debouncedCity) params.set('city', debouncedCity);
      if (availabilityFilter) params.set('availability', availabilityFilter);
      if (accountStatusFilter) params.set('account_status', accountStatusFilter);
      const qs = params.toString();
      const res = await fetch(qs ? `/api/admin/donors?${qs}` : '/api/admin/donors');
      const data = (await res.json()) as {
        donors?: AdminDonorRecord[];
        summary?: AdminDonorSummary;
        error?: string;
      };
      if (!res.ok) {
        setLoadError(data.error ?? 'Unable to load donor records.');
        return;
      }
      setDonors(data.donors ?? []);
      if (data.summary) {
        setSummary(data.summary);
      }
    } catch {
      setLoadError('Network error while loading donor records.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, bloodGroupFilter, debouncedCity, availabilityFilter, accountStatusFilter]);

  useEffect(() => {
    void loadDonors();
  }, [loadDonors, refreshSignal]);

  const openAddModal = useCallback(() => {
    setEditingDonor(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  }, []);

  useEffect(() => {
    if (openAddPending) {
      openAddModal();
      onConsumeOpenAdd();
    }
  }, [openAddPending, openAddModal, onConsumeOpenAdd]);

  const openEditModal = (donor: AdminDonorRecord) => {
    setEditingDonor(donor);
    setForm(donorToFormState(donor));
    setFormError(null);
    setFormOpen(true);
  };

  const closeFormModal = useCallback(() => {
    if (formBusy) return;
    setFormOpen(false);
    setEditingDonor(null);
    setFormError(null);
  }, [formBusy]);

  const closeRemoveModal = useCallback(() => {
    if (statusBusy) return;
    setRemoveTarget(null);
    setRemoveReason('');
    setRemoveError(null);
  }, [statusBusy]);

  const closeReactivateModal = useCallback(() => {
    if (statusBusy) return;
    setReactivateTarget(null);
    setReactivateError(null);
  }, [statusBusy]);

  useEffect(() => {
    if (!formOpen && !removeTarget && !reactivateTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (removeTarget) closeRemoveModal();
      else if (reactivateTarget) closeReactivateModal();
      else if (formOpen) closeFormModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [formOpen, removeTarget, reactivateTarget, closeFormModal, closeRemoveModal, closeReactivateModal]);

  const handleFieldChange = <K extends keyof DonorFormState>(key: K, value: DonorFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const mode: 'create' | 'update' = editingDonor ? 'update' : 'create';
    const payload: AdminDonorFormInput = {
      name: form.name,
      email: form.email,
      phone: form.phone,
      password: form.password,
      blood_group: form.blood_group,
      age: form.age,
      gender: form.gender,
      address: form.address,
      city: form.city,
      state: form.state,
      pincode: form.pincode,
      availability:
        editingDonor?.account_status === 'deactivated' ? 'Unavailable' : form.availability,
      last_donation_date: form.last_donation_date,
      can_donate_platelets: form.can_donate_platelets,
    };

    const validation = validateAdminDonorInput(payload, mode, todayDate);
    if (!validation.valid) {
      setFormError(validation.error ?? 'Please check the highlighted donor details.');
      return;
    }

    setFormBusy(true);
    try {
      const url = editingDonor ? `/api/admin/donors/${editingDonor.id}` : '/api/admin/donors';
      const method = editingDonor ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        message?: string;
        summary?: AdminDonorSummary;
        error?: string;
      };
      if (!res.ok) {
        setFormError(data.error ?? 'Unable to save donor account.');
        return;
      }
      if (data.summary) setSummary(data.summary);
      setFormOpen(false);
      setEditingDonor(null);
      setForm(EMPTY_FORM);
      onFlash(
        'success',
        data.message ?? (editingDonor ? 'Donor account updated.' : 'Donor account created.')
      );
      await loadDonors();
      onDonorChanged();
    } catch {
      setFormError('Network error while saving donor account.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!removeTarget) return;
    setRemoveError(null);
    setStatusBusy(true);
    try {
      const res = await fetch(`/api/admin/donors/${removeTarget.id}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: removeReason.trim() }),
      });
      const data = (await res.json()) as {
        message?: string;
        summary?: AdminDonorSummary;
        error?: string;
      };
      if (!res.ok) {
        setRemoveError(data.error ?? 'Unable to deactivate donor account.');
        return;
      }
      if (data.summary) setSummary(data.summary);
      setRemoveTarget(null);
      setRemoveReason('');
      onFlash('success', data.message ?? 'Donor account deactivated.');
      await loadDonors();
      onDonorChanged();
    } catch {
      setRemoveError('Network error while deactivating donor account.');
    } finally {
      setStatusBusy(false);
    }
  };

  const handleConfirmReactivate = async () => {
    if (!reactivateTarget) return;
    setReactivateError(null);
    setStatusBusy(true);
    try {
      const res = await fetch(`/api/admin/donors/${reactivateTarget.id}/reactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        message?: string;
        summary?: AdminDonorSummary;
        error?: string;
      };
      if (!res.ok) {
        setReactivateError(data.error ?? 'Unable to reactivate donor account.');
        return;
      }
      if (data.summary) setSummary(data.summary);
      setReactivateTarget(null);
      onFlash('success', data.message ?? 'Donor account reactivated.');
      await loadDonors();
      onDonorChanged();
    } catch {
      setReactivateError('Network error while reactivating donor account.');
    } finally {
      setStatusBusy(false);
    }
  };

  const hasActiveFilters = Boolean(
    searchInput.trim() ||
      cityInput.trim() ||
      bloodGroupFilter ||
      availabilityFilter ||
      accountStatusFilter
  );

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setCityInput('');
    setDebouncedCity('');
    setBloodGroupFilter('');
    setAvailabilityFilter('');
    setAccountStatusFilter('');
  };

  const isEditingDeactivated = editingDonor?.account_status === 'deactivated';

  return (
    <div className="space-y-5">
      {/* Donor Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <p className="text-xs font-semibold text-gray-500">Total Donors</p>
          <p
            className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-gray-900 tabular-nums"
            data-testid="donor-kpi-total"
          >
            {summary.total}
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <p className="text-xs font-semibold text-gray-500">Active Accounts</p>
          <p
            className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums"
            data-testid="donor-kpi-active"
          >
            {summary.active}
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <p className="text-xs font-semibold text-gray-500">Available Now</p>
          <p
            className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-[#9F1239] tabular-nums"
            data-testid="donor-kpi-available"
          >
            {summary.available}
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-2xs">
          <p className="text-xs font-semibold text-gray-500">Deactivated</p>
          <p
            className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-gray-600 tabular-nums"
            data-testid="donor-kpi-deactivated"
          >
            {summary.deactivated}
          </p>
        </div>
      </div>

      {/* Filters & Donor Management Table */}
      <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#9F1239]" />
            <h2 className="font-display text-lg font-bold text-gray-900">Donor Management</h2>
            <span className="text-xs font-semibold text-gray-500 tabular-nums">
              {loading ? '' : `· ${donors.length} shown`}
            </span>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-semibold text-[#9F1239] hover:text-[#881337] underline underline-offset-2 cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Search & Filter Controls */}
        <div className="px-5 sm:px-6 py-4 bg-gray-50/70 border-b border-gray-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="relative sm:col-span-2 lg:col-span-3">
            <label htmlFor="donor-filter-search" className="sr-only">
              Search donors by name, email, or phone
            </label>
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="donor-filter-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name, email, phone"
              className="w-full pl-9 pr-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="donor-filter-group" className="sr-only">
              Filter by blood group
            </label>
            <select
              id="donor-filter-group"
              value={bloodGroupFilter}
              onChange={(e) => setBloodGroupFilter(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-100"
            >
              <option value="">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="donor-filter-city" className="sr-only">
              Filter by city
            </label>
            <input
              id="donor-filter-city"
              type="text"
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              placeholder="Filter by city"
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="donor-filter-availability" className="sr-only">
              Filter by availability
            </label>
            <select
              id="donor-filter-availability"
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-100"
            >
              <option value="">All Availability</option>
              <option value="Available">Available</option>
              <option value="Unavailable">Unavailable</option>
            </select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="donor-filter-status" className="sr-only">
              Filter by account status
            </label>
            <select
              id="donor-filter-status"
              value={accountStatusFilter}
              onChange={(e) => setAccountStatusFilter(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-100"
            >
              <option value="">All Account Statuses</option>
              <option value="active">Active</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            className="m-5 p-4 text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-3"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadDonors()}
              className="px-3 py-1.5 text-xs font-semibold text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-100 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {!loadError && loading && donors.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-500">Loading donor records...</div>
        ) : !loadError && donors.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-8 h-8 text-[#9F1239] mx-auto" />
            <p className="text-sm font-semibold text-gray-900">
              {hasActiveFilters ? 'No donors match your current filters' : 'No donor accounts yet'}
            </p>
            <p className="text-xs text-gray-600">
              {hasActiveFilters
                ? 'Try clearing one or more search filters to view all registered donors.'
                : 'Use the Add Donor button above to register a donor account.'}
            </p>
          </div>
        ) : !loadError ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[980px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-semibold text-gray-600 uppercase tracking-wide">
                  <th className="pl-5 pr-3 py-3 whitespace-nowrap">Donor ID</th>
                  <th className="px-3 py-3 whitespace-nowrap">Name</th>
                  <th className="px-3 py-3 whitespace-nowrap">Email</th>
                  <th className="px-3 py-3 whitespace-nowrap">Phone</th>
                  <th className="px-3 py-3 whitespace-nowrap">Blood Group</th>
                  <th className="px-3 py-3 whitespace-nowrap">City</th>
                  <th className="px-3 py-3 whitespace-nowrap">Availability</th>
                  <th className="px-3 py-3 whitespace-nowrap">Account Status</th>
                  <th className="pl-3 pr-5 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {donors.map((donor) => {
                  const isDeactivated = donor.account_status === 'deactivated';
                  return (
                    <tr
                      key={donor.id}
                      className={isDeactivated ? 'bg-gray-50/70 text-gray-500' : 'hover:bg-rose-50/20'}
                    >
                      <td className="pl-5 pr-3 py-3 font-medium tabular-nums text-gray-600 whitespace-nowrap">
                        #{donor.id}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <p className={`text-sm font-semibold ${isDeactivated ? 'text-gray-700' : 'text-gray-900'}`}>
                          {donor.name}
                        </p>
                        {isDeactivated && donor.deactivation_reason ? (
                          <p className="text-[11px] text-gray-500 mt-0.5 max-w-[160px] truncate" title={donor.deactivation_reason}>
                            {donor.deactivation_reason}
                          </p>
                        ) : donor.created_by_admin ? (
                          <p className="text-[11px] text-gray-500 mt-0.5">Added by admin</p>
                        ) : null}
                      </td>
                      <td
                        className="px-3 py-3 text-gray-700 whitespace-nowrap max-w-[215px] truncate"
                        title={donor.email}
                      >
                        {donor.email}
                      </td>
                      <td className="px-3 py-3 tabular-nums text-gray-700 whitespace-nowrap">
                        {donor.phone}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="inline-block font-display font-bold text-xs px-2 py-0.5 rounded-md bg-[#FFF1F2] text-[#9F1239] border border-rose-200">
                          {donor.blood_group}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-gray-700 whitespace-nowrap">
                        <span>{donor.city}</span>
                        {donor.state ? (
                          <span className="block text-[11px] text-gray-400">{donor.state}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            !isDeactivated && donor.availability === 'Available'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-gray-100 text-gray-600 border-gray-200'
                          }`}
                        >
                          {isDeactivated ? 'Unavailable' : donor.availability}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            isDeactivated
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          {isDeactivated ? 'Deactivated' : 'Active'}
                        </span>
                      </td>
                      <td className="pl-3 pr-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            aria-label={`Edit ${donor.name}`}
                            onClick={() => openEditModal(donor)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          {isDeactivated ? (
                            <button
                              type="button"
                              aria-label={`Reactivate ${donor.name}`}
                              onClick={() => {
                                setReactivateError(null);
                                setReactivateTarget(donor);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reactivate</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Remove ${donor.name}`}
                              onClick={() => {
                                setRemoveReason('');
                                setRemoveError(null);
                                setRemoveTarget(donor);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* Add / Edit Donor Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/50"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeFormModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-donor-modal-title"
            className="w-full max-w-2xl bg-white rounded-2xl border border-rose-100 shadow-xl flex flex-col max-h-[90vh]"
          >
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3
                  id="admin-donor-modal-title"
                  className="font-display text-lg font-bold text-gray-900"
                >
                  {editingDonor ? `Edit Donor #${editingDonor.id}` : 'Add New Donor'}
                </h3>
                <p className="text-xs text-gray-600 mt-0.5">
                  {editingDonor
                    ? 'Update donor profile information. Leave password blank to keep the current password.'
                    : 'Create a donor account directly in the network with the donor role assigned automatically.'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close donor form"
                onClick={closeFormModal}
                disabled={formBusy}
                className="p-1.5 text-gray-500 hover:text-gray-800 rounded-lg hover:bg-gray-100 cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              id="admin-donor-form"
              noValidate
              onSubmit={handleFormSubmit}
              className="overflow-y-auto px-6 py-5 space-y-4"
            >
              {formError && (
                <div
                  role="alert"
                  className="p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-lg"
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="donor-form-name" className="block text-xs font-semibold text-gray-800 mb-1">
                    Full Name *
                  </label>
                  <input
                    id="donor-form-name"
                    type="text"
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(e) => handleFieldChange('name', e.target.value)}
                    placeholder="e.g. Kavya Reddy"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-email" className="block text-xs font-semibold text-gray-800 mb-1">
                    Email Address *
                  </label>
                  <input
                    id="donor-form-email"
                    type="email"
                    required
                    maxLength={160}
                    value={form.email}
                    onChange={(e) => handleFieldChange('email', e.target.value)}
                    placeholder="donor@example.org"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-phone" className="block text-xs font-semibold text-gray-800 mb-1">
                    Phone Number *
                  </label>
                  <input
                    id="donor-form-phone"
                    type="tel"
                    required
                    maxLength={32}
                    value={form.phone}
                    onChange={(e) => handleFieldChange('phone', e.target.value)}
                    placeholder="+91 98450 00000"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-password" className="block text-xs font-semibold text-gray-800 mb-1">
                    {editingDonor
                      ? 'New Password (optional)'
                      : `Password (min ${MIN_ADMIN_DONOR_PASSWORD_LENGTH} chars) *`}
                  </label>
                  <input
                    id="donor-form-password"
                    type="password"
                    required={!editingDonor}
                    maxLength={128}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(e) => handleFieldChange('password', e.target.value)}
                    placeholder={editingDonor ? 'Leave blank to keep unchanged' : 'Temporary account password'}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-blood-group" className="block text-xs font-semibold text-gray-800 mb-1">
                    Blood Group *
                  </label>
                  <select
                    id="donor-form-blood-group"
                    required
                    value={form.blood_group}
                    onChange={(e) => handleFieldChange('blood_group', e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  >
                    <option value="">Select blood group</option>
                    {BLOOD_GROUPS.map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="donor-form-age" className="block text-xs font-semibold text-gray-800 mb-1">
                    Age ({MIN_DONOR_AGE}–{MAX_DONOR_AGE}){editingDonor ? '' : ' *'}
                  </label>
                  <input
                    id="donor-form-age"
                    type="number"
                    min={MIN_DONOR_AGE}
                    max={MAX_DONOR_AGE}
                    step={1}
                    required={!editingDonor}
                    value={form.age}
                    onChange={(e) => handleFieldChange('age', e.target.value)}
                    placeholder="e.g. 28"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-gender" className="block text-xs font-semibold text-gray-800 mb-1">
                    Gender{editingDonor ? '' : ' *'}
                  </label>
                  <select
                    id="donor-form-gender"
                    required={!editingDonor}
                    value={form.gender}
                    onChange={(e) => handleFieldChange('gender', e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  >
                    <option value="">Select gender</option>
                    {DONOR_GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="donor-form-availability" className="block text-xs font-semibold text-gray-800 mb-1">
                    Availability Status *
                  </label>
                  <select
                    id="donor-form-availability"
                    required
                    disabled={isEditingDeactivated}
                    value={isEditingDeactivated ? 'Unavailable' : form.availability}
                    onChange={(e) => handleFieldChange('availability', e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-100 disabled:text-gray-500"
                  >
                    <option value="Available">Available</option>
                    <option value="Unavailable">Unavailable</option>
                  </select>
                  {isEditingDeactivated && (
                    <p className="text-[11px] text-gray-500 mt-1">
                      Reactivate this donor account to change availability.
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="donor-form-address" className="block text-xs font-semibold text-gray-800 mb-1">
                    Address{editingDonor ? '' : ' *'}
                  </label>
                  <input
                    id="donor-form-address"
                    type="text"
                    required={!editingDonor}
                    maxLength={250}
                    value={form.address}
                    onChange={(e) => handleFieldChange('address', e.target.value)}
                    placeholder="Street address, area, landmark"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-city" className="block text-xs font-semibold text-gray-800 mb-1">
                    City *
                  </label>
                  <input
                    id="donor-form-city"
                    type="text"
                    required
                    maxLength={100}
                    value={form.city}
                    onChange={(e) => handleFieldChange('city', e.target.value)}
                    placeholder="e.g. Bengaluru"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-state" className="block text-xs font-semibold text-gray-800 mb-1">
                    State{editingDonor ? '' : ' *'}
                  </label>
                  <input
                    id="donor-form-state"
                    type="text"
                    required={!editingDonor}
                    maxLength={100}
                    value={form.state}
                    onChange={(e) => handleFieldChange('state', e.target.value)}
                    placeholder="e.g. Karnataka"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-pincode" className="block text-xs font-semibold text-gray-800 mb-1">
                    PIN Code{editingDonor ? '' : ' *'}
                  </label>
                  <input
                    id="donor-form-pincode"
                    type="text"
                    required={!editingDonor}
                    maxLength={16}
                    value={form.pincode}
                    onChange={(e) => handleFieldChange('pincode', e.target.value)}
                    placeholder="e.g. 560001"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div>
                  <label htmlFor="donor-form-last-donation" className="block text-xs font-semibold text-gray-800 mb-1">
                    Last Donation Date (optional)
                  </label>
                  <input
                    id="donor-form-last-donation"
                    type="date"
                    max={todayDate}
                    value={form.last_donation_date}
                    onChange={(e) => handleFieldChange('last_donation_date', e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>
              </div>

              <label
                htmlFor="donor-form-platelets"
                className="flex items-center gap-2.5 text-sm text-gray-800 pt-1 cursor-pointer select-none"
              >
                <input
                  id="donor-form-platelets"
                  type="checkbox"
                  checked={form.can_donate_platelets}
                  onChange={(e) => handleFieldChange('can_donate_platelets', e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 accent-[#9F1239]"
                />
                <span>Eligible and willing to donate platelets</span>
              </label>

              {!editingDonor && (
                <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg p-3 leading-relaxed">
                  Passwords are saved using salted one-way hashing and are never stored in plain
                  text. Admin-added donors are not automatically marked verified and can enable
                  browser push notifications from their dashboard after signing in.
                </p>
              )}

              {editingDonor && editingDonor.updated_at && (
                <p className="text-[11px] text-gray-500">
                  Last updated {formatDateTimeShort(editingDonor.updated_at)}
                </p>
              )}
            </form>

            <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-end gap-2.5 shrink-0 bg-gray-50/60 rounded-b-2xl">
              <button
                type="button"
                onClick={closeFormModal}
                disabled={formBusy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-gray-700 bg-white border border-gray-300 rounded-full hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="admin-donor-form"
                disabled={formBusy}
                className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 cursor-pointer"
              >
                {formBusy
                  ? editingDonor
                    ? 'Saving...'
                    : 'Adding Donor...'
                  : editingDonor
                    ? 'Save Changes'
                    : 'Create Donor Account'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove (Deactivate) Donor Confirmation Modal */}
      {removeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/50"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRemoveModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-donor-modal-title"
            className="w-full max-w-md bg-white rounded-2xl border border-red-200 shadow-xl overflow-hidden"
          >
            <div className="px-6 py-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 text-red-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3
                    id="remove-donor-modal-title"
                    className="font-display text-lg font-bold text-gray-900"
                  >
                    Remove Donor Account?
                  </h3>
                  <p className="text-xs text-gray-600 mt-0.5">
                    This deactivates the account rather than permanently deleting historical
                    records.
                  </p>
                </div>
              </div>

              <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm">
                <p className="font-semibold text-gray-900">{removeTarget.name}</p>
                <p className="text-xs text-gray-600 break-all mt-0.5">{removeTarget.email}</p>
              </div>

              <ul className="text-xs text-gray-600 space-y-1 list-disc pl-4">
                <li>Hidden from donor searches, urgent request matching, and public stats.</li>
                <li>Availability set to Unavailable and all push notification tokens revoked.</li>
                <li>Active sessions ended and login blocked until reactivated by an admin.</li>
                <li>Past urgent request responses and records are preserved for audit history.</li>
              </ul>

              <div>
                <label
                  htmlFor="remove-donor-reason"
                  className="block text-xs font-semibold text-gray-800 mb-1"
                >
                  Reason for deactivation (optional)
                </label>
                <input
                  id="remove-donor-reason"
                  type="text"
                  maxLength={250}
                  value={removeReason}
                  onChange={(e) => setRemoveReason(e.target.value)}
                  placeholder="e.g. Requested account removal or relocated"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-red-600 focus:ring-2 focus:ring-red-100"
                />
              </div>

              {removeError && (
                <div
                  role="alert"
                  className="p-3 text-xs sm:text-sm text-red-900 bg-red-50 border border-red-200 rounded-lg"
                >
                  {removeError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeRemoveModal}
                disabled={statusBusy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-gray-700 bg-white border border-gray-300 rounded-full hover:bg-gray-100 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeactivate()}
                disabled={statusBusy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-red-700 rounded-full hover:bg-red-800 disabled:opacity-60 cursor-pointer"
              >
                {statusBusy ? 'Deactivating...' : 'Deactivate Donor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reactivate Donor Confirmation Modal */}
      {reactivateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/50"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeReactivateModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reactivate-donor-modal-title"
            className="w-full max-w-md bg-white rounded-2xl border border-emerald-200 shadow-xl overflow-hidden"
          >
            <div className="px-6 py-5 space-y-4">
              <h3
                id="reactivate-donor-modal-title"
                className="font-display text-lg font-bold text-gray-900"
              >
                Reactivate Donor Account?
              </h3>
              <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm">
                <p className="font-semibold text-gray-900">{reactivateTarget.name}</p>
                <p className="text-xs text-gray-600 break-all mt-0.5">{reactivateTarget.email}</p>
              </div>
              <p className="text-xs text-gray-600 leading-relaxed">
                This restores sign-in access and visibility in the donor directory. Availability
                stays <strong>Unavailable</strong> and previously revoked push notification tokens
                remain removed until the donor updates their preferences or an admin edits them.
              </p>
              {reactivateError && (
                <div
                  role="alert"
                  className="p-3 text-xs sm:text-sm text-red-900 bg-red-50 border border-red-200 rounded-lg"
                >
                  {reactivateError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeReactivateModal}
                disabled={statusBusy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-gray-700 bg-white border border-gray-300 rounded-full hover:bg-gray-100 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReactivate()}
                disabled={statusBusy}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-full hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {statusBusy ? 'Reactivating...' : 'Reactivate Donor'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
