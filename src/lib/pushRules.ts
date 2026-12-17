import type { BloodComponent, BloodGroup } from './bloodRules.ts';

export interface PublicFirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId: string;
  appId: string;
}

export interface PublicPushConfigResult {
  configured: boolean;
  config: PublicFirebaseConfig | null;
  vapidKey: string | null;
}

export type AdminFirebaseCredentialConfig =
  | {
      mode: 'service_account';
      projectId: string;
      clientEmail: string;
      privateKey: string;
    }
  | {
      mode: 'adc';
      projectId: string;
    }
  | {
      mode: 'none';
    };

export interface DonorNotificationCandidate {
  role: string;
  accountStatus?: string;
  availability: string;
  donorBloodGroup: string;
  donorCanDonatePlatelets: boolean;
  requestBloodGroup: BloodGroup;
  requestComponent: BloodComponent;
}

export interface UrgentPushRequestData {
  id: number;
  patient_blood_group: BloodGroup;
  blood_component: BloodComponent;
  units_required: number;
  hospital_name: string;
  city: string;
  urgency_level: string;
}

const PERMANENT_FCM_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

function readEnvString(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  if (/^(MY|YOUR)_[A-Z0-9_]+$/.test(trimmed)) return '';
  return trimmed;
}

export const NOTIFICATION_EXPLANATION_TEXT =
  'Blood Donor Finder uses browser notifications to alert you about urgent blood requests matching your blood group. You must enable notifications to register as a donor.';

export const NOTIFICATION_DENIED_ERROR =
  'Browser notification permission is required to register as a donor. Please enable notifications in your browser settings and try again.';

export const NOTIFICATION_UNSUPPORTED_ERROR =
  'This browser does not support Firebase push notifications. Please use a supported browser over HTTPS to register as a donor.';

export const NOTIFICATION_UNCONFIGURED_ERROR =
  'Firebase Cloud Messaging is not configured on the server yet. Donor registration requires active push notification settings.';

export const NOTIFICATION_TOKEN_FAILED_ERROR =
  'Unable to initialize Firebase notifications or generate a push token for this browser. Your account was not created; please try again.';

export type SignupNotificationState =
  | 'checking'
  | 'unsupported'
  | 'unconfigured'
  | 'prompt'
  | 'denied'
  | 'granted'
  | 'ready';

export function isValidFcmToken(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 32 || trimmed.length > 4096) return false;
  return /^[A-Za-z0-9:._-]+$/.test(trimmed);
}

/**
 * Only prompt the browser when permission has not yet been decided ('default').
 * Never repeatedly prompt when already granted or blocked/denied.
 */
export function shouldPromptNotificationPermission(
  permission: 'default' | 'granted' | 'denied' | 'unsupported'
): boolean {
  return permission === 'default';
}

export function deriveSignupNotificationState(params: {
  checking: boolean;
  supported: boolean;
  webConfigured: boolean;
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  hasToken: boolean;
}): SignupNotificationState {
  if (params.checking) return 'checking';
  if (!params.supported || params.permission === 'unsupported') return 'unsupported';
  if (!params.webConfigured) return 'unconfigured';
  if (params.permission === 'denied') return 'denied';
  if (params.permission === 'granted') {
    return params.hasToken ? 'ready' : 'granted';
  }
  return 'prompt';
}

export function validateDonorPushRegistration(params: {
  notificationPermission: unknown;
  fcmToken: unknown;
}): { valid: true; token: string } | { valid: false; error: string } {
  const perm =
    typeof params.notificationPermission === 'string'
      ? params.notificationPermission.trim().toLowerCase()
      : '';
  if (perm !== 'granted') {
    return { valid: false, error: NOTIFICATION_DENIED_ERROR };
  }
  if (!isValidFcmToken(params.fcmToken)) {
    return {
      valid: false,
      error:
        'A valid Firebase push notification token is required to complete donor registration. Please enable notifications and try again.',
    };
  }
  return { valid: true, token: params.fcmToken.trim() };
}

/**
 * Push notification targeting rule:
 * - Must be a registered donor with availability strictly set to 'Available'.
 * - Registered blood group must strictly match the requested blood group
 *   (e.g., an O+ request notifies O+ donors only, not O-, A+, etc.).
 * - For Platelets requests, donor must also be marked eligible for platelets.
 */
export function shouldNotifyDonor(candidate: DonorNotificationCandidate): boolean {
  if (candidate.role !== 'donor') return false;
  if (candidate.accountStatus !== undefined && candidate.accountStatus !== 'active') return false;
  if (candidate.availability !== 'Available') return false;
  if (candidate.donorBloodGroup.trim().toUpperCase() !== candidate.requestBloodGroup.toUpperCase()) {
    return false;
  }
  if (candidate.requestComponent === 'Platelets' && !candidate.donorCanDonatePlatelets) {
    return false;
  }
  return true;
}

