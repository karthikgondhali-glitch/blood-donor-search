import { useState } from 'react';
import { AlertCircle, Lock, ShieldAlert } from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../lib/bloodRules';
import {
  formatInventoryStatusLabel,
  INVENTORY_STATUSES,
  validateInventoryUpdate,
  type InventoryActionKind,
  type InventoryStatus,
} from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  getInventoryStateBadgeClasses,
  type EnrichedInventoryItem,
} from '../lib/bloodBankTypes';

interface BloodBankInventoryTabProps {
  inventory: EnrichedInventoryItem[];
  isVerified: boolean;
  onUpdated: (message: string) => Promise<void>;
  onFlash: (type: 'success' | 'error', text: string) => void;
}

const ACTION_OPTIONS: Array<{ value: InventoryActionKind; label: string; hint: string }> = [
  { value: 'add', label: 'Add Units', hint: 'Increase available stock by the entered quantity.' },
  {
    value: 'donation',
    label: 'Record New Donation',
    hint: 'Add newly tested donation units to available stock.',
  },
  {
    value: 'update',
    label: 'Set Exact Count',
    hint: 'Replace the current available count after a physical audit (0 or higher).',
  },
  {
    value: 'issue',
    label: 'Deduct / Issue Units',
    hint: 'Manually deduct units issued directly to a hospital or ward.',
  },
  {
    value: 'status',
    label: 'Change Status Only',
    hint: 'Mark stock as available, temporarily unavailable, or unavailable.',
  },
];

