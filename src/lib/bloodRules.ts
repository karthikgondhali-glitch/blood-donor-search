export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const BLOOD_COMPONENTS = [
  'Whole Blood',
  'Red Blood Cells (RBC)',
  'Platelets',
  'Plasma',
] as const;

export type BloodComponent = (typeof BLOOD_COMPONENTS)[number];

export const URGENCY_LEVELS = ['Critical', 'High', 'Moderate'] as const;

export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export type RequestStatus = 'Pending' | 'Donor Accepted' | 'Fulfilled';

export type AvailabilityStatus = 'Available' | 'Unavailable';

export interface DonorRegistrationInput {
  name: string;
  email: string;
  password: string;
  blood_group: string;
  city: string;
  phone: string;
  availability?: string;
  can_donate_platelets?: boolean;
}

export interface SearcherRegistrationInput {
  name: string;
  email: string;
  password: string;
}

export interface UrgentRequestInput {
  patient_name: string;
  patient_blood_group: string;
  blood_component: string;
  units_required: number | string;
  hospital_name: string;
  hospital_address: string;
  city: string;
  contact_person_name: string;
  contact_phone: string;
  required_datetime: string;
  urgency_level: string;
  additional_info?: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface BloodCompatibilityInfo {
  group: BloodGroup;
  canDonateTo: string[];
  canReceiveFrom: string[];
  note: string;
}

const RBC_RECEIVE_FROM: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O+', 'O-'],
  'A-': ['A-', 'O-'],
  'A+': ['A+', 'A-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'AB-': ['AB-', 'A-', 'B-', 'O-'],
  'AB+': ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
};

const PLASMA_RECEIVE_FROM: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  'O+': ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'],
  'A-': ['A-', 'A+', 'AB-', 'AB+'],
  'A+': ['A+', 'A-', 'AB+', 'AB-'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B+', 'B-', 'AB+', 'AB-'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB+', 'AB-'],
};

const COMPATIBILITY_MAP: Record<BloodGroup, Omit<BloodCompatibilityInfo, 'group'>> = {
  'O-': {
    canDonateTo: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    canReceiveFrom: ['O-'],
    note: 'Universal red blood cell donor for emergency transfusions.',
  },
  'O+': {
    canDonateTo: ['O+', 'A+', 'B+', 'AB+'],
    canReceiveFrom: ['O+', 'O-'],
    note: 'Most common blood type; compatible with all Rh-positive recipients.',
  },
  'A-': {
    canDonateTo: ['A+', 'A-', 'AB+', 'AB-'],
    canReceiveFrom: ['A-', 'O-'],
    note: 'Valuable for A and AB recipients as well as platelet donations.',
  },
  'A+': {
    canDonateTo: ['A+', 'AB+'],
    canReceiveFrom: ['A+', 'A-', 'O+', 'O-'],
    note: 'Second most common blood type with steady hospital demand.',
  },
  'B-': {
    canDonateTo: ['B+', 'B-', 'AB+', 'AB-'],
    canReceiveFrom: ['B-', 'O-'],
    note: 'Rare Rh-negative group needed for B and AB patients.',
  },
  'B+': {
    canDonateTo: ['B+', 'AB+'],
    canReceiveFrom: ['B+', 'B-', 'O+', 'O-'],
    note: 'Supports B+ and AB+ transfusion recipients.',
  },
  'AB-': {
    canDonateTo: ['AB+', 'AB-'],
    canReceiveFrom: ['AB-', 'A-', 'B-', 'O-'],
    note: 'Rare group; universal plasma donor across blood types.',
  },
  'AB+': {
    canDonateTo: ['AB+'],
    canReceiveFrom: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    note: 'Universal red blood cell recipient; universal plasma donor.',
  },
};

export function isValidBloodGroup(value: string): value is BloodGroup {
  return (BLOOD_GROUPS as readonly string[]).includes(value.trim());
}

export function isValidBloodComponent(value: string): value is BloodComponent {
  return (BLOOD_COMPONENTS as readonly string[]).includes(value.trim());
}

export function isValidUrgencyLevel(value: string): value is UrgencyLevel {
  return (URGENCY_LEVELS as readonly string[]).includes(value.trim());
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/[\s\-()+]/g, '');
  return digits.length >= 7 && digits.length <= 15 && /^\d+$/.test(digits);
}

export function normalizeAvailability(value: string | undefined): AvailabilityStatus {
  return value === 'Unavailable' ? 'Unavailable' : 'Available';
}

