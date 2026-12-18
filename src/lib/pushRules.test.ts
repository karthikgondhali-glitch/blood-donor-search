import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOOD_GROUPS } from './bloodRules.ts';
import { createSqliteDb, type AppDb } from './db.ts';
import { registerDonorAtomically, upsertDonorFcmToken } from './donorDb.ts';
import {
  buildUrgentPushPayload,
  deriveSignupNotificationState,
  extractPublicFirebaseConfig,
  formatDeviceLabel,
  isPermanentFcmError,
  isValidFcmToken,
  NOTIFICATION_DENIED_ERROR,
  parseAdminFirebaseConfig,
  sanitizeNotificationUrl,
  shouldNotifyDonor,
  shouldPromptNotificationPermission,
  validateDonorPushRegistration,
} from './pushRules.ts';

test('notifies ONLY available donors with an exact matching blood group', () => {
  for (const bg of BLOOD_GROUPS) {
    const allowed = shouldNotifyDonor({
      role: 'donor',
      availability: 'Available',
      donorBloodGroup: bg,
      donorCanDonatePlatelets: false,
      requestBloodGroup: 'O+',
      requestComponent: 'Whole Blood',
    });
    assert.equal(allowed, bg === 'O+', `Expected ${bg} notification match to be ${bg === 'O+'}`);
  }

  // Unavailable matching donor must not be notified
  assert.equal(
    shouldNotifyDonor({
      role: 'donor',
      availability: 'Unavailable',
      donorBloodGroup: 'O+',
      donorCanDonatePlatelets: true,
      requestBloodGroup: 'O+',
      requestComponent: 'Whole Blood',
    }),
    false
  );

  // Searcher account must not be notified
  assert.equal(
    shouldNotifyDonor({
      role: 'searcher',
      availability: 'Available',
      donorBloodGroup: 'O+',
      donorCanDonatePlatelets: true,
      requestBloodGroup: 'O+',
      requestComponent: 'Whole Blood',
    }),
    false
  );

  // Platelet requests require platelet eligibility in addition to exact blood group
  assert.equal(
    shouldNotifyDonor({
      role: 'donor',
      availability: 'Available',
      donorBloodGroup: 'A+',
      donorCanDonatePlatelets: false,
      requestBloodGroup: 'A+',
      requestComponent: 'Platelets',
    }),
    false
  );
  assert.equal(
    shouldNotifyDonor({
      role: 'donor',
      availability: 'Available',
      donorBloodGroup: 'A+',
      donorCanDonatePlatelets: true,
      requestBloodGroup: 'A+',
      requestComponent: 'Platelets',
    }),
    true
  );
});

test('validates FCM registration token format and length', () => {
  const validToken = 'cAb123_XYZ:APA91bF9xK2mN8pQrStUvWxYz0123456789-abcdef_GHIJKL';
  assert.equal(isValidFcmToken(validToken), true);
  assert.equal(isValidFcmToken('too-short'), false);
  assert.equal(isValidFcmToken(''), false);
  assert.equal(isValidFcmToken('a'.repeat(5000)), false);
  assert.equal(isValidFcmToken(`${validToken} <script>`), false);
  assert.equal(isValidFcmToken(null), false);
});

test('builds urgent push payload with string fields and no patient PII', () => {
  const payload = buildUrgentPushPayload({
    id: 42,
    patient_blood_group: 'O+',
    blood_component: 'Whole Blood',
    units_required: 2,
    hospital_name: 'ABC Hospital',
    city: 'Bengaluru',
    urgency_level: 'Critical',
  });

  assert.equal(payload.title, 'Critical: O+ Blood Needed');
  assert.equal(payload.body, '2 units required at ABC Hospital, Bengaluru. Tap to view and respond.');
  assert.equal(payload.requestId, '42');
  assert.equal(payload.bloodGroup, 'O+');
  assert.equal(payload.url, '/urgent-request');
  assert.equal('patientName' in payload, false);
  assert.equal('contactPhone' in payload, false);
});

test('identifies permanent FCM token error codes for pruning', () => {
  assert.equal(isPermanentFcmError('messaging/registration-token-not-registered'), true);
  assert.equal(isPermanentFcmError('messaging/invalid-registration-token'), true);
  assert.equal(isPermanentFcmError('messaging/mismatched-credential'), true);
  assert.equal(isPermanentFcmError('messaging/internal-error'), false);
  assert.equal(isPermanentFcmError(undefined), false);
});

