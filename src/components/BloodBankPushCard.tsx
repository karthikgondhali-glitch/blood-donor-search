import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bell, BellOff, BellRing, CheckCircle2, Smartphone, Trash2 } from 'lucide-react';
import {
  fetchPushConfig,
  getExistingFcmTokenSilently,
  isBrowserPushSupported,
  requestAndFetchFcmToken,
} from '../lib/firebasePushClient';
import { formatDateTimeShort } from '../lib/bloodBankTypes';

interface RegisteredDevice {
  id: number;
  device_label: string;
  updated_at: string;
}

interface PushStatusResponse {
  deviceCount: number;
  devices: RegisteredDevice[];
  webConfigured: boolean;
  adminConfigured: boolean;
}

interface BloodBankPushCardProps {
  onFlash: (type: 'success' | 'error', text: string) => void;
  onEnabled?: () => void;
}

export function BloodBankPushCard({ onFlash, onEnabled }: BloodBankPushCardProps) {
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
        fetch('/api/blood-bank/push/status'),
      ]);

      setSupported(browserOk);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }

      if (statusRes.ok) {
        const data = (await statusRes.json()) as PushStatusResponse;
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
          const checkRes = await fetch('/api/blood-bank/push/token/check', {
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
      const res = await fetch('/api/blood-bank/push/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fcm_token: token }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        const msg = data.error ?? 'Could not save blood bank push alert token.';
        setInlineError(msg);
        onFlash('error', msg);
        return;
      }
      setCurrentToken(token);
      setCurrentDeviceRegistered(true);
      await loadStatus();
      onEnabled?.();
      onFlash('success', data.message ?? 'Browser push alerts enabled for incoming blood requests.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to enable browser push notifications.';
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
      const res = await fetch('/api/blood-bank/push/token', {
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
      const res = await fetch('/api/blood-bank/push/token', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setInlineError(data.error ?? 'Could not remove registered blood bank devices.');
        return;
      }
      setCurrentDeviceRegistered(false);
      setConfirmDisableAll(false);
      await loadStatus();
      onFlash('success', data.message ?? 'Push alerts disabled for all blood bank devices.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="bb-push-heading"
      className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs"
    >
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2">
            <BellRing className="w-5 h-5 text-[#9F1239] shrink-0" />
            <h3 id="bb-push-heading" className="font-display text-lg font-bold text-gray-900">
              Incoming Request Browser Alerts
            </h3>
          </div>
          <p className="text-sm text-gray-600 leading-relaxed">
            Optional push alerts for requests directed specifically to this blood bank. These
            tokens are stored separately from donor accounts and never deliver individual donor
            broadcasts.
          </p>
          <div className="pt-1 text-sm">
            {loading ? (
              <span className="text-gray-500">Checking alert status...</span>
            ) : supported === false ? (
              <span className="inline-flex items-center gap-1.5 text-gray-700 font-medium">
                <BellOff className="w-4 h-4 text-gray-500 shrink-0" />
                <span>Not supported in this browser or non-HTTPS context</span>
              </span>
            ) : currentDeviceRegistered && permission === 'granted' ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-800 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Active on this browser for incoming blood bank requests</span>
              </span>
            ) : !webConfigured ? (
              <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Awaiting Firebase Cloud Messaging configuration (in-app alerts remain active)</span>
              </span>
            ) : permission === 'denied' ? (
              <span className="inline-flex items-center gap-1.5 text-red-800 font-semibold">
                <BellOff className="w-4 h-4 shrink-0" />
                <span>Blocked in browser notification settings</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-gray-700 font-medium">
                <Bell className="w-4 h-4 text-[#9F1239] shrink-0" />
                <span>Not enabled on this browser yet</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={busy || loading || supported === false || !webConfigured}
            onClick={() => void handleEnable()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <Bell className="w-4 h-4 shrink-0" />
            <span>
              {busy
                ? 'Saving...'
                : currentDeviceRegistered
                  ? 'Refresh Device Token'
                  : 'Enable Browser Alerts'}
            </span>
          </button>

          {currentDeviceRegistered && currentToken && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisableCurrent()}
              className="px-4 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              Disable on This Device
            </button>
          )}
        </div>
      </div>

      {!loading && (!webConfigured || !adminConfigured) && (
        <div className="mt-4 p-3.5 text-xs text-gray-700 bg-[#FFF1F2]/70 border border-rose-100 rounded-xl">
          {!webConfigured
            ? 'Configure Firebase web app variables and VAPID key (see .env.example) to activate browser push alerts. Your Notifications tab still records every incoming request.'
            : 'Browser tokens can be saved, and server-side Firebase Admin credentials are still required for outbound push delivery.'}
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
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <p className="text-xs font-semibold text-gray-600 tabular-nums">
              Registered staff {deviceCount === 1 ? 'device' : 'devices'}: {deviceCount}
            </p>
            {!confirmDisableAll ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDisableAll(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-[#DC2626] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Disable all devices</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-gray-700">Remove all devices?</span>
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
                  <span>{dev.device_label || 'Staff Browser'}</span>
                </span>
                <span className="text-xs text-gray-500 tabular-nums">
                  Updated {formatDateTimeShort(dev.updated_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
