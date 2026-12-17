import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage, type Messaging } from 'firebase/messaging';
import {
  NOTIFICATION_DENIED_ERROR,
  NOTIFICATION_TOKEN_FAILED_ERROR,
  NOTIFICATION_UNCONFIGURED_ERROR,
  NOTIFICATION_UNSUPPORTED_ERROR,
  sanitizeNotificationUrl,
  shouldPromptNotificationPermission,
  type PublicFirebaseConfig,
} from './pushRules';

export interface PushConfigResponse {
  configured: boolean;
  config: PublicFirebaseConfig | null;
  vapidKey: string | null;
}

export interface ForegroundUrgentAlert {
  audience: 'donor' | 'blood_bank';
  title: string;
  body: string;
  url: string;
  requestId: string;
  urgencyLevel: string;
}

export type BrowserNotificationPermission = 'default' | 'granted' | 'denied' | 'unsupported';

export type PushSetupErrorCode =
  | 'unsupported'
  | 'unconfigured'
  | 'denied'
  | 'blocked_in_frame'
  | 'token_failed';

export class PushSetupError extends Error {
  readonly code: PushSetupErrorCode;

  constructor(code: PushSetupErrorCode, message: string) {
    super(message);
    this.name = 'PushSetupError';
    this.code = code;
  }
}

let cachedConfigPromise: Promise<PushConfigResponse> | null = null;
let cachedMessaging: Messaging | null = null;

export function fetchPushConfig(): Promise<PushConfigResponse> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch('/api/notifications/config')
      .then(async (res) => {
        if (!res.ok) {
          return { configured: false, config: null, vapidKey: null };
        }
        return (await res.json()) as PushConfigResponse;
      })
      .catch(() => ({ configured: false, config: null, vapidKey: null }));
  }
  return cachedConfigPromise;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function readNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const permission = Notification.permission;
  if (permission === 'granted' || permission === 'denied' || permission === 'default') {
    return permission;
  }
  return 'unsupported';
}

export async function isBrowserPushSupported(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!window.isSecureContext) return false;
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

/**
 * Requests browser notification permission strictly when it has not been decided
 * yet ('default'). Never calls Notification.requestPermission() again when
 * permission is already 'granted', 'denied', or unsupported.
 */
export async function requestNotificationPermissionOnly(): Promise<BrowserNotificationPermission> {
  const current = readNotificationPermission();
  if (!shouldPromptNotificationPermission(current)) {
    return current;
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return readNotificationPermission();
  } catch {
    return readNotificationPermission();
  }
}

function getOrInitFirebaseApp(config: PublicFirebaseConfig): FirebaseApp {
  return getApps().length > 0 ? getApp() : initializeApp(config);
}

async function getMessagingInstance(config: PublicFirebaseConfig): Promise<Messaging> {
  if (cachedMessaging) return cachedMessaging;
  const app = getOrInitFirebaseApp(config);
  cachedMessaging = getMessaging(app);
  return cachedMessaging;
}

async function registerMessagingServiceWorker(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/',
  });
  await navigator.serviceWorker.ready;
  return registration;
}

export async function obtainFcmToken(
  options: { requestPermission?: boolean } = {}
): Promise<{
  token: string;
  config: PushConfigResponse;
}> {
  const supported = await isBrowserPushSupported();
  if (!supported) {
    throw new PushSetupError('unsupported', NOTIFICATION_UNSUPPORTED_ERROR);
  }

  const pushConfig = await fetchPushConfig();
  if (!pushConfig.configured || !pushConfig.config || !pushConfig.vapidKey) {
    throw new PushSetupError('unconfigured', NOTIFICATION_UNCONFIGURED_ERROR);
  }

  let permission = readNotificationPermission();
  if (options.requestPermission && shouldPromptNotificationPermission(permission)) {
    permission = await requestNotificationPermissionOnly();
  }

  if (permission === 'unsupported') {
    throw new PushSetupError('unsupported', NOTIFICATION_UNSUPPORTED_ERROR);
  }

  if (permission !== 'granted') {
    const insideFrame = isRunningInIframe();
    throw new PushSetupError(
      insideFrame ? 'blocked_in_frame' : 'denied',
      insideFrame
        ? 'Notification permission was blocked inside this embedded preview. Open the app directly in a new browser tab and try again.'
        : NOTIFICATION_DENIED_ERROR
    );
  }

  try {
    const serviceWorkerRegistration = await registerMessagingServiceWorker();
    const messaging = await getMessagingInstance(pushConfig.config);
    const token = await getToken(messaging, {
      vapidKey: pushConfig.vapidKey,
      serviceWorkerRegistration,
    });

    if (!token) {
      throw new PushSetupError('token_failed', NOTIFICATION_TOKEN_FAILED_ERROR);
    }

    return { token, config: pushConfig };
  } catch (err) {
    if (err instanceof PushSetupError) {
      throw err;
    }
    throw new PushSetupError('token_failed', NOTIFICATION_TOKEN_FAILED_ERROR);
  }
}

export async function requestAndFetchFcmToken(): Promise<{
  token: string;
  config: PushConfigResponse;
}> {
  return obtainFcmToken({ requestPermission: true });
}

export async function getExistingFcmTokenSilently(): Promise<string | null> {
  if (readNotificationPermission() !== 'granted') return null;
  const supported = await isBrowserPushSupported();
  if (!supported) return null;

  const pushConfig = await fetchPushConfig();
  if (!pushConfig.configured || !pushConfig.config || !pushConfig.vapidKey) return null;

  try {
    const existingReg = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js');
    if (!existingReg) return null;
    const messaging = await getMessagingInstance(pushConfig.config);
    const token = await getToken(messaging, {
      vapidKey: pushConfig.vapidKey,
      serviceWorkerRegistration: existingReg,
    });
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Listens for foreground FCM messages while the site is open.
 * Returns an unsubscribe callback. Does not require an active login session.
 */
export async function subscribeForegroundPushAlerts(
  onAlert: (alert: ForegroundUrgentAlert) => void
): Promise<() => void> {
  if (readNotificationPermission() !== 'granted') {
    return () => {};
  }
  const supported = await isBrowserPushSupported();
  if (!supported) {
    return () => {};
  }
  const pushConfig = await fetchPushConfig();
  if (!pushConfig.configured || !pushConfig.config) {
    return () => {};
  }

  try {
    const messaging = await getMessagingInstance(pushConfig.config);
    return onMessage(messaging, (payload) => {
      const data = payload.data ?? {};
      const title =
        data.title ||
        payload.notification?.title ||
        'Urgent Blood Request — LifeShare BloodConnect';
      const body =
        data.body ||
        payload.notification?.body ||
        'An urgent blood request matching your blood group was just posted.';

      onAlert({
        audience: data.audience === 'blood_bank' ? 'blood_bank' : 'donor',
        title,
        body,
        url: sanitizeNotificationUrl(data.url),
        requestId: data.requestId || 'latest',
        urgencyLevel: data.urgencyLevel || 'Urgent',
      });
    });
  } catch {
    return () => {};
  }
}
