import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOOD_GROUPS,
  buildAuthRedirectUrl,
  computeUpdatedRequestStatus,
  formatLocalDate,
  getBloodCompatibility,
  getCompatibleDonorGroups,
  getTodayDateTimeBounds,
  isSafeNextPath,
  isValidBloodGroup,
  isValidEmail,
  isValidPhone,
  normalizeAvailability,
  validateDonorRegistration,
  validateSearcherRegistration,
  validateUrgentRequest,
} from './bloodRules.ts';

test('supports all 8 ABO/Rh blood groups', () => {
  assert.equal(BLOOD_GROUPS.length, 8);
  assert.equal(isValidBloodGroup('O-'), true);
  assert.equal(isValidBloodGroup('AB+'), true);
  assert.equal(isValidBloodGroup('X+'), false);
});

test('validates email and phone formats', () => {
  assert.equal(isValidEmail('donor@example.org'), true);
  assert.equal(isValidEmail('bad-email'), false);
  assert.equal(isValidPhone('+91 98765 43210'), true);
  assert.equal(isValidPhone('123'), false);
});

test('normalizes availability strictly to Available or Unavailable', () => {
  assert.equal(normalizeAvailability('Unavailable'), 'Unavailable');
  assert.equal(normalizeAvailability('Available'), 'Available');
  assert.equal(normalizeAvailability(undefined), 'Available');
});

test('rejects incomplete donor registration without silent fallbacks', () => {
  const missingCity = validateDonorRegistration({
    name: 'Asha',
    email: 'asha@example.org',
    password: 'password123',
    blood_group: 'O+',
    city: '',
    phone: '9876543210',
  });
  assert.equal(missingCity.valid, false);

  const valid = validateDonorRegistration({
    name: 'Asha Rao',
    email: 'asha@example.org',
    password: 'password123',
    blood_group: 'O+',
    city: 'Bengaluru',
    phone: '9876543210',
    availability: 'Available',
  });
  assert.equal(valid.valid, true);
});

test('validates searcher registration inputs', () => {
  assert.equal(
    validateSearcherRegistration({ name: 'R', email: 'r@example.org', password: 'password123' }).valid,
    false
  );
  assert.equal(
    validateSearcherRegistration({ name: 'Ravi Kumar', email: 'ravi@example.org', password: 'password123' }).valid,
    true
  );
});

test('validates urgent blood request fields strictly', () => {
  const today = '2026-12-17';
  const baseRequest = {
    patient_name: 'Rohan Das',
    patient_blood_group: 'A+',
    blood_component: 'Platelets',
    units_required: 2,
    hospital_name: 'St. Martha Hospital',
    hospital_address: '12 MG Road',
    city: 'Bengaluru',
    contact_person_name: 'Anita Das',
    contact_phone: '9876543210',
    required_datetime: `${today}T10:00`,
    urgency_level: 'Critical',
    additional_info: 'Pre-surgery requirement',
  };

  assert.equal(validateUrgentRequest({ ...baseRequest, hospital_name: '' }, today).valid, false);
  assert.equal(validateUrgentRequest({ ...baseRequest, units_required: 0 }, today).valid, false);
  assert.equal(validateUrgentRequest(baseRequest, today).valid, true);
  assert.equal(validateUrgentRequest({ ...baseRequest, required_datetime: `${today}T23:59` }, today).valid, true);

  // Rejects past, future, empty, and malformed/impossible dates
  const yesterday = validateUrgentRequest({ ...baseRequest, required_datetime: '2026-12-16T23:59' }, today);
  assert.equal(yesterday.valid, false);
  assert.match(yesterday.error ?? '', /today/i);

  const tomorrow = validateUrgentRequest({ ...baseRequest, required_datetime: '2026-12-18T00:00' }, today);
  assert.equal(tomorrow.valid, false);
  assert.match(tomorrow.error ?? '', /today/i);

  assert.equal(validateUrgentRequest({ ...baseRequest, required_datetime: '' }, today).valid, false);
  assert.equal(validateUrgentRequest({ ...baseRequest, required_datetime: '2026-02-31T10:00' }, today).valid, false);
  assert.equal(validateUrgentRequest({ ...baseRequest, required_datetime: `${today}T25:00` }, today).valid, false);
});

test('formats local dates across timezone offsets and builds today-only datetime bounds', () => {
  const utcInstant = new Date('2026-12-18T04:00:00Z');
  assert.equal(formatLocalDate(utcInstant, 0), '2026-12-18');
  assert.equal(formatLocalDate(utcInstant, 480), '2026-12-17'); // UTC-8 (PST)
  assert.equal(formatLocalDate(new Date('2026-12-17T20:00:00Z'), -330), '2026-12-18'); // UTC+5:30 (IST)

  assert.deepEqual(getTodayDateTimeBounds('2026-12-17'), {
    min: '2026-12-17T00:00',
    max: '2026-12-17T23:59',
  });
});

test('computes compatible donor blood groups per component', () => {
  assert.deepEqual(getCompatibleDonorGroups('O-', 'Red Blood Cells (RBC)'), ['O-']);
  assert.deepEqual(getCompatibleDonorGroups('A+', 'Whole Blood'), ['A+', 'A-', 'O+', 'O-']);
  // Plasma compatibility is reversed ABO: AB+ only receives AB plasma, O can receive any
  assert.deepEqual(getCompatibleDonorGroups('AB+', 'Plasma'), ['AB+', 'AB-']);
  assert.equal(getCompatibleDonorGroups('O+', 'Plasma').length, 8);
});

test('updates request status cleanly on donor accept/reject', () => {
  assert.equal(computeUpdatedRequestStatus('Pending', 1), 'Donor Accepted');
  assert.equal(computeUpdatedRequestStatus('Donor Accepted', 0), 'Pending');
  assert.equal(computeUpdatedRequestStatus('Fulfilled', 0), 'Fulfilled');
});

test('returns accurate blood group compatibility', () => {
  const oNeg = getBloodCompatibility('O-');
  assert.equal(oNeg.canDonateTo.length, 8);
  assert.deepEqual(oNeg.canReceiveFrom, ['O-']);

  const abPos = getBloodCompatibility('AB+');
  assert.deepEqual(abPos.canDonateTo, ['AB+']);
  assert.equal(abPos.canReceiveFrom.length, 8);
});

test('prevents open redirects in next parameter', () => {
  assert.equal(isSafeNextPath('/donor/3'), '/donor/3');
  assert.equal(isSafeNextPath('https://evil.example.com'), '/dashboard');
  assert.equal(isSafeNextPath('//evil.example.com'), '/dashboard');
  assert.equal(isSafeNextPath(null), '/dashboard');
});

test('builds safe auth redirect URLs preserving valid next path', () => {
  assert.equal(buildAuthRedirectUrl('/register/searcher', '/donor/2'), '/register/searcher?next=%2Fdonor%2F2');
  assert.equal(buildAuthRedirectUrl('/login', 'https://evil.example.com'), '/login');
  assert.equal(buildAuthRedirectUrl('/login', null), '/login');
});
