import {
  BLOOD_COMPONENTS,
  BLOOD_GROUPS,
  isValidBloodComponent,
  isValidBloodGroup,
  isValidEmail,
  isValidPhone,
  isValidUrgencyLevel,
  URGENCY_LEVELS,
  type BloodComponent,
  type BloodGroup,
  type UrgencyLevel,
  type ValidationResult,
} from './bloodRules.ts';

export const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const ACCOUNT_STATUSES = ['active', 'suspended'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const INVENTORY_STATUSES = [
  'available',
  'temporarily_unavailable',
  'unavailable',
] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];

export const INVENTORY_CHANGE_TYPES = [
  'initial',
  'add',
  'update',
  'donation',
  'issue',
  'reserve',
  'release',
  'status_change',
] as const;
export type InventoryChangeType = (typeof INVENTORY_CHANGE_TYPES)[number];

export const BLOOD_BANK_REQUEST_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'completed',
  'cancelled',
] as const;
export type BloodBankRequestStatus = (typeof BLOOD_BANK_REQUEST_STATUSES)[number];

export const LOW_STOCK_THRESHOLD = 3;
export const OUTDATED_INVENTORY_HOURS = 24;

export interface BloodBankRegistrationInput {
  name: string;
  registration_number: string;
  authorized_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number | string;
  longitude: number | string;
  operating_hours?: string;
  password: string;
}

export interface BloodBankProfileUpdateInput {
  name: string;
  authorized_person: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number | string;
  longitude: number | string;
  operating_hours?: string;
}

export type InventoryActionKind = 'add' | 'update' | 'donation' | 'issue' | 'status';

export interface InventoryUpdateInput {
  blood_group: string;
  action: InventoryActionKind;
  units?: number | string;
  inventory_status?: string;
  expiry_date?: string | null;
  note?: string;
}

export interface BloodBankRequestInput {
  blood_bank_id: number | string;
  urgent_request_id?: number | string | null;
  patient_name: string;
  blood_group: string;
  blood_component?: string;
  units_required: number | string;
  hospital: string;
  contact_person: string;
  contact_phone: string;
  urgency_level?: string;
  notes?: string;
}

export interface InventoryStockSnapshot {
  available_units: number;
  reserved_units: number;
  inventory_status: string;
  expiry_date: string | null;
  last_updated: string | null;
}

export type InventoryDisplayState =
  | 'unconfirmed'
  | 'expired'
  | 'unavailable'
  | 'temporarily_unavailable'
  | 'out_of_stock'
  | 'low_stock'
  | 'available';

export interface InventoryFreshness {
  state: 'unconfirmed' | 'outdated' | 'recent';
  isOutdated: boolean;
  label: string;
  hoursOld: number | null;
}

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function isValidPincode(pincode: string): boolean {
  const trimmed = pincode.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 -]{2,8}[A-Za-z0-9]$/.test(trimmed);
}

export function isValidRegistrationNumber(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length >= 3 && trimmed.length <= 64 && /^[A-Za-z0-9/_-]+$/.test(trimmed);
}

export function normalizeRegistrationNumber(value: string): string {
  return value.trim().toUpperCase();
}

