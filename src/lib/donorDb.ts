import type { DatabaseSync } from 'node:sqlite';
import type { AvailabilityStatus } from './bloodRules.ts';

export interface RegisterDonorAtomicallyInput {
  name: string;
  email: string;
  passwordHash: string;
  bloodGroup: string;
  city: string;
  phone: string;
  availability: AvailabilityStatus;
  canDonatePlatelets: boolean;
  fcmToken: string;
  deviceLabel: string;
  nowIso: string;
}

export type RegisterDonorAtomicallyResult =
  | { ok: true; userId: number; donorId: number }
  | { ok: false; reason: 'duplicate_email' | 'token_failed' | 'db_error' };

/**
 * Inserts or updates an FCM token for a donor inside an active SQLite
 * transaction without creating duplicate token rows, capping at 20 active
 * devices per user.
 */
export function upsertDonorFcmToken(
  db: DatabaseSync,
  userId: number,
  fcmToken: string,
  deviceLabel: string,
  nowIso: string
): void {
  db.prepare(
    `INSERT INTO fcm_tokens (user_id, fcm_token, device_label, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(fcm_token) DO UPDATE SET
       user_id = excluded.user_id,
       device_label = excluded.device_label,
       is_active = 1,
       updated_at = excluded.updated_at`
  ).run(userId, fcmToken, deviceLabel, nowIso, nowIso);

  db.prepare(
    `DELETE FROM fcm_tokens
     WHERE user_id = ?
       AND id NOT IN (
         SELECT id FROM fcm_tokens
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 20
       )`
  ).run(userId, userId);
}

function safeRollback(db: DatabaseSync): void {
  try {
    db.exec('ROLLBACK');
  } catch {
    // Transaction was already rolled back by SQLite.
  }
}

/**
 * Atomically creates the user, donor profile, and initial FCM token inside one
 * SQLite transaction. Validates duplicate email and rolls back everything if
 * inserting or updating the FCM token fails so partial accounts cannot exist.
 */
export function registerDonorAtomically(
  db: DatabaseSync,
  input: RegisterDonorAtomicallyInput
): RegisterDonorAtomicallyResult {
  let stage: 'account' | 'token' = 'account';
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
      .get(input.email);
    if (existing) {
      safeRollback(db);
      return { ok: false, reason: 'duplicate_email' };
    }

    const userResult = db
      .prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)')
      .run(input.name, input.email, input.passwordHash, 'donor');
    const userId = Number(userResult.lastInsertRowid);

    const donorResult = db
      .prepare(
        'INSERT INTO donors (user_id, blood_group, city, phone, availability, can_donate_platelets) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        userId,
        input.bloodGroup,
        input.city,
        input.phone,
        input.availability,
        input.canDonatePlatelets ? 1 : 0
      );
    const donorId = Number(donorResult.lastInsertRowid);

    stage = 'token';
    upsertDonorFcmToken(db, userId, input.fcmToken, input.deviceLabel, input.nowIso);

    db.exec('COMMIT');
    return { ok: true, userId, donorId };
  } catch (err) {
    safeRollback(db);
    const message = err instanceof Error ? err.message : '';
    if (stage === 'account' && /UNIQUE constraint failed:\s*users\.email/i.test(message)) {
      return { ok: false, reason: 'duplicate_email' };
    }
    return { ok: false, reason: stage === 'token' ? 'token_failed' : 'db_error' };
  }
}
