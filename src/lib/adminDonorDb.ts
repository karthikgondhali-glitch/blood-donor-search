import { isValidBloodGroup, type AvailabilityStatus, type BloodGroup } from './bloodRules.ts';
import { recordActivity } from './bloodBankDb.ts';
import { getUniqueViolationTarget, type DbExecutor } from './db.ts';
import {
  sanitizeSingleLine,
  type AdminDonorFilterInput,
  type AdminDonorRecord,
  type AdminDonorSummary,
  type DonorAccountStatus,
  type NormalizedAdminDonorInput,
} from './adminDonorRules.ts';

/**
 * Safe, additive column migrations on the existing users and donors tables.
 * Preserves all existing rows and avoids creating duplicate donor tables.
 */
export async function initDonorAccountMigrations(db: DbExecutor): Promise<void> {
  const userCols = await db.getTableColumns('users');
  if (!userCols.has('account_status')) {
    await db.exec("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active';");
  }
  if (!userCols.has('deactivated_at')) {
    await db.exec('ALTER TABLE users ADD COLUMN deactivated_at TEXT;');
  }
  if (!userCols.has('deactivation_reason')) {
    await db.exec("ALTER TABLE users ADD COLUMN deactivation_reason TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.has('created_at')) {
    await db.exec('ALTER TABLE users ADD COLUMN created_at TEXT;');
  }
  if (!userCols.has('updated_at')) {
    await db.exec('ALTER TABLE users ADD COLUMN updated_at TEXT;');
  }

  const donorCols = await db.getTableColumns('donors');
  if (!donorCols.has('age')) {
    await db.exec('ALTER TABLE donors ADD COLUMN age INTEGER;');
  }
  if (!donorCols.has('gender')) {
    await db.exec("ALTER TABLE donors ADD COLUMN gender TEXT NOT NULL DEFAULT '';");
  }
  if (!donorCols.has('address')) {
    await db.exec("ALTER TABLE donors ADD COLUMN address TEXT NOT NULL DEFAULT '';");
  }
  if (!donorCols.has('state')) {
    await db.exec("ALTER TABLE donors ADD COLUMN state TEXT NOT NULL DEFAULT '';");
  }
  if (!donorCols.has('pincode')) {
    await db.exec("ALTER TABLE donors ADD COLUMN pincode TEXT NOT NULL DEFAULT '';");
  }
  if (!donorCols.has('last_donation_date')) {
    await db.exec('ALTER TABLE donors ADD COLUMN last_donation_date TEXT;');
  }
  if (!donorCols.has('created_by_admin')) {
    await db.exec('ALTER TABLE donors ADD COLUMN created_by_admin INTEGER NOT NULL DEFAULT 0;');
  }
  if (!donorCols.has('updated_at')) {
    await db.exec('ALTER TABLE donors ADD COLUMN updated_at TEXT;');
  }

  await db.exec('CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, account_status);');
}

export async function isUserAccountActive(db: DbExecutor, userId: number): Promise<boolean> {
  const row = await db.get<{ account_status: string }>(
    'SELECT account_status FROM users WHERE id = ?',
    [userId]
  );
  return Boolean(row && row.account_status === 'active');
}

interface RawAdminDonorRow {
  id: number;
  user_id: number;
  name: string;
  email: string;
  phone: string;
  blood_group: string;
  age: number | null;
  gender: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  availability: string;
  last_donation_date: string | null;
  can_donate_platelets: number;
  account_status: string;
  deactivated_at: string | null;
  deactivation_reason: string;
  created_by_admin: number;
  created_at: string | null;
  updated_at: string | null;
  active_device_count: number;
  response_count: number;
}

// Explicitly excludes u.password (hash) and raw fcm_tokens.fcm_token values.
const ADMIN_DONOR_SELECT = `
  SELECT
    d.id,
    u.id AS user_id,
    u.name,
    u.email,
    d.phone,
    d.blood_group,
    d.age,
    COALESCE(d.gender, '') AS gender,
    COALESCE(d.address, '') AS address,
    d.city,
    COALESCE(d.state, '') AS state,
    COALESCE(d.pincode, '') AS pincode,
    d.availability,
    d.last_donation_date,
    COALESCE(d.can_donate_platelets, 0) AS can_donate_platelets,
    COALESCE(u.account_status, 'active') AS account_status,
    u.deactivated_at,
    COALESCE(u.deactivation_reason, '') AS deactivation_reason,
    COALESCE(d.created_by_admin, 0) AS created_by_admin,
    u.created_at,
    COALESCE(d.updated_at, u.updated_at) AS updated_at,
    (SELECT COUNT(*) FROM fcm_tokens t WHERE t.user_id = u.id AND t.is_active = 1) AS active_device_count,
    (SELECT COUNT(*) FROM urgent_request_responses r WHERE r.donor_id = d.id) AS response_count
  FROM donors d
  JOIN users u ON u.id = d.user_id
`;

function mapRawDonor(row: RawAdminDonorRow): AdminDonorRecord {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    name: row.name,
    email: row.email,
    phone: row.phone,
    blood_group: row.blood_group as BloodGroup,
    age: row.age === null || row.age === undefined ? null : Number(row.age),
    gender: row.gender || '',
    address: row.address || '',
    city: row.city,
    state: row.state || '',
    pincode: row.pincode || '',
    availability: (row.availability === 'Unavailable'
      ? 'Unavailable'
      : 'Available') as AvailabilityStatus,
    last_donation_date: row.last_donation_date ?? null,
    can_donate_platelets: Boolean(row.can_donate_platelets),
    account_status: (row.account_status === 'deactivated'
      ? 'deactivated'
      : 'active') as DonorAccountStatus,
    deactivated_at: row.deactivated_at ?? null,
    deactivation_reason: row.deactivation_reason || '',
    created_by_admin: Boolean(row.created_by_admin),
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
    active_device_count: Number(row.active_device_count ?? 0),
    response_count: Number(row.response_count ?? 0),
  };
}

