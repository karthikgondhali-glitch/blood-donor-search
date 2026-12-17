import type { DatabaseSync } from 'node:sqlite';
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

function safeRollback(db: DatabaseSync): void {
  try {
    db.exec('ROLLBACK');
  } catch {
    // Transaction was already rolled back by SQLite.
  }
}

export function initBloodBankTables(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS admin_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_banks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      registration_number TEXT UNIQUE NOT NULL,
      authorized_person TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blood_bank_id INTEGER NOT NULL,
      fcm_token TEXT UNIQUE NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(blood_bank_id) REFERENCES blood_banks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blood_bank_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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

  // Ensure optional migration columns exist if blood_inventory or blood_banks pre-existed
  const bankCols = db.prepare('PRAGMA table_info(blood_banks)').all() as unknown as Array<{
    name: string;
  }>;
  if (!bankCols.some((c) => c.name === 'operating_hours')) {
    db.exec("ALTER TABLE blood_banks ADD COLUMN operating_hours TEXT NOT NULL DEFAULT '';");
  }
  if (!bankCols.some((c) => c.name === 'review_note')) {
    db.exec("ALTER TABLE blood_banks ADD COLUMN review_note TEXT NOT NULL DEFAULT '';");
  }
  if (!bankCols.some((c) => c.name === 'verified_at')) {
    db.exec('ALTER TABLE blood_banks ADD COLUMN verified_at TEXT;');
  }
  if (!bankCols.some((c) => c.name === 'updated_at')) {
    db.exec("ALTER TABLE blood_banks ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';");
  }
}

export interface AdminConfigRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

function getUserTableColumns(db: DatabaseSync): Set<string> {
  const tableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get();
  if (!tableExists) return new Set();
  const cols = db.prepare('PRAGMA table_info(users)').all() as unknown as Array<{ name: string }>;
  return new Set(cols.map((c) => c.name));
}

export function hasAnyDbAdmin(db: DatabaseSync): boolean {
  const configRow = db.prepare('SELECT id FROM admin_config ORDER BY id ASC LIMIT 1').get();
  if (configRow) return true;

  const userCols = getUserTableColumns(db);
  if (!userCols.has('role')) return false;
  const legacyAdmin = db
    .prepare("SELECT id FROM users WHERE LOWER(TRIM(role)) = 'admin' ORDER BY id ASC LIMIT 1")
    .get();
  return Boolean(legacyAdmin);
}

export function getClaimedAdmin(db: DatabaseSync): AdminConfigRow | null {
  const row = db
    .prepare(
      'SELECT id, name, email, password_hash, created_at FROM admin_config ORDER BY id ASC LIMIT 1'
    )
    .get() as unknown as AdminConfigRow | undefined;
  if (row) return row;

  const userCols = getUserTableColumns(db);
  if (!userCols.has('role') || !userCols.has('email') || !userCols.has('password')) {
    return null;
  }
  const createdExpr = userCols.has('created_at') ? "COALESCE(created_at, '')" : "''";
  const activeClause = userCols.has('account_status')
    ? "AND LOWER(COALESCE(account_status, 'active')) = 'active'"
    : '';
  const legacy = db
    .prepare(
      `SELECT id, name, email, password AS password_hash, ${createdExpr} AS created_at
       FROM users
       WHERE LOWER(TRIM(role)) = 'admin' ${activeClause}
       ORDER BY id ASC
       LIMIT 1`
    )
    .get() as unknown as AdminConfigRow | undefined;
  return legacy ?? null;
}

export function bootstrapAdminAtomically(
  db: DatabaseSync,
  input: { name: string; email: string; passwordHash: string; nowIso: string }
): { ok: true; admin: { id: number; name: string; email: string } } | { ok: false; reason: 'already_claimed' | 'db_error' } {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (hasAnyDbAdmin(db)) {
      safeRollback(db);
      return { ok: false, reason: 'already_claimed' };
    }
    const normalizedEmail = input.email.trim().toLowerCase();
    db.prepare(
      'INSERT INTO admin_config (id, name, email, password_hash, created_at) VALUES (1, ?, ?, ?, ?)'
    ).run(input.name.trim(), normalizedEmail, input.passwordHash, input.nowIso);
    db.exec('COMMIT');
    return {
      ok: true,
      admin: { id: 1, name: input.name.trim(), email: normalizedEmail },
    };
  } catch (err) {
    safeRollback(db);
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE|PRIMARY KEY/i.test(msg)) {
      return { ok: false, reason: 'already_claimed' };
    }
    return { ok: false, reason: 'db_error' };
  }
}

