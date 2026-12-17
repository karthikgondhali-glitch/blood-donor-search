import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Clock,
  ShieldCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type { AuthUser } from '../components/Navbar';
import { AdminDonorsTab } from '../components/AdminDonorsTab';
import { formatChangeTypeLabel, formatInventoryStatusLabel } from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  getInventoryStateBadgeClasses,
  type AdminActivityItem,
  type AdminBloodBankItem,
  type InventoryHistoryItem,
} from '../lib/bloodBankTypes';

interface AdminDashboardPageProps {
  currentPath: string;
  user: AuthUser | null;
  authChecked: boolean;
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
  onLoginSuccess: (user: AuthUser, message: string, nextPath: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

type AdminAuthMode = 'setup_required' | 'login_required' | 'authenticated';
type AdminTab = 'applications' | 'donors' | 'history' | 'activity';
type BankStatusFilter = 'all' | 'pending' | 'verified' | 'rejected' | 'suspended';

function isAdminAuthMode(value: unknown): value is AdminAuthMode {
  return value === 'setup_required' || value === 'login_required' || value === 'authenticated';
}

export function AdminDashboardPage({
  currentPath,
  user,
  authChecked,
  onNavigate,
  onLoginSuccess,
  onFlash,
}: AdminDashboardPageProps) {
  const [authMode, setAuthMode] = useState<AdminAuthMode | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [openAddDonorPending, setOpenAddDonorPending] = useState(false);
  const [donorRefreshSignal, setDonorRefreshSignal] = useState(0);

  // Setup / Login form state
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AdminTab>('applications');
  const [statusFilter, setStatusFilter] = useState<BankStatusFilter>('all');
  const [summary, setSummary] = useState({
    total: 0,
    pending: 0,
    verified: 0,
    rejected: 0,
    suspended: 0,
  });
  const [banks, setBanks] = useState<AdminBloodBankItem[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<number | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);

  const [history, setHistory] = useState<InventoryHistoryItem[]>([]);
  const [historyBankFilter, setHistoryBankFilter] = useState('');
  const [activity, setActivity] = useState<AdminActivityItem[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const isAdmin = Boolean(user && user.role === 'admin' && authMode === 'authenticated');

  const loadAdminStatus = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setStatusLoading(true);
    }
    setStatusError(null);
    try {
      const res = await fetch('/api/admin/status', { cache: 'no-store' });
      if (!res.ok) {
        if (!options?.silent) {
          setStatusError('Unable to check administrator portal status. Please try again.');
        }
        return;
      }
      const data = (await res.json()) as {
        mode?: unknown;
        configured?: boolean;
        authenticated?: boolean;
      };
      if (!isAdminAuthMode(data.mode)) {
        if (!options?.silent) {
          setStatusError('Received an unexpected administrator status response. Please retry.');
        }
        return;
      }
      setAuthMode(data.mode);
    } catch {
      if (!options?.silent) {
        setStatusError('Network error while checking administrator portal status.');
      }
    } finally {
      if (!options?.silent) {
        setStatusLoading(false);
      }
    }
  }, []);

  const loadAdminData = useCallback(async () => {
    setDataLoading(true);
    try {
      const [banksRes, histRes, actRes] = await Promise.all([
        fetch(`/api/admin/blood-banks?status=${encodeURIComponent(statusFilter)}`),
        fetch(
          historyBankFilter
            ? `/api/admin/inventory-history?blood_bank_id=${encodeURIComponent(historyBankFilter)}`
            : '/api/admin/inventory-history'
        ),
        fetch('/api/admin/activity'),
      ]);

      if (banksRes.ok) {
        const bData = (await banksRes.json()) as {
          summary: typeof summary;
          bloodBanks: AdminBloodBankItem[];
        };
        setSummary(bData.summary);
        setBanks(bData.bloodBanks);
        if (bData.bloodBanks.length > 0) {
          setSelectedBankId((prev) =>
            prev && bData.bloodBanks.some((b) => b.id === prev) ? prev : bData.bloodBanks[0].id
          );
        } else {
          setSelectedBankId(null);
        }
      }
      if (histRes.ok) {
        const hData = (await histRes.json()) as { history: InventoryHistoryItem[] };
        setHistory(hData.history);
      }
      if (actRes.ok) {
        const aData = (await actRes.json()) as { activity: AdminActivityItem[] };
        setActivity(aData.activity);
      }
    } finally {
      setDataLoading(false);
    }
  }, [statusFilter, historyBankFilter]);