export async function getAdminDonorById(
  db: DbExecutor,
  donorId: number
): Promise<AdminDonorRecord | null> {
  const row = await db.get<RawAdminDonorRow>(
    `${ADMIN_DONOR_SELECT} WHERE d.id = ? AND u.role = 'donor'`,
    [donorId]
  );
  return row ? mapRawDonor(row) : null;
}

export async function getAdminDonorSummary(db: DbExecutor): Promise<AdminDonorSummary> {
  const row = await db.get<AdminDonorSummary>(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN u.account_status = 'active' THEN 1 ELSE 0 END), 0) AS active,
       COALESCE(SUM(CASE WHEN u.account_status = 'active' AND d.availability = 'Available' THEN 1 ELSE 0 END), 0) AS available,
       COALESCE(SUM(CASE WHEN u.account_status = 'deactivated' THEN 1 ELSE 0 END), 0) AS deactivated
     FROM donors d
     JOIN users u ON u.id = d.user_id
     WHERE u.role = 'donor'`
  );

  return {
    total: Number(row?.total ?? 0),
    active: Number(row?.active ?? 0),
    available: Number(row?.available ?? 0),
    deactivated: Number(row?.deactivated ?? 0),
  };
}

export async function listAdminDonors(
  db: DbExecutor,
  filters: AdminDonorFilterInput = {}
): Promise<AdminDonorRecord[]> {
  let sql = `${ADMIN_DONOR_SELECT} WHERE u.role = 'donor'`;
  const params: Array<string | number> = [];

  const search = sanitizeSingleLine(filters.search, 120);
  if (search) {
    sql += ' AND (LOWER(u.name) LIKE LOWER(?) OR LOWER(u.email) LIKE LOWER(?) OR d.phone LIKE ?)';
    const pattern = `%${search}%`;
    params.push(pattern, pattern, pattern);
  }

  const bloodGroup = sanitizeSingleLine(filters.blood_group, 8).toUpperCase();
  if (bloodGroup && isValidBloodGroup(bloodGroup)) {
    sql += ' AND d.blood_group = ?';
    params.push(bloodGroup);
  }

  const city = sanitizeSingleLine(filters.city, 100);
  if (city) {
    sql += ' AND LOWER(d.city) LIKE LOWER(?)';
    params.push(`%${city}%`);
  }

  const availability = sanitizeSingleLine(filters.availability, 24);
  if (availability === 'Available' || availability === 'Unavailable') {
    sql += ' AND d.availability = ?';
    params.push(availability);
  }

  const accountStatus = sanitizeSingleLine(filters.account_status, 24).toLowerCase();
  if (accountStatus === 'active' || accountStatus === 'deactivated') {
    sql += ' AND u.account_status = ?';
    params.push(accountStatus);
  }

  sql +=
    " ORDER BY CASE WHEN u.account_status = 'active' THEN 0 ELSE 1 END, d.id DESC LIMIT 500";

  const rows = await db.all<RawAdminDonorRow>(sql, params);
  return rows.map(mapRawDonor);
}

export type CreateDonorByAdminResult =
  | { ok: true; donor: AdminDonorRecord }
  | { ok: false; code: 409 | 500; error: string };

/**
 * Atomically creates a user (role='donor') and donor profile inside a
 * transaction and records an admin activity log entry.
 */
export async function createDonorByAdminAtomically(
  db: DbExecutor,
  params: {
    data: NormalizedAdminDonorInput;
    passwordHash: string;
    actorLabel: string;
    nowIso: string;
  }
): Promise<CreateDonorByAdminResult> {
  const { data, passwordHash, actorLabel, nowIso } = params;
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.get<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ?',
        [data.email]
      );
      if (existing) {
        return {
          ok: false as const,
          code: 409 as const,
          error: 'An account with this email address already exists.',
        };
      }

      const userId = await tx.insert(
        `INSERT INTO users (name, email, password, role, account_status, created_at, updated_at)
         VALUES (?, ?, ?, 'donor', 'active', ?, ?)`,
        [data.name, data.email, passwordHash, nowIso, nowIso]
      );

      const donorId = await tx.insert(
        `INSERT INTO donors (
           user_id, blood_group, city, phone, availability, can_donate_platelets,
           age, gender, address, state, pincode, last_donation_date, created_by_admin, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          userId,
          data.blood_group,
          data.city,
          data.phone,
          data.availability,
          data.can_donate_platelets ? 1 : 0,
          data.age,
          data.gender,
          data.address,
          data.state,
          data.pincode,
          data.last_donation_date,
          nowIso,
        ]
      );

      await recordActivity(tx, {
        bloodBankId: null,
        actorRole: 'admin',
        actorLabel,
        action: 'admin_donor_created',
        details: `Added donor #${donorId}: ${data.name} (${data.email}), ${data.blood_group}, ${data.city}.`,
        nowIso,
      });

      const donor = await getAdminDonorById(tx, donorId);
      if (!donor) {
        throw new Error('Failed to reload created donor record.');
      }

      return { ok: true as const, donor };
    });
  } catch (err) {
    if (getUniqueViolationTarget(err) === 'users.email') {
      return { ok: false, code: 409, error: 'An account with this email address already exists.' };
    }
    return { ok: false, code: 500, error: 'Unable to create donor account. Please try again.' };
  }
}