test('sanitizes notification click URLs to same-origin relative paths', () => {
  assert.equal(sanitizeNotificationUrl('/urgent-request'), '/urgent-request');
  assert.equal(sanitizeNotificationUrl('/dashboard'), '/dashboard');
  assert.equal(sanitizeNotificationUrl('https://evil.example.com'), '/urgent-request');
  assert.equal(sanitizeNotificationUrl('//evil.example.com'), '/urgent-request');
  assert.equal(sanitizeNotificationUrl('javascript:alert(1)'), '/urgent-request');
});

test('formats readable device labels from user-agent strings', () => {
  assert.equal(
    formatDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0'),
    'Chrome on Windows'
  );
  assert.equal(
    formatDeviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile'),
    'Chrome on Android'
  );
  assert.equal(formatDeviceLabel(''), 'Web Browser');
});

test('parses public and admin Firebase config from env safely', () => {
  assert.equal(extractPublicFirebaseConfig({}).configured, false);
  assert.equal(
    extractPublicFirebaseConfig({
      VITE_FIREBASE_API_KEY: 'MY_FIREBASE_API_KEY',
      VITE_FIREBASE_PROJECT_ID: 'demo',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '123',
      VITE_FIREBASE_APP_ID: '1:123:web:abc',
      VITE_FIREBASE_VAPID_KEY: 'vapid',
    }).configured,
    false
  );

  const pub = extractPublicFirebaseConfig({
    VITE_FIREBASE_API_KEY: 'test-public-key',
    VITE_FIREBASE_PROJECT_ID: 'lifeshare-demo',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
    VITE_FIREBASE_APP_ID: '1:123456:web:abc',
    VITE_FIREBASE_VAPID_KEY: 'BP_test_vapid',
    FIREBASE_PRIVATE_KEY: 'SHOULD_NEVER_BE_INCLUDED',
  });
  assert.equal(pub.configured, true);
  assert.equal(pub.config?.authDomain, 'lifeshare-demo.firebaseapp.com');
  assert.equal('privateKey' in (pub.config ?? {}), false);

  assert.equal(parseAdminFirebaseConfig({}).mode, 'none');
  const fromFields = parseAdminFirebaseConfig({
    FIREBASE_PROJECT_ID: 'lifeshare-demo',
    FIREBASE_CLIENT_EMAIL: 'svc@lifeshare-demo.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----',
  });
  assert.equal(fromFields.mode, 'service_account');
  if (fromFields.mode === 'service_account') {
    assert.ok(fromFields.privateKey.includes('\nABC\n'));
  }

  const fromJson = parseAdminFirebaseConfig({
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'lifeshare-demo',
      client_email: 'svc@lifeshare-demo.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nXYZ\\n-----END PRIVATE KEY-----',
    }),
  });
  assert.equal(fromJson.mode, 'service_account');

  const fromAdc = parseAdminFirebaseConfig({
    FIREBASE_USE_ADC: 'true',
    FIREBASE_PROJECT_ID: 'lifeshare-demo',
  });
  assert.deepEqual(fromAdc, { mode: 'adc', projectId: 'lifeshare-demo' });
});

test('shouldPromptNotificationPermission only prompts when permission is default', () => {
  assert.equal(shouldPromptNotificationPermission('default'), true);
  assert.equal(shouldPromptNotificationPermission('granted'), false);
  assert.equal(shouldPromptNotificationPermission('denied'), false);
  assert.equal(shouldPromptNotificationPermission('unsupported'), false);
});

test('deriveSignupNotificationState resolves all states with correct precedence', () => {
  assert.equal(
    deriveSignupNotificationState({
      checking: true,
      supported: false,
      webConfigured: false,
      permission: 'denied',
      hasToken: false,
    }),
    'checking'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: false,
      webConfigured: false,
      permission: 'default',
      hasToken: false,
    }),
    'unsupported'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: true,
      webConfigured: false,
      permission: 'denied',
      hasToken: false,
    }),
    'unconfigured'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: true,
      webConfigured: true,
      permission: 'denied',
      hasToken: false,
    }),
    'denied'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: true,
      webConfigured: true,
      permission: 'default',
      hasToken: false,
    }),
    'prompt'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: true,
      webConfigured: true,
      permission: 'granted',
      hasToken: false,
    }),
    'granted'
  );
  assert.equal(
    deriveSignupNotificationState({
      checking: false,
      supported: true,
      webConfigured: true,
      permission: 'granted',
      hasToken: true,
    }),
    'ready'
  );
});