export function BloodBankInventoryTab({
  inventory,
  isVerified,
  onUpdated,
  onFlash,
}: BloodBankInventoryTabProps) {
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('O+');
  const [action, setAction] = useState<InventoryActionKind>('add');
  const [units, setUnits] = useState('1');
  const [inventoryStatus, setInventoryStatus] = useState<InventoryStatus>('available');
  const [expiryDate, setExpiryDate] = useState('');
  const [updateExpiry, setUpdateExpiry] = useState(false);
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedRow = inventory.find((r) => r.blood_group === bloodGroup);
  const actionMeta = ACTION_OPTIONS.find((opt) => opt.value === action);

  const handleSelectRow = (row: EnrichedInventoryItem) => {
    setBloodGroup(row.blood_group);
    setInventoryStatus(row.inventory_status);
    setExpiryDate(row.expiry_date ?? '');
    setUpdateExpiry(false);
    setFormError(null);
    document.getElementById('inventory-update-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload: Record<string, unknown> = {
      blood_group: bloodGroup,
      action,
      note: note.trim(),
    };
    if (action === 'status') {
      payload.inventory_status = inventoryStatus;
    } else {
      payload.units = units;
    }
    if (updateExpiry || expiryDate.trim() !== '') {
      payload.expiry_date = expiryDate.trim() || null;
    }

    const validation = validateInventoryUpdate({
      blood_group: bloodGroup,
      action,
      units: action === 'status' ? undefined : units,
      inventory_status: action === 'status' ? inventoryStatus : undefined,
      expiry_date: updateExpiry || expiryDate.trim() !== '' ? expiryDate.trim() || null : undefined,
      note,
    });
    if (!validation.valid) {
      setFormError(validation.error ?? 'Please check the inventory update fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/blood-bank/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setFormError(data.error ?? 'Unable to update blood inventory.');
        onFlash('error', data.error ?? 'Unable to update blood inventory.');
        return;
      }
      setNote('');
      setUpdateExpiry(false);
      await onUpdated(data.message ?? `${bloodGroup} inventory updated.`);
    } catch {
      setFormError('Network error while saving inventory update.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {!isVerified && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-950 flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Inventory editing is locked pending verification</p>
            <p className="mt-0.5 text-amber-900">
              All blood groups remain unconfirmed at 0 units until an administrator approves your
              blood bank registration.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-gray-900">
                Blood Group-Wise Inventory
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Reserved, expired, and unavailable units are never counted in effective available stock.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600">
                  <th className="px-4 py-3">Group</th>
                  <th className="px-4 py-3 text-right">Recorded</th>
                  <th className="px-4 py-3 text-right">Reserved</th>
                  <th className="px-4 py-3 text-right">Effective</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3">Last Updated</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {inventory.map((row) => {
                  const isSelected = row.blood_group === bloodGroup;
                  return (
                    <tr
                      key={row.blood_group}
                      className={isSelected ? 'bg-[#FFF1F2]/60' : 'hover:bg-gray-50/70'}
                    >
                      <td className="px-4 py-3.5 font-display font-bold text-[#9F1239]">
                        {row.blood_group}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums font-medium text-gray-900">
                        {row.available_units}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-gray-600">
                        {row.reserved_units}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums font-bold text-gray-900">
                        {row.effective_available_units}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${getInventoryStateBadgeClasses(
                            row.display_state
                          )}`}
                        >
                          {formatInventoryStatusLabel(row.display_state)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs tabular-nums text-gray-600 whitespace-nowrap">
                        {row.expiry_date ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-gray-600 whitespace-nowrap">
                        <span className="tabular-nums block">
                          {row.last_updated ? formatDateTimeShort(row.last_updated) : 'Not yet updated'}
                        </span>
                        {row.freshness.isOutdated && row.last_updated && (
                          <span className="text-amber-800 font-medium">{row.freshness.label}</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectRow(row)}
                          className="text-xs font-semibold text-[#9F1239] hover:underline cursor-pointer"
                        >
                          Update {row.blood_group}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-3 bg-gray-50 border-t border-gray-100 text-xs text-gray-600 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-gray-500 shrink-0" />
            <span>
              Low stock is flagged at 3 or fewer effective units. Stock older than 24 hours is flagged as outdated publicly.
            </span>
          </div>
        </div>

        <section
          id="inventory-update-form"
          aria-labelledby="update-stock-heading"
          className="xl:col-span-4 bg-white border border-rose-200 rounded-2xl p-6 shadow-xs"
        >
          <h3 id="update-stock-heading" className="font-display text-lg font-bold text-gray-900">
            Update Stock Record
          </h3>
          {selectedRow && (
            <p className="mt-1 text-xs text-gray-600 tabular-nums">
              Current {selectedRow.blood_group}:{' '}
              <strong className="text-gray-900">{selectedRow.available_units}</strong> recorded ·{' '}
              <strong className="text-gray-900">{selectedRow.reserved_units}</strong> reserved ·{' '}
              <strong className="text-[#9F1239]">{selectedRow.effective_available_units}</strong>{' '}
              effective
            </p>
          )}

          {formError && (
            <div
              role="alert"
              className="mt-4 p-3 text-xs sm:text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <form noValidate onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="inv-blood-group" className="block text-sm font-semibold text-gray-800 mb-1">
                Blood Group
              </label>
              <select
                id="inv-blood-group"
                value={bloodGroup}
                onChange={(e) => {
                  const next = e.target.value as BloodGroup;
                  setBloodGroup(next);
                  const found = inventory.find((r) => r.blood_group === next);
                  if (found) {
                    setInventoryStatus(found.inventory_status);
                    setExpiryDate(found.expiry_date ?? '');
                  }
                }}
                disabled={!isVerified || submitting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
              >
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="inv-action" className="block text-sm font-semibold text-gray-800 mb-1">
                Update Type
              </label>
              <select
                id="inv-action"
                value={action}
                onChange={(e) => setAction(e.target.value as InventoryActionKind)}
                disabled={!isVerified || submitting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
              >
                {ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {actionMeta && <p className="mt-1 text-xs text-gray-500">{actionMeta.hint}</p>}
            </div>

            {action === 'status' ? (
              <div>
                <label htmlFor="inv-status" className="block text-sm font-semibold text-gray-800 mb-1">
                  Availability Status
                </label>
                <select
                  id="inv-status"
                  value={inventoryStatus}
                  onChange={(e) => setInventoryStatus(e.target.value as InventoryStatus)}
                  disabled={!isVerified || submitting}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
                >
                  {INVENTORY_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st === 'available'
                        ? 'Available'
                        : st === 'temporarily_unavailable'
                          ? 'Temporarily Unavailable'
                          : 'Unavailable'}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="inv-units" className="block text-sm font-semibold text-gray-800 mb-1">
                  {action === 'update' ? 'New Available Unit Count' : 'Units'}
                </label>
                <input
                  id="inv-units"
                  type="number"
                  min={action === 'update' ? 0 : 1}
                  max={10000}
                  step={1}
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                  disabled={!isVerified || submitting}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="inv-expiry" className="block text-sm font-semibold text-gray-800">
                  Earliest Expiry Date (optional)
                </label>
                {expiryDate && isVerified && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpiryDate('');
                      setUpdateExpiry(true);
                    }}
                    className="text-xs font-medium text-gray-500 hover:text-[#9F1239] cursor-pointer"
                  >
                    Clear date
                  </button>
                )}
              </div>
              <input
                id="inv-expiry"
                type="date"
                value={expiryDate}
                onChange={(e) => {
                  setExpiryDate(e.target.value);
                  setUpdateExpiry(true);
                }}
                disabled={!isVerified || submitting}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
              />
            </div>

            <div>
              <label htmlFor="inv-note" className="block text-sm font-semibold text-gray-800 mb-1">
                Audit Note (optional)
              </label>
              <input
                id="inv-note"
                type="text"
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={!isVerified || submitting}
                placeholder="e.g., Morning camp intake or audit check"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200 disabled:bg-gray-50"
              />
            </div>

            <button
              type="submit"
              disabled={!isVerified || submitting}
              className="w-full py-2.5 px-5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {submitting ? 'Saving Update...' : 'Save Inventory Update'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
