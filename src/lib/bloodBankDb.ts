import {
  BLOOD_GROUPS,
  formatLocalDate,
  type BloodComponent,
  type BloodGroup,
  type UrgencyLevel,
} from './bloodRules.ts';
import {
  calculateDistanceKm,
  getEffectiveAvailableUnits,
  getInventoryDisplayState,
  getInventoryFreshness,
  isInventoryExpired,
  isPubliclyVisibleBloodBank,
  normalizeRegistrationNumber,
  type AccountStatus,
  type BloodBankRequestStatus,
  type InventoryActionKind,
  type InventoryDisplayState,
  type InventoryFreshness,
  type InventoryStatus,
  type VerificationStatus,
} from './bloodBankRules.ts';
import { getUniqueViolationTarget, type DbExecutor } from './db.ts';

export async function initBloodBankTables(db: DbExecutor): Promise<void> {
  const pk = db.dialect === 'postgres' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const floatType = db.dialect === 'postgres' ? 'DOUBLE PRECISION' : 'REAL';

  if (db.dialect === 'sqlite') {
    await db.exec('PRAGMA foreign_keys = ON;');
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS admin_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_banks (
      id ${pk},
      name TEXT NOT NULL,
      registration_number TEXT UNIQUE NOT NULL,
      authorized_person TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT NOT NULL,
      latitude ${floatType} NOT NULL,
      longitude ${floatType} NOT NULL,
      operating_hours TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'pending',
      account_status TEXT NOT NULL DEFAULT 'active',
      review_note TEXT NOT NULL DEFAULT '',
      verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_inventory (
      id ${pk},
      blood_bank_id INTEGER NOT NULL,
      blood_group TEXT NOT NULL,
      available_units INTEGER NOT NULL DEFAULT 0 CHECK (available_units >= 0),
      reserved_units INTEGER NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
      expiry_date TEXT,
      inventory_status TEXT NOT NULL DEFAULT 'available',
      last_updated TEXT,
      updated_by TEXT NOT NULL DEFAULT '',
      UNIQUE(blood_bank_id, blood_group),
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blood_bank_requests (
      id ${pk},
      urgent_request_id INTEGER,
      patient_id INTEGER,
      blood_bank_id INTEGER NOT NULL,
      patient_name TEXT NOT NULL DEFAULT '',
      blood_group TEXT NOT NULL,
      blood_component TEXT NOT NULL DEFAULT 'Whole Blood',
      units_required INTEGER NOT NULL CHECK (units_required >= 1),
      units_reserved INTEGER NOT NULL DEFAULT 0 CHECK (units_reserved >= 0),
      units_issued INTEGER NOT NULL DEFAULT 0 CHECK (units_issued >= 0),
      hospital TEXT NOT NULL,
      contact_person TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      urgency_level TEXT NOT NULL DEFAULT 'High',
      notes TEXT NOT NULL DEFAULT '',
      staff_note TEXT NOT NULL DEFAULT '',
      request_status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE,
      FOREIGN KEY(patient_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY(urgent_request_id) REFERENCES urgent_requests(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_history (
      id ${pk},
      blood_bank_id INTEGER NOT NULL,
      blood_group TEXT NOT NULL,
      change_type TEXT NOT NULL,
      units_changed INTEGER NOT NULL,
      previous_units INTEGER NOT NULL,
      updated_units INTEGER NOT NULL,
      reserved_delta INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blood_bank_notifications (
      id ${pk},
      blood_bank_id INTEGER NOT NULL,
      request_id INTEGER,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      notification_type TEXT NOT NULL DEFAULT 'blood_request',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE,
      FOREIGN KEY(request_id) REFERENCES blood_bank_requests(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS blood_bank_fcm_tokens (
      id ${pk},
      blood_bank_id INTEGER NOT NULL,
      fcm_token TEXT UNIQUE NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blood_bank_activity_logs (
      id ${pk},
      blood_bank_id INTEGER,
      actor_role TEXT NOT NULL,
      actor_label TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_blood_banks_city ON blood_banks(city);
    CREATE INDEX IF NOT EXISTS idx_blood_banks_pincode ON blood_banks(pincode);
    CREATE INDEX IF NOT EXISTS idx_blood_banks_status ON blood_banks(verification_status, account_status);
    CREATE INDEX IF NOT EXISTS idx_blood_inventory_bank_group ON blood_inventory(blood_bank_id, blood_group);
    CREATE INDEX IF NOT EXISTS idx_blood_inventory_group ON blood_inventory(blood_group);
    CREATE INDEX IF NOT EXISTS idx_blood_bank_requests_bank ON blood_bank_requests(blood_bank_id, request_status);
    CREATE INDEX IF NOT EXISTS idx_blood_bank_requests_urgent ON blood_bank_requests(urgent_request_id);
    CREATE INDEX IF NOT EXISTS idx_blood_bank_requests_patient ON blood_bank_requests(patient_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_history_bank ON inventory_history(blood_bank_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bb_notifications_bank ON blood_bank_notifications(blood_bank_id, is_read, created_at);
    CREATE INDEX IF NOT EXISTS idx_bb_fcm_tokens_bank ON blood_bank_fcm_tokens(blood_bank_id);
    CREATE INDEX IF NOT EXISTS idx_bb_activity_created ON blood_bank_activity_logs(created_at);
  `);

  // Ensure optional migration columns exist if blood_banks pre-existed
  const bankCols = await db.getTableColumns('blood_banks');
  if (!bankCols.has('operating_hours')) {
    await db.exec("ALTER TABLE blood_banks ADD COLUMN operating_hours TEXT NOT NULL DEFAULT '';");
  }
  if (!bankCols.has('review_note')) {
    await db.exec("ALTER TABLE blood_banks ADD COLUMN review_note TEXT NOT NULL DEFAULT '';");
  }
  if (!bankCols.has('verified_at')) {
    await db.exec('ALTER TABLE blood_banks ADD COLUMN verified_at TEXT;');
  }
  if (!bankCols.has('updated_at')) {
    await db.exec("ALTER TABLE blood_banks ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';");
  }
}

export interface AdminConfigRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export async function hasAnyDbAdmin(db: DbExecutor): Promise<boolean> {
  const configRow = await db.get<{ id: number }>(
    'SELECT id FROM admin_config ORDER BY id ASC LIMIT 1'
  );
  if (configRow) return true;

  const userCols = await db.getTableColumns('users');
  if (!userCols.has('role')) return false;
  const legacyAdmin = await db.get<{ id: number }>(
    "SELECT id FROM users WHERE LOWER(TRIM(role)) = 'admin' ORDER BY id ASC LIMIT 1"
  );
  return Boolean(legacyAdmin);
}

export async function getClaimedAdmin(db: DbExecutor): Promise<AdminConfigRow | null> {
  const row = await db.get<AdminConfigRow>(
    'SELECT id, name, email, password_hash, created_at FROM admin_config ORDER BY id ASC LIMIT 1'
  );
  if (row) {
    return { ...row, id: Number(row.id) };
  }

  const userCols = await db.getTableColumns('users');
  if (!userCols.has('role') || !userCols.has('email') || !userCols.has('password')) {
    return null;
  }
  const createdExpr = userCols.has('created_at') ? "COALESCE(created_at, '')" : "''";
  const activeClause = userCols.has('account_status')
    ? "AND LOWER(COALESCE(account_status, 'active')) = 'active'"
    : '';
  const legacy = await db.get<AdminConfigRow>(
    `SELECT id, name, email, password AS password_hash, ${createdExpr} AS created_at
     FROM users
     WHERE LOWER(TRIM(role)) = 'admin' ${activeClause}
     ORDER BY id ASC
     LIMIT 1`
  );
  return legacy ? { ...legacy, id: Number(legacy.id) } : null;
}

export async function bootstrapAdminAtomically(
  db: DbExecutor,
  input: { name: string; email: string; passwordHash: string; nowIso: string }
): Promise<
  | { ok: true; admin: { id: number; name: string; email: string } }
  | { ok: false; reason: 'already_claimed' | 'db_error' }
> {
  try {
    return await db.transaction(async (tx) => {
      if (await hasAnyDbAdmin(tx)) {
        return { ok: false as const, reason: 'already_claimed' as const };
      }
      const normalizedEmail = input.email.trim().toLowerCase();
      await tx.run(
        'INSERT INTO admin_config (id, name, email, password_hash, created_at) VALUES (1, ?, ?, ?, ?)',
        [input.name.trim(), normalizedEmail, input.passwordHash, input.nowIso]
      );
      return {
        ok: true as const,
        admin: { id: 1, name: input.name.trim(), email: normalizedEmail },
      };
    });
  } catch (err) {
    if (getUniqueViolationTarget(err)) {
      return { ok: false, reason: 'already_claimed' };
    }
    return { ok: false, reason: 'db_error' };
  }
}

export async function recordActivity(
  db: DbExecutor,
  params: {
    bloodBankId: number | null;
    actorRole: 'blood_bank' | 'admin' | 'patient' | 'system';
    actorLabel: string;
    action: string;
    details: string;
    nowIso: string;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO blood_bank_activity_logs (blood_bank_id, actor_role, actor_label, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      params.bloodBankId,
      params.actorRole,
      params.actorLabel.slice(0, 120),
      params.action.slice(0, 80),
      params.details.slice(0, 400),
      params.nowIso,
    ]
  );
}

export interface RegisterBloodBankInput {
  name: string;
  registrationNumber: string;
  authorizedPerson: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  operatingHours: string;
  passwordHash: string;
  nowIso: string;
}

export type RegisterBloodBankResult =
  | { ok: true; bloodBankId: number }
  | { ok: false; reason: 'duplicate_email' | 'duplicate_registration_number' | 'db_error' };

export async function registerBloodBankAtomically(
  db: DbExecutor,
  input: RegisterBloodBankInput
): Promise<RegisterBloodBankResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const normalizedReg = normalizeRegistrationNumber(input.registrationNumber);

  try {
    return await db.transaction(async (tx) => {
      const dupReg = await tx.get<{ id: number }>(
        'SELECT id FROM blood_banks WHERE UPPER(TRIM(registration_number)) = ?',
        [normalizedReg]
      );
      if (dupReg) {
        return { ok: false as const, reason: 'duplicate_registration_number' as const };
      }

      const dupEmail = await tx.get<{ id: number }>(
        'SELECT id FROM blood_banks WHERE LOWER(TRIM(email)) = ?',
        [normalizedEmail]
      );
      if (dupEmail) {
        return { ok: false as const, reason: 'duplicate_email' as const };
      }

      const bloodBankId = await tx.insert(
        `INSERT INTO blood_banks (
           name, registration_number, authorized_person, email, phone,
           address, city, state, pincode, latitude, longitude, operating_hours,
           password_hash, verification_status, account_status, review_note,
           verified_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'active', '', NULL, ?, ?)`,
        [
          input.name.trim(),
          normalizedReg,
          input.authorizedPerson.trim(),
          normalizedEmail,
          input.phone.trim(),
          input.address.trim(),
          input.city.trim(),
          input.state.trim(),
          input.pincode.trim(),
          input.latitude,
          input.longitude,
          input.operatingHours.trim(),
          input.passwordHash,
          input.nowIso,
          input.nowIso,
        ]
      );

      // Initialize empty unconfirmed rows for all 8 blood groups (0 units, last_updated = NULL).
      for (const bg of BLOOD_GROUPS) {
        await tx.run(
          `INSERT INTO blood_inventory (
             blood_bank_id, blood_group, available_units, reserved_units,
             expiry_date, inventory_status, last_updated, updated_by
           ) VALUES (?, ?, 0, 0, NULL, 'available', NULL, '')`,
          [bloodBankId, bg]
        );
      }

      await recordActivity(tx, {
        bloodBankId,
        actorRole: 'blood_bank',
        actorLabel: `${input.name.trim()} (${input.authorizedPerson.trim()})`,
        action: 'registered',
        details: `Registered with license ${normalizedReg} in ${input.city.trim()}, ${input.state.trim()}. Pending verification.`,
        nowIso: input.nowIso,
      });

      return { ok: true as const, bloodBankId };
    });
  } catch (err) {
    const target = getUniqueViolationTarget(err);
    if (target === 'blood_banks.registration_number') {
      return { ok: false, reason: 'duplicate_registration_number' };
    }
    if (target === 'blood_banks.email') {
      return { ok: false, reason: 'duplicate_email' };
    }
    return { ok: false, reason: 'db_error' };
  }
}

export interface BloodBankRow {
  id: number;
  name: string;
  registration_number: string;
  authorized_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  operating_hours: string;
  password_hash?: string;
  verification_status: VerificationStatus;
  account_status: AccountStatus;
  review_note: string;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BloodInventoryRow {
  id: number;
  blood_bank_id: number;
  blood_group: BloodGroup;
  available_units: number;
  reserved_units: number;
  expiry_date: string | null;
  inventory_status: InventoryStatus;
  last_updated: string | null;
  updated_by: string;
}

export interface EnrichedInventoryRow extends BloodInventoryRow {
  effective_available_units: number;
  display_state: InventoryDisplayState;
  is_expired: boolean;
  freshness: InventoryFreshness;
}

export function enrichInventoryRow(
  row: BloodInventoryRow,
  todayDate: string,
  now: Date
): EnrichedInventoryRow {
  return {
    ...row,
    id: Number(row.id),
    blood_bank_id: Number(row.blood_bank_id),
    available_units: Number(row.available_units ?? 0),
    reserved_units: Number(row.reserved_units ?? 0),
    effective_available_units: getEffectiveAvailableUnits(row, todayDate),
    display_state: getInventoryDisplayState(row, todayDate),
    is_expired: isInventoryExpired(row.expiry_date, todayDate),
    freshness: getInventoryFreshness(row.last_updated, now),
  };
}

export async function getBankInventory(
  db: DbExecutor,
  bloodBankId: number,
  now: Date = new Date()
): Promise<EnrichedInventoryRow[]> {
  const todayDate = formatLocalDate(now);
  const rows = await db.all<BloodInventoryRow>(
    `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
            expiry_date, inventory_status, last_updated, updated_by
     FROM blood_inventory
     WHERE blood_bank_id = ?`,
    [bloodBankId]
  );

  const byGroup = new Map<string, BloodInventoryRow>();
  for (const r of rows) {
    byGroup.set(r.blood_group, r);
  }

  return BLOOD_GROUPS.map((bg) => {
    const existing = byGroup.get(bg);
    const base: BloodInventoryRow = existing ?? {
      id: 0,
      blood_bank_id: bloodBankId,
      blood_group: bg,
      available_units: 0,
      reserved_units: 0,
      expiry_date: null,
      inventory_status: 'available',
      last_updated: null,
      updated_by: '',
    };
    return enrichInventoryRow(base, todayDate, now);
  });
}

export function getLatestInventoryUpdate(
  inventory: ReadonlyArray<Pick<BloodInventoryRow, 'last_updated'>>
): string | null {
  let latest: string | null = null;
  for (const row of inventory) {
    if (row.last_updated && (!latest || row.last_updated > latest)) {
      latest = row.last_updated;
    }
  }
  return latest;
}

export interface UpdateInventoryAtomicallyInput {
  bloodBankId: number;
  bloodGroup: BloodGroup;
  action: InventoryActionKind;
  units?: number;
  inventoryStatus?: InventoryStatus;
  expiryDate?: string | null;
  hasExpiryDateField?: boolean;
  note: string;
  updatedBy: string;
  nowIso: string;
  todayDate?: string;
}

export type UpdateInventoryAtomicallyResult =
  | { ok: true; row: EnrichedInventoryRow }
  | { ok: false; code: 400 | 403 | 404 | 409 | 500; error: string };

export async function updateBloodBankInventoryAtomically(
  db: DbExecutor,
  input: UpdateInventoryAtomicallyInput
): Promise<UpdateInventoryAtomicallyResult> {
  const now = new Date(input.nowIso);
  const todayDate = input.todayDate ?? formatLocalDate(now);

  try {
    return await db.transaction(async (tx) => {
      const bank = await tx.get<{
        id: number;
        verification_status: string;
        account_status: string;
      }>('SELECT id, verification_status, account_status FROM blood_banks WHERE id = ?', [
        input.bloodBankId,
      ]);

      if (!bank) {
        return { ok: false as const, code: 404 as const, error: 'Blood bank account not found.' };
      }
      if (bank.account_status !== 'active') {
        return {
          ok: false as const,
          code: 403 as const,
          error: 'Suspended blood bank accounts cannot modify inventory.',
        };
      }
      if (bank.verification_status !== 'verified') {
        return {
          ok: false as const,
          code: 403 as const,
          error:
            'Your blood bank must be verified by an administrator before publishing inventory updates.',
        };
      }

      // Ensure row exists for this blood group
      await tx.run(
        `INSERT INTO blood_inventory (
           blood_bank_id, blood_group, available_units, reserved_units,
           expiry_date, inventory_status, last_updated, updated_by
         ) VALUES (?, ?, 0, 0, NULL, 'available', NULL, '')
         ON CONFLICT(blood_bank_id, blood_group) DO NOTHING`,
        [input.bloodBankId, input.bloodGroup]
      );

      const lockClause = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const current = (await tx.get<BloodInventoryRow>(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?${lockClause}`,
        [input.bloodBankId, input.bloodGroup]
      )) as BloodInventoryRow;

      const prevUnits = Number(current.available_units);
      let nextUnits = prevUnits;
      let nextStatus: InventoryStatus = input.inventoryStatus ?? current.inventory_status;
      const nextExpiry = input.hasExpiryDateField
        ? input.expiryDate && input.expiryDate.trim() !== ''
          ? input.expiryDate.trim()
          : null
        : current.expiry_date;

      let changeType = 'update';
      const qty = Number(input.units ?? 0);

      if (input.action === 'add' || input.action === 'donation') {
        nextUnits = prevUnits + qty;
        changeType = input.action === 'donation' ? 'donation' : 'add';
        if (!input.inventoryStatus && current.inventory_status === 'unavailable' && nextUnits > 0) {
          nextStatus = 'available';
        }
      } else if (input.action === 'update') {
        nextUnits = qty;
        changeType = 'update';
      } else if (input.action === 'issue') {
        const effectiveNow = getEffectiveAvailableUnits(current, todayDate);
        if (current.inventory_status !== 'available') {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot issue ${input.bloodGroup} units while status is ${current.inventory_status.replace('_', ' ')}.`,
          };
        }
        if (isInventoryExpired(current.expiry_date, todayDate)) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot issue expired ${input.bloodGroup} stock. Adjust or replace expired inventory first.`,
          };
        }
        if (qty > effectiveNow || prevUnits - qty < 0) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Insufficient ${input.bloodGroup} stock. Only ${effectiveNow} available unit${
              effectiveNow === 1 ? '' : 's'
            } can be issued (reserved units are tracked separately).`,
          };
        }
        nextUnits = prevUnits - qty;
        changeType = 'issue';
      } else if (input.action === 'status') {
        if (!input.inventoryStatus) {
          return { ok: false as const, code: 400 as const, error: 'Inventory status is required.' };
        }
        nextStatus = input.inventoryStatus;
        changeType = 'status_change';
      }

      if (nextUnits < 0 || nextUnits > 100000) {
        return { ok: false as const, code: 400 as const, error: 'Resulting inventory cannot be negative.' };
      }

      const unitsChanged = nextUnits - prevUnits;
      const auditNote =
        input.note.trim() ||
        (changeType === 'status_change' ? `Status set to ${nextStatus.replace('_', ' ')}` : '');

      await tx.run(
        `UPDATE blood_inventory
         SET available_units = ?, expiry_date = ?, inventory_status = ?, last_updated = ?, updated_by = ?
         WHERE blood_bank_id = ? AND blood_group = ?`,
        [
          nextUnits,
          nextExpiry,
          nextStatus,
          input.nowIso,
          input.updatedBy.slice(0, 120),
          input.bloodBankId,
          input.bloodGroup,
        ]
      );

      await tx.run(
        `INSERT INTO inventory_history (
           blood_bank_id, blood_group, change_type, units_changed,
           previous_units, updated_units, reserved_delta, note, updated_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [
          input.bloodBankId,
          input.bloodGroup,
          changeType,
          unitsChanged,
          prevUnits,
          nextUnits,
          auditNote.slice(0, 240),
          input.updatedBy.slice(0, 120),
          input.nowIso,
        ]
      );

      await tx.run('UPDATE blood_banks SET updated_at = ? WHERE id = ?', [
        input.nowIso,
        input.bloodBankId,
      ]);

      const updated = (await tx.get<BloodInventoryRow>(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?`,
        [input.bloodBankId, input.bloodGroup]
      )) as BloodInventoryRow;

      return { ok: true as const, row: enrichInventoryRow(updated, todayDate, now) };
    });
  } catch {
    return { ok: false, code: 500, error: 'Unable to update blood inventory.' };
  }
}

export interface CreateBloodBankRequestAtomicallyInput {
  bloodBankId: number;
  urgentRequestId: number | null;
  patientId: number | null;
  patientName: string;
  bloodGroup: BloodGroup;
  bloodComponent: BloodComponent;
  unitsRequired: number;
  hospital: string;
  contactPerson: string;
  contactPhone: string;
  urgencyLevel: UrgencyLevel;
  notes: string;
  nowIso: string;
}

export type CreateBloodBankRequestResult =
  | { ok: true; requestId: number; bloodBankName: string }
  | { ok: false; code: 400 | 404 | 409 | 500; error: string };

/**
 * Records a patient's blood request directed to a specific verified, active blood bank.
 * Intentionally does NOT deduct or reserve inventory; only authorized blood bank
 * staff can reserve or issue units after reviewing the request.
 */
export async function createBloodBankRequestAtomically(
  db: DbExecutor,
  input: CreateBloodBankRequestAtomicallyInput
): Promise<CreateBloodBankRequestResult> {
  try {
    return await db.transaction(async (tx) => {
      const bank = await tx.get<{
        id: number;
        name: string;
        verification_status: string;
        account_status: string;
      }>('SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?', [
        input.bloodBankId,
      ]);

      if (!bank || !isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
        return {
          ok: false as const,
          code: 404 as const,
          error: 'Only verified and active blood banks can receive blood requests.',
        };
      }

      if (input.urgentRequestId !== null) {
        const ur = await tx.get<{ id: number }>('SELECT id FROM urgent_requests WHERE id = ?', [
          input.urgentRequestId,
        ]);
        if (!ur) {
          return { ok: false as const, code: 404 as const, error: 'Linked urgent request not found.' };
        }
        const existing = await tx.get<{ id: number }>(
          `SELECT id FROM blood_bank_requests
           WHERE urgent_request_id = ? AND blood_bank_id = ? AND request_status IN ('pending', 'approved', 'completed')`,
          [input.urgentRequestId, input.bloodBankId]
        );
        if (existing) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `A request for this urgent case has already been sent to ${bank.name}.`,
          };
        }
      }

      const requestId = await tx.insert(
        `INSERT INTO blood_bank_requests (
           urgent_request_id, patient_id, blood_bank_id, patient_name,
           blood_group, blood_component, units_required, units_reserved, units_issued,
           hospital, contact_person, contact_phone, urgency_level, notes,
           staff_note, request_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, '', 'pending', ?, ?)`,
        [
          input.urgentRequestId,
          input.patientId,
          input.bloodBankId,
          input.patientName.trim(),
          input.bloodGroup,
          input.bloodComponent,
          input.unitsRequired,
          input.hospital.trim(),
          input.contactPerson.trim(),
          input.contactPhone.trim(),
          input.urgencyLevel,
          input.notes.trim(),
          input.nowIso,
          input.nowIso,
        ]
      );

      const unitLabel = input.unitsRequired === 1 ? 'unit' : 'units';

      await tx.run(
        `INSERT INTO blood_bank_notifications (
           blood_bank_id, request_id, title, message, notification_type, is_read, created_at
         ) VALUES (?, ?, ?, ?, 'blood_request', 0, ?)`,
        [
          input.bloodBankId,
          requestId,
          `New ${input.bloodGroup} Blood Request (${input.urgencyLevel})`,
          `${input.unitsRequired} ${unitLabel} of ${input.bloodGroup} ${input.bloodComponent} requested for ${input.hospital.trim()}. Inventory is not deducted until you reserve or issue.`,
          input.nowIso,
        ]
      );

      await recordActivity(tx, {
        bloodBankId: input.bloodBankId,
        actorRole: 'patient',
        actorLabel: input.patientName.trim(),
        action: 'request_submitted',
        details: `Requested ${input.unitsRequired} ${unitLabel} of ${input.bloodGroup} (${input.bloodComponent}) for ${input.hospital.trim()}.`,
        nowIso: input.nowIso,
      });

      return { ok: true as const, requestId, bloodBankName: bank.name };
    });
  } catch {
    return { ok: false, code: 500, error: 'Unable to submit blood bank request.' };
  }
}

export type BloodBankRequestAction =
  | 'approve_reserve'
  | 'reject'
  | 'issue_complete'
  | 'cancel_reservation';

export type ProcessBloodBankRequestResult =
  | {
      ok: true;
      requestStatus: BloodBankRequestStatus;
      unitsReserved: number;
      unitsIssued: number;
    }
  | { ok: false; code: 400 | 403 | 404 | 409 | 500; error: string };

export async function processBloodBankRequestActionAtomically(
  db: DbExecutor,
  params: {
    bloodBankId: number;
    requestId: number;
    action: BloodBankRequestAction;
    staffNote: string;
    actorLabel: string;
    nowIso: string;
    todayDate?: string;
  }
): Promise<ProcessBloodBankRequestResult> {
  const now = new Date(params.nowIso);
  const todayDate = params.todayDate ?? formatLocalDate(now);
  const cleanNote = params.staffNote.trim().slice(0, 300);

  try {
    return await db.transaction(async (tx) => {
      const bank = await tx.get<{
        id: number;
        name: string;
        verification_status: string;
        account_status: string;
      }>('SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?', [
        params.bloodBankId,
      ]);

      if (!bank) {
        return { ok: false as const, code: 404 as const, error: 'Blood bank not found.' };
      }
      if (!isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
        return {
          ok: false as const,
          code: 403 as const,
          error: 'Only verified and active blood banks can process blood requests.',
        };
      }

      const lockClause = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const reqRow = await tx.get<{
        id: number;
        blood_bank_id: number;
        blood_group: BloodGroup;
        units_required: number;
        units_reserved: number;
        units_issued: number;
        hospital: string;
        request_status: BloodBankRequestStatus;
        urgent_request_id: number | null;
      }>(
        `SELECT id, blood_bank_id, blood_group, units_required, units_reserved,
                units_issued, hospital, request_status, urgent_request_id
         FROM blood_bank_requests
         WHERE id = ? AND blood_bank_id = ?${lockClause}`,
        [params.requestId, params.bloodBankId]
      );

      if (!reqRow) {
        return {
          ok: false as const,
          code: 404 as const,
          error: 'Blood request not found for this blood bank.',
        };
      }

      const invRow = await tx.get<BloodInventoryRow>(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?${lockClause}`,
        [params.bloodBankId, reqRow.blood_group]
      );

      const unitsRequired = Number(reqRow.units_required);
      const unitsReserved = Number(reqRow.units_reserved);

      if (params.action === 'approve_reserve') {
        if (reqRow.request_status !== 'pending') {
          return {
            ok: false as const,
            code: 409 as const,
            error: 'Only pending requests can be approved and reserved.',
          };
        }
        if (!invRow) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `No ${reqRow.blood_group} inventory record found.`,
          };
        }
        if (invRow.inventory_status !== 'available') {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot reserve ${reqRow.blood_group}: stock is marked ${invRow.inventory_status.replace('_', ' ')}.`,
          };
        }
        if (isInventoryExpired(invRow.expiry_date, todayDate)) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot reserve ${reqRow.blood_group}: recorded stock is expired.`,
          };
        }
        const effective = getEffectiveAvailableUnits(invRow, todayDate);
        if (effective < unitsRequired) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Insufficient ${reqRow.blood_group} stock to reserve ${unitsRequired} unit(s). Currently ${effective} available.`,
          };
        }

        const prevAvail = Number(invRow.available_units);
        const nextAvail = prevAvail - unitsRequired;
        const nextReserved = Number(invRow.reserved_units) + unitsRequired;

        await tx.run(
          `UPDATE blood_inventory
           SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
           WHERE blood_bank_id = ? AND blood_group = ?`,
          [
            nextAvail,
            nextReserved,
            params.nowIso,
            params.actorLabel.slice(0, 120),
            params.bloodBankId,
            reqRow.blood_group,
          ]
        );

        await tx.run(
          `INSERT INTO inventory_history (
             blood_bank_id, blood_group, change_type, units_changed,
             previous_units, updated_units, reserved_delta, note, updated_by, created_at
           ) VALUES (?, ?, 'reserve', ?, ?, ?, ?, ?, ?, ?)`,
          [
            params.bloodBankId,
            reqRow.blood_group,
            -unitsRequired,
            prevAvail,
            nextAvail,
            unitsRequired,
            cleanNote || `Reserved for request #${reqRow.id} (${reqRow.hospital})`,
            params.actorLabel.slice(0, 120),
            params.nowIso,
          ]
        );

        await tx.run(
          `UPDATE blood_bank_requests
           SET request_status = 'approved', units_reserved = ?, staff_note = ?, updated_at = ?
           WHERE id = ? AND blood_bank_id = ?`,
          [unitsRequired, cleanNote, params.nowIso, reqRow.id, params.bloodBankId]
        );

        await recordActivity(tx, {
          bloodBankId: params.bloodBankId,
          actorRole: 'blood_bank',
          actorLabel: params.actorLabel,
          action: 'request_approved',
          details: `Approved request #${reqRow.id} and reserved ${unitsRequired} unit(s) of ${reqRow.blood_group}.`,
          nowIso: params.nowIso,
        });

        return {
          ok: true as const,
          requestStatus: 'approved' as const,
          unitsReserved: unitsRequired,
          unitsIssued: 0,
        };
      }

      if (params.action === 'reject') {
        if (reqRow.request_status !== 'pending') {
          return { ok: false as const, code: 409 as const, error: 'Only pending requests can be rejected.' };
        }
        await tx.run(
          `UPDATE blood_bank_requests
           SET request_status = 'rejected', staff_note = ?, updated_at = ?
           WHERE id = ? AND blood_bank_id = ?`,
          [cleanNote, params.nowIso, reqRow.id, params.bloodBankId]
        );

        await recordActivity(tx, {
          bloodBankId: params.bloodBankId,
          actorRole: 'blood_bank',
          actorLabel: params.actorLabel,
          action: 'request_rejected',
          details: `Rejected request #${reqRow.id} for ${unitsRequired} unit(s) of ${reqRow.blood_group}.`,
          nowIso: params.nowIso,
        });

        return { ok: true as const, requestStatus: 'rejected' as const, unitsReserved: 0, unitsIssued: 0 };
      }

      if (params.action === 'issue_complete') {
        if (reqRow.request_status !== 'approved') {
          return {
            ok: false as const,
            code: 409 as const,
            error: 'Only approved requests can be issued and completed.',
          };
        }
        if (!invRow) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `No ${reqRow.blood_group} inventory record found.`,
          };
        }
        if (invRow.inventory_status !== 'available') {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot issue ${reqRow.blood_group}: stock is marked ${invRow.inventory_status.replace('_', ' ')}.`,
          };
        }
        if (isInventoryExpired(invRow.expiry_date, todayDate)) {
          return {
            ok: false as const,
            code: 409 as const,
            error: `Cannot issue ${reqRow.blood_group}: stock expiry date has passed.`,
          };
        }

        const prevAvail = Number(invRow.available_units);
        const prevReserved = Number(invRow.reserved_units);
        const qtyToIssue = unitsRequired;
        const fromReserved = Math.min(unitsReserved, qtyToIssue);
        const fromAvailable = qtyToIssue - fromReserved;

        if (prevReserved < fromReserved) {
          return { ok: false as const, code: 409 as const, error: 'Reserved unit balance is inconsistent.' };
        }
        if (fromAvailable > 0 && prevAvail < fromAvailable) {
          return { ok: false as const, code: 409 as const, error: 'Insufficient available units to issue.' };
        }

        const nextAvail = prevAvail - fromAvailable;
        const nextReserved = prevReserved - fromReserved;

        await tx.run(
          `UPDATE blood_inventory
           SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
           WHERE blood_bank_id = ? AND blood_group = ?`,
          [
            nextAvail,
            nextReserved,
            params.nowIso,
            params.actorLabel.slice(0, 120),
            params.bloodBankId,
            reqRow.blood_group,
          ]
        );

        await tx.run(
          `INSERT INTO inventory_history (
             blood_bank_id, blood_group, change_type, units_changed,
             previous_units, updated_units, reserved_delta, note, updated_by, created_at
           ) VALUES (?, ?, 'issue', ?, ?, ?, ?, ?, ?, ?)`,
          [
            params.bloodBankId,
            reqRow.blood_group,
            -fromAvailable,
            prevAvail,
            nextAvail,
            -fromReserved,
            cleanNote ||
              `Issued ${qtyToIssue} unit(s) for request #${reqRow.id} (${reqRow.hospital})`,
            params.actorLabel.slice(0, 120),
            params.nowIso,
          ]
        );

        await tx.run(
          `UPDATE blood_bank_requests
           SET request_status = 'completed', units_reserved = 0, units_issued = ?, staff_note = ?, updated_at = ?
           WHERE id = ? AND blood_bank_id = ?`,
          [qtyToIssue, cleanNote || '', params.nowIso, reqRow.id, params.bloodBankId]
        );

        await recordActivity(tx, {
          bloodBankId: params.bloodBankId,
          actorRole: 'blood_bank',
          actorLabel: params.actorLabel,
          action: 'request_completed',
          details: `Issued ${qtyToIssue} unit(s) of ${reqRow.blood_group} for request #${reqRow.id} (${reqRow.hospital}).`,
          nowIso: params.nowIso,
        });

        return {
          ok: true as const,
          requestStatus: 'completed' as const,
          unitsReserved: 0,
          unitsIssued: qtyToIssue,
        };
      }

      if (params.action === 'cancel_reservation') {
        if (reqRow.request_status !== 'approved') {
          return {
            ok: false as const,
            code: 409 as const,
            error: 'Only approved requests have a reservation to release.',
          };
        }
        const releaseQty = unitsReserved;
        if (releaseQty > 0 && invRow) {
          const prevAvail = Number(invRow.available_units);
          const prevReserved = Number(invRow.reserved_units);
          const nextAvail = prevAvail + releaseQty;
          const nextReserved = Math.max(0, prevReserved - releaseQty);

          await tx.run(
            `UPDATE blood_inventory
             SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
             WHERE blood_bank_id = ? AND blood_group = ?`,
            [
              nextAvail,
              nextReserved,
              params.nowIso,
              params.actorLabel.slice(0, 120),
              params.bloodBankId,
              reqRow.blood_group,
            ]
          );

          await tx.run(
            `INSERT INTO inventory_history (
               blood_bank_id, blood_group, change_type, units_changed,
               previous_units, updated_units, reserved_delta, note, updated_by, created_at
             ) VALUES (?, ?, 'release', ?, ?, ?, ?, ?, ?, ?)`,
            [
              params.bloodBankId,
              reqRow.blood_group,
              releaseQty,
              prevAvail,
              nextAvail,
              -releaseQty,
              cleanNote || `Released reservation for cancelled request #${reqRow.id}`,
              params.actorLabel.slice(0, 120),
              params.nowIso,
            ]
          );
        }

        await tx.run(
          `UPDATE blood_bank_requests
           SET request_status = 'cancelled', units_reserved = 0, staff_note = ?, updated_at = ?
           WHERE id = ? AND blood_bank_id = ?`,
          [cleanNote, params.nowIso, reqRow.id, params.bloodBankId]
        );

        await recordActivity(tx, {
          bloodBankId: params.bloodBankId,
          actorRole: 'blood_bank',
          actorLabel: params.actorLabel,
          action: 'reservation_released',
          details: `Cancelled request #${reqRow.id} and released ${releaseQty} reserved unit(s) of ${reqRow.blood_group}.`,
          nowIso: params.nowIso,
        });

        return { ok: true as const, requestStatus: 'cancelled' as const, unitsReserved: 0, unitsIssued: 0 };
      }

      return { ok: false as const, code: 400 as const, error: 'Unsupported request action.' };
    });
  } catch {
    return { ok: false, code: 500, error: 'Unable to process blood request.' };
  }
}

export async function reviewBloodBankAtomically(
  db: DbExecutor,
  params: {
    bloodBankId: number;
    decision: 'approve' | 'reject' | 'suspend' | 'reactivate';
    reviewNote: string;
    adminLabel: string;
    nowIso: string;
  }
): Promise<
  | { ok: true; verificationStatus: VerificationStatus; accountStatus: AccountStatus; name: string }
  | { ok: false; code: 400 | 404 | 500; error: string }
> {
  const cleanNote = params.reviewNote.trim().slice(0, 300);

  try {
    return await db.transaction(async (tx) => {
      const bank = await tx.get<{
        id: number;
        name: string;
        verification_status: VerificationStatus;
        account_status: AccountStatus;
      }>('SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?', [
        params.bloodBankId,
      ]);

      if (!bank) {
        return { ok: false as const, code: 404 as const, error: 'Blood bank record not found.' };
      }

      let nextVerification: VerificationStatus = bank.verification_status;
      let nextAccount: AccountStatus = bank.account_status;
      let verifiedAt: string | null = null;
      let actionLabel = '';
      let notifTitle = '';
      let notifMessage = '';

      if (params.decision === 'approve') {
        nextVerification = 'verified';
        nextAccount = 'active';
        verifiedAt = params.nowIso;
        actionLabel = 'verified';
        notifTitle = 'Blood Bank Verification Approved';
        notifMessage =
          'Your blood bank registration has been verified. You can now publish blood inventory and receive patient requests.';
      } else if (params.decision === 'reject') {
        nextVerification = 'rejected';
        actionLabel = 'rejected';
        notifTitle = 'Blood Bank Verification Rejected';
        notifMessage = cleanNote
          ? `Your registration application was rejected: ${cleanNote}`
          : 'Your registration application was rejected by an administrator. Review your details and contact support if needed.';
      } else if (params.decision === 'suspend') {
        nextAccount = 'suspended';
        actionLabel = 'suspended';
        notifTitle = 'Blood Bank Account Suspended';
        notifMessage = cleanNote
          ? `Your blood bank account was suspended and removed from public search: ${cleanNote}`
          : 'Your blood bank account was suspended by an administrator and removed from public search.';
      } else if (params.decision === 'reactivate') {
        nextAccount = 'active';
        actionLabel = 'reactivated';
        notifTitle = 'Blood Bank Account Reactivated';
        notifMessage = 'Your blood bank account has been reactivated by an administrator.';
      } else {
        return { ok: false as const, code: 400 as const, error: 'Invalid admin decision.' };
      }

      await tx.run(
        `UPDATE blood_banks
         SET verification_status = ?,
             account_status = ?,
             review_note = ?,
             verified_at = COALESCE(?, verified_at),
             updated_at = ?
         WHERE id = ?`,
        [nextVerification, nextAccount, cleanNote, verifiedAt, params.nowIso, params.bloodBankId]
      );

      await tx.run(
        `INSERT INTO blood_bank_notifications (
           blood_bank_id, request_id, title, message, notification_type, is_read, created_at
         ) VALUES (?, NULL, ?, ?, 'verification', 0, ?)`,
        [params.bloodBankId, notifTitle, notifMessage, params.nowIso]
      );

      await recordActivity(tx, {
        bloodBankId: params.bloodBankId,
        actorRole: 'admin',
        actorLabel: params.adminLabel,
        action: `admin_${actionLabel}`,
        details: cleanNote ? `${bank.name}: ${cleanNote}` : `${bank.name} marked as ${actionLabel}.`,
        nowIso: params.nowIso,
      });

      return {
        ok: true as const,
        verificationStatus: nextVerification,
        accountStatus: nextAccount,
        name: bank.name,
      };
    });
  } catch {
    return { ok: false, code: 500, error: 'Unable to update blood bank status.' };
  }
}

export interface PublicBloodBankSummary {
  id: number;
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  operating_hours: string;
  verification_status: 'verified';
  verified_at: string | null;
  distance_km: number | null;
  total_available_units: number;
  last_inventory_update: string | null;
  freshness: InventoryFreshness;
  matching_group_units: number | null;
  inventory: Array<{
    blood_group: BloodGroup;
    effective_available_units: number;
    reserved_units: number;
    display_state: InventoryDisplayState;
    is_expired: boolean;
    expiry_date: string | null;
    last_updated: string | null;
  }>;
}

export interface SearchBloodBanksFilter {
  bloodGroup?: BloodGroup | '';
  city?: string;
  pincode?: string;
  latitude?: number | null;
  longitude?: number | null;
  radiusKm?: number | null;
  availableOnly?: boolean;
  now?: Date;
}

export async function searchVerifiedBloodBanks(
  db: DbExecutor,
  filter: SearchBloodBanksFilter
): Promise<PublicBloodBankSummary[]> {
  const now = filter.now ?? new Date();
  const conditions = ["verification_status = 'verified'", "account_status = 'active'"];
  const params: Array<string | number> = [];

  if (filter.city && filter.city.trim()) {
    conditions.push('LOWER(city) LIKE LOWER(?)');
    params.push(`%${filter.city.trim()}%`);
  }
  if (filter.pincode && filter.pincode.trim()) {
    conditions.push('LOWER(TRIM(pincode)) = LOWER(TRIM(?))');
    params.push(filter.pincode.trim());
  }

  // Explicitly omit private fields (email, password_hash, authorized_person, review_note).
  const banks = await db.all<{
    id: number;
    name: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    latitude: number;
    longitude: number;
    operating_hours: string;
    verification_status: 'verified';
    verified_at: string | null;
  }>(
    `SELECT id, name, phone, address, city, state, pincode, latitude, longitude,
            operating_hours, verification_status, verified_at
     FROM blood_banks
     WHERE ${conditions.join(' AND ')}
     ORDER BY id DESC`,
    params
  );

  const hasCoords =
    typeof filter.latitude === 'number' &&
    Number.isFinite(filter.latitude) &&
    typeof filter.longitude === 'number' &&
    Number.isFinite(filter.longitude);
  const maxRadius =
    typeof filter.radiusKm === 'number' && Number.isFinite(filter.radiusKm) && filter.radiusKm > 0
      ? filter.radiusKm
      : null;

  const results: PublicBloodBankSummary[] = [];

  for (const bank of banks) {
    const bankId = Number(bank.id);
    const distanceKm = hasCoords
      ? calculateDistanceKm(
          filter.latitude as number,
          filter.longitude as number,
          Number(bank.latitude),
          Number(bank.longitude)
        )
      : null;

    if (distanceKm !== null && maxRadius !== null && distanceKm > maxRadius) {
      continue;
    }

    const enriched = await getBankInventory(db, bankId, now);
    const totalAvailable = enriched.reduce((sum, r) => sum + r.effective_available_units, 0);
    const lastUpdate = getLatestInventoryUpdate(enriched);
    const freshness = getInventoryFreshness(lastUpdate, now);

    let matchingGroupUnits: number | null = null;
    if (filter.bloodGroup) {
      const target = enriched.find((r) => r.blood_group === filter.bloodGroup);
      matchingGroupUnits = target ? target.effective_available_units : 0;
      if (filter.availableOnly !== false && matchingGroupUnits <= 0) {
        continue;
      }
    } else if (filter.availableOnly && totalAvailable <= 0) {
      continue;
    }

    results.push({
      id: bankId,
      name: bank.name,
      phone: bank.phone,
      address: bank.address,
      city: bank.city,
      state: bank.state,
      pincode: bank.pincode,
      latitude: Number(bank.latitude),
      longitude: Number(bank.longitude),
      operating_hours: bank.operating_hours,
      verification_status: 'verified',
      verified_at: bank.verified_at,
      distance_km: distanceKm,
      total_available_units: totalAvailable,
      last_inventory_update: lastUpdate,
      freshness,
      matching_group_units: matchingGroupUnits,
      inventory: enriched.map((r) => ({
        blood_group: r.blood_group,
        effective_available_units: r.effective_available_units,
        reserved_units: r.reserved_units,
        display_state: r.display_state,
        is_expired: r.is_expired,
        expiry_date: r.expiry_date,
        last_updated: r.last_updated,
      })),
    });
  }

  results.sort((a, b) => {
    if (a.distance_km !== null && b.distance_km !== null && a.distance_km !== b.distance_km) {
      return a.distance_km - b.distance_km;
    }
    if (filter.bloodGroup) {
      const diff = (b.matching_group_units ?? 0) - (a.matching_group_units ?? 0);
      if (diff !== 0) return diff;
    }
    if (b.total_available_units !== a.total_available_units) {
      return b.total_available_units - a.total_available_units;
    }
    return a.name.localeCompare(b.name);
  });

  return results;
}

export async function getPublicBloodBankById(
  db: DbExecutor,
  bloodBankId: number,
  now: Date = new Date()
): Promise<(PublicBloodBankSummary & { registration_number: string }) | null> {
  const bank = await db.get<{
    id: number;
    name: string;
    registration_number: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    latitude: number;
    longitude: number;
    operating_hours: string;
    verification_status: string;
    account_status: string;
    verified_at: string | null;
  }>(
    `SELECT id, name, registration_number, phone, address, city, state, pincode,
            latitude, longitude, operating_hours, verification_status, account_status, verified_at
     FROM blood_banks
     WHERE id = ?`,
    [bloodBankId]
  );

  if (!bank || !isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
    return null;
  }

  const bankId = Number(bank.id);
  const enriched = await getBankInventory(db, bankId, now);
  const totalAvailable = enriched.reduce((sum, r) => sum + r.effective_available_units, 0);
  const lastUpdate = getLatestInventoryUpdate(enriched);

  return {
    id: bankId,
    name: bank.name,
    registration_number: bank.registration_number,
    phone: bank.phone,
    address: bank.address,
    city: bank.city,
    state: bank.state,
    pincode: bank.pincode,
    latitude: Number(bank.latitude),
    longitude: Number(bank.longitude),
    operating_hours: bank.operating_hours,
    verification_status: 'verified',
    verified_at: bank.verified_at,
    distance_km: null,
    total_available_units: totalAvailable,
    last_inventory_update: lastUpdate,
    freshness: getInventoryFreshness(lastUpdate, now),
    matching_group_units: null,
    inventory: enriched.map((r) => ({
      blood_group: r.blood_group,
      effective_available_units: r.effective_available_units,
      reserved_units: r.reserved_units,
      display_state: r.display_state,
      is_expired: r.is_expired,
      expiry_date: r.expiry_date,
      last_updated: r.last_updated,
    })),
  };
}

/**
 * Matches verified & active blood banks with exact blood group available stock
 * for an urgent blood request, prioritizing same city first.
 */
export async function findMatchingBloodBanksForUrgentRequest(
  db: DbExecutor,
  params: { urgentRequestId: number; bloodGroup: BloodGroup; city: string; now?: Date }
) {
  const now = params.now ?? new Date();
  const cityLower = params.city.trim().toLowerCase();
  const allMatching = await searchVerifiedBloodBanks(db, {
    bloodGroup: params.bloodGroup,
    availableOnly: true,
    now,
  });

  const sentRows = await db.all<{
    id: number;
    blood_bank_id: number;
    request_status: BloodBankRequestStatus;
    units_required: number;
    units_reserved: number;
    units_issued: number;
    updated_at: string;
  }>(
    `SELECT id, blood_bank_id, request_status, units_required, units_reserved, units_issued, updated_at
     FROM blood_bank_requests
     WHERE urgent_request_id = ?
     ORDER BY id DESC`,
    [params.urgentRequestId]
  );

  const sentByBank = new Map<
    number,
    {
      id: number;
      request_status: BloodBankRequestStatus;
      units_required: number;
      units_reserved: number;
      units_issued: number;
      updated_at: string;
    }
  >();
  for (const row of sentRows) {
    const bbId = Number(row.blood_bank_id);
    if (!sentByBank.has(bbId)) {
      sentByBank.set(bbId, {
        id: Number(row.id),
        request_status: row.request_status,
        units_required: Number(row.units_required),
        units_reserved: Number(row.units_reserved),
        units_issued: Number(row.units_issued),
        updated_at: row.updated_at,
      });
    }
  }

  // Also include any verified bank that already received a request for this urgent case
  // even if its stock dropped to 0 right after reservation.
  const seenIds = new Set(allMatching.map((b) => b.id));
  const combined = [...allMatching];
  for (const row of sentRows) {
    const bbId = Number(row.blood_bank_id);
    if (!seenIds.has(bbId)) {
      const detail = await getPublicBloodBankById(db, bbId, now);
      if (detail) {
        const groupRow = detail.inventory.find((i) => i.blood_group === params.bloodGroup);
        combined.push({
          ...detail,
          matching_group_units: groupRow ? groupRow.effective_available_units : 0,
        });
        seenIds.add(detail.id);
      }
    }
  }

  combined.sort((a, b) => {
    const aSameCity = a.city.trim().toLowerCase() === cityLower ? 0 : 1;
    const bSameCity = b.city.trim().toLowerCase() === cityLower ? 0 : 1;
    if (aSameCity !== bSameCity) return aSameCity - bSameCity;
    const aCityMatch = a.city.trim().toLowerCase().includes(cityLower) ? 0 : 1;
    const bCityMatch = b.city.trim().toLowerCase().includes(cityLower) ? 0 : 1;
    if (aCityMatch !== bCityMatch) return aCityMatch - bCityMatch;
    return (b.matching_group_units ?? 0) - (a.matching_group_units ?? 0);
  });

  return combined.map((bank) => ({
    ...bank,
    same_city: bank.city.trim().toLowerCase().includes(cityLower),
    sent_request: sentByBank.get(bank.id) ?? null,
  }));
}

export async function upsertBloodBankFcmToken(
  db: DbExecutor,
  bloodBankId: number,
  fcmToken: string,
  deviceLabel: string,
  nowIso: string
): Promise<void> {
  await db.run(
    `INSERT INTO blood_bank_fcm_tokens (blood_bank_id, fcm_token, device_label, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(fcm_token) DO UPDATE SET
       blood_bank_id = excluded.blood_bank_id,
       device_label = excluded.device_label,
       is_active = 1,
       updated_at = excluded.updated_at`,
    [bloodBankId, fcmToken, deviceLabel, nowIso, nowIso]
  );

  await db.run(
    `DELETE FROM blood_bank_fcm_tokens
     WHERE blood_bank_id = ?
       AND id NOT IN (
         SELECT id FROM blood_bank_fcm_tokens
         WHERE blood_bank_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 20
       )`,
    [bloodBankId, bloodBankId]
  );
}