/**
 * Builds a data-only FCM payload (all string values).
 * Intentionally omits patient name and phone number so lock-screen alerts
 * remain safe when a donor is logged out or on a shared device.
 */
export function buildUrgentPushPayload(request: UrgentPushRequestData): Record<string, string> {
  const units = Number(request.units_required) || 1;
  const unitLabel = units === 1 ? 'unit' : 'units';
  const componentLabel =
    request.blood_component === 'Whole Blood' ? 'Blood' : request.blood_component;
  const urgencyPrefix = request.urgency_level === 'Critical' ? 'Critical' : 'Urgent';

  const title = `${urgencyPrefix}: ${request.patient_blood_group} ${componentLabel} Needed`;
  const body = `${units} ${unitLabel} required at ${request.hospital_name.trim()}, ${request.city.trim()}. Tap to view and respond.`;

  return {
    title,
    body,
    requestId: String(request.id),
    bloodGroup: request.patient_blood_group,
    bloodComponent: request.blood_component,
    unitsRequired: String(units),
    hospitalName: request.hospital_name.trim(),
    city: request.city.trim(),
    urgencyLevel: request.urgency_level,
    url: '/urgent-request',
  };
}

export function isPermanentFcmError(code: string | undefined): boolean {
  if (!code) return false;
  return PERMANENT_FCM_ERROR_CODES.has(code);
}

export function sanitizeNotificationUrl(url: unknown): string {
  if (typeof url !== 'string') return '/urgent-request';
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return '/urgent-request';
}

export function formatDeviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  let browser = 'Web Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = '';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} on ${os}` : browser;
}

export function extractPublicFirebaseConfig(
  env: Record<string, string | undefined>
): PublicPushConfigResult {
  const apiKey = readEnvString(env.VITE_FIREBASE_API_KEY || env.FIREBASE_WEB_API_KEY);
  const projectId = readEnvString(
    env.VITE_FIREBASE_PROJECT_ID || env.FIREBASE_WEB_PROJECT_ID || env.FIREBASE_PROJECT_ID
  );
  const messagingSenderId = readEnvString(
    env.VITE_FIREBASE_MESSAGING_SENDER_ID || env.FIREBASE_WEB_MESSAGING_SENDER_ID
  );
  const appId = readEnvString(env.VITE_FIREBASE_APP_ID || env.FIREBASE_WEB_APP_ID);
  const vapidKey = readEnvString(env.VITE_FIREBASE_VAPID_KEY || env.FIREBASE_VAPID_KEY);
  const authDomain = readEnvString(env.VITE_FIREBASE_AUTH_DOMAIN || env.FIREBASE_WEB_AUTH_DOMAIN);
  const storageBucket = readEnvString(
    env.VITE_FIREBASE_STORAGE_BUCKET || env.FIREBASE_WEB_STORAGE_BUCKET
  );

  if (!apiKey || !projectId || !messagingSenderId || !appId || !vapidKey) {
    return { configured: false, config: null, vapidKey: null };
  }

  const config: PublicFirebaseConfig = {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    messagingSenderId,
    appId,
  };
  if (storageBucket) {
    config.storageBucket = storageBucket;
  }

  return {
    configured: true,
    config,
    vapidKey,
  };
}

export function parseAdminFirebaseConfig(
  env: Record<string, string | undefined>
): AdminFirebaseCredentialConfig {
  const rawJson = readEnvString(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
      const clientEmail =
        typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
      const privateKey =
        typeof parsed.private_key === 'string'
          ? parsed.private_key.replace(/\\n/g, '\n').trim()
          : '';
      if (projectId && clientEmail && privateKey) {
        return { mode: 'service_account', projectId, clientEmail, privateKey };
      }
    } catch {
      // Invalid JSON falls through to discrete env vars or unconfigured state.
    }
  }

  const projectId = readEnvString(env.FIREBASE_PROJECT_ID);
  const clientEmail = readEnvString(env.FIREBASE_CLIENT_EMAIL);
  const privateKey = readEnvString(env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n');
  if (projectId && clientEmail && privateKey) {
    return { mode: 'service_account', projectId, clientEmail, privateKey };
  }

  if (readEnvString(env.FIREBASE_USE_ADC).toLowerCase() === 'true' && projectId) {
    return { mode: 'adc', projectId };
  }

  return { mode: 'none' };
}
