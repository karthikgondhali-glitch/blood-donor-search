import type { BloodComponent, BloodGroup, UrgencyLevel } from './bloodRules';
import type {
  AccountStatus,
  BloodBankRequestStatus,
  InventoryDisplayState,
  InventoryFreshness,
  InventoryStatus,
  VerificationStatus,
} from './bloodBankRules';

export interface PublicInventoryItem {
  blood_group: BloodGroup;
  effective_available_units: number;
  reserved_units: number;
  display_state: InventoryDisplayState;
  is_expired: boolean;
  expiry_date: string | null;
  last_updated: string | null;
}

export interface EnrichedInventoryItem extends PublicInventoryItem {
  id: number;
  blood_bank_id: number;
  available_units: number;
  inventory_status: InventoryStatus;
  updated_by: string;
  freshness: InventoryFreshness;
}

export interface PublicBloodBank {
  id: number;
  name: string;
  registration_number?: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  operating_hours: string;
  verification_status: 'verified';
  verified_at: string | null;
  distance_km: number | null;
  total_available_units: number;
  last_inventory_update: string | null;
  freshness: InventoryFreshness;
  matching_group_units: number | null;
  inventory: PublicInventoryItem[];
}

export interface SentBloodBankRequestSummary {
  id: number;
  request_status: BloodBankRequestStatus;
  units_required: number;
  units_reserved: number;
  units_issued: number;
  updated_at: string;
}

export interface MatchingBloodBank extends PublicBloodBank {
  same_city: boolean;
  sent_request: SentBloodBankRequestSummary | null;
}

export interface BloodBankProfile {
  id: number;
  name: string;
  registration_number: string;
  authorized_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  operating_hours: string;
  verification_status: VerificationStatus;
  account_status: AccountStatus;
  review_note: string;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BloodBankRequestItem {
  id: number;
  urgent_request_id: number | null;
  patient_id: number | null;
  blood_bank_id: number;
  patient_name: string;
  blood_group: BloodGroup;
  blood_component: BloodComponent;
  units_required: number;
  units_reserved: number;
  units_issued: number;
  hospital: string;
  contact_person: string;
  contact_phone: string;
  urgency_level: UrgencyLevel;
  notes: string;
  staff_note: string;
  request_status: BloodBankRequestStatus;
  created_at: string;
  updated_at: string;
}

export interface InventoryHistoryItem {
  id: number;
  blood_bank_id: number;
  blood_bank_name?: string;
  blood_group: BloodGroup;
  change_type: string;
  units_changed: number;
  previous_units: number;
  updated_units: number;
  reserved_delta: number;
  note: string;
  updated_by: string;
  created_at: string;
}

export interface BloodBankNotificationItem {
  id: number;
  blood_bank_id: number;
  request_id: number | null;
  title: string;
  message: string;
  notification_type: string;
  is_read: boolean;
  created_at: string;
}

export interface BloodBankDashboardSummary {
  totalAvailableUnits: number;
  totalReservedUnits: number;
  pendingRequests: number;
  approvedRequests: number;
  completedRequests: number;
  rejectedRequests: number;
  unreadNotifications: number;
  latestInventoryUpdate: string | null;
  freshness: InventoryFreshness;
}

export interface AdminBloodBankItem extends BloodBankProfile {
  total_available_units: number;
  total_reserved_units: number;
  last_inventory_update: string | null;
  freshness: InventoryFreshness;
  request_count: number;
  inventory: EnrichedInventoryItem[];
}

export interface AdminActivityItem {
  id: number;
  blood_bank_id: number | null;
  blood_bank_name: string | null;
  actor_role: string;
  actor_label: string;
  action: string;
  details: string;
  created_at: string;
}

export function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Unknown';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

export function getInventoryStateBadgeClasses(state: InventoryDisplayState): string {
  switch (state) {
    case 'available':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'low_stock':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'expired':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'temporarily_unavailable':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'unavailable':
      return 'bg-gray-100 text-gray-700 border-gray-300';
    case 'out_of_stock':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'unconfirmed':
      return 'bg-gray-50 text-gray-600 border-gray-200';
  }
}

export function getRequestStatusBadgeClasses(status: BloodBankRequestStatus): string {
  switch (status) {
    case 'pending':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'approved':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'completed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'rejected':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'cancelled':
      return 'bg-gray-100 text-gray-700 border-gray-300';
  }
}

export function formatRequestStatusLabel(status: BloodBankRequestStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'approved':
      return 'Approved & Reserved';
    case 'completed':
      return 'Completed';
    case 'rejected':
      return 'Rejected';
    case 'cancelled':
      return 'Cancelled';
  }
}
