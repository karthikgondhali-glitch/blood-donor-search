import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported, type Analytics } from 'firebase/analytics';
import { getAuth, type Auth } from 'firebase/auth';

function readViteEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

const apiKey = readViteEnv(import.meta.env.VITE_FIREBASE_API_KEY);
const authDomain = readViteEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
const projectId = readViteEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID);
const storageBucket = readViteEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
const messagingSenderId = readViteEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
const appId = readViteEnv(import.meta.env.VITE_FIREBASE_APP_ID);
const measurementId = readViteEnv(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID);

export const firebaseConfig: FirebaseOptions | null =
  apiKey && projectId && appId
    ? {
        apiKey,
        authDomain: authDomain ?? `${projectId}.firebaseapp.com`,
        projectId,
        storageBucket,
        messagingSenderId,
        appId,
        measurementId,
      }
    : null;

/**
 * Shared Firebase app instance initialized from Vite environment variables, or null if unconfigured.
 */
export const firebaseApp: FirebaseApp | null = firebaseConfig
  ? getApps().length > 0
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

/**
 * Shared Firebase Auth instance bound to `firebaseApp`, or null if Firebase is not configured.
 */
export const firebaseAuth: Auth | null = firebaseApp ? getAuth(firebaseApp) : null;

let analyticsPromise: Promise<Analytics | null> | null = null;

/**
 * Lazily initializes Firebase Analytics when running in a supported browser environment.
 */
export function initFirebaseAnalytics(): Promise<Analytics | null> {
  if (!firebaseApp || !firebaseConfig?.measurementId || typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!analyticsPromise) {
    analyticsPromise = isAnalyticsSupported()
      .then((supported) => (supported && firebaseApp ? getAnalytics(firebaseApp) : null))
      .catch(() => null);
  }
  return analyticsPromise;
}