export function parseCoordinate(
  raw: number | string | null | undefined,
  min: number,
  max: number
): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function validateBloodBankRegistration(
  input: BloodBankRegistrationInput
): ValidationResult {
  if (!input.name || input.name.trim().length < 2 || input.name.trim().length > 150) {
    return { valid: false, error: 'Please enter the blood bank name (2 to 150 characters).' };
  }
  if (!input.registration_number || !isValidRegistrationNumber(input.registration_number)) {
    return {
      valid: false,
      error:
        'Please enter a valid registration/license number (3 to 64 letters, numbers, -, _, or /).',
    };
  }
  if (!input.authorized_person || input.authorized_person.trim().length < 2) {
    return { valid: false, error: 'Please enter the authorized person’s full name.' };
  }
  if (!input.email || !isValidEmail(input.email)) {
    return { valid: false, error: 'Please enter a valid official email address.' };
  }
  if (!input.phone || !isValidPhone(input.phone)) {
    return { valid: false, error: 'Please enter a valid contact number (7 to 15 digits).' };
  }
  if (!input.address || input.address.trim().length < 5) {
    return { valid: false, error: 'Please enter the complete street address.' };
  }
  if (!input.city || input.city.trim().length < 2) {
    return { valid: false, error: 'Please enter the city.' };
  }
  if (!input.state || input.state.trim().length < 2) {
    return { valid: false, error: 'Please enter the state.' };
  }
  if (!input.pincode || !isValidPincode(input.pincode)) {
    return { valid: false, error: 'Please enter a valid PIN / postal code (4 to 10 characters).' };
  }
  const lat = parseCoordinate(input.latitude, -90, 90);
  if (lat === null) {
    return { valid: false, error: 'Latitude must be a valid number between -90 and 90.' };
  }
  const lng = parseCoordinate(input.longitude, -180, 180);
  if (lng === null) {
    return { valid: false, error: 'Longitude must be a valid number between -180 and 180.' };
  }
  if (input.operating_hours && input.operating_hours.trim().length > 120) {
    return { valid: false, error: 'Operating hours must be 120 characters or fewer.' };
  }
  if (!input.password || input.password.trim().length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  return { valid: true };
}

export function validateBloodBankProfileUpdate(
  input: BloodBankProfileUpdateInput
): ValidationResult {
  if (!input.name || input.name.trim().length < 2 || input.name.trim().length > 150) {
    return { valid: false, error: 'Please enter the blood bank name (2 to 150 characters).' };
  }
  if (!input.authorized_person || input.authorized_person.trim().length < 2) {
    return { valid: false, error: 'Please enter the authorized person’s full name.' };
  }
  if (!input.phone || !isValidPhone(input.phone)) {
    return { valid: false, error: 'Please enter a valid contact number (7 to 15 digits).' };
  }
  if (!input.address || input.address.trim().length < 5) {
    return { valid: false, error: 'Please enter the complete street address.' };
  }
  if (!input.city || input.city.trim().length < 2) {
    return { valid: false, error: 'Please enter the city.' };
  }
  if (!input.state || input.state.trim().length < 2) {
    return { valid: false, error: 'Please enter the state.' };
  }
  if (!input.pincode || !isValidPincode(input.pincode)) {
    return { valid: false, error: 'Please enter a valid PIN / postal code (4 to 10 characters).' };
  }
  if (parseCoordinate(input.latitude, -90, 90) === null) {
    return { valid: false, error: 'Latitude must be a valid number between -90 and 90.' };
  }
  if (parseCoordinate(input.longitude, -180, 180) === null) {
    return { valid: false, error: 'Longitude must be a valid number between -180 and 180.' };
  }
  if (input.operating_hours && input.operating_hours.trim().length > 120) {
    return { valid: false, error: 'Operating hours must be 120 characters or fewer.' };
  }
  return { valid: true };
}

export function isValidInventoryStatus(value: string): value is InventoryStatus {
  return (INVENTORY_STATUSES as readonly string[]).includes(value);
}

export function validateInventoryUpdate(input: InventoryUpdateInput): ValidationResult {
  if (!input.blood_group || !isValidBloodGroup(input.blood_group)) {
    return { valid: false, error: 'Please select a valid blood group.' };
  }
  const allowedActions: InventoryActionKind[] = ['add', 'update', 'donation', 'issue', 'status'];
  if (!allowedActions.includes(input.action)) {
    return { valid: false, error: 'Unsupported inventory update action.' };
  }

  if (input.action === 'status') {
    if (!input.inventory_status || !isValidInventoryStatus(input.inventory_status)) {
      return {
        valid: false,
        error: 'Inventory status must be available, temporarily_unavailable, or unavailable.',
      };
    }
  } else {
    const rawUnits = input.units;
    if (rawUnits === undefined || rawUnits === null || String(rawUnits).trim() === '') {
      return { valid: false, error: 'Please enter the number of units.' };
    }
    const units = Number(rawUnits);
    if (!Number.isInteger(units)) {
      return { valid: false, error: 'Units must be a whole number.' };
    }
    if (input.action === 'update') {
      if (units < 0 || units > 10000) {
        return { valid: false, error: 'Available units must be between 0 and 10,000.' };
      }
    } else if (units < 1 || units > 10000) {
      return { valid: false, error: 'Units for this operation must be between 1 and 10,000.' };
    }
  }

  if (input.inventory_status && !isValidInventoryStatus(input.inventory_status)) {
    return { valid: false, error: 'Invalid inventory status.' };
  }

  if (input.expiry_date !== undefined && input.expiry_date !== null && input.expiry_date !== '') {
    if (!isValidIsoDate(input.expiry_date)) {
      return { valid: false, error: 'Expiry date must be a valid YYYY-MM-DD date.' };
    }
  }

  if (input.note && input.note.trim().length > 240) {
    return { valid: false, error: 'Audit note must be 240 characters or fewer.' };
  }

  return { valid: true };
}

export function validateBloodBankRequestInput(input: BloodBankRequestInput): ValidationResult {
  const bankId = Number(input.blood_bank_id);
  if (!Number.isInteger(bankId) || bankId <= 0) {
    return { valid: false, error: 'Please select a valid verified blood bank.' };
  }
  if (!input.patient_name || input.patient_name.trim().length < 2) {
    return { valid: false, error: 'Please enter the patient name.' };
  }
  if (!input.blood_group || !isValidBloodGroup(input.blood_group)) {
    return { valid: false, error: 'Please select a valid blood group.' };
  }
  const component = (input.blood_component ?? 'Whole Blood').trim();
  if (!isValidBloodComponent(component)) {
    return {
      valid: false,
      error: `Blood component must be one of: ${BLOOD_COMPONENTS.join(', ')}.`,
    };
  }
  const units = Number(input.units_required);
  if (!Number.isInteger(units) || units < 1 || units > 20) {
    return { valid: false, error: 'Units required must be a whole number between 1 and 20.' };
  }
  if (!input.hospital || input.hospital.trim().length < 2) {
    return { valid: false, error: 'Please enter the hospital name.' };
  }
  if (!input.contact_person || input.contact_person.trim().length < 2) {
    return { valid: false, error: 'Please enter a contact person name.' };
  }
  if (!input.contact_phone || !isValidPhone(input.contact_phone)) {
    return { valid: false, error: 'Please enter a valid contact phone number (7 to 15 digits).' };
  }
  const urgency = (input.urgency_level ?? 'High').trim();
  if (!isValidUrgencyLevel(urgency)) {
    return {
      valid: false,
      error: `Urgency level must be one of: ${URGENCY_LEVELS.join(', ')}.`,
    };
  }
  if (input.notes && input.notes.trim().length > 400) {
    return { valid: false, error: 'Notes must be 400 characters or fewer.' };
  }
  return { valid: true };
}

export function isInventoryExpired(
  expiryDate: string | null | undefined,
  todayDate: string
): boolean {
  if (!isValidIsoDate(expiryDate)) return false;
  return expiryDate.trim() < todayDate;
}

/**
 * Returns units truly available for allocation.
 * Expired, unavailable, temporarily unavailable, and reserved units are NEVER
 * counted as available stock (reserved_units are already tracked separately).
 */
export function getEffectiveAvailableUnits(
  row: Pick<InventoryStockSnapshot, 'available_units' | 'inventory_status' | 'expiry_date'>,
  todayDate: string
): number {
  if (
    row.inventory_status === 'unavailable' ||
    row.inventory_status === 'temporarily_unavailable'
  ) {
    return 0;
  }
  if (isInventoryExpired(row.expiry_date, todayDate)) {
    return 0;
  }
  const units = Number(row.available_units);
  if (!Number.isFinite(units) || units <= 0) return 0;
  return Math.floor(units);
}

export function getInventoryDisplayState(
  row: InventoryStockSnapshot,
  todayDate: string
): InventoryDisplayState {
  if (row.inventory_status === 'unavailable') return 'unavailable';
  if (row.inventory_status === 'temporarily_unavailable') return 'temporarily_unavailable';
  if (isInventoryExpired(row.expiry_date, todayDate) && row.available_units > 0) return 'expired';
  if (isInventoryExpired(row.expiry_date, todayDate)) return 'expired';
  if (!row.last_updated && row.available_units === 0 && row.reserved_units === 0) {
    return 'unconfirmed';
  }
  const effective = getEffectiveAvailableUnits(row, todayDate);
  if (effective === 0) return 'out_of_stock';
  if (effective <= LOW_STOCK_THRESHOLD) return 'low_stock';
  return 'available';
}

export function getInventoryFreshness(
  lastUpdated: string | null | undefined,
  now: Date = new Date()
): InventoryFreshness {
  if (!lastUpdated) {
    return {
      state: 'unconfirmed',
      isOutdated: true,
      label: 'Unconfirmed (not yet updated)',
      hoursOld: null,
    };
  }
  const parsed = new Date(lastUpdated);
  if (Number.isNaN(parsed.getTime())) {
    return {
      state: 'unconfirmed',
      isOutdated: true,
      label: 'Unconfirmed update date',
      hoursOld: null,
    };
  }
  const diffMs = Math.max(0, now.getTime() - parsed.getTime());
  const hoursOld = diffMs / 3_600_000;
  if (hoursOld > OUTDATED_INVENTORY_HOURS) {
    const days = Math.floor(hoursOld / 24);
    const label =
      days >= 1
        ? `Outdated (${days} ${days === 1 ? 'day' : 'days'} ago)`
        : 'Outdated (over 24h ago)';
    return { state: 'outdated', isOutdated: true, label, hoursOld: Math.round(hoursOld * 10) / 10 };
  }
  if (hoursOld < 1) {
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    return {
      state: 'recent',
      isOutdated: false,
      label: `Updated ${mins} min ago`,
      hoursOld: Math.round(hoursOld * 10) / 10,
    };
  }
  const roundedHours = Math.round(hoursOld);
  return {
    state: 'recent',
    isOutdated: false,
    label: `Updated ${roundedHours} ${roundedHours === 1 ? 'hr' : 'hrs'} ago`,
    hoursOld: Math.round(hoursOld * 10) / 10,
  };
}

export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function buildDirectionsUrl(latitude: number, longitude: number): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${latitude},${longitude}`
  )}`;
}