export function formatLocalDate(now: Date = new Date(), tzOffsetMinutes?: number): string {
  const offset =
    typeof tzOffsetMinutes === 'number' &&
    Number.isInteger(tzOffsetMinutes) &&
    tzOffsetMinutes >= -840 &&
    tzOffsetMinutes <= 720
      ? tzOffsetMinutes
      : now.getTimezoneOffset();
  const shifted = new Date(now.getTime() - offset * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDateTimeBounds(todayDate: string): { min: string; max: string } {
  return {
    min: `${todayDate}T00:00`,
    max: `${todayDate}T23:59`,
  };
}

export function validateDonorRegistration(input: DonorRegistrationInput): ValidationResult {
  if (!input.name || input.name.trim().length < 2) {
    return { valid: false, error: 'Please enter your full name (at least 2 characters).' };
  }
  if (!input.email || !isValidEmail(input.email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!input.password || input.password.trim().length < 6) {
    return { valid: false, error: 'Password must be at least 6 characters.' };
  }
  if (!input.blood_group || !isValidBloodGroup(input.blood_group)) {
    return { valid: false, error: 'Please select a valid blood group.' };
  }
  if (!input.city || input.city.trim().length < 2) {
    return { valid: false, error: 'Please enter your city.' };
  }
  if (!input.phone || !isValidPhone(input.phone)) {
    return { valid: false, error: 'Please enter a valid phone number (7 to 15 digits).' };
  }
  return { valid: true };
}

export function validateSearcherRegistration(input: SearcherRegistrationInput): ValidationResult {
  if (!input.name || input.name.trim().length < 2) {
    return { valid: false, error: 'Please enter your full name (at least 2 characters).' };
  }
  if (!input.email || !isValidEmail(input.email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!input.password || input.password.trim().length < 6) {
    return { valid: false, error: 'Password must be at least 6 characters.' };
  }
  return { valid: true };
}

export function validateUrgentRequest(
  input: UrgentRequestInput,
  todayDate: string = formatLocalDate()
): ValidationResult {
  if (!input.patient_name || input.patient_name.trim().length < 2) {
    return { valid: false, error: 'Please enter the patient name (at least 2 characters).' };
  }
  if (!input.patient_blood_group || !isValidBloodGroup(input.patient_blood_group)) {
    return { valid: false, error: 'Please select a valid patient blood group.' };
  }
  if (!input.blood_component || !isValidBloodComponent(input.blood_component)) {
    return { valid: false, error: 'Please select the required blood component.' };
  }
  const units = Number(input.units_required);
  if (!Number.isInteger(units) || units < 1 || units > 20) {
    return { valid: false, error: 'Units required must be a whole number between 1 and 20.' };
  }
  if (!input.hospital_name || input.hospital_name.trim().length < 2) {
    return { valid: false, error: 'Please enter the hospital name.' };
  }
  if (!input.hospital_address || input.hospital_address.trim().length < 4) {
    return { valid: false, error: 'Please enter the hospital address.' };
  }
  if (!input.city || input.city.trim().length < 2) {
    return { valid: false, error: 'Please enter the city or location.' };
  }
  if (!input.contact_person_name || input.contact_person_name.trim().length < 2) {
    return { valid: false, error: 'Please enter a contact person name.' };
  }
  if (!input.contact_phone || !isValidPhone(input.contact_phone)) {
    return { valid: false, error: 'Please enter a valid contact phone number (7 to 15 digits).' };
  }
  const requiredDatetime = input.required_datetime?.trim() ?? '';
  if (!requiredDatetime) {
    return { valid: false, error: 'Please select the required date and time.' };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(requiredDatetime);
  if (!match) {
    return { valid: false, error: 'Please select a valid required date and time.' };
  }
  const [, yearStr, monthStr, dayStr, hourStr, minuteStr] = match;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = match[6] ? Number(match[6]) : 0;
  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    probe.getUTCHours() !== hour ||
    probe.getUTCMinutes() !== minute ||
    probe.getUTCSeconds() !== second
  ) {
    return { valid: false, error: 'Please select a valid required date and time.' };
  }
  const selectedDate = `${yearStr}-${monthStr}-${dayStr}`;
  if (selectedDate !== todayDate) {
    return { valid: false, error: `Required date must be today's date (${todayDate}).` };
  }
  if (!input.urgency_level || !isValidUrgencyLevel(input.urgency_level)) {
    return { valid: false, error: 'Please select an urgency level.' };
  }
  return { valid: true };
}

export function getCompatibleDonorGroups(
  patientGroup: BloodGroup,
  component: BloodComponent
): BloodGroup[] {
  if (component === 'Plasma') {
    return [...PLASMA_RECEIVE_FROM[patientGroup]];
  }
  if (component === 'Platelets') {
    // ABO-identical preferred, ABO-compatible plasma/RBC considerations verified by hospital
    return [...RBC_RECEIVE_FROM[patientGroup]];
  }
  // Whole Blood and Red Blood Cells (RBC)
  return [...RBC_RECEIVE_FROM[patientGroup]];
}

export function getBloodCompatibility(group: BloodGroup): BloodCompatibilityInfo {
  return {
    group,
    ...COMPATIBILITY_MAP[group],
  };
}

export function computeUpdatedRequestStatus(
  currentStatus: RequestStatus,
  acceptedCount: number
): RequestStatus {
  if (currentStatus === 'Fulfilled') return 'Fulfilled';
  return acceptedCount > 0 ? 'Donor Accepted' : 'Pending';
}

export function isSafeNextPath(nextPath: string | null | undefined): string {
  if (!nextPath) return '/dashboard';
  const trimmed = nextPath.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return '/dashboard';
}

export function buildAuthRedirectUrl(basePath: string, nextPath: string | null | undefined): string {
  if (!nextPath) return basePath;
  const trimmed = nextPath.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && trimmed !== '/dashboard') {
    return `${basePath}?next=${encodeURIComponent(trimmed)}`;
  }
  return basePath;
}
