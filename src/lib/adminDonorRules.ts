import {
  BLOOD_GROUPS,
  formatLocalDate,
  isValidBloodGroup,
  isValidEmail,
  isValidPhone,
  type AvailabilityStatus,
  type BloodGroup,
  type ValidationResult,
} from './bloodRules.ts';
import { isValidIsoDate, isValidPincode } from './bloodBankRules.ts';

export const DONOR_GENDERS = ['Male', 'Female', 'Other', 'Prefer not to say'] as const;
export type DonorGender = (typeof DONOR_GENDERS)[number];

export const DONOR_ACCOUNT_STATUSES = ['active', 'deactivated'] as const;
export type DonorAccountStatus = (typeof DONOR_ACCOUNT_STATUSES)[number];

export const MIN_DONOR_AGE = 18;
export const MAX_DONOR_AGE = 65;
export const MIN_ADMIN_DONOR_PASSWORD_LENGTH = 8;

export interface AdminDonorFormInput {
  name: string;
  email: string;
  phone: string;
  password?: string;
  blood_group: string;
  age?: number | string | null;
  gender?: string;
  address?: string;
  city: string;
  state?: string;
  pincode?: string;
  availability?: string;
  last_donation_date?: string | null;
  can_donate_platelets?: boolean;
}

export interface NormalizedAdminDonorInput {
  name: string;
  email: string;
  phone: string;
  password: string;
  blood_group: BloodGroup;
  age: number | null;
  gender: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  availability: AvailabilityStatus;
  last_donation_date: string | null;
  can_donate_platelets: boolean;
}

export interface AdminDonorRecord {
  id: number;
  user_id: number;
  name: string;
  email: string;
  phone: string;
  blood_group: BloodGroup;
  age: number | null;
  gender: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  availability: AvailabilityStatus;
  last_donation_date: string | null;
  can_donate_platelets: boolean;
  account_status: DonorAccountStatus;
  deactivated_at: string | null;
  deactivation_reason: string;
  created_by_admin: boolean;
  created_at: string | null;
  updated_at: string | null;
  active_device_count: number;
  response_count: number;
}

export interface AdminDonorSummary {
  total: number;
  active: number;
  available: number;
  deactivated: number;
}

export interface AdminDonorFilterInput {
  search?: string;
  blood_group?: string;
  city?: string;
  availability?: string;
  account_status?: string;
}

export function isValidDonorGender(value: string): value is DonorGender {
  return (DONOR_GENDERS as readonly string[]).includes(value.trim());
}

export function isValidDonorAccountStatus(value: string): value is DonorAccountStatus {
  return (DONOR_ACCOUNT_STATUSES as readonly string[]).includes(value.trim());
}

export function sanitizeSingleLine(value: unknown, maxLen = 200): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validateAdminDonorInput(
  input: AdminDonorFormInput,
  mode: 'create' | 'update',
  todayDate: string = formatLocalDate()
): ValidationResult & { normalized?: NormalizedAdminDonorInput } {
  const name = sanitizeSingleLine(input.name, 120);
  const email = sanitizeSingleLine(input.email, 160).toLowerCase();
  const phone = sanitizeSingleLine(input.phone, 32);
  const password = String(input.password ?? '').trim();
  const bloodGroup = sanitizeSingleLine(input.blood_group, 8).toUpperCase();
  const gender = sanitizeSingleLine(input.gender, 40);
  const address = sanitizeSingleLine(input.address, 250);
  const city = sanitizeSingleLine(input.city, 100);
  const state = sanitizeSingleLine(input.state, 100);
  const pincode = sanitizeSingleLine(input.pincode, 16);
  const rawAvailability = sanitizeSingleLine(input.availability ?? 'Available', 24);
  const rawLastDonation = sanitizeSingleLine(input.last_donation_date ?? '', 20);
  const canDonatePlatelets = Boolean(input.can_donate_platelets);

  if (name.length < 2) {
    return { valid: false, error: 'Please enter the donor’s full name (at least 2 characters).' };
  }
  if (!isValidEmail(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!isValidPhone(phone)) {
    return { valid: false, error: 'Please enter a valid phone number (7 to 15 digits).' };
  }
  if (mode === 'create' || password.length > 0) {
    if (password.length < MIN_ADMIN_DONOR_PASSWORD_LENGTH || password.length > 128) {
      return {
        valid: false,
        error: `Password must be between ${MIN_ADMIN_DONOR_PASSWORD_LENGTH} and 128 characters.`,
      };
    }
  }
  if (!isValidBloodGroup(bloodGroup)) {
    return {
      valid: false,
      error: `Please select a valid blood group (${BLOOD_GROUPS.join(', ')}).`,
    };
  }

  let age: number | null = null;
  const rawAge = input.age === null || input.age === undefined ? '' : String(input.age).trim();
  if (rawAge === '') {
    if (mode === 'create') {
      return {
        valid: false,
        error: `Please enter the donor’s age (${MIN_DONOR_AGE} to ${MAX_DONOR_AGE}).`,
      };
    }
  } else {
    const parsedAge = Number(rawAge);
    if (!Number.isInteger(parsedAge) || parsedAge < MIN_DONOR_AGE || parsedAge > MAX_DONOR_AGE) {
      return {
        valid: false,
        error: `Donor age must be a whole number between ${MIN_DONOR_AGE} and ${MAX_DONOR_AGE}.`,
      };
    }
    age = parsedAge;
  }

  if (gender === '') {
    if (mode === 'create') {
      return { valid: false, error: 'Please select a gender.' };
    }
  } else if (!isValidDonorGender(gender)) {
    return {
      valid: false,
      error: `Please select a valid gender (${DONOR_GENDERS.join(', ')}).`,
    };
  }

  if (address === '') {
    if (mode === 'create') {
      return { valid: false, error: 'Please enter the donor’s street address.' };
    }
  } else if (address.length < 4) {
    return { valid: false, error: 'Address must be at least 4 characters.' };
  }

  if (city.length < 2) {
    return { valid: false, error: 'Please enter the city (at least 2 characters).' };
  }

  if (state === '') {
    if (mode === 'create') {
      return { valid: false, error: 'Please enter the state.' };
    }
  } else if (state.length < 2) {
    return { valid: false, error: 'State must be at least 2 characters.' };
  }

  if (pincode === '') {
    if (mode === 'create') {
      return { valid: false, error: 'Please enter the PIN code.' };
    }
  } else if (!isValidPincode(pincode)) {
    return { valid: false, error: 'Please enter a valid PIN / postal code (4 to 10 characters).' };
  }

  if (rawAvailability !== 'Available' && rawAvailability !== 'Unavailable') {
    return { valid: false, error: 'Availability status must be Available or Unavailable.' };
  }

  let lastDonationDate: string | null = null;
  if (rawLastDonation !== '') {
    if (!isValidIsoDate(rawLastDonation)) {
      return { valid: false, error: 'Last donation date must be a valid YYYY-MM-DD date.' };
    }
    if (rawLastDonation > todayDate) {
      return { valid: false, error: 'Last donation date cannot be in the future.' };
    }
    lastDonationDate = rawLastDonation;
  }

  return {
    valid: true,
    normalized: {
      name,
      email,
      phone,
      password,
      blood_group: bloodGroup,
      age,
      gender,
      address,
      city,
      state,
      pincode,
      availability: rawAvailability,
      last_donation_date: lastDonationDate,
      can_donate_platelets: canDonatePlatelets,
    },
  };
}