export function sanitizeTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return cleaned ? `tel:${cleaned}` : '#';
}

export function isPubliclyVisibleBloodBank(
  verificationStatus: string,
  accountStatus: string
): boolean {
  return verificationStatus === 'verified' && accountStatus === 'active';
}

export function formatChangeTypeLabel(changeType: string): string {
  switch (changeType) {
    case 'add':
      return 'Units Added';
    case 'update':
      return 'Stock Adjusted';
    case 'donation':
      return 'Donation Recorded';
    case 'issue':
      return 'Units Issued';
    case 'reserve':
      return 'Units Reserved';
    case 'release':
      return 'Reservation Released';
    case 'status_change':
      return 'Status Updated';
    case 'initial':
      return 'Initialized';
    default:
      return changeType;
  }
}

export function formatInventoryStatusLabel(state: InventoryDisplayState): string {
  switch (state) {
    case 'available':
      return 'Available';
    case 'low_stock':
      return 'Low Stock';
    case 'out_of_stock':
      return 'Out of Stock';
    case 'expired':
      return 'Expired';
    case 'unavailable':
      return 'Unavailable';
    case 'temporarily_unavailable':
      return 'Temporarily Unavailable';
    case 'unconfirmed':
      return 'Unconfirmed';
  }
}

/**
 * Data-only FCM payload targeted strictly to a blood bank's registered devices.
 * Omits patient name and phone number so lock-screen alerts preserve privacy.
 */
export function buildBloodBankRequestPushPayload(params: {
  requestId: number;
  bloodGroup: BloodGroup;
  bloodComponent: BloodComponent;
  unitsRequired: number;
  hospital: string;
  urgencyLevel: UrgencyLevel;
}): Record<string, string> {
  const units = Number(params.unitsRequired) || 1;
  const unitLabel = units === 1 ? 'unit' : 'units';
  const componentLabel =
    params.bloodComponent === 'Whole Blood' ? 'Blood' : params.bloodComponent;
  const title = `New Blood Request: ${params.bloodGroup} ${componentLabel}`;
  const body = `${units} ${unitLabel} requested for ${params.hospital.trim()} (${params.urgencyLevel}). Review and respond in your blood bank dashboard.`;

  return {
    audience: 'blood_bank',
    title,
    body,
    requestId: String(params.requestId),
    bloodGroup: params.bloodGroup,
    bloodComponent: params.bloodComponent,
    unitsRequired: String(units),
    urgencyLevel: params.urgencyLevel,
    url: '/blood-bank/dashboard',
  };
}

export const ORDERED_BLOOD_GROUPS: readonly BloodGroup[] = BLOOD_GROUPS;