test('validateDonorPushRegistration enforces granted permission and valid FCM token', () => {
  const validToken = 'dEf456_ABC:APA91bG0yL3nO9qRsTuVwXyZ0123456789-ghijkl_MNOPQR';

  const ok = validateDonorPushRegistration({
    notificationPermission: 'granted',
    fcmToken: `  ${validToken}  `,
  });
  assert.deepEqual(ok, { valid: true, token: validToken });

  for (const badPerm of ['denied', 'default', '', null, undefined, 123]) {
    const res = validateDonorPushRegistration({
      notificationPermission: badPerm,
      fcmToken: validToken,
    });
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.error, NOTIFICATION_DENIED_ERROR);
    }
  }

  for (const badToken of ['', '   ', 'short', `${validToken} bad`, null, undefined]) {
    const res = validateDonorPushRegistration({
      notificationPermission: 'granted',
      fcmToken: badToken,
    });
    assert.equal(res.valid, false);
  }
});

async function createTestDonorDb(): Promise<AppDb> {
  const db = createSqliteDb(':memory:');
  await db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL
    );
    CREATE TABLE donors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE,
      blood_group TEXT NOT NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL,
      availability TEXT NOT NULL DEFAULT 'Available',
      can_donate_platelets INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE fcm_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      fcm_token TEXT UNIQUE NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX idx_fcm_tokens_user_id ON fcm_tokens(user_id);
  `);
  return db;
}

test('registerDonorAtomically stores user, donor, and FCM token linked to the same user', async () => {
  const db = await createTestDonorDb();
  const token = 'tok_alpha_0123456789abcdefghijklmnopqrstuvwxyz:APA91bTest';
  const res = await registerDonorAtomically(db, {
    name: 'Meera Krishnan',
    email: 'meera@example.org',
    passwordHash: 'salt:hash',
    bloodGroup: 'O+',
    city: 'Bengaluru',
    phone: '9876543210',
    availability: 'Available',
    canDonatePlatelets: true,
    fcmToken: token,
    deviceLabel: 'Chrome on Linux',
    nowIso: '2026-12-17T10:00:00.000Z',
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;

  const user = (await db.get<{
    id: number;
    email: string;
    role: string;
  }>('SELECT id, email, role FROM users'))!;
  const donor = (await db.get<{
    user_id: number;
    blood_group: string;
    availability: string;
    can_donate_platelets: number;
  }>('SELECT user_id, blood_group, availability, can_donate_platelets FROM donors'))!;
  const fcm = (await db.get<{
    user_id: number;
    fcm_token: string;
    is_active: number;
  }>('SELECT user_id, fcm_token, is_active FROM fcm_tokens'))!;

  assert.equal(user.id, res.userId);
  assert.equal(user.role, 'donor');
  assert.equal(donor.user_id, res.userId);
  assert.equal(donor.blood_group, 'O+');
  assert.equal(donor.availability, 'Available');
  assert.equal(donor.can_donate_platelets, 1);
  assert.equal(fcm.user_id, res.userId);
  assert.equal(fcm.fcm_token, token);
  assert.equal(fcm.is_active, 1);
  await db.close();
});

test('registerDonorAtomically rolls back user and donor completely when token insert fails', async () => {
  const db = await createTestDonorDb();
  await db.exec(`
    CREATE TRIGGER fail_token_insert
    BEFORE INSERT ON fcm_tokens
    BEGIN
      SELECT RAISE(ABORT, 'simulated token storage failure');
    END;
  `);

  const res = await registerDonorAtomically(db, {
    name: 'Rollback Donor',
    email: 'rollback@example.org',
    passwordHash: 'salt:hash',
    bloodGroup: 'A+',
    city: 'Patna',
    phone: '9876500001',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: 'tok_fail_0123456789abcdefghijklmnopqrstuvwxyz:APA91bTest',
    deviceLabel: 'Chrome on Linux',
    nowIso: '2026-12-17T10:00:00.000Z',
  });

  assert.deepEqual(res, { ok: false, reason: 'token_failed' });
  assert.equal((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM users'))?.c, 0);
  assert.equal((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM donors'))?.c, 0);
  assert.equal((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM fcm_tokens'))?.c, 0);
  await db.close();
});

test('registerDonorAtomically rejects duplicate email without storing a new token', async () => {
  const db = await createTestDonorDb();
  const token1 = 'tok_first_0123456789abcdefghijklmnopqrstuvwxyz:APA91bTest';
  const token2 = 'tok_second_0123456789abcdefghijklmnopqrstuvwxyz:APA91bTest';

  const first = await registerDonorAtomically(db, {
    name: 'First Donor',
    email: 'dup@example.org',
    passwordHash: 'salt:hash',
    bloodGroup: 'B+',
    city: 'Mumbai',
    phone: '9876500002',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: token1,
    deviceLabel: 'Chrome on Linux',
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(first.ok, true);

  const second = await registerDonorAtomically(db, {
    name: 'Duplicate Donor',
    email: 'dup@example.org',
    passwordHash: 'salt:hash2',
    bloodGroup: 'B+',
    city: 'Mumbai',
    phone: '9876500003',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: token2,
    deviceLabel: 'Firefox on Linux',
    nowIso: '2026-12-17T10:01:00.000Z',
  });
  assert.deepEqual(second, { ok: false, reason: 'duplicate_email' });

  const tokens = await db.all<{ fcm_token: string }>('SELECT fcm_token FROM fcm_tokens');
  assert.deepEqual(
    tokens.map((t) => t.fcm_token),
    [token1]
  );
  assert.equal((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM donors'))?.c, 1);
  await db.close();
});

test('registerDonorAtomically and upsertDonorFcmToken prevent duplicate tokens and cap at 20', async () => {
  const db = await createTestDonorDb();
  const sharedToken = 'tok_shared_0123456789abcdefghijklmnopqrstuvwxyz:APA91bTest';

  const d1 = await registerDonorAtomically(db, {
    name: 'Donor One',
    email: 'one@example.org',
    passwordHash: 'salt:hash1',
    bloodGroup: 'O+',
    city: 'Bengaluru',
    phone: '9876500011',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: sharedToken,
    deviceLabel: 'Chrome on Linux',
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  const d2 = await registerDonorAtomically(db, {
    name: 'Donor Two',
    email: 'two@example.org',
    passwordHash: 'salt:hash2',
    bloodGroup: 'AB+',
    city: 'Bengaluru',
    phone: '9876500012',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: sharedToken,
    deviceLabel: 'Chrome on Linux',
    nowIso: '2026-12-17T10:05:00.000Z',
  });
  assert.equal(d1.ok, true);
  assert.equal(d2.ok, true);
  if (!d2.ok) return;

  const rows = await db.all<{ user_id: number; fcm_token: string }>(
    'SELECT user_id, fcm_token FROM fcm_tokens'
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, d2.userId);
  assert.equal(rows[0].fcm_token, sharedToken);

  // Re-upserting same token keeps 1 row, and adding 22 distinct tokens caps at 20
  await db.transaction(async (tx) => {
    await upsertDonorFcmToken(
      tx,
      d2.userId,
      sharedToken,
      'Chrome Updated',
      '2026-12-17T10:06:00.000Z'
    );
    assert.equal((await tx.get<{ c: number }>('SELECT COUNT(*) as c FROM fcm_tokens'))?.c, 1);
    for (let i = 0; i < 22; i += 1) {
      const padded = String(i).padStart(2, '0');
      await upsertDonorFcmToken(
        tx,
        d2.userId,
        `tok_cap_${padded}_0123456789abcdefghijklmnopqrstuvwxyz:APA91b`,
        `Device ${padded}`,
        `2026-12-17T10:${String(10 + i).padStart(2, '0')}:00.000Z`
      );
    }
  });

  assert.equal(
    (await db.get<{ c: number }>('SELECT COUNT(*) as c FROM fcm_tokens WHERE user_id = ?', [d2.userId]))
      ?.c,
    20
  );
  await db.close();
});
