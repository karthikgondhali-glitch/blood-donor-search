import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { initBloodBankTables } from './bloodBankDb';
import {
  initDonorAccountMigrations,
  isUserAccountActive,
  createDonorByAdminAtomically,
  updateDonorByAdminAtomically,
  setDonorAccountStatusAtomically,
  listAdminDonors,
  getAdminDonorById,
  getAdminDonorSummary,
} from './adminDonorDb';
import { validateAdminDonorInput, type AdminDonorFormInput } from './adminDonorRules';
import { shouldNotifyDonor } from './pushRules';
import { registerDonorAtomically } from './donorDb';
import { createSqliteDb, type AppDb } from './db';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

async function createLegacyTestDb(): Promise<AppDb> {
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

    CREATE TABLE urgent_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_user_id INTEGER,
      patient_name TEXT NOT NULL,
      patient_blood_group TEXT NOT NULL,
      blood_component TEXT NOT NULL,
      units_required INTEGER NOT NULL,
      hospital_name TEXT NOT NULL,
      hospital_address TEXT NOT NULL,
      city TEXT NOT NULL,
      contact_person_name TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      required_datetime TEXT NOT NULL,
      urgency_level TEXT NOT NULL,
      additional_info TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE urgent_request_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      donor_id INTEGER NOT NULL,
      response_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      responded_at TEXT NOT NULL,
      UNIQUE(request_id, donor_id)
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
  `);

  await db.run('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)', [
    'Vikas Sharma',
    'vikas.donor@example.org',
    hashPassword('DonorDemo123!'),
    'donor',
  ]);
  await db.run(
    'INSERT INTO donors (user_id, blood_group, city, phone, availability, can_donate_platelets) VALUES (?, ?, ?, ?, ?, ?)',
    [1, 'A+', 'Bengaluru', '+91 98450 11201', 'Available', 1]
  );

  await db.run('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)', [
    'Ananya Verma',
    'ananya.searcher@example.org',
    hashPassword('SearcherDemo123!'),
    'searcher',
  ]);

  await db.run(
    `INSERT INTO urgent_requests (
       requester_user_id, patient_name, patient_blood_group, blood_component,
       units_required, hospital_name, hospital_address, city,
       contact_person_name, contact_phone, required_datetime, urgency_level,
       additional_info, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      2,
      'Test Patient',
      'O+',
      'Whole Blood',
      2,
      'City Hospital',
      '1 Main Rd',
      'Bengaluru',
      'Dr. Rao',
      '+91 80 5550 1000',
      '2026-12-17T12:00',
      'Critical',
      '',
      'Pending',
      '2026-12-17T10:00:00.000Z',
    ]
  );

  await initDonorAccountMigrations(db);
  await initBloodBankTables(db);
  return db;
}

const VALID_INPUT: AdminDonorFormInput = {
  name: '  Kavya   Reddy ',
  email: '  Kavya.Reddy@Example.ORG ',
  phone: '+91 98450 77889',
  password: 'StrongPassword123!',
  blood_group: 'o+',
  age: 29,
  gender: 'Female',
  address: '42 Indiranagar 100ft Rd',
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560038',
  availability: 'Available',
  last_donation_date: '2026-08-15',
  can_donate_platelets: true,
};

const TODAY = '2026-12-17';

test('validateAdminDonorInput accepts and normalizes valid create payload', () => {
  const res = validateAdminDonorInput(VALID_INPUT, 'create', TODAY);
  assert.equal(res.valid, true);
  assert.ok(res.normalized);
  assert.equal(res.normalized.name, 'Kavya Reddy');
  assert.equal(res.normalized.email, 'kavya.reddy@example.org');
  assert.equal(res.normalized.blood_group, 'O+');
  assert.equal(res.normalized.age, 29);
  assert.equal(res.normalized.can_donate_platelets, true);
});

test('validateAdminDonorInput rejects invalid create inputs', () => {
  const cases: Array<[string, Partial<AdminDonorFormInput>]> = [
    ['short name', { name: 'A' }],
    ['bad email', { email: 'not-an-email' }],
    ['short phone', { phone: '123' }],
    ['short password', { password: 'short' }],
    ['missing password', { password: '' }],
    ['invalid blood group', { blood_group: 'X+' }],
    ['missing age', { age: '' }],
    ['underage', { age: 17 }],
    ['overage', { age: 66 }],
    ['fractional age', { age: 25.5 }],
    ['missing gender', { gender: '' }],
    ['invalid gender', { gender: 'Unknown' }],
    ['missing address', { address: '' }],
    ['short address', { address: '12' }],
    ['short city', { city: 'B' }],
    ['missing state', { state: '' }],
    ['missing pincode', { pincode: '' }],
    ['invalid pincode', { pincode: '12' }],
    ['invalid availability', { availability: 'Maybe' }],
    ['invalid date', { last_donation_date: '2026-02-31' }],
    ['future date', { last_donation_date: '2026-12-18' }],
  ];

  for (const [label, patch] of cases) {
    const res = validateAdminDonorInput({ ...VALID_INPUT, ...patch }, 'create', TODAY);
    assert.equal(res.valid, false, `Expected failure for ${label}`);
    assert.ok(res.error, `Expected error message for ${label}`);
  }
});