export function recordActivity(
  db: DatabaseSync,
  params: {
    bloodBankId: number | null;
    actorRole: 'blood_bank' | 'admin' | 'patient' | 'system';
    actorLabel: string;
    action: string;
    details: string;
    nowIso: string;
  }
): void {
  db.prepare(
    `INSERT INTO blood_bank_activity_logs (blood_bank_id, actor_role, actor_label, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    params.bloodBankId,
    params.actorRole,
    params.actorLabel.slice(0, 120),
    params.action.slice(0, 80),
    params.details.slice(0, 400),
    params.nowIso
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

export function registerBloodBankAtomically(
  db: DatabaseSync,
  input: RegisterBloodBankInput
): RegisterBloodBankResult {
  const normalizedEmail = input.email.trim().toLowerCase();
  const normalizedReg = normalizeRegistrationNumber(input.registrationNumber);

  db.exec('BEGIN IMMEDIATE');
  try {
    const dupReg = db
      .prepare('SELECT id FROM blood_banks WHERE UPPER(TRIM(registration_number)) = ?')
      .get(normalizedReg);
    if (dupReg) {
      safeRollback(db);
      return { ok: false, reason: 'duplicate_registration_number' };
    }

    const dupEmail = db
      .prepare('SELECT id FROM blood_banks WHERE LOWER(TRIM(email)) = ?')
      .get(normalizedEmail);
    if (dupEmail) {
      safeRollback(db);
      return { ok: false, reason: 'duplicate_email' };
    }

    const insertRes = db
      .prepare(
        `INSERT INTO blood_banks (
           name, registration_number, authorized_person, email, phone,
           address, city, state, pincode, latitude, longitude, operating_hours,
           password_hash, verification_status, account_status, review_note,
           verified_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'active', '', NULL, ?, ?)`
      )
      .run(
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
        input.nowIso
      );

    const bloodBankId = Number(insertRes.lastInsertRowid);

    // Initialize empty unconfirmed rows for all 8 blood groups (0 units, last_updated = NULL).
    const invStmt = db.prepare(
      `INSERT INTO blood_inventory (
         blood_bank_id, blood_group, available_units, reserved_units,
         expiry_date, inventory_status, last_updated, updated_by
       ) VALUES (?, ?, 0, 0, NULL, 'available', NULL, '')`
    );
    for (const bg of BLOOD_GROUPS) {
      invStmt.run(bloodBankId, bg);
    }

    recordActivity(db, {
      bloodBankId,
      actorRole: 'blood_bank',
      actorLabel: `${input.name.trim()} (${input.authorizedPerson.trim()})`,
      action: 'registered',
      details: `Registered with license ${normalizedReg} in ${input.city.trim()}, ${input.state.trim()}. Pending verification.`,
      nowIso: input.nowIso,
    });

    db.exec('COMMIT');
    return { ok: true, bloodBankId };
  } catch (err) {
    safeRollback(db);
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint failed:\s*blood_banks\.registration_number/i.test(msg)) {
      return { ok: false, reason: 'duplicate_registration_number' };
    }
    if (/UNIQUE constraint failed:\s*blood_banks\.email/i.test(msg)) {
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
    available_units: Number(row.available_units ?? 0),
    reserved_units: Number(row.reserved_units ?? 0),
    effective_available_units: getEffectiveAvailableUnits(row, todayDate),
    display_state: getInventoryDisplayState(row, todayDate),
    is_expired: isInventoryExpired(row.expiry_date, todayDate),
    freshness: getInventoryFreshness(row.last_updated, now),
  };
}

export function getBankInventory(
  db: DatabaseSync,
  bloodBankId: number,
  now: Date = new Date()
): EnrichedInventoryRow[] {
  const todayDate = formatLocalDate(now);
  const rows = db
    .prepare(
      `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
              expiry_date, inventory_status, last_updated, updated_by
       FROM blood_inventory
       WHERE blood_bank_id = ?`
    )
    .all(bloodBankId) as unknown as BloodInventoryRow[];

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

export function updateBloodBankInventoryAtomically(
  db: DatabaseSync,
  input: UpdateInventoryAtomicallyInput
): UpdateInventoryAtomicallyResult {
  const now = new Date(input.nowIso);
  const todayDate = input.todayDate ?? formatLocalDate(now);

  db.exec('BEGIN IMMEDIATE');
  try {
    const bank = db
      .prepare('SELECT id, verification_status, account_status FROM blood_banks WHERE id = ?')
      .get(input.bloodBankId) as
      | { id: number; verification_status: string; account_status: string }
      | undefined;

    if (!bank) {
      safeRollback(db);
      return { ok: false, code: 404, error: 'Blood bank account not found.' };
    }
    if (bank.account_status !== 'active') {
      safeRollback(db);
      return {
        ok: false,
        code: 403,
        error: 'Suspended blood bank accounts cannot modify inventory.',
      };
    }
    if (bank.verification_status !== 'verified') {
      safeRollback(db);
      return {
        ok: false,
        code: 403,
        error:
          'Your blood bank must be verified by an administrator before publishing inventory updates.',
      };
    }

    // Ensure row exists for this blood group
    db.prepare(
      `INSERT OR IGNORE INTO blood_inventory (
         blood_bank_id, blood_group, available_units, reserved_units,
         expiry_date, inventory_status, last_updated, updated_by
       ) VALUES (?, ?, 0, 0, NULL, 'available', NULL, '')`
    ).run(input.bloodBankId, input.bloodGroup);

    const current = db
      .prepare(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?`
      )
      .get(input.bloodBankId, input.bloodGroup) as unknown as BloodInventoryRow;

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
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot issue ${input.bloodGroup} units while status is ${current.inventory_status.replace('_', ' ')}.`,
        };
      }
      if (isInventoryExpired(current.expiry_date, todayDate)) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot issue expired ${input.bloodGroup} stock. Adjust or replace expired inventory first.`,
        };
      }
      if (qty > effectiveNow || prevUnits - qty < 0) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Insufficient ${input.bloodGroup} stock. Only ${effectiveNow} available unit${
            effectiveNow === 1 ? '' : 's'
          } can be issued (reserved units are tracked separately).`,
        };
      }
      nextUnits = prevUnits - qty;
      changeType = 'issue';
    } else if (input.action === 'status') {
      if (!input.inventoryStatus) {
        safeRollback(db);
        return { ok: false, code: 400, error: 'Inventory status is required.' };
      }
      nextStatus = input.inventoryStatus;
      changeType = 'status_change';
    }

    if (nextUnits < 0 || nextUnits > 100000) {
      safeRollback(db);
      return { ok: false, code: 400, error: 'Resulting inventory cannot be negative.' };
    }

    const unitsChanged = nextUnits - prevUnits;
    const auditNote =
      input.note.trim() ||
      (changeType === 'status_change' ? `Status set to ${nextStatus.replace('_', ' ')}` : '');

    db.prepare(
      `UPDATE blood_inventory
       SET available_units = ?, expiry_date = ?, inventory_status = ?, last_updated = ?, updated_by = ?
       WHERE blood_bank_id = ? AND blood_group = ?`
    ).run(
      nextUnits,
      nextExpiry,
      nextStatus,
      input.nowIso,
      input.updatedBy.slice(0, 120),
      input.bloodBankId,
      input.bloodGroup
    );

    db.prepare(
      `INSERT INTO inventory_history (
         blood_bank_id, blood_group, change_type, units_changed,
         previous_units, updated_units, reserved_delta, note, updated_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(
      input.bloodBankId,
      input.bloodGroup,
      changeType,
      unitsChanged,
      prevUnits,
      nextUnits,
      auditNote.slice(0, 240),
      input.updatedBy.slice(0, 120),
      input.nowIso
    );

    db.prepare('UPDATE blood_banks SET updated_at = ? WHERE id = ?').run(
      input.nowIso,
      input.bloodBankId
    );

    const updated = db
      .prepare(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?`
      )
      .get(input.bloodBankId, input.bloodGroup) as unknown as BloodInventoryRow;

    db.exec('COMMIT');
    return { ok: true, row: enrichInventoryRow(updated, todayDate, now) };
  } catch {
    safeRollback(db);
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
export function createBloodBankRequestAtomically(
  db: DatabaseSync,
  input: CreateBloodBankRequestAtomicallyInput
): CreateBloodBankRequestResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const bank = db
      .prepare(
        'SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?'
      )
      .get(input.bloodBankId) as
      | { id: number; name: string; verification_status: string; account_status: string }
      | undefined;

    if (!bank || !isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
      safeRollback(db);
      return {
        ok: false,
        code: 404,
        error: 'Only verified and active blood banks can receive blood requests.',
      };
    }

    if (input.urgentRequestId !== null) {
      const ur = db
        .prepare('SELECT id FROM urgent_requests WHERE id = ?')
        .get(input.urgentRequestId);
      if (!ur) {
        safeRollback(db);
        return { ok: false, code: 404, error: 'Linked urgent request not found.' };
      }
      const existing = db
        .prepare(
          `SELECT id FROM blood_bank_requests
           WHERE urgent_request_id = ? AND blood_bank_id = ? AND request_status IN ('pending', 'approved', 'completed')`
        )
        .get(input.urgentRequestId, input.bloodBankId);
      if (existing) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `A request for this urgent case has already been sent to ${bank.name}.`,
        };
      }
    }

    const res = db
      .prepare(
        `INSERT INTO blood_bank_requests (
           urgent_request_id, patient_id, blood_bank_id, patient_name,
           blood_group, blood_component, units_required, units_reserved, units_issued,
           hospital, contact_person, contact_phone, urgency_level, notes,
           staff_note, request_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, '', 'pending', ?, ?)`
      )
      .run(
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
        input.nowIso
      );

    const requestId = Number(res.lastInsertRowid);
    const unitLabel = input.unitsRequired === 1 ? 'unit' : 'units';

    db.prepare(
      `INSERT INTO blood_bank_notifications (
         blood_bank_id, request_id, title, message, notification_type, is_read, created_at
       ) VALUES (?, ?, ?, ?, 'blood_request', 0, ?)`
    ).run(
      input.bloodBankId,
      requestId,
      `New ${input.bloodGroup} Blood Request (${input.urgencyLevel})`,
      `${input.unitsRequired} ${unitLabel} of ${input.bloodGroup} ${input.bloodComponent} requested for ${input.hospital.trim()}. Inventory is not deducted until you reserve or issue.`,
      input.nowIso
    );

    recordActivity(db, {
      bloodBankId: input.bloodBankId,
      actorRole: 'patient',
      actorLabel: input.patientName.trim(),
      action: 'request_submitted',
      details: `Requested ${input.unitsRequired} ${unitLabel} of ${input.bloodGroup} (${input.bloodComponent}) for ${input.hospital.trim()}.`,
      nowIso: input.nowIso,
    });

    db.exec('COMMIT');
    return { ok: true, requestId, bloodBankName: bank.name };
  } catch {
    safeRollback(db);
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

export function processBloodBankRequestActionAtomically(
  db: DatabaseSync,
  params: {
    bloodBankId: number;
    requestId: number;
    action: BloodBankRequestAction;
    staffNote: string;
    actorLabel: string;
    nowIso: string;
    todayDate?: string;
  }
): ProcessBloodBankRequestResult {
  const now = new Date(params.nowIso);
  const todayDate = params.todayDate ?? formatLocalDate(now);
  const cleanNote = params.staffNote.trim().slice(0, 300);

  db.exec('BEGIN IMMEDIATE');
  try {
    const bank = db
      .prepare('SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?')
      .get(params.bloodBankId) as
      | { id: number; name: string; verification_status: string; account_status: string }
      | undefined;

    if (!bank) {
      safeRollback(db);
      return { ok: false, code: 404, error: 'Blood bank not found.' };
    }
    if (!isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
      safeRollback(db);
      return {
        ok: false,
        code: 403,
        error: 'Only verified and active blood banks can process blood requests.',
      };
    }

    const reqRow = db
      .prepare(
        `SELECT id, blood_bank_id, blood_group, units_required, units_reserved,
                units_issued, hospital, request_status, urgent_request_id
         FROM blood_bank_requests
         WHERE id = ? AND blood_bank_id = ?`
      )
      .get(params.requestId, params.bloodBankId) as
      | {
          id: number;
          blood_bank_id: number;
          blood_group: BloodGroup;
          units_required: number;
          units_reserved: number;
          units_issued: number;
          hospital: string;
          request_status: BloodBankRequestStatus;
          urgent_request_id: number | null;
        }
      | undefined;

    if (!reqRow) {
      safeRollback(db);
      return { ok: false, code: 404, error: 'Blood request not found for this blood bank.' };
    }

    const invRow = db
      .prepare(
        `SELECT id, blood_bank_id, blood_group, available_units, reserved_units,
                expiry_date, inventory_status, last_updated, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ? AND blood_group = ?`
      )
      .get(params.bloodBankId, reqRow.blood_group) as unknown as BloodInventoryRow | undefined;

    if (params.action === 'approve_reserve') {
      if (reqRow.request_status !== 'pending') {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Only pending requests can be approved and reserved.' };
      }
      if (!invRow) {
        safeRollback(db);
        return { ok: false, code: 409, error: `No ${reqRow.blood_group} inventory record found.` };
      }
      if (invRow.inventory_status !== 'available') {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot reserve ${reqRow.blood_group}: stock is marked ${invRow.inventory_status.replace('_', ' ')}.`,
        };
      }
      if (isInventoryExpired(invRow.expiry_date, todayDate)) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot reserve ${reqRow.blood_group}: recorded stock is expired.`,
        };
      }
      const effective = getEffectiveAvailableUnits(invRow, todayDate);
      if (effective < reqRow.units_required) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Insufficient ${reqRow.blood_group} stock to reserve ${reqRow.units_required} unit(s). Currently ${effective} available.`,
        };
      }

      const prevAvail = Number(invRow.available_units);
      const nextAvail = prevAvail - reqRow.units_required;
      const nextReserved = Number(invRow.reserved_units) + reqRow.units_required;

      db.prepare(
        `UPDATE blood_inventory
         SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
         WHERE blood_bank_id = ? AND blood_group = ?`
      ).run(
        nextAvail,
        nextReserved,
        params.nowIso,
        params.actorLabel.slice(0, 120),
        params.bloodBankId,
        reqRow.blood_group
      );

      db.prepare(
        `INSERT INTO inventory_history (
           blood_bank_id, blood_group, change_type, units_changed,
           previous_units, updated_units, reserved_delta, note, updated_by, created_at
         ) VALUES (?, ?, 'reserve', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.bloodBankId,
        reqRow.blood_group,
        -reqRow.units_required,
        prevAvail,
        nextAvail,
        reqRow.units_required,
        cleanNote || `Reserved for request #${reqRow.id} (${reqRow.hospital})`,
        params.actorLabel.slice(0, 120),
        params.nowIso
      );

      db.prepare(
        `UPDATE blood_bank_requests
         SET request_status = 'approved', units_reserved = ?, staff_note = ?, updated_at = ?
         WHERE id = ? AND blood_bank_id = ?`
      ).run(reqRow.units_required, cleanNote, params.nowIso, reqRow.id, params.bloodBankId);

      recordActivity(db, {
        bloodBankId: params.bloodBankId,
        actorRole: 'blood_bank',
        actorLabel: params.actorLabel,
        action: 'request_approved',
        details: `Approved request #${reqRow.id} and reserved ${reqRow.units_required} unit(s) of ${reqRow.blood_group}.`,
        nowIso: params.nowIso,
      });

      db.exec('COMMIT');
      return {
        ok: true,
        requestStatus: 'approved',
        unitsReserved: reqRow.units_required,
        unitsIssued: 0,
      };
    }

    if (params.action === 'reject') {
      if (reqRow.request_status !== 'pending') {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Only pending requests can be rejected.' };
      }
      db.prepare(
        `UPDATE blood_bank_requests
         SET request_status = 'rejected', staff_note = ?, updated_at = ?
         WHERE id = ? AND blood_bank_id = ?`
      ).run(cleanNote, params.nowIso, reqRow.id, params.bloodBankId);

      recordActivity(db, {
        bloodBankId: params.bloodBankId,
        actorRole: 'blood_bank',
        actorLabel: params.actorLabel,
        action: 'request_rejected',
        details: `Rejected request #${reqRow.id} for ${reqRow.units_required} unit(s) of ${reqRow.blood_group}.`,
        nowIso: params.nowIso,
      });

      db.exec('COMMIT');
      return { ok: true, requestStatus: 'rejected', unitsReserved: 0, unitsIssued: 0 };
    }

    if (params.action === 'issue_complete') {
      if (reqRow.request_status !== 'approved') {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Only approved requests can be issued and completed.' };
      }
      if (!invRow) {
        safeRollback(db);
        return { ok: false, code: 409, error: `No ${reqRow.blood_group} inventory record found.` };
      }
      if (invRow.inventory_status !== 'available') {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot issue ${reqRow.blood_group}: stock is marked ${invRow.inventory_status.replace('_', ' ')}.`,
        };
      }
      if (isInventoryExpired(invRow.expiry_date, todayDate)) {
        safeRollback(db);
        return {
          ok: false,
          code: 409,
          error: `Cannot issue ${reqRow.blood_group}: stock expiry date has passed.`,
        };
      }

      const prevAvail = Number(invRow.available_units);
      const prevReserved = Number(invRow.reserved_units);
      const qtyToIssue = reqRow.units_required;
      const fromReserved = Math.min(Number(reqRow.units_reserved), qtyToIssue);
      const fromAvailable = qtyToIssue - fromReserved;

      if (prevReserved < fromReserved) {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Reserved unit balance is inconsistent.' };
      }
      if (fromAvailable > 0 && prevAvail < fromAvailable) {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Insufficient available units to issue.' };
      }

      const nextAvail = prevAvail - fromAvailable;
      const nextReserved = prevReserved - fromReserved;

      db.prepare(
        `UPDATE blood_inventory
         SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
         WHERE blood_bank_id = ? AND blood_group = ?`
      ).run(
        nextAvail,
        nextReserved,
        params.nowIso,
        params.actorLabel.slice(0, 120),
        params.bloodBankId,
        reqRow.blood_group
      );

      db.prepare(
        `INSERT INTO inventory_history (
           blood_bank_id, blood_group, change_type, units_changed,
           previous_units, updated_units, reserved_delta, note, updated_by, created_at
         ) VALUES (?, ?, 'issue', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.bloodBankId,
        reqRow.blood_group,
        -fromAvailable,
        prevAvail,
        nextAvail,
        -fromReserved,
        cleanNote ||
          `Issued ${qtyToIssue} unit(s) for request #${reqRow.id} (${reqRow.hospital})`,
        params.actorLabel.slice(0, 120),
        params.nowIso
      );

      db.prepare(
        `UPDATE blood_bank_requests
         SET request_status = 'completed', units_reserved = 0, units_issued = ?, staff_note = ?, updated_at = ?
         WHERE id = ? AND blood_bank_id = ?`
      ).run(
        qtyToIssue,
        cleanNote || '',
        params.nowIso,
        reqRow.id,
        params.bloodBankId
      );

      recordActivity(db, {
        bloodBankId: params.bloodBankId,
        actorRole: 'blood_bank',
        actorLabel: params.actorLabel,
        action: 'request_completed',
        details: `Issued ${qtyToIssue} unit(s) of ${reqRow.blood_group} for request #${reqRow.id} (${reqRow.hospital}).`,
        nowIso: params.nowIso,
      });

      db.exec('COMMIT');
      return {
        ok: true,
        requestStatus: 'completed',
        unitsReserved: 0,
        unitsIssued: qtyToIssue,
      };
    }

    if (params.action === 'cancel_reservation') {
      if (reqRow.request_status !== 'approved') {
        safeRollback(db);
        return { ok: false, code: 409, error: 'Only approved requests have a reservation to release.' };
      }
      const releaseQty = Number(reqRow.units_reserved);
      if (releaseQty > 0 && invRow) {
        const prevAvail = Number(invRow.available_units);
        const prevReserved = Number(invRow.reserved_units);
        const nextAvail = prevAvail + releaseQty;
        const nextReserved = Math.max(0, prevReserved - releaseQty);

        db.prepare(
          `UPDATE blood_inventory
           SET available_units = ?, reserved_units = ?, last_updated = ?, updated_by = ?
           WHERE blood_bank_id = ? AND blood_group = ?`
        ).run(
          nextAvail,
          nextReserved,
          params.nowIso,
          params.actorLabel.slice(0, 120),
          params.bloodBankId,
          reqRow.blood_group
        );

        db.prepare(
          `INSERT INTO inventory_history (
             blood_bank_id, blood_group, change_type, units_changed,
             previous_units, updated_units, reserved_delta, note, updated_by, created_at
           ) VALUES (?, ?, 'release', ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          params.bloodBankId,
          reqRow.blood_group,
          releaseQty,
          prevAvail,
          nextAvail,
          -releaseQty,
          cleanNote || `Released reservation for cancelled request #${reqRow.id}`,
          params.actorLabel.slice(0, 120),
          params.nowIso
        );
      }

      db.prepare(
        `UPDATE blood_bank_requests
         SET request_status = 'cancelled', units_reserved = 0, staff_note = ?, updated_at = ?
         WHERE id = ? AND blood_bank_id = ?`
      ).run(cleanNote, params.nowIso, reqRow.id, params.bloodBankId);

      recordActivity(db, {
        bloodBankId: params.bloodBankId,
        actorRole: 'blood_bank',
        actorLabel: params.actorLabel,
        action: 'reservation_released',
        details: `Cancelled request #${reqRow.id} and released ${releaseQty} reserved unit(s) of ${reqRow.blood_group}.`,
        nowIso: params.nowIso,
      });

      db.exec('COMMIT');
      return { ok: true, requestStatus: 'cancelled', unitsReserved: 0, unitsIssued: 0 };
    }

    safeRollback(db);
    return { ok: false, code: 400, error: 'Unsupported request action.' };
  } catch {
    safeRollback(db);
    return { ok: false, code: 500, error: 'Unable to process blood request.' };
  }
}