  useEffect(() => {
    if (!authChecked) return;
    void loadAdminStatus();
  }, [authChecked, loadAdminStatus]);

  const userRole = user?.role ?? null;
  const prevUserRoleRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!authChecked) return;
    if (prevUserRoleRef.current === undefined) {
      prevUserRoleRef.current = userRole;
      return;
    }
    if (prevUserRoleRef.current !== userRole) {
      prevUserRoleRef.current = userRole;
      void loadAdminStatus({ silent: true });
    }
  }, [authChecked, userRole, loadAdminStatus]);

  useEffect(() => {
    if (!authChecked || statusLoading || !authMode) return;
    if (authMode === 'setup_required') {
      if (currentPath !== '/admin/setup') {
        onNavigate('/admin/setup', { replace: true });
      }
      return;
    }
    if (!isAdmin) {
      if (currentPath !== '/admin/login') {
        onNavigate('/admin/login', { replace: true });
      }
      return;
    }
    if (currentPath === '/admin/login' || currentPath === '/admin/setup') {
      onNavigate('/admin/dashboard', { replace: true });
    }
  }, [authChecked, statusLoading, authMode, isAdmin, currentPath, onNavigate]);

  useEffect(() => {
    if (authChecked && isAdmin) {
      void loadAdminData();
    }
  }, [authChecked, isAdmin, loadAdminData]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (adminName.trim().length < 2) {
      setAuthError('Please enter your administrator name.');
      return;
    }
    if (!adminEmail.trim().includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (adminPassword.trim().length < 8) {
      setAuthError('Password must be at least 8 characters long.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: adminName, email: adminEmail, password: adminPassword }),
      });
      const data = (await res.json()) as {
        configured?: boolean;
        redirectTo?: string;
        message?: string;
        error?: string;
      };
      if (res.status === 409) {
        setAuthMode('login_required');
        setAdminPassword('');
        setAuthError(
          data.error ?? 'An administrator account is already configured. Please sign in.'
        );
        onNavigate('/admin/login', { replace: true });
        return;
      }
      if (!res.ok) {
        setAuthError(data.error ?? 'Could not set up administrator account.');
        return;
      }
      setAuthMode('login_required');
      setAdminName('');
      setAdminEmail((prev) => prev.trim().toLowerCase());
      setAdminPassword('');
      setAuthError(null);
      onFlash(
        'success',
        data.message ?? 'Administrator account created successfully. Please sign in to continue.'
      );
      onNavigate('/admin/login', { replace: true });
    } catch {
      setAuthError('Network error while creating administrator account.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!adminEmail.trim() || !adminEmail.trim().includes('@')) {
      setAuthError('Please enter your administrator email address.');
      return;
    }
    if (!adminPassword.trim()) {
      setAuthError('Please enter your administrator password.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminEmail.trim(), password: adminPassword }),
      });
      const data = (await res.json()) as { user?: AuthUser; message?: string; error?: string };
      if (!res.ok || !data.user) {
        setAuthError(data.error ?? 'Invalid administrator email or password.');
        return;
      }
      setAdminPassword('');
      setAuthMode('authenticated');
      onLoginSuccess(
        data.user,
        data.message ?? 'Signed in to Administrator Portal.',
        '/admin/dashboard'
      );
    } catch {
      setAuthError('Network error while signing in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDecision = async (
    bankId: number,
    decision: 'approve' | 'reject' | 'suspend' | 'reactivate'
  ) => {
    setDecisionBusy(true);
    try {
      const res = await fetch(`/api/admin/blood-banks/${bankId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, review_note: reviewNote.trim() }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onFlash('error', data.error ?? 'Unable to update blood bank status.');
        return;
      }
      setReviewNote('');
      onFlash('success', data.message ?? 'Blood bank status updated.');
      await loadAdminData();
    } catch {
      onFlash('error', 'Network error while updating blood bank status.');
    } finally {
      setDecisionBusy(false);
    }
  };

  if (!authChecked || statusLoading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-14 text-center text-sm text-gray-500">
        Loading Administrator Portal...
      </div>
    );
  }

  if (!isAdmin && !authMode) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-red-200 rounded-2xl p-6 sm:p-8 shadow-xs text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-red-50 text-red-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h1 className="font-display text-xl font-bold text-gray-900">
            Unable to Load Administrator Portal
          </h1>
          <p role="alert" className="text-sm text-red-800">
            {statusError ?? 'Unable to verify administrator status. Please try again.'}
          </p>
          <button
            type="button"
            onClick={() => void loadAdminStatus()}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!isAdmin || !user) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
          <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mx-auto mb-3">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h1 className="font-display text-2xl font-bold text-gray-900 text-center">
            {authMode === 'setup_required' ? 'Set Up Administrator Account' : 'Administrator Login'}
          </h1>
          <p className="mt-2 text-sm text-gray-600 text-center">
            {authMode === 'setup_required'
              ? 'No administrator is configured yet. Claim the one-time admin account to verify blood banks and monitor activity.'
              : 'Sign in to review pending blood bank registrations, inspect inventory history, and audit activity logs.'}
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-5 p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-lg"
            >
              {authError}
            </div>
          )}

          {authMode === 'setup_required' ? (
            <form noValidate onSubmit={handleBootstrap} className="mt-6 space-y-4">
              <div>
                <label htmlFor="adm-name" className="block text-sm font-semibold text-gray-800 mb-1">
                  Administrator Name *
                </label>
                <input
                  id="adm-name"
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => {
                    setAdminName(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Full name"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <div>
                <label htmlFor="adm-email" className="block text-sm font-semibold text-gray-800 mb-1">
                  Email Address *
                </label>
                <input
                  id="adm-email"
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => {
                    setAdminEmail(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="admin@organization.org"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <div>
                <label htmlFor="adm-password" className="block text-sm font-semibold text-gray-800 mb-1">
                  Password (min 8 characters) *
                </label>
                <input
                  id="adm-password"
                  type="password"
                  required
                  minLength={8}
                  value={adminPassword}
                  onChange={(e) => {
                    setAdminPassword(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Create a strong password"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 px-6 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? 'Creating Account...' : 'Create Administrator Account'}
              </button>
              <p className="text-xs text-gray-500 leading-relaxed">
                This one-time setup closes permanently after creation, and your password is stored
                as a salted hash in SQLite. For hosted containers that reset local disk storage on
                redeployment, also save <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> in
                your server secrets.
              </p>
            </form>
          ) : (
            <form noValidate onSubmit={handleAdminLogin} className="mt-6 space-y-4">
              <div>
                <label htmlFor="adm-login-email" className="block text-sm font-semibold text-gray-800 mb-1">
                  Email Address *
                </label>
                <input
                  id="adm-login-email"
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => {
                    setAdminEmail(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="admin@organization.org"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <div>
                <label htmlFor="adm-login-password" className="block text-sm font-semibold text-gray-800 mb-1">
                  Password *
                </label>
                <input
                  id="adm-login-password"
                  type="password"
                  required
                  value={adminPassword}
                  onChange={(e) => {
                    setAdminPassword(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 px-6 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? 'Signing In...' : 'Sign In as Administrator'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const selectedBank = banks.find((b) => b.id === selectedBankId) ?? null;

  return (
    <div className="bg-gray-50/40 min-h-full">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
        <div className="bg-white border border-rose-100 rounded-2xl p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-gray-900">
                Administrator Verification Portal
              </h1>
              <p className="mt-1 text-sm text-gray-600">
                Signed in as <strong className="text-gray-900">{user.name}</strong>. Manage donor
                accounts, verify blood bank registrations, and monitor activity logs.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              onClick={() => {
                void loadAdminData();
                setDonorRefreshSignal((n) => n + 1);
              }}
              disabled={dataLoading}
              className="px-4 py-2 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {dataLoading ? 'Refreshing...' : 'Refresh Data'}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('donors');
                setOpenAddDonorPending(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Donor</span>
            </button>
          </div>
        </div>

        {/* 4-Column Blood Bank Summary Strip */}
        {activeTab !== 'donors' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Total Blood Banks</p>
              <p className="mt-2 font-display text-3xl font-bold text-gray-900 tabular-nums" data-testid="admin-kpi-total">
                {summary.total}
              </p>
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Pending Verification</p>
              <p className="mt-2 font-display text-3xl font-bold text-amber-700 tabular-nums" data-testid="admin-kpi-pending">
                {summary.pending}
              </p>
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Verified &amp; Active</p>
              <p className="mt-2 font-display text-3xl font-bold text-emerald-700 tabular-nums" data-testid="admin-kpi-verified">
                {summary.verified}
              </p>
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-2xs">
              <p className="text-xs font-semibold text-gray-500">Rejected / Suspended</p>
              <p className="mt-2 font-display text-3xl font-bold text-red-700 tabular-nums" data-testid="admin-kpi-flagged">
                {summary.rejected} / {summary.suspended}
              </p>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Administrator portal sections"
          className="flex flex-wrap gap-1 p-1 bg-gray-200/70 rounded-xl w-fit"
        >
          {(
            [
              { id: 'applications', label: 'Applications & Banks' },
              { id: 'donors', label: 'Donors' },
              { id: 'history', label: 'Inventory History' },
              { id: 'activity', label: 'Activity Log' },
            ] as Array<{ id: AdminTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white text-[#9F1239] shadow-2xs'
                  : 'text-gray-700 hover:text-gray-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'applications' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1 p-1 bg-white border border-gray-200 rounded-xl w-fit">
              {(['all', 'pending', 'verified', 'rejected', 'suspended'] as BankStatusFilter[]).map(
                (f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStatusFilter(f)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                      statusFilter === f
                        ? 'bg-[#FFF1F2] text-[#9F1239]'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {f.charAt(0).toUpperCase() + f.slice(1)}
                  </button>
                )
              )}
            </div>

            {banks.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center space-y-2">
                <Building2 className="w-8 h-8 text-[#9F1239] mx-auto" />
                <p className="text-sm font-semibold text-gray-900">
                  {statusFilter === 'all'
                    ? 'No blood bank registrations yet'
                    : `No ${statusFilter} blood banks`}
                </p>
                <p className="text-xs text-gray-600">
                  When a facility submits the registration form at /blood-bank/register, it appears here for verification.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 space-y-2.5 lg:sticky lg:top-24">
                  {banks.map((b) => {
                    const isSelected = b.id === selectedBankId;
                    const isSuspended = b.account_status === 'suspended';
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setSelectedBankId(b.id);
                          setReviewNote('');
                        }}
                        className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#FFF1F2]/70 border-[#9F1239]'
                            : 'bg-white border-gray-200 hover:border-rose-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-display font-bold text-sm text-gray-900">{b.name}</p>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border shrink-0 capitalize ${
                              isSuspended
                                ? 'bg-red-50 text-red-800 border-red-200'
                                : b.verification_status === 'verified'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : b.verification_status === 'rejected'
                                    ? 'bg-red-50 text-red-800 border-red-200'
                                    : 'bg-amber-50 text-amber-900 border-amber-200'
                            }`}
                          >
                            {isSuspended ? 'Suspended' : b.verification_status}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-gray-600">
                          {b.registration_number} · {b.city}, {b.state}
                        </p>
                        <p className="mt-1 text-xs text-gray-500 tabular-nums">
                          {b.total_available_units} available units · {b.request_count} requests
                        </p>
                      </button>
                    );
                  })}
                </div>

                {selectedBank && (
                  <section className="lg:col-span-7 bg-white border border-gray-200 rounded-2xl p-6 shadow-xs space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-gray-100">
                      <div>
                        <h2 className="font-display text-xl font-bold text-gray-900">
                          {selectedBank.name}
                        </h2>
                        <p className="text-xs text-gray-600 mt-0.5">
                          Submitted {formatDateTimeShort(selectedBank.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-md border bg-gray-50 text-gray-800 border-gray-200 capitalize">
                          {selectedBank.verification_status === 'verified' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          ) : selectedBank.verification_status === 'rejected' ? (
                            <XCircle className="w-3.5 h-3.5 text-red-700" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-amber-700" />
                          )}
                          <span>{selectedBank.verification_status}</span>
                        </span>
                        <span
                          className={`text-xs font-semibold px-2.5 py-0.5 rounded-md border capitalize ${
                            selectedBank.account_status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-800 border-red-200'
                          }`}
                        >
                          {selectedBank.account_status}
                        </span>
                      </div>
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">License Number</dt>
                        <dd className="text-gray-900 font-medium">{selectedBank.registration_number}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">Authorized Person</dt>
                        <dd className="text-gray-900">{selectedBank.authorized_person}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">Official Email</dt>
                        <dd className="text-gray-900 break-all">{selectedBank.email}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">Contact Phone</dt>
                        <dd className="text-gray-900 tabular-nums">{selectedBank.phone}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="font-semibold text-gray-500 text-xs">Address</dt>
                        <dd className="text-gray-900">
                          {selectedBank.address}, {selectedBank.city}, {selectedBank.state}{' '}
                          {selectedBank.pincode}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">Coordinates</dt>
                        <dd className="text-gray-900 tabular-nums">
                          {selectedBank.latitude}, {selectedBank.longitude}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-gray-500 text-xs">Operating Hours</dt>
                        <dd className="text-gray-900">
                          {selectedBank.operating_hours || 'Not specified'}
                        </dd>
                      </div>
                    </dl>

                    {selectedBank.review_note && (
                      <p className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3">
                        <strong className="text-gray-900">Latest review note:</strong>{' '}
                        {selectedBank.review_note}
                      </p>
                    )}

                    {/* Current inventory snapshot */}
                    <div>
                      <p className="text-xs font-semibold text-gray-700 mb-2">
                        Current Reported Inventory ·{' '}
                        <span className="font-medium text-gray-500">
                          {selectedBank.freshness.label}
                        </span>
                      </p>
                      <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                        {selectedBank.inventory.map((item) => (
                          <div
                            key={item.blood_group}
                            className={`border rounded-lg p-1.5 text-center ${getInventoryStateBadgeClasses(
                              item.display_state
                            )}`}
                            title={formatInventoryStatusLabel(item.display_state)}
                          >
                            <p className="text-[11px] font-bold">{item.blood_group}</p>
                            <p className="text-sm font-bold tabular-nums">
                              {item.effective_available_units}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Review actions */}
                    <div className="pt-4 border-t border-gray-100 space-y-3">
                      <div>
                        <label htmlFor="admin-review-note" className="block text-xs font-semibold text-gray-700 mb-1">
                          Review / Moderation Note (optional)
                        </label>
                        <input
                          id="admin-review-note"
                          type="text"
                          maxLength={300}
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                          placeholder="Reason for approval, rejection, or suspension"
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedBank.verification_status !== 'verified' && (
                          <button
                            type="button"
                            disabled={decisionBusy}
                            onClick={() => void handleDecision(selectedBank.id, 'approve')}
                            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-full hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                          >
                            Approve &amp; Verify
                          </button>
                        )}
                        {selectedBank.verification_status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={decisionBusy}
                            onClick={() => void handleDecision(selectedBank.id, 'reject')}
                            className="px-4 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-full hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        )}
                        {selectedBank.account_status === 'active' ? (
                          <button
                            type="button"
                            disabled={decisionBusy}
                            onClick={() => void handleDecision(selectedBank.id, 'suspend')}
                            className="px-4 py-2 text-xs font-semibold text-gray-700 border border-gray-300 rounded-full hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                          >
                            Suspend Account
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={decisionBusy}
                            onClick={() => void handleDecision(selectedBank.id, 'reactivate')}
                            className="px-4 py-2 text-xs font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-50 cursor-pointer"
                          >
                            Reactivate Account
                          </button>
                        )}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'donors' && (
          <AdminDonorsTab
            openAddPending={openAddDonorPending}
            onConsumeOpenAdd={() => setOpenAddDonorPending(false)}
            refreshSignal={donorRefreshSignal}
            onFlash={onFlash}
            onDonorChanged={() => void loadAdminData()}
          />
        )}

        {activeTab === 'history' && (
          <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-gray-900">
                Inventory Update Audit History
              </h2>
              <select
                aria-label="Filter inventory history by blood bank"
                value={historyBankFilter}
                onChange={(e) => setHistoryBankFilter(e.target.value)}
                className="px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[#9F1239]"
              >
                <option value="">All Blood Banks</option>
                {banks.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            {history.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-600">
                No inventory updates recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                      <th className="px-4 py-3">Date &amp; Time</th>
                      <th className="px-4 py-3">Blood Bank</th>
                      <th className="px-4 py-3">Group</th>
                      <th className="px-4 py-3">Change</th>
                      <th className="px-4 py-3 text-right">Prev → New</th>
                      <th className="px-4 py-3">Updated By</th>
                      <th className="px-4 py-3">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {history.map((h) => (
                      <tr key={h.id} className="hover:bg-gray-50/60">
                        <td className="px-4 py-3 tabular-nums text-gray-600 whitespace-nowrap">
                          {formatDateTimeShort(h.created_at)}
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-900">
                          {h.blood_bank_name}
                        </td>
                        <td className="px-4 py-3 font-display font-bold text-[#9F1239]">
                          {h.blood_group}
                        </td>
                        <td className="px-4 py-3 text-gray-800 whitespace-nowrap">
                          {formatChangeTypeLabel(h.change_type)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-gray-900 font-medium whitespace-nowrap">
                          {h.previous_units} → {h.updated_units}
                        </td>
                        <td className="px-4 py-3 text-gray-600 text-xs">{h.updated_by}</td>
                        <td className="px-4 py-3 text-gray-600 text-xs">{h.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'activity' && (
          <section className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#9F1239]" />
              <h2 className="font-display text-lg font-bold text-gray-900">
                Admin &amp; Platform Activity Log
              </h2>
            </div>
            {activity.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-600">
                No activity recorded yet.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {activity.map((item) => (
                  <li key={item.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 text-xs sm:text-sm">
                    <div className="space-y-0.5">
                      <p className="text-gray-900">
                        <span className="font-semibold capitalize">{item.action.replace(/_/g, ' ')}</span>
                        {item.blood_bank_name ? ` — ${item.blood_bank_name}` : ''}
                      </p>
                      <p className="text-xs text-gray-600">{item.details}</p>
                      <p className="text-xs text-gray-400">
                        By {item.actor_label} ({item.actor_role})
                      </p>
                    </div>
                    <span className="text-xs text-gray-500 tabular-nums whitespace-nowrap shrink-0">
                      {formatDateTimeShort(item.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