test('validateAdminDonorInput allows optional blank legacy fields & blank password on update', () => {
  const res = validateAdminDonorInput(
    {
      name: 'Vikas Sharma',
      email: 'vikas.donor@example.org',
      phone: '+91 98450 11201',
      password: '',
      blood_group: 'A+',
      age: '',
      gender: '',
      address: '',
      city: 'Bengaluru',
      state: '',
      pincode: '',
      availability: 'Unavailable',
      last_donation_date: '',
    },
    'update',
    TODAY
  );
  assert.equal(res.valid, true);
  assert.equal(res.normalized?.age, null);
  assert.equal(res.normalized?.last_donation_date, null);
  assert.equal(res.normalized?.password, '');

  // Still validates when non-empty on update
  const badAge = validateAdminDonorInput(
    { ...VALID_INPUT, password: '', age: 15 },
    'update',
    TODAY
  );
  assert.equal(badAge.valid, false);
});

test('initDonorAccountMigrations is idempotent and preserves existing rows', async () => {
  const db = await createLegacyTestDb();
  await initDonorAccountMigrations(db);
  await initDonorAccountMigrations(db);

  assert.equal(await isUserAccountActive(db, 1), true);
  assert.equal(await isUserAccountActive(db, 2), true);
  assert.equal(await isUserAccountActive(db, 999), false);

  const summary = await getAdminDonorSummary(db);
  assert.deepEqual(summary, { total: 1, active: 1, available: 1, deactivated: 0 });

  // Existing self-signup donor helper still works on migrated schema
  const selfRes = await registerDonorAtomically(db, {
    name: 'Self Donor',
    email: 'self.donor@example.org',
    passwordHash: hashPassword('SelfPass123!'),
    bloodGroup: 'B-',
    city: 'Chennai',
    phone: '+91 98450 99999',
    availability: 'Available',
    canDonatePlatelets: false,
    fcmToken: 'a'.repeat(60),
    deviceLabel: 'Test Browser',
    nowIso: '2026-12-17T10:05:00.000Z',
  });
  assert.equal(selfRes.ok, true);
  assert.equal((await getAdminDonorSummary(db)).total, 2);
});

