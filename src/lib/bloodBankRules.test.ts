import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildBloodBankRequestPushPayload,
  buildDirectionsUrl,
  calculateDistanceKm,
  getEffectiveAvailableUnits,
  getInventoryDisplayState,
  getInventoryFreshness,
  isInventoryExpired,
  isPubliclyVisibleBloodBank,
  sanitizeTelHref,
  validateBloodBankRegistration,
  validateBloodBankRequestInput,
  validateInventoryUpdate,
} from './bloodBankRules';
import {
  bootstrapAdminAtomically,
  createBloodBankRequestAtomically,
  findMatchingBloodBanksForUrgentRequest,
  getBankInventory,
  getClaimedAdmin,
  getPublicBloodBankById,
  initBloodBankTables,
  processBloodBankRequestActionAtomically,
  registerBloodBankAtomically,
  reviewBloodBankAtomically,
  searchVerifiedBloodBanks,
  updateBloodBankInventoryAtomically,
  upsertBloodBankFcmToken,
} from './bloodBankDb';
import { createSqliteDb, type AppDb } from './db';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

async function createTestDb(): Promise<AppDb> {
  const db = createSqliteDb(':memory:');
  await db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL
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
      created_at TEXT NOT NULL,
      FOREIGN KEY(requester_user_id) REFERENCES users(id)
    );
  `);
  await initBloodBankTables(db);
  return db;
}

const VALID_REG_INPUT = {
  name: 'Central City Blood Bank',
  registration_number: 'KA/BB/2026-001',
  authorized_person: 'Dr. Meera Iyer',
  email: 'central.bb@example.org',
  phone: '+91 80 4123 4567',
  address: '100 MG Road, Ward 4',
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560001',
  latitude: 12.9716,
  longitude: 77.5946,
  operating_hours: 'Open 24 hours',
  password: 'StrongPassword123!',
};

test('1. Blood bank registration validation checks required fields, coordinates, and password', () => {
  assert.equal(validateBloodBankRegistration(VALID_REG_INPUT).valid, true);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, name: 'A' }).valid, false);
  assert.equal(
    validateBloodBankRegistration({ ...VALID_REG_INPUT, registration_number: 'bad license!' }).valid,
    false
  );
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, email: 'invalid' }).valid, false);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, phone: '123' }).valid, false);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, pincode: '12' }).valid, false);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, latitude: 95 }).valid, false);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, longitude: -181 }).valid, false);
  assert.equal(validateBloodBankRegistration({ ...VALID_REG_INPUT, password: 'short' }).valid, false);
});

test('2. Password hashing and verification work securely with unique salts', () => {
  const h1 = hashPassword('StrongPassword123!');
  const h2 = hashPassword('StrongPassword123!');
  assert.notEqual(h1, h2);
  assert.equal(verifyPassword('StrongPassword123!', h1), true);
  assert.equal(verifyPassword('WrongPassword!', h1), false);
});

test('3. Registration starts with 0 rows seeded, initializes 8 unconfirmed groups, and rejects duplicate license/email', async () => {
  const db = await createTestDb();
  const initialCount = (await db.get<{ c: number }>('SELECT COUNT(*) as c FROM blood_banks'))!.c;
  assert.equal(initialCount, 0);

  const nowIso = '2026-12-17T10:00:00.000Z';
  const r1 = await registerBloodBankAtomically(db, {
    name: VALID_REG_INPUT.name,
    registrationNumber: 'ka/bb/2026-001',
    authorizedPerson: VALID_REG_INPUT.authorized_person,
    email: 'Central.BB@example.org',
    phone: VALID_REG_INPUT.phone,
    address: VALID_REG_INPUT.address,
    city: VALID_REG_INPUT.city,
    state: VALID_REG_INPUT.state,
    pincode: VALID_REG_INPUT.pincode,
    latitude: VALID_REG_INPUT.latitude,
    longitude: VALID_REG_INPUT.longitude,
    operatingHours: VALID_REG_INPUT.operating_hours,
    passwordHash: hashPassword(VALID_REG_INPUT.password),
    nowIso,
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;

  const inv = await getBankInventory(db, r1.bloodBankId, new Date(nowIso));
  assert.equal(inv.length, 8);
  assert.equal(inv.every((row) => row.available_units === 0 && row.last_updated === null), true);
  assert.equal(inv.every((row) => row.display_state === 'unconfirmed'), true);

  // Duplicate normalized license number
  const dupReg = await registerBloodBankAtomically(db, {
    name: 'Other Bank',
    registrationNumber: 'KA/BB/2026-001',
    authorizedPerson: 'Dr. Roy',
    email: 'other@example.org',
    phone: '+91 80 4123 9999',
    address: '20 Park Street',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560002',
    latitude: 12.97,
    longitude: 77.59,
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.deepEqual(dupReg, { ok: false, reason: 'duplicate_registration_number' });

  // Duplicate normalized email
  const dupEmail = await registerBloodBankAtomically(db, {
    name: 'Other Bank',
    registrationNumber: 'KA/BB/2026-002',
    authorizedPerson: 'Dr. Roy',
    email: 'central.bb@example.org',
    phone: '+91 80 4123 9999',
    address: '20 Park Street',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560002',
    latitude: 12.97,
    longitude: 77.59,
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.deepEqual(dupEmail, { ok: false, reason: 'duplicate_email' });
});

test('4. Admin first-run bootstrap is atomic and one-time; admin approve/reject/suspend controls visibility', async () => {
  const db = await createTestDb();
  const nowIso = '2026-12-17T10:00:00.000Z';

  assert.equal(await getClaimedAdmin(db), null);
  const first = await bootstrapAdminAtomically(db, {
    name: 'Primary Admin',
    email: 'admin@example.org',
    passwordHash: hashPassword('AdminSecret123!'),
    nowIso,
  });
  assert.equal(first.ok, true);
  const second = await bootstrapAdminAtomically(db, {
    name: 'Second Admin',
    email: 'admin2@example.org',
    passwordHash: hashPassword('AdminSecret456!'),
    nowIso,
  });
  assert.deepEqual(second, { ok: false, reason: 'already_claimed' });

  const reg = await registerBloodBankAtomically(db, {
    name: VALID_REG_INPUT.name,
    registrationNumber: VALID_REG_INPUT.registration_number,
    authorizedPerson: VALID_REG_INPUT.authorized_person,
    email: VALID_REG_INPUT.email,
    phone: VALID_REG_INPUT.phone,
    address: VALID_REG_INPUT.address,
    city: VALID_REG_INPUT.city,
    state: VALID_REG_INPUT.state,
    pincode: VALID_REG_INPUT.pincode,
    latitude: VALID_REG_INPUT.latitude,
    longitude: VALID_REG_INPUT.longitude,
    operatingHours: VALID_REG_INPUT.operating_hours,
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.equal(reg.ok, true);
  if (!reg.ok) return;

  // Pending bank is NOT publicly visible and cannot receive requests or edit inventory
  assert.equal(isPubliclyVisibleBloodBank('pending', 'active'), false);
  assert.equal(await getPublicBloodBankById(db, reg.bloodBankId), null);
  assert.equal((await searchVerifiedBloodBanks(db, {})).length, 0);

  const pendingEdit = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'O+',
    action: 'add',
    units: 5,
    note: '',
    updatedBy: 'Staff',
    nowIso,
  });
  assert.equal(pendingEdit.ok, false);
  if (!pendingEdit.ok) assert.equal(pendingEdit.code, 403);

  // Reject keeps it hidden
  const rejected = await reviewBloodBankAtomically(db, {
    bloodBankId: reg.bloodBankId,
    decision: 'reject',
    reviewNote: 'Missing license verification',
    adminLabel: 'Primary Admin',
    nowIso,
  });
  assert.equal(rejected.ok, true);
  assert.equal(await getPublicBloodBankById(db, reg.bloodBankId), null);

  // Approve makes it visible and omits private fields
  const approved = await reviewBloodBankAtomically(db, {
    bloodBankId: reg.bloodBankId,
    decision: 'approve',
    reviewNote: 'Verified license',
    adminLabel: 'Primary Admin',
    nowIso,
  });
  assert.equal(approved.ok, true);
  const pub = await getPublicBloodBankById(db, reg.bloodBankId);
  assert.ok(pub);
  assert.equal(pub.name, VALID_REG_INPUT.name);
  assert.equal('password_hash' in pub, false);
  assert.equal('email' in pub, false);
  assert.equal('authorized_person' in pub, false);

  // Suspend hides it again and blocks inventory edits
  await reviewBloodBankAtomically(db, {
    bloodBankId: reg.bloodBankId,
    decision: 'suspend',
    reviewNote: 'Audit hold',
    adminLabel: 'Primary Admin',
    nowIso,
  });
  assert.equal(await getPublicBloodBankById(db, reg.bloodBankId), null);
  const suspendedEdit = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'O+',
    action: 'add',
    units: 2,
    note: '',
    updatedBy: 'Staff',
    nowIso,
  });
  assert.equal(suspendedEdit.ok, false);

  // Reactivate restores visibility
  await reviewBloodBankAtomically(db, {
    bloodBankId: reg.bloodBankId,
    decision: 'reactivate',
    reviewNote: '',
    adminLabel: 'Primary Admin',
    nowIso,
  });
  assert.ok(await getPublicBloodBankById(db, reg.bloodBankId));
});

test('5. Inventory add, update, donation, issue, status, and negative/expired/unavailable guards', async () => {
  assert.equal(validateInventoryUpdate({ blood_group: 'O+', action: 'add', units: 0 }).valid, false);
  assert.equal(validateInventoryUpdate({ blood_group: 'O+', action: 'update', units: -1 }).valid, false);
  assert.equal(validateInventoryUpdate({ blood_group: 'O+', action: 'update', units: 0 }).valid, true);
  assert.equal(validateInventoryUpdate({ blood_group: 'O+', action: 'status' }).valid, false);

  const db = await createTestDb();
  const nowIso = '2026-12-17T10:00:00.000Z';
  const today = '2026-12-17';
  const reg = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    registrationNumber: VALID_REG_INPUT.registration_number,
    authorizedPerson: VALID_REG_INPUT.authorized_person,
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.equal(reg.ok, true);
  if (!reg.ok) return;
  await reviewBloodBankAtomically(db, {
    bloodBankId: reg.bloodBankId,
    decision: 'approve',
    reviewNote: '',
    adminLabel: 'Admin',
    nowIso,
  });

  const added = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'add',
    units: 5,
    expiryDate: '2026-12-30',
    hasExpiryDateField: true,
    note: 'Opening intake',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(added.ok && added.row.available_units, 5);

  const donated = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'donation',
    units: 2,
    note: 'Walk-in donor',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(donated.ok && donated.row.available_units, 7);

  // Over-issue is blocked (no negative stock)
  const overIssue = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'issue',
    units: 8,
    note: '',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(overIssue.ok, false);

  const issued = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'issue',
    units: 3,
    note: 'Ward 2',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(issued.ok && issued.row.available_units, 4);

  // Temporarily unavailable makes effective stock 0 and blocks manual issue
  const paused = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'status',
    inventoryStatus: 'temporarily_unavailable',
    note: 'Storage check',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(paused.ok && paused.row.effective_available_units, 0);
  const issueWhilePaused = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'A+',
    action: 'issue',
    units: 1,
    note: '',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(issueWhilePaused.ok, false);

  // Exact count update + expired stock excluded from effective units
  const expired = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'B-',
    action: 'update',
    units: 6,
    expiryDate: '2026-12-10',
    hasExpiryDateField: true,
    note: 'Expired batch',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(expired.ok, true);
  if (expired.ok) {
    assert.equal(expired.row.available_units, 6);
    assert.equal(expired.row.effective_available_units, 0);
    assert.equal(expired.row.display_state, 'expired');
  }
  const issueExpired = await updateBloodBankInventoryAtomically(db, {
    bloodBankId: reg.bloodBankId,
    bloodGroup: 'B-',
    action: 'issue',
    units: 1,
    note: '',
    updatedBy: 'Dr. Iyer',
    nowIso,
    todayDate: today,
  });
  assert.equal(issueExpired.ok, false);

  const histCount = (
    await db.get<{ c: number }>('SELECT COUNT(*) as c FROM inventory_history WHERE blood_bank_id = ?', [
      reg.bloodBankId,
    ])
  )!.c;
  assert.equal(histCount, 5);
});

test('6. Search by exact blood group, city, PIN code, nearby Haversine radius, and two independent banks', async () => {
  const db = await createTestDb();
  const nowIso = '2026-12-17T10:00:00.000Z';
  const now = new Date(nowIso);

  const b1 = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    name: 'Bengaluru North Bank',
    registrationNumber: 'KA/BB/101',
    authorizedPerson: 'Dr. A',
    email: 'b1@example.org',
    city: 'Bengaluru',
    pincode: '560001',
    latitude: 12.9716,
    longitude: 77.5946,
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  const b2 = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    name: 'Mysuru Central Bank',
    registrationNumber: 'KA/BB/102',
    authorizedPerson: 'Dr. B',
    email: 'b2@example.org',
    city: 'Mysuru',
    pincode: '570001',
    latitude: 12.2958,
    longitude: 76.6394,
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.equal(b1.ok && b2.ok, true);
  if (!b1.ok || !b2.ok) return;

  await reviewBloodBankAtomically(db, {
    bloodBankId: b1.bloodBankId,
    decision: 'approve',
    reviewNote: '',
    adminLabel: 'Admin',
    nowIso,
  });
  await reviewBloodBankAtomically(db, {
    bloodBankId: b2.bloodBankId,
    decision: 'approve',
    reviewNote: '',
    adminLabel: 'Admin',
    nowIso,
  });

  // Independent inventories: Bank 1 has O-, Bank 2 has O+
  await updateBloodBankInventoryAtomically(db, {
    bloodBankId: b1.bloodBankId,
    bloodGroup: 'O-',
    action: 'add',
    units: 4,
    note: '',
    updatedBy: 'Dr. A',
    nowIso,
  });
  await updateBloodBankInventoryAtomically(db, {
    bloodBankId: b2.bloodBankId,
    bloodGroup: 'O+',
    action: 'add',
    units: 9,
    note: '',
    updatedBy: 'Dr. B',
    nowIso,
  });

  // Exact blood group match only (searching O+ does NOT return O- only bank)
  const oPlus = await searchVerifiedBloodBanks(db, { bloodGroup: 'O+', availableOnly: true, now });
  assert.equal(oPlus.length, 1);
  assert.equal(oPlus[0].id, b2.bloodBankId);

  // City & PIN filters
  assert.equal((await searchVerifiedBloodBanks(db, { city: 'bengaluru', now })).length, 1);
  assert.equal((await searchVerifiedBloodBanks(db, { pincode: '570001', now })).length, 1);

  // Haversine nearby search (Bengaluru <-> Mysuru is ~128 km)
  const dist = calculateDistanceKm(12.9716, 77.5946, 12.2958, 76.6394);
  assert.ok(dist > 110 && dist < 145);
  const within25 = await searchVerifiedBloodBanks(db, {
    latitude: 12.9716,
    longitude: 77.5946,
    radiusKm: 25,
    now,
  });
  assert.equal(within25.length, 1);
  assert.equal(within25[0].id, b1.bloodBankId);

  const within200 = await searchVerifiedBloodBanks(db, {
    latitude: 12.9716,
    longitude: 77.5946,
    radiusKm: 200,
    now,
  });
  assert.equal(within200.length, 2);
  assert.equal(within200[0].id, b1.bloodBankId);
});

test('7. Request workflow: zero auto-deduction, reserve, reject, issue, cancel/release, and cross-bank isolation', async () => {
  assert.equal(
    validateBloodBankRequestInput({
      blood_bank_id: 1,
      patient_name: 'Kiran',
      blood_group: 'O+',
      units_required: 2,
      hospital: 'City Hospital',
      contact_person: 'Ravi',
      contact_phone: '9876543210',
    }).valid,
    true
  );

  const db = await createTestDb();
  const nowIso = '2026-12-17T10:00:00.000Z';
  const today = '2026-12-17';

  const b1 = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    registrationNumber: 'KA/BB/201',
    authorizedPerson: 'Dr. One',
    email: 'one@example.org',
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  const b2 = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    name: 'Second Bank',
    registrationNumber: 'KA/BB/202',
    authorizedPerson: 'Dr. Two',
    email: 'two@example.org',
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso,
  });
  assert.equal(b1.ok && b2.ok, true);
  if (!b1.ok || !b2.ok) return;

  await reviewBloodBankAtomically(db, {
    bloodBankId: b1.bloodBankId,
    decision: 'approve',
    reviewNote: '',
    adminLabel: 'Admin',
    nowIso,
  });
  await reviewBloodBankAtomically(db, {
    bloodBankId: b2.bloodBankId,
    decision: 'approve',
    reviewNote: '',
    adminLabel: 'Admin',
    nowIso,
  });

  await updateBloodBankInventoryAtomically(db, {
    bloodBankId: b1.bloodBankId,
    bloodGroup: 'O+',
    action: 'add',
    units: 5,
    expiryDate: '2026-12-31',
    hasExpiryDateField: true,
    note: '',
    updatedBy: 'Dr. One',
    nowIso,
    todayDate: today,
  });

  const urgentId = await db.insert(
    `INSERT INTO urgent_requests (
       requester_user_id, patient_name, patient_blood_group, blood_component,
       units_required, hospital_name, hospital_address, city,
       contact_person_name, contact_phone, required_datetime, urgency_level,
       additional_info, status, created_at
     ) VALUES (NULL, 'Kiran', 'O+', 'Whole Blood', 2, 'City Hospital', '1 Road', 'Bengaluru', 'Ravi', '9876543210', '2026-12-17T16:00', 'Critical', '', 'Pending', ?)`,
    [nowIso]
  );

  // Urgent match returns Bank 1 (exact O+)
  const matches = await findMatchingBloodBanksForUrgentRequest(db, {
    urgentRequestId: urgentId,
    bloodGroup: 'O+',
    city: 'Bengaluru',
    now: new Date(nowIso),
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, b1.bloodBankId);

  // Submit request -> does NOT deduct inventory
  const req1 = await createBloodBankRequestAtomically(db, {
    bloodBankId: b1.bloodBankId,
    urgentRequestId: urgentId,
    patientId: null,
    patientName: 'Kiran',
    bloodGroup: 'O+',
    bloodComponent: 'Whole Blood',
    unitsRequired: 2,
    hospital: 'City Hospital',
    contactPerson: 'Ravi',
    contactPhone: '9876543210',
    urgencyLevel: 'Critical',
    notes: '',
    nowIso,
  });
  assert.equal(req1.ok, true);
  if (!req1.ok) return;

  const afterSubmit = (await getBankInventory(db, b1.bloodBankId, new Date(nowIso))).find(
    (r) => r.blood_group === 'O+'
  );
  assert.equal(afterSubmit?.available_units, 5);
  assert.equal(afterSubmit?.reserved_units, 0);

  // Duplicate active request for same urgent request + bank blocked
  const dupReq = await createBloodBankRequestAtomically(db, {
    bloodBankId: b1.bloodBankId,
    urgentRequestId: urgentId,
    patientId: null,
    patientName: 'Kiran',
    bloodGroup: 'O+',
    bloodComponent: 'Whole Blood',
    unitsRequired: 2,
    hospital: 'City Hospital',
    contactPerson: 'Ravi',
    contactPhone: '9876543210',
    urgencyLevel: 'Critical',
    notes: '',
    nowIso,
  });
  assert.equal(dupReq.ok, false);

  // Cross-bank access prevented: Bank 2 cannot approve Bank 1's request
  const crossAttempt = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b2.bloodBankId,
    requestId: req1.requestId,
    action: 'approve_reserve',
    staffNote: '',
    actorLabel: 'Dr. Two',
    nowIso,
    todayDate: today,
  });
  assert.equal(crossAttempt.ok, false);
  if (!crossAttempt.ok) assert.equal(crossAttempt.code, 404);

  // Approve & reserve -> available 3, reserved 2
  const reserved = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req1.requestId,
    action: 'approve_reserve',
    staffNote: 'Crossmatch ready',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  assert.equal(reserved.ok && reserved.requestStatus, 'approved');
  const afterReserve = (await getBankInventory(db, b1.bloodBankId, new Date(nowIso))).find(
    (r) => r.blood_group === 'O+'
  );
  assert.equal(afterReserve?.available_units, 3);
  assert.equal(afterReserve?.reserved_units, 2);

  // Cancel reservation releases units back to 5 available, 0 reserved
  const released = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req1.requestId,
    action: 'cancel_reservation',
    staffNote: 'Hospital cancelled',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  assert.equal(released.ok && released.requestStatus, 'cancelled');
  const afterRelease = (await getBankInventory(db, b1.bloodBankId, new Date(nowIso))).find(
    (r) => r.blood_group === 'O+'
  );
  assert.equal(afterRelease?.available_units, 5);
  assert.equal(afterRelease?.reserved_units, 0);

  // New request -> approve_reserve -> issue_complete -> available 3, reserved 0
  const req2 = await createBloodBankRequestAtomically(db, {
    bloodBankId: b1.bloodBankId,
    urgentRequestId: null,
    patientId: null,
    patientName: 'Asha',
    bloodGroup: 'O+',
    bloodComponent: 'Whole Blood',
    unitsRequired: 2,
    hospital: 'Care Hospital',
    contactPerson: 'Suresh',
    contactPhone: '9876500000',
    urgencyLevel: 'High',
    notes: '',
    nowIso,
  });
  assert.equal(req2.ok, true);
  if (!req2.ok) return;

  await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req2.requestId,
    action: 'approve_reserve',
    staffNote: '',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });

  // Cannot issue while status is temporarily_unavailable
  await updateBloodBankInventoryAtomically(db, {
    bloodBankId: b1.bloodBankId,
    bloodGroup: 'O+',
    action: 'status',
    inventoryStatus: 'temporarily_unavailable',
    note: 'Hold',
    updatedBy: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  const blockedIssue = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req2.requestId,
    action: 'issue_complete',
    staffNote: '',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  assert.equal(blockedIssue.ok, false);

  await updateBloodBankInventoryAtomically(db, {
    bloodBankId: b1.bloodBankId,
    bloodGroup: 'O+',
    action: 'status',
    inventoryStatus: 'available',
    note: 'Released hold',
    updatedBy: 'Dr. One',
    nowIso,
    todayDate: today,
  });

  const issued = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req2.requestId,
    action: 'issue_complete',
    staffNote: 'Handed over',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  assert.equal(issued.ok && issued.requestStatus, 'completed');
  const afterIssue = (await getBankInventory(db, b1.bloodBankId, new Date(nowIso))).find(
    (r) => r.blood_group === 'O+'
  );
  assert.equal(afterIssue?.available_units, 3);
  assert.equal(afterIssue?.reserved_units, 0);

  // Reject leaves stock unchanged
  const req3 = await createBloodBankRequestAtomically(db, {
    bloodBankId: b1.bloodBankId,
    urgentRequestId: null,
    patientId: null,
    patientName: 'Deepak',
    bloodGroup: 'O+',
    bloodComponent: 'Whole Blood',
    unitsRequired: 1,
    hospital: 'Care Hospital',
    contactPerson: 'Suresh',
    contactPhone: '9876500001',
    urgencyLevel: 'Moderate',
    notes: '',
    nowIso,
  });
  assert.equal(req3.ok, true);
  if (!req3.ok) return;
  const rejected = await processBloodBankRequestActionAtomically(db, {
    bloodBankId: b1.bloodBankId,
    requestId: req3.requestId,
    action: 'reject',
    staffNote: 'Reserved for emergency',
    actorLabel: 'Dr. One',
    nowIso,
    todayDate: today,
  });
  assert.equal(rejected.ok && rejected.requestStatus, 'rejected');
  assert.equal(
    (await getBankInventory(db, b1.bloodBankId, new Date(nowIso))).find(
      (r) => r.blood_group === 'O+'
    )?.available_units,
    3
  );
});

test('8. Freshness, expiry, directions URL, tel sanitization, and isolated push payload', async () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  assert.equal(getInventoryFreshness(null, now).state, 'unconfirmed');
  assert.equal(getInventoryFreshness('2026-12-17T10:00:00.000Z', now).state, 'recent');
  assert.equal(getInventoryFreshness('2026-12-15T10:00:00.000Z', now).isOutdated, true);

  assert.equal(isInventoryExpired('2026-12-16', '2026-12-17'), true);
  assert.equal(isInventoryExpired('2026-12-17', '2026-12-17'), false);
  assert.equal(
    getEffectiveAvailableUnits(
      { available_units: 10, inventory_status: 'available', expiry_date: '2026-12-16' },
      '2026-12-17'
    ),
    0
  );
  assert.equal(
    getInventoryDisplayState(
      {
        available_units: 2,
        reserved_units: 0,
        inventory_status: 'available',
        expiry_date: '2026-12-30',
        last_updated: now.toISOString(),
      },
      '2026-12-17'
    ),
    'low_stock'
  );

  assert.equal(
    buildDirectionsUrl(12.9716, 77.5946),
    'https://www.google.com/maps/dir/?api=1&destination=12.9716%2C77.5946'
  );
  assert.equal(buildDirectionsUrl(91, 0), null);
  assert.equal(sanitizeTelHref('+91 (80) 4123-4567;ext=1'), 'tel:+9180412345671');

  const push = buildBloodBankRequestPushPayload({
    requestId: 42,
    bloodGroup: 'A-',
    bloodComponent: 'Platelets',
    unitsRequired: 2,
    hospital: 'Mercy Hospital',
    urgencyLevel: 'Critical',
  });
  assert.equal(push.audience, 'blood_bank');
  assert.equal(push.url, '/blood-bank/dashboard');
  assert.equal(push.body.includes('Mercy Hospital'), true);

  // Blood bank FCM token upsert enforces 20-token cap per bank
  const db = await createTestDb();
  const reg = await registerBloodBankAtomically(db, {
    ...VALID_REG_INPUT,
    registrationNumber: 'KA/BB/301',
    authorizedPerson: 'Dr. Push',
    email: 'push@example.org',
    operatingHours: '',
    passwordHash: hashPassword('StrongPassword123!'),
    nowIso: now.toISOString(),
  });
  assert.equal(reg.ok, true);
  if (!reg.ok) return;
  for (let i = 0; i < 25; i += 1) {
    await upsertBloodBankFcmToken(
      db,
      reg.bloodBankId,
      `token_${String(i).padStart(40, '0')}`,
      `Device ${i}`,
      new Date(now.getTime() + i * 1000).toISOString()
    );
  }
  const tokenCount = (
    await db.get<{ c: number }>('SELECT COUNT(*) as c FROM blood_bank_fcm_tokens WHERE blood_bank_id = ?', [
      reg.bloodBankId,
    ])
  )!.c;
  assert.equal(tokenCount, 20);
});