export type UpdateDonorByAdminResult =
  | { ok: true; donor: AdminDonorRecord }
  | { ok: false; code: 404 | 409 | 500; error: string };

export async function updateDonorByAdminAtomically(
  db: DbExecutor,
  params: {
    donorId: number;
    data: NormalizedAdminDonorInput;
    passwordHash: string | null;
    actorLabel: string;
    nowIso: string;
  }
): Promise<UpdateDonorByAdminResult> {
  const { donorId, data, passwordHash, actorLabel, nowIso } = params;
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.get<{
        id: number;
        user_id: number;
        name: string;
        email: string;
        account_status: string;
      }>(
        `SELECT d.id, u.id AS user_id, u.name, u.email, u.account_status
         FROM donors d
         JOIN users u ON u.id = d.user_id
         WHERE d.id = ? AND u.role = 'donor'`,
        [donorId]
      );

      if (!existing) {
        return { ok: false as const, code: 404 as const, error: 'Donor account not found.' };
      }

      const existingUserId = Number(existing.user_id);
      const dup = await tx.get<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?',
        [data.email, existingUserId]
      );
      if (dup) {
        return {
          ok: false as const,
          code: 409 as const,
          error: 'Another account already uses this email address.',
        };
      }

      if (passwordHash) {
        await tx.run('UPDATE users SET name = ?, email = ?, password = ?, updated_at = ? WHERE id = ?', [
          data.name,
          data.email,
          passwordHash,
          nowIso,
          existingUserId,
        ]);
      } else {
        await tx.run('UPDATE users SET name = ?, email = ?, updated_at = ? WHERE id = ?', [
          data.name,
          data.email,
          nowIso,
          existingUserId,
        ]);
      }

      // Keep deactivated donors marked Unavailable until explicitly reactivated.
      const nextAvailability: AvailabilityStatus =
        existing.account_status === 'deactivated' ? 'Unavailable' : data.availability;

      await tx.run(
        `UPDATE donors
         SET blood_group = ?, city = ?, phone = ?, availability = ?, can_donate_platelets = ?,
             age = ?, gender = ?, address = ?, state = ?, pincode = ?, last_donation_date = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          data.blood_group,
          data.city,
          data.phone,
          nextAvailability,
          data.can_donate_platelets ? 1 : 0,
          data.age,
          data.gender,
          data.address,
          data.state,
          data.pincode,
          data.last_donation_date,
          nowIso,
          donorId,
        ]
      );

      const passwordNote = passwordHash ? ' Password updated.' : '';
      await recordActivity(tx, {
        bloodBankId: null,
        actorRole: 'admin',
        actorLabel,
        action: 'admin_donor_updated',
        details: `Updated donor #${donorId}: ${data.name} (${data.email}), ${data.blood_group}, ${data.city}.${passwordNote}`,
        nowIso,
      });

      const donor = await getAdminDonorById(tx, donorId);
      if (!donor) {
        throw new Error('Failed to reload updated donor record.');
      }

      return { ok: true as const, donor };
    });
  } catch (err) {
    if (getUniqueViolationTarget(err) === 'users.email') {
      return { ok: false, code: 409, error: 'Another account already uses this email address.' };
    }
    return { ok: false, code: 500, error: 'Unable to update donor account. Please try again.' };
  }
}