export function reviewBloodBankAtomically(
  db: DatabaseSync,
  params: {
    bloodBankId: number;
    decision: 'approve' | 'reject' | 'suspend' | 'reactivate';
    reviewNote: string;
    adminLabel: string;
    nowIso: string;
  }
):
  | { ok: true; verificationStatus: VerificationStatus; accountStatus: AccountStatus; name: string }
  | { ok: false; code: 400 | 404 | 500; error: string } {
  const cleanNote = params.reviewNote.trim().slice(0, 300);

  db.exec('BEGIN IMMEDIATE');
  try {
    const bank = db
      .prepare('SELECT id, name, verification_status, account_status FROM blood_banks WHERE id = ?')
      .get(params.bloodBankId) as
      | {
          id: number;
          name: string;
          verification_status: VerificationStatus;
          account_status: AccountStatus;
        }
      | undefined;

    if (!bank) {
      safeRollback(db);
      return { ok: false, code: 404, error: 'Blood bank record not found.' };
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
      safeRollback(db);
      return { ok: false, code: 400, error: 'Invalid admin decision.' };
    }

    db.prepare(
      `UPDATE blood_banks
       SET verification_status = ?,
           account_status = ?,
           review_note = ?,
           verified_at = COALESCE(?, verified_at),
           updated_at = ?
       WHERE id = ?`
    ).run(nextVerification, nextAccount, cleanNote, verifiedAt, params.nowIso, params.bloodBankId);

    db.prepare(
      `INSERT INTO blood_bank_notifications (
         blood_bank_id, request_id, title, message, notification_type, is_read, created_at
       ) VALUES (?, NULL, ?, ?, 'verification', 0, ?)`
    ).run(params.bloodBankId, notifTitle, notifMessage, params.nowIso);

    recordActivity(db, {
      bloodBankId: params.bloodBankId,
      actorRole: 'admin',
      actorLabel: params.adminLabel,
      action: `admin_${actionLabel}`,
      details: cleanNote ? `${bank.name}: ${cleanNote}` : `${bank.name} marked as ${actionLabel}.`,
      nowIso: params.nowIso,
    });

    db.exec('COMMIT');
    return {
      ok: true,
      verificationStatus: nextVerification,
      accountStatus: nextAccount,
      name: bank.name,
    };
  } catch {
    safeRollback(db);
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

export function searchVerifiedBloodBanks(
  db: DatabaseSync,
  filter: SearchBloodBanksFilter
): PublicBloodBankSummary[] {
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
  const banks = db
    .prepare(
      `SELECT id, name, phone, address, city, state, pincode, latitude, longitude,
              operating_hours, verification_status, verified_at
       FROM blood_banks
       WHERE ${conditions.join(' AND ')}
       ORDER BY id DESC`
    )
    .all(...params) as unknown as Array<{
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
  }>;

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

    const enriched = getBankInventory(db, bank.id, now);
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
      id: bank.id,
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

export function getPublicBloodBankById(
  db: DatabaseSync,
  bloodBankId: number,
  now: Date = new Date()
): (PublicBloodBankSummary & { registration_number: string }) | null {
  const bank = db
    .prepare(
      `SELECT id, name, registration_number, phone, address, city, state, pincode,
              latitude, longitude, operating_hours, verification_status, account_status, verified_at
       FROM blood_banks
       WHERE id = ?`
    )
    .get(bloodBankId) as
    | {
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
      }
    | undefined;

  if (!bank || !isPubliclyVisibleBloodBank(bank.verification_status, bank.account_status)) {
    return null;
  }

  const enriched = getBankInventory(db, bank.id, now);
  const totalAvailable = enriched.reduce((sum, r) => sum + r.effective_available_units, 0);
  const lastUpdate = getLatestInventoryUpdate(enriched);

  return {
    id: bank.id,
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
export function findMatchingBloodBanksForUrgentRequest(
  db: DatabaseSync,
  params: { urgentRequestId: number; bloodGroup: BloodGroup; city: string; now?: Date }
) {
  const now = params.now ?? new Date();
  const cityLower = params.city.trim().toLowerCase();
  const allMatching = searchVerifiedBloodBanks(db, {
    bloodGroup: params.bloodGroup,
    availableOnly: true,
    now,
  });

  const sentRows = db
    .prepare(
      `SELECT id, blood_bank_id, request_status, units_required, units_reserved, units_issued, updated_at
       FROM blood_bank_requests
       WHERE urgent_request_id = ?
       ORDER BY id DESC`
    )
    .all(params.urgentRequestId) as unknown as Array<{
    id: number;
    blood_bank_id: number;
    request_status: BloodBankRequestStatus;
    units_required: number;
    units_reserved: number;
    units_issued: number;
    updated_at: string;
  }>;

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
    if (!sentByBank.has(row.blood_bank_id)) {
      sentByBank.set(row.blood_bank_id, row);
    }
  }

  // Also include any verified bank that already received a request for this urgent case
  // even if its stock dropped to 0 right after reservation.
  const seenIds = new Set(allMatching.map((b) => b.id));
  const combined = [...allMatching];
  for (const row of sentRows) {
    if (!seenIds.has(row.blood_bank_id)) {
      const detail = getPublicBloodBankById(db, row.blood_bank_id, now);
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

export function upsertBloodBankFcmToken(
  db: DatabaseSync,
  bloodBankId: number,
  fcmToken: string,
  deviceLabel: string,
  nowIso: string
): void {
  db.prepare(
    `INSERT INTO blood_bank_fcm_tokens (blood_bank_id, fcm_token, device_label, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(fcm_token) DO UPDATE SET
       blood_bank_id = excluded.blood_bank_id,
       device_label = excluded.device_label,
       is_active = 1,
       updated_at = excluded.updated_at`
  ).run(bloodBankId, fcmToken, deviceLabel, nowIso, nowIso);

  db.prepare(
    `DELETE FROM blood_bank_fcm_tokens
     WHERE blood_bank_id = ?
       AND id NOT IN (
         SELECT id FROM blood_bank_fcm_tokens
         WHERE blood_bank_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 20
       )`
  ).run(bloodBankId, bloodBankId);
}
