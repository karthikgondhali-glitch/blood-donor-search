// @ts-nocheck
/* eslint-disable no-undef */
/**
 * Firebase Cloud Messaging service worker for LifeShare BloodConnect.
 * Public Firebase web configuration is injected dynamically at runtime by the
 * Express server (GET /firebase-messaging-sw.js) from environment variables.
 * Never store private keys or service account credentials in this file.
 */
const FIREBASE_CONFIG = /*__FIREBASE_CONFIG__*/ null;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

if (
  FIREBASE_CONFIG &&
  typeof FIREBASE_CONFIG.apiKey === 'string' &&
  FIREBASE_CONFIG.apiKey.length > 0 &&
  typeof FIREBASE_CONFIG.projectId === 'string' &&
  FIREBASE_CONFIG.projectId.length > 0 &&
  typeof FIREBASE_CONFIG.messagingSenderId === 'string' &&
  FIREBASE_CONFIG.messagingSenderId.length > 0
) {
  importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js');

  firebase.initializeApp(FIREBASE_CONFIG);
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    // Skip manual notification when Firebase auto-displays a notification block.
    if (payload && payload.notification) {
      return;
    }

    const data = (payload && payload.data) || {};
    const title = data.title || 'Urgent Blood Request — LifeShare BloodConnect';
    const body =
      data.body || 'An urgent blood request matching your blood group has been posted.';
    const targetUrl =
      typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')
        ? data.url
        : '/urgent-request';
    const requestId = typeof data.requestId === 'string' ? data.requestId : 'latest';
    const tagPrefix = data.audience === 'blood_bank' ? 'lifeshare-bb' : 'lifeshare-urgent';

    return self.registration.showNotification(title, {
      body,
      tag: `${tagPrefix}-${requestId}`,
      renotify: true,
      requireInteraction: data.urgencyLevel === 'Critical',
      data: { url: targetUrl },
    });
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification && event.notification.data && event.notification.data.url;
  const safePath =
    typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//')
      ? rawUrl
      : '/urgent-request';
  const destinationUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (typeof client.navigate === 'function') {
            return client
              .navigate(destinationUrl)
              .catch(() => client)
              .then((navigated) => (navigated || client).focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(destinationUrl);
      }
      return undefined;
    })
  );
});
