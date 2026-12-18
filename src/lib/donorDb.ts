import type { AvailabilityStatus } from './bloodRules.ts';
import { getUniqueViolationTarget, type DbExecutor } from './db.ts';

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
 * Inserts or updates an FCM token for a donor inside an active database
 * transaction without creating duplicate token rows, capping at 20 active
 * devices per user.
 */
export async function upsertDonorFcmToken(
  db: DbExecutor,
  userId: number,
  fcmToken: string,
  deviceLabel: string,
  nowIso: string
): Promise<void> {
  await db.run(
    `INSERT INTO fcm_tokens (user_id, fcm_token, device_label, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(fcm_token) DO UPDATE SET
       user_id = excluded.user_id,
       device_label = excluded.device_label,
       is_active = 1,
       updated_at = excluded.updated_at`,
    [userId, fcmToken, deviceLabel, nowIso, nowIso]
  );

  await db.run(
    `DELETE FROM fcm_tokens
     WHERE user_id = ?
       AND id NOT IN (
         SELECT id FROM fcm_tokens
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 20
       )`,
    [userId, userId]
  );
}

/**
 * Atomically creates the user, donor profile, and initial FCM token inside one
 * transaction. Validates duplicate email and rolls back everything if
 * inserting or updating the FCM token fails so partial accounts cannot exist.
 */
export async function registerDonorAtomically(
  db: DbExecutor,
  input: RegisterDonorAtomicallyInput
): Promise<RegisterDonorAtomicallyResult> {
  const state: { stage: 'account' | 'token' } = { stage: 'account' };
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.get<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ?',
        [input.email]
      );
      if (existing) {
        return { ok: false as const, reason: 'duplicate_email' as const };
      }

      const userId = await tx.insert(
        'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
        [input.name, input.email, input.passwordHash, 'donor']
      );

      const donorId = await tx.insert(
        'INSERT INTO donors (user_id, blood_group, city, phone, availability, can_donate_platelets) VALUES (?, ?, ?, ?, ?, ?)',
        [
          userId,
          input.bloodGroup,
          input.city,
          input.phone,
          input.availability,
          input.canDonatePlatelets ? 1 : 0,
        ]
      );

      state.stage = 'token';
      await upsertDonorFcmToken(tx, userId, input.fcmToken, input.deviceLabel, input.nowIso);

      return { ok: true as const, userId, donorId };
    });
  } catch (err) {
    if (state.stage === 'account' && getUniqueViolationTarget(err) === 'users.email') {
      return { ok: false, reason: 'duplicate_email' };
    }
    return { ok: false, reason: state.stage === 'token' ? 'token_failed' : 'db_error' };
  }
}
