import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bell, BellOff, BellRing, CheckCircle2, Smartphone, Trash2 } from 'lucide-react';
import {
  fetchPushConfig,
  getExistingFcmTokenSilently,
  isBrowserPushSupported,
  requestAndFetchFcmToken,
} from '../lib/firebasePushClient';

interface RegisteredDevice {
  id: number;
  device_label: string;
  updated_at: string;
}

interface NotificationStatusResponse {
  deviceCount: number;
  devices: RegisteredDevice[];
  webConfigured: boolean;
  adminConfigured: boolean;
}

interface PushNotificationCardProps {
  bloodGroup: string;
  availability: 'Available' | 'Unavailable';
  onFlash: (type: 'success' | 'error', text: string) => void;
  onEnabled?: () => void;
}

function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

export function PushNotificationCard({
  bloodGroup,
  availability,
  onFlash,
  onEnabled,
}: PushNotificationCardProps) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [webConfigured, setWebConfigured] = useState(false);
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [currentToken, setCurrentToken] = useState<string | null>(null);
  const [currentDeviceRegistered, setCurrentDeviceRegistered] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDisableAll, setConfirmDisableAll] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [browserOk, configRes, statusRes] = await Promise.all([
        isBrowserPushSupported(),
        fetchPushConfig(),
        fetch('/api/notifications/status'),
      ]);

      setSupported(browserOk);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }

      if (statusRes.ok) {
        const data = (await statusRes.json()) as NotificationStatusResponse;
        setDeviceCount(data.deviceCount);
        setDevices(data.devices);
        setWebConfigured(Boolean(data.webConfigured || configRes.configured));
        setAdminConfigured(Boolean(data.adminConfigured));
      } else {
        setWebConfigured(Boolean(configRes.configured));
      }

      if (browserOk && configRes.configured) {
        const token = await getExistingFcmTokenSilently();
        setCurrentToken(token);
        if (token) {
          const checkRes = await fetch('/api/notifications/token/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fcm_token: token }),
          });
          if (checkRes.ok) {
            const checkData = (await checkRes.json()) as { registered: boolean };
            setCurrentDeviceRegistered(Boolean(checkData.registered));
          }
        } else {
          setCurrentDeviceRegistered(false);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleEnable = async () => {
    setInlineError(null);
    setConfirmDisableAll(false);
    setBusy(true);
    try {
      const { token } = await requestAndFetchFcmToken();
      setPermission(Notification.permission);

      const res = await fetch('/api/notifications/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fcm_token: token }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: string;
        deviceCount?: number;
      };
      if (!res.ok) {
        const msg = data.error ?? 'Could not save your push notification token.';
        setInlineError(msg);
        onFlash('error', msg);
        return;
      }

      setCurrentToken(token);
      setCurrentDeviceRegistered(true);
      await loadStatus();
      onEnabled?.();
      onFlash(
        'success',
        data.message ??
          `Push alerts enabled for urgent ${bloodGroup} blood requests on this browser.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to enable browser push notifications.';
      setInlineError(msg);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisableCurrent = async () => {
    if (!currentToken) return;
    setInlineError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/notifications/token', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fcm_token: currentToken }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setInlineError(data.error ?? 'Could not disable alerts on this device.');
        return;
      }
      setCurrentDeviceRegistered(false);
      await loadStatus();
      onFlash('success', data.message ?? 'Push alerts disabled on this browser.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableAll = async () => {
    setInlineError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/notifications/token', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setInlineError(data.error ?? 'Could not remove registered devices.');
        return;
      }
      setCurrentDeviceRegistered(false);
      setConfirmDisableAll(false);
      await loadStatus();
      onFlash('success', data.message ?? 'Push alerts disabled for all your devices.');
    } finally {
      setBusy(false);
    }
  };

  const renderStatusLine = () => {
    if (loading) {
      return <span className="text-gray-500">Checking notification status...</span>;
    }
    if (supported === false) {
      return (
        <span className="inline-flex items-center gap-1.5 text-gray-700 font-medium">
          <BellOff className="w-4 h-4 text-gray-500 shrink-0" />
          Not supported in this browser or non-HTTPS context
        </span>
      );
    }
    if (currentDeviceRegistered && permission === 'granted') {
      return (
        <span className="inline-flex items-center gap-1.5 text-emerald-800 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          Active on this browser — continues working after logout
        </span>
      );
    }
    if (!webConfigured) {
      return (
        <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Awaiting Firebase Cloud Messaging configuration
        </span>
      );
    }
    if (permission === 'denied') {
      const insideFrame = typeof window !== 'undefined' && window.self !== window.top;
      return (
        <span className="inline-flex items-center gap-1.5 text-[#B91C1C] font-semibold">
          <BellOff className="w-4 h-4 shrink-0" />
          {insideFrame
            ? 'Blocked in embedded preview — open in a new tab to enable'
            : 'Blocked in browser notification settings'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-gray-700 font-medium">
        <Bell className="w-4 h-4 text-[#9F1239] shrink-0" />
        Not enabled on this browser yet
      </span>
    );
  };

  return (
    <section
      aria-labelledby="push-alerts-heading"
      className="bg-white border border-rose-200 rounded-2xl p-6 sm:p-8 shadow-xs"
    >
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-5 h-5 text-[#9F1239] shrink-0" />
            <h2 id="push-alerts-heading" className="font-display text-xl font-bold text-gray-900">
              Urgent Blood Push Alerts
            </h2>
          </div>
          <p className="text-sm text-gray-600 leading-relaxed">
            Receive instant browser alerts only when an urgent request needs your exact blood group (
            <strong className="text-[#9F1239] font-semibold">{bloodGroup}</strong>) while your status
            is <strong className="text-gray-900 font-semibold">Available</strong>. Your push
            subscription remains active even after you log out or close this site.
          </p>
          <div className="pt-1 text-sm" data-testid="push-status-line">
            {renderStatusLine()}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={busy || loading || supported === false || !webConfigured}
            onClick={() => void handleEnable()}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <Bell className="w-4 h-4 shrink-0" />
            <span>
              {busy
                ? 'Saving...'
                : currentDeviceRegistered
                ? 'Refresh Device Token'
                : 'Enable Push Notifications'}
            </span>
          </button>

          {currentDeviceRegistered && currentToken && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisableCurrent()}
              className="px-5 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              Disable on This Device
            </button>
          )}
        </div>
      </div>

      {availability === 'Unavailable' && (
        <div className="mt-4 p-3.5 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
          <span>
            Your availability is currently set to <strong>Unavailable</strong>. You will not receive
            urgent blood push alerts until you switch back to <strong>Available</strong> above.
          </span>
        </div>
      )}

      {!loading && (!webConfigured || !adminConfigured) && (
        <div className="mt-4 p-4 text-xs sm:text-sm text-gray-700 bg-[#FFF1F2]/70 border border-rose-100 rounded-xl">
          <p className="font-semibold text-gray-900 mb-1">
            Firebase Cloud Messaging setup required
          </p>
          <p>
            {!webConfigured
              ? 'Add your Firebase web app config and public VAPID key environment variables (see .env.example) and restart the server to generate browser push tokens.'
              : 'Browser tokens can be registered, and server-side Firebase Admin credentials (see .env.example) are still needed to deliver outbound FCM alerts.'}
          </p>
        </div>
      )}

      {inlineError && (
        <div
          role="alert"
          className="mt-4 p-3.5 text-sm text-red-900 bg-red-50 border border-red-200 rounded-xl"
        >
          {inlineError}
        </div>
      )}

      {deviceCount > 0 && (
        <div className="mt-5 pt-4 border-t border-gray-100">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <p className="text-xs font-semibold text-gray-600 tabular-nums" data-testid="push-device-count">
              Registered alert {deviceCount === 1 ? 'device' : 'devices'}: {deviceCount}
            </p>
            {!confirmDisableAll ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDisableAll(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-[#DC2626] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Disable all devices</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-gray-700">Remove all saved devices?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDisableAll()}
                  className="font-semibold text-[#DC2626] hover:underline cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDisableAll(false)}
                  className="font-medium text-gray-600 hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
            {devices.map((dev) => (
              <li
                key={dev.id}
                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm"
              >
                <span className="inline-flex items-center gap-2 text-gray-800 font-medium">
                  <Smartphone className="w-4 h-4 text-[#9F1239] shrink-0" />
                  <span>{dev.device_label || 'Web Browser'}</span>
                </span>
                <span className="text-xs text-gray-500 tabular-nums">
                  Updated {formatShortDate(dev.updated_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
