import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AuthUser } from '../components/Navbar';
import { BLOOD_COMPONENTS, BLOOD_GROUPS, URGENCY_LEVELS } from '../lib/bloodRules';
import {
  buildDirectionsUrl,
  formatInventoryStatusLabel,
  sanitizeTelHref,
  validateBloodBankRequestInput,
} from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  getInventoryStateBadgeClasses,
  type PublicBloodBank,
} from '../lib/bloodBankTypes';

interface BloodBankDetailsPageProps {
  bankId: string;
  user: AuthUser | null;
  onNavigate: (to: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

export function BloodBankDetailsPage({
  bankId,
  user,
  onNavigate,
  onFlash,
}: BloodBankDetailsPageProps) {
  const [bank, setBank] = useState<PublicBloodBank | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Standalone request form state
  const [patientName, setPatientName] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [bloodComponent, setBloodComponent] = useState<string>('Whole Blood');
  const [unitsRequired, setUnitsRequired] = useState('1');
  const [hospital, setHospital] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [urgencyLevel, setUrgencyLevel] = useState<string>('High');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentRequestId, setSentRequestId] = useState<number | null>(null);

  const loadBank = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/blood-banks/${encodeURIComponent(bankId)}`);
      if (!res.ok) {
        setError('This verified blood bank could not be found.');
        setBank(null);
        return;
      }
      const data = (await res.json()) as { bloodBank: PublicBloodBank };
      setBank(data.bloodBank);
    } catch {
      setError('Unable to load blood bank details right now.');
    } finally {
      setLoading(false);
    }
  }, [bankId]);

  useEffect(() => {
    void loadBank();
  }, [loadBank]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bank) return;
    setFormError(null);
    setSentRequestId(null);

    const payload = {
      blood_bank_id: bank.id,
      patient_name: patientName,
      blood_group: bloodGroup,
      blood_component: bloodComponent,
      units_required: Number(unitsRequired),
      hospital,
      contact_person: contactPerson,
      contact_phone: contactPhone,
      urgency_level: urgencyLevel,
      notes,
    };

    const check = validateBloodBankRequestInput(payload);
    if (!check.valid) {
      setFormError(check.error ?? 'Please complete all required request fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/blood-bank-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { requestId?: number; message?: string; error?: string };
      if (!res.ok) {
        setFormError(data.error ?? 'Unable to send blood request.');
        return;
      }
      setSentRequestId(data.requestId ?? null);
      onFlash(
        'success',
        data.message ??
          `Blood request sent to ${bank.name}. Units are only reserved after staff confirmation.`
      );
      setPatientName('');
      setBloodGroup('');
      setUnitsRequired('1');
      setHospital('');
      setContactPerson('');
      setContactPhone('');
      setNotes('');
    } catch {
      setFormError('Network error while sending request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-14 text-center text-sm text-gray-500">
        Loading blood bank details...
      </div>
    );
  }

  if (error || !bank) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14 text-center space-y-4">
        <p className="text-base font-semibold text-gray-900">
          {error ?? 'Verified blood bank not found.'}
        </p>
        <p className="text-sm text-gray-600">
          Only administrator-verified and active blood banks have public detail pages.
        </p>
        <a
          href="/blood-banks"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/blood-banks');
          }}
          className="inline-flex items-center px-5 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337]"
        >
          Back to Find Blood Banks
        </a>
      </div>
    );
  }

  const directionsUrl = buildDirectionsUrl(bank.latitude, bank.longitude);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div>
        <a
          href="/blood-banks"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/blood-banks');
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-[#9F1239] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Verified Blood Banks</span>
        </a>
      </div>

      {/* Facility Header */}
      <section className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verified Blood Bank</span>
            </span>
            {bank.registration_number && (
              <span className="text-xs font-medium text-gray-600">
                License: <strong className="text-gray-800">{bank.registration_number}</strong>
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">{bank.name}</h1>
          <div className="space-y-1.5 text-sm text-gray-700">
            <p className="flex items-start gap-2">
              <MapPin className="w-4 h-4 text-[#9F1239] shrink-0 mt-0.5" />
              <span>
                {bank.address}, {bank.city}, {bank.state} {bank.pincode}
              </span>
            </p>
            <p className="flex items-center gap-2 tabular-nums">
              <Phone className="w-4 h-4 text-[#9F1239] shrink-0" />
              <span>{bank.phone}</span>
            </p>
            {bank.operating_hours && (
              <p className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#9F1239] shrink-0" />
                <span>{bank.operating_hours}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap lg:flex-col gap-2.5 shrink-0">
          <a
            href={sanitizeTelHref(bank.phone)}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors whitespace-nowrap"
          >
            <Phone className="w-4 h-4" />
            <span>Contact Blood Bank</span>
          </a>
          {directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] transition-colors whitespace-nowrap"
            >
              <span>Get Directions</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </section>

      {/* Freshness & Clinical Notice */}
      {bank.freshness.isOutdated && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-sm text-amber-950 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">{bank.freshness.label}</p>
            <p className="mt-0.5 text-amber-900">
              {bank.last_inventory_update
                ? `Last updated on ${formatDateTimeShort(bank.last_inventory_update)}. Contact the blood bank directly to verify current stock before traveling.`
                : 'This blood bank has not submitted an inventory count yet. Please call ahead to check availability.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Inventory Table */}
        <section className="lg:col-span-7 bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-gray-900">
                Reported Blood Inventory
              </h2>
              <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                Last updated:{' '}
                {bank.last_inventory_update
                  ? `${formatDateTimeShort(bank.last_inventory_update)} · ${bank.freshness.label}`
                  : 'Unconfirmed (not yet updated)'}
              </p>
            </div>
            <p className="text-sm font-bold text-[#9F1239] tabular-nums">
              {bank.total_available_units} total available
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                  <th className="px-4 py-3">Group</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3 text-right">Reserved</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {bank.inventory.map((item) => (
                  <tr key={item.blood_group} className="hover:bg-gray-50/60">
                    <td className="px-4 py-3 font-display font-bold text-[#9F1239]">
                      {item.blood_group}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-bold text-gray-900">
                      {item.effective_available_units}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-500">
                      {item.reserved_units}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${getInventoryStateBadgeClasses(
                          item.display_state
                        )}`}
                      >
                        {formatInventoryStatusLabel(item.display_state)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-gray-600 whitespace-nowrap">
                      {item.expiry_date ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-gray-500 whitespace-nowrap">
                      {item.last_updated ? formatDateTimeShort(item.last_updated) : 'Not updated'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-6 py-3.5 bg-gray-50 border-t border-gray-100 text-xs text-gray-600 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-gray-500 shrink-0 mt-0.5" />
            <span>
              Expired, reserved, and unavailable units are excluded from Available counts. Blood group match alone does not guarantee transfusion safety; hospital crossmatching is required.
            </span>
          </div>
        </section>

        {/* Send Blood Request Form */}
        <section className="lg:col-span-5 bg-white border border-rose-200 rounded-2xl p-6 shadow-xs">
          <h2 className="font-display text-lg font-bold text-gray-900">Send Blood Request</h2>
          <p className="mt-1 text-xs text-gray-600 leading-relaxed">
            Submit a direct request to {bank.name}. Inventory is not deducted or reserved until
            authorized blood bank staff confirm your request.
          </p>

          {user?.role === 'blood_bank' ? (
            <div className="mt-4 p-4 rounded-xl bg-gray-50 border border-gray-200 text-sm text-gray-700">
              You are signed in as a blood bank account. Manage incoming patient requests from your{' '}
              <a
                href="/blood-bank/dashboard"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/blood-bank/dashboard');
                }}
                className="font-semibold text-[#9F1239] hover:underline"
              >
                Blood Bank Dashboard
              </a>
              .
            </div>
          ) : (
            <>
              {sentRequestId && (
                <div
                  role="status"
                  className="mt-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>
                    Request #{sentRequestId} sent to {bank.name}. Status is currently{' '}
                    <strong>Pending</strong>.
                  </span>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="mt-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900"
                >
                  {formError}
                </div>
              )}

              <form noValidate onSubmit={handleSubmitRequest} className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="req-patient" className="block text-xs font-semibold text-gray-800 mb-1">
                    Patient Name *
                  </label>
                  <input
                    id="req-patient"
                    type="text"
                    required
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-group" className="block text-xs font-semibold text-gray-800 mb-1">
                      Blood Group *
                    </label>
                    <select
                      id="req-group"
                      required
                      value={bloodGroup}
                      onChange={(e) => setBloodGroup(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                    >
                      <option value="">Select</option>
                      {BLOOD_GROUPS.map((bg) => (
                        <option key={bg} value={bg}>
                          {bg}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="req-units" className="block text-xs font-semibold text-gray-800 mb-1">
                      Units Required *
                    </label>
                    <input
                      id="req-units"
                      type="number"
                      min={1}
                      max={20}
                      required
                      value={unitsRequired}
                      onChange={(e) => setUnitsRequired(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-component" className="block text-xs font-semibold text-gray-800 mb-1">
                      Component *
                    </label>
                    <select
                      id="req-component"
                      value={bloodComponent}
                      onChange={(e) => setBloodComponent(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                    >
                      {BLOOD_COMPONENTS.map((comp) => (
                        <option key={comp} value={comp}>
                          {comp}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="req-urgency" className="block text-xs font-semibold text-gray-800 mb-1">
                      Urgency *
                    </label>
                    <select
                      id="req-urgency"
                      value={urgencyLevel}
                      onChange={(e) => setUrgencyLevel(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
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
                  <label htmlFor="req-hospital" className="block text-xs font-semibold text-gray-800 mb-1">
                    Hospital Name *
                  </label>
                  <input
                    id="req-hospital"
                    type="text"
                    required
                    value={hospital}
                    onChange={(e) => setHospital(e.target.value)}
                    placeholder="Where the patient is admitted"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-contact" className="block text-xs font-semibold text-gray-800 mb-1">
                      Contact Person *
                    </label>
                    <input
                      id="req-contact"
                      type="text"
                      required
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder="Attendant or coordinator"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-phone" className="block text-xs font-semibold text-gray-800 mb-1">
                      Contact Phone *
                    </label>
                    <input
                      id="req-phone"
                      type="tel"
                      required
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="Phone number"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="req-notes" className="block text-xs font-semibold text-gray-800 mb-1">
                    Notes (optional)
                  </label>
                  <textarea
                    id="req-notes"
                    rows={2}
                    maxLength={400}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ward number, requisition reference, or timing notes"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {submitting ? 'Sending Request...' : 'Send Request to Blood Bank'}
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