export type SetDonorStatusResult =
  | { ok: true; donor: AdminDonorRecord; revokedTokenCount: number }
  | { ok: false; code: 404 | 409 | 500; error: string };

/**
 * Soft-deletes (deactivates) or reactivates a donor account inside a transaction.
 * Deactivation revokes/removes all associated FCM notification tokens, sets
 * availability to Unavailable, and preserves donor, urgent request, and
 * response history rows.
 */
export async function setDonorAccountStatusAtomically(
  db: DbExecutor,
  params: {
    donorId: number;
    targetStatus: DonorAccountStatus;
    reason?: string;
    actorLabel: string;
    nowIso: string;
  }
): Promise<SetDonorStatusResult> {
  const { donorId, targetStatus, actorLabel, nowIso } = params;
  const reason = sanitizeSingleLine(params.reason ?? '', 250);

  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.get<{
        id: number;
        user_id: number;
        name: string;
        email: string;
        account_status: string;
      }>(
        `SELECT d.id, u.id AS user_id, u.name, u.email, u.account_status
         FROM donors d
         JOIN users u ON u.id = d.user_id
         WHERE d.id = ? AND u.role = 'donor'`,
        [donorId]
      );

      if (!existing) {
        return { ok: false as const, code: 404 as const, error: 'Donor account not found.' };
      }

      if (existing.account_status === targetStatus) {
        return {
          ok: false as const,
          code: 409 as const,
          error:
            targetStatus === 'deactivated'
              ? 'This donor account is already deactivated.'
              : 'This donor account is already active.',
        };
      }

      const existingUserId = Number(existing.user_id);
      let revokedTokenCount = 0;

      if (targetStatus === 'deactivated') {
        await tx.run(
          `UPDATE users
           SET account_status = 'deactivated', deactivated_at = ?, deactivation_reason = ?, updated_at = ?
           WHERE id = ?`,
          [nowIso, reason, nowIso, existingUserId]
        );

        await tx.run(
          "UPDATE donors SET availability = 'Unavailable', updated_at = ? WHERE id = ?",
          [nowIso, donorId]
        );

        const delRes = await tx.run('DELETE FROM fcm_tokens WHERE user_id = ?', [existingUserId]);
        revokedTokenCount = delRes.changes;

        const reasonSuffix = reason ? ` Reason: ${reason}` : '';
        await recordActivity(tx, {
          bloodBankId: null,
          actorRole: 'admin',
          actorLabel,
          action: 'admin_donor_deactivated',
          details: `Deactivated donor #${donorId}: ${existing.name} (${existing.email}). Revoked ${revokedTokenCount} push token(s).${reasonSuffix}`,
          nowIso,
        });
      } else {
        await tx.run(
          `UPDATE users
           SET account_status = 'active', deactivated_at = NULL, deactivation_reason = '', updated_at = ?
           WHERE id = ?`,
          [nowIso, existingUserId]
        );

        await tx.run('UPDATE donors SET updated_at = ? WHERE id = ?', [nowIso, donorId]);

        const reasonSuffix = reason ? ` Note: ${reason}` : '';
        await recordActivity(tx, {
          bloodBankId: null,
          actorRole: 'admin',
          actorLabel,
          action: 'admin_donor_reactivated',
          details: `Reactivated donor #${donorId}: ${existing.name} (${existing.email}).${reasonSuffix}`,
          nowIso,
        });
      }

      const donor = await getAdminDonorById(tx, donorId);
      if (!donor) {
        throw new Error('Failed to reload donor record.');
      }

      return { ok: true as const, donor, revokedTokenCount };
    });
  } catch {
    return { ok: false, code: 500, error: 'Unable to update donor account status. Please try again.' };
  }
}