test('createDonorByAdminAtomically creates hashed user, donor row, activity log, and rejects duplicates', async () => {
  const db = await createLegacyTestDb();
  const parsed = validateAdminDonorInput(VALID_INPUT, 'create', TODAY);
  assert.ok(parsed.valid && parsed.normalized);

  const pwHash = hashPassword(parsed.normalized.password);
  const created = await createDonorByAdminAtomically(db, {
    data: parsed.normalized,
    passwordHash: pwHash,
    actorLabel: 'Primary Admin',
    nowIso: '2026-12-17T10:10:00.000Z',
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.donor.name, 'Kavya Reddy');
  assert.equal(created.donor.email, 'kavya.reddy@example.org');
  assert.equal(created.donor.account_status, 'active');
  assert.equal(created.donor.created_by_admin, true);
  assert.equal('password' in (created.donor as unknown as Record<string, unknown>), false);
  assert.equal('fcm_token' in (created.donor as unknown as Record<string, unknown>), false);

  const userRow = (await db.get<{
    role: string;
    password: string;
    account_status: string;
  }>('SELECT role, password, account_status FROM users WHERE id = ?', [created.donor.user_id]))!;
  assert.equal(userRow.role, 'donor');
  assert.equal(userRow.account_status, 'active');
  assert.notEqual(userRow.password, parsed.normalized.password);
  assert.equal(verifyPassword(parsed.normalized.password, userRow.password), true);

  // Duplicate against newly created donor (case-insensitive)
  const dup1 = await createDonorByAdminAtomically(db, {
    data: { ...parsed.normalized, email: 'kavya.reddy@example.org' },
    passwordHash: hashPassword('AnotherPass123!'),
    actorLabel: 'Primary Admin',
    nowIso: '2026-12-17T10:11:00.000Z',
  });
  assert.equal(dup1.ok, false);
  if (!dup1.ok) assert.equal(dup1.code, 409);

  // Duplicate against existing searcher email
  const dup2 = await createDonorByAdminAtomically(db, {
    data: { ...parsed.normalized, email: 'ananya.searcher@example.org' },
    passwordHash: hashPassword('AnotherPass123!'),
    actorLabel: 'Primary Admin',
    nowIso: '2026-12-17T10:12:00.000Z',
  });
  assert.equal(dup2.ok, false);
  if (!dup2.ok) assert.equal(dup2.code, 409);

  const activity = await db.all<{ action: string; actor_label: string; details: string }>(
    'SELECT action, actor_label, details FROM blood_bank_activity_logs'
  );
  assert.equal(activity.length, 1);
  assert.equal(activity[0].action, 'admin_donor_created');
  assert.equal(activity[0].details.includes(parsed.normalized.password), false);
});

test('updateDonorByAdminAtomically updates profile, preserves/changes password, and rejects searchers & duplicates', async () => {
  const db = await createLegacyTestDb();
  const parsed = validateAdminDonorInput(VALID_INPUT, 'create', TODAY);
  assert.ok(parsed.valid && parsed.normalized);

  const created = await createDonorByAdminAtomically(db, {
    data: parsed.normalized,
    passwordHash: hashPassword('InitialPass1!'),
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  // Update city without changing password
  const updated = await updateDonorByAdminAtomically(db, {
    donorId: created.donor.id,
    data: { ...parsed.normalized, city: 'Mysuru', availability: 'Unavailable' },
    passwordHash: null,
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:15:00.000Z',
  });
  assert.equal(updated.ok, true);
  if (!updated.ok) return;
  assert.equal(updated.donor.city, 'Mysuru');
  assert.equal(updated.donor.availability, 'Unavailable');

  const pwRow1 = (await db.get<{ password: string }>('SELECT password FROM users WHERE id = ?', [
    created.donor.user_id,
  ]))!;
  assert.equal(verifyPassword('InitialPass1!', pwRow1.password), true);

  // Update with new password
  const updatedPw = await updateDonorByAdminAtomically(db, {
    donorId: created.donor.id,
    data: parsed.normalized,
    passwordHash: hashPassword('RotatedPass9!'),
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:16:00.000Z',
  });
  assert.equal(updatedPw.ok, true);
  const pwRow2 = (await db.get<{ password: string }>('SELECT password FROM users WHERE id = ?', [
    created.donor.user_id,
  ]))!;
  assert.equal(verifyPassword('RotatedPass9!', pwRow2.password), true);
  assert.equal(verifyPassword('InitialPass1!', pwRow2.password), false);

  // Duplicate email collision on update
  const dup = await updateDonorByAdminAtomically(db, {
    donorId: created.donor.id,
    data: { ...parsed.normalized, email: 'vikas.donor@example.org' },
    passwordHash: null,
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:17:00.000Z',
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.code, 409);

  // Non-existent donor ID returns 404
  const missing = await updateDonorByAdminAtomically(db, {
    donorId: 999,
    data: parsed.normalized,
    passwordHash: null,
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:18:00.000Z',
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 404);
});

test('setDonorAccountStatusAtomically soft-deactivates, revokes FCM tokens, preserves history, blocks duplicate email, and reactivates safely', async () => {
  const db = await createLegacyTestDb();
  const parsed = validateAdminDonorInput(VALID_INPUT, 'create', TODAY);
  assert.ok(parsed.valid && parsed.normalized);

  const created = await createDonorByAdminAtomically(db, {
    data: parsed.normalized,
    passwordHash: hashPassword('StrongPass123!'),
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  // Attach FCM token & urgent request response history
  const secretToken = `secret_fcm_${'x'.repeat(50)}`;
  await db.run(
    'INSERT INTO fcm_tokens (user_id, fcm_token, device_label, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
    [
      created.donor.user_id,
      secretToken,
      'Chrome',
      '2026-12-17T10:01:00.000Z',
      '2026-12-17T10:01:00.000Z',
    ]
  );
  await db.run(
    'INSERT INTO urgent_request_responses (request_id, donor_id, response_status, note, responded_at) VALUES (?, ?, ?, ?, ?)',
    [1, created.donor.id, 'Accepted', 'On the way', '2026-12-17T10:02:00.000Z']
  );

  // Ensure listAdminDonors never leaks password hash or raw FCM token
  const listedBefore = await listAdminDonors(db);
  const serialized = JSON.stringify(listedBefore);
  assert.equal(serialized.includes(secretToken), false);
  assert.equal(serialized.includes('"password"'), false);

  // Deactivate
  const deact = await setDonorAccountStatusAtomically(db, {
    donorId: created.donor.id,
    targetStatus: 'deactivated',
    reason: 'Relocated abroad',
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:20:00.000Z',
  });
  assert.equal(deact.ok, true);
  if (!deact.ok) return;
  assert.equal(deact.revokedTokenCount, 1);
  assert.equal(deact.donor.account_status, 'deactivated');
  assert.equal(deact.donor.availability, 'Unavailable');
  assert.equal(deact.donor.deactivation_reason, 'Relocated abroad');
  assert.equal(await isUserAccountActive(db, created.donor.user_id), false);

  // FCM tokens deleted, history preserved
  const tokenCount = (await db.get<{ c: number }>(
    'SELECT COUNT(*) AS c FROM fcm_tokens WHERE user_id = ?',
    [created.donor.user_id]
  ))!;
  assert.equal(tokenCount.c, 0);
  const respCount = (await db.get<{ c: number }>(
    'SELECT COUNT(*) AS c FROM urgent_request_responses WHERE donor_id = ?',
    [created.donor.id]
  ))!;
  assert.equal(respCount.c, 1);
  assert.ok(await getAdminDonorById(db, created.donor.id));

  // Double deactivate returns 409
  const deactAgain = await setDonorAccountStatusAtomically(db, {
    donorId: created.donor.id,
    targetStatus: 'deactivated',
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:21:00.000Z',
  });
  assert.equal(deactAgain.ok, false);
  if (!deactAgain.ok) assert.equal(deactAgain.code, 409);

  // Duplicate email against deactivated user is still blocked
  const dupDeact = await createDonorByAdminAtomically(db, {
    data: parsed.normalized,
    passwordHash: hashPassword('StrongPass123!'),
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:22:00.000Z',
  });
  assert.equal(dupDeact.ok, false);
  if (!dupDeact.ok) assert.equal(dupDeact.code, 409);

  // Editing a deactivated donor cannot flip availability back to Available
  const editWhileDeact = await updateDonorByAdminAtomically(db, {
    donorId: created.donor.id,
    data: { ...parsed.normalized, availability: 'Available' },
    passwordHash: null,
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:23:00.000Z',
  });
  assert.equal(editWhileDeact.ok, true);
  if (!editWhileDeact.ok) return;
  assert.equal(editWhileDeact.donor.availability, 'Unavailable');

  // shouldNotifyDonor rejects deactivated accounts even if row says Available
  assert.equal(
    shouldNotifyDonor({
      role: 'donor',
      accountStatus: 'deactivated',
      availability: 'Available',
      donorBloodGroup: 'O+',
      donorCanDonatePlatelets: true,
      requestBloodGroup: 'O+',
      requestComponent: 'Whole Blood',
    }),
    false
  );
  assert.equal(
    shouldNotifyDonor({
      role: 'donor',
      accountStatus: 'active',
      availability: 'Available',
      donorBloodGroup: 'O+',
      donorCanDonatePlatelets: true,
      requestBloodGroup: 'O+',
      requestComponent: 'Whole Blood',
    }),
    true
  );

  // Filters work accurately
  assert.equal((await listAdminDonors(db, { account_status: 'deactivated' })).length, 1);
  assert.equal((await listAdminDonors(db, { account_status: 'active' })).length, 1);
  assert.equal((await listAdminDonors(db, { blood_group: 'O+' })).length, 1);
  assert.equal((await listAdminDonors(db, { search: 'kavya' })).length, 1);
  assert.equal(
    (await listAdminDonors(db, { city: 'bengaluru', availability: 'Available' })).length,
    1
  );

  // Reactivate preserves Unavailable & revoked tokens
  const react = await setDonorAccountStatusAtomically(db, {
    donorId: created.donor.id,
    targetStatus: 'active',
    actorLabel: 'Admin',
    nowIso: '2026-12-17T10:25:00.000Z',
  });
  assert.equal(react.ok, true);
  if (!react.ok) return;
  assert.equal(react.donor.account_status, 'active');
  assert.equal(react.donor.availability, 'Unavailable');
  assert.equal(react.donor.active_device_count, 0);
  assert.equal(react.donor.deactivation_reason, '');
  assert.equal(await isUserAccountActive(db, created.donor.user_id), true);

  const actions = (
    await db.all<{ action: string }>(
      'SELECT action FROM blood_bank_activity_logs ORDER BY id ASC'
    )
  ).map((r) => r.action);
  assert.deepEqual(actions, [
    'admin_donor_created',
    'admin_donor_deactivated',
    'admin_donor_updated',
    'admin_donor_reactivated',
  ]);
});
