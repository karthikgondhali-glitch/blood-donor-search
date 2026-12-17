import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { BLOOD_GROUPS, buildAuthRedirectUrl, validateDonorRegistration } from '../lib/bloodRules';
import {
  fetchPushConfig,
  getExistingFcmTokenSilently,
  isBrowserPushSupported,
  isRunningInIframe,
  obtainFcmToken,
  PushSetupError,
  readNotificationPermission,
  requestNotificationPermissionOnly,
  type BrowserNotificationPermission,
} from '../lib/firebasePushClient';
import {
  deriveSignupNotificationState,
  NOTIFICATION_DENIED_ERROR,
  NOTIFICATION_EXPLANATION_TEXT,
  NOTIFICATION_TOKEN_FAILED_ERROR,
  NOTIFICATION_UNCONFIGURED_ERROR,
  NOTIFICATION_UNSUPPORTED_ERROR,
  shouldPromptNotificationPermission,
} from '../lib/pushRules';

interface RegisterDonorPageProps {
  queryString: string;
  onNavigate: (to: string) => void;
  onFlash: (type: 'success' | 'error', text: string) => void;
  onStatsRefresh: () => void;
  onPushEnabled?: () => void;
}

interface NotificationFeedback {
  type: 'error' | 'success';
  text: string;
}

export function RegisterDonorPage({
  queryString,
  onNavigate,
  onFlash,
  onStatsRefresh,
  onPushEnabled,
}: RegisterDonorPageProps) {
  const rawNext = new URLSearchParams(queryString).get('next');
  const loginRedirectUrl = buildAuthRedirectUrl('/login', rawNext);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [availability, setAvailability] = useState('Available');
  const [canDonatePlatelets, setCanDonatePlatelets] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const alertRef = useRef<HTMLDivElement | null>(null);

  const [checkingPush, setCheckingPush] = useState(true);
  const [pushSupported, setPushSupported] = useState(false);
  const [webConfigured, setWebConfigured] = useState(false);
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    readNotificationPermission()
  );
  const [readyToken, setReadyToken] = useState<string | null>(null);
  const [enablingNotifications, setEnablingNotifications] = useState(false);
  const [notificationFeedback, setNotificationFeedback] = useState<NotificationFeedback | null>(
    null
  );

  const insideFrame = isRunningInIframe();

  useEffect(() => {
    let active = true;
    void Promise.all([isBrowserPushSupported(), fetchPushConfig()]).then(
      async ([supported, config]) => {
        if (!active) return;
        const currentPerm = readNotificationPermission();
        setPushSupported(supported);
        setWebConfigured(Boolean(config.configured));
        setPermission(currentPerm);

        if (supported && config.configured && currentPerm === 'granted') {
          const existingToken = await getExistingFcmTokenSilently();
          if (active && existingToken) {
            setReadyToken(existingToken);
          }
        }
        if (active) {
          setCheckingPush(false);
        }
      }
    );

    const syncPermissionOnFocus = () => {
      if (!active) return;
      const latest = readNotificationPermission();
      setPermission((prev) => {
        if (prev !== latest) {
          if (latest !== 'granted') {
            setReadyToken(null);
          }
          if (latest === 'granted') {
            setNotificationFeedback({
              type: 'success',
              text: 'Notification permission is now granted. Click Sign Up as Donor to finish registration.',
            });
            setError((prevErr) => (prevErr === NOTIFICATION_DENIED_ERROR ? null : prevErr));
          }
        }
        return latest;
      });
    };

    window.addEventListener('focus', syncPermissionOnFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', syncPermissionOnFocus);
    };
  }, []);

  useEffect(() => {
    if (error && alertRef.current) {
      alertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error]);

  const notificationState = deriveSignupNotificationState({
    checking: checkingPush,
    supported: pushSupported,
    webConfigured,
    permission,
    hasToken: Boolean(readyToken),
  });

  const isSignupBlocked =
    submitting ||
    enablingNotifications ||
    notificationState === 'checking' ||
    notificationState === 'unsupported' ||
    notificationState === 'unconfigured' ||
    notificationState === 'denied';

  const handleAllowNotifications = async () => {
    if (enablingNotifications || submittingRef.current) return;
    setError(null);
    setNotificationFeedback(null);

    if (!pushSupported) {
      setError(NOTIFICATION_UNSUPPORTED_ERROR);
      return;
    }
    if (!webConfigured) {
      setError(NOTIFICATION_UNCONFIGURED_ERROR);
      return;
    }

    const currentPerm = readNotificationPermission();
    setPermission(currentPerm);
    if (currentPerm === 'denied') {
      setReadyToken(null);
      setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
      setError(NOTIFICATION_DENIED_ERROR);
      return;
    }

    setEnablingNotifications(true);
    try {
      if (shouldPromptNotificationPermission(currentPerm)) {
        const nextPerm = await requestNotificationPermissionOnly();
        setPermission(nextPerm);
        if (nextPerm !== 'granted') {
          setReadyToken(null);
          setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
          setError(NOTIFICATION_DENIED_ERROR);
          return;
        }
      }

      const { token } = await obtainFcmToken({ requestPermission: false });
      setPermission('granted');
      setReadyToken(token);
      setNotificationFeedback({
        type: 'success',
        text: 'Browser notifications enabled and token verified. You can complete donor signup below.',
      });
    } catch (err) {
      setPermission(readNotificationPermission());
      setReadyToken(null);
      if (err instanceof PushSetupError) {
        if (err.code === 'denied' || err.code === 'blocked_in_frame') {
          setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
          setError(NOTIFICATION_DENIED_ERROR);
        } else {
          setNotificationFeedback({ type: 'error', text: err.message });
          setError(err.message);
        }
      } else {
        setNotificationFeedback({ type: 'error', text: NOTIFICATION_TOKEN_FAILED_ERROR });
        setError(NOTIFICATION_TOKEN_FAILED_ERROR);
      }
    } finally {
      setEnablingNotifications(false);
    }
  };

  const handleCheckPermissionAgain = () => {
    const currentPerm = readNotificationPermission();
    setPermission(currentPerm);
    if (currentPerm === 'granted') {
      setError((prevErr) => (prevErr === NOTIFICATION_DENIED_ERROR ? null : prevErr));
      setNotificationFeedback({
        type: 'success',
        text: 'Notification permission is now granted. Click Sign Up as Donor to finish registration.',
      });
      return;
    }
    setReadyToken(null);
    setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
    setError(NOTIFICATION_DENIED_ERROR);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || enablingNotifications) return;
    setError(null);

    // 1. Validate donor profile details before requesting browser permissions or tokens.
    const check = validateDonorRegistration({
      name,
      email,
      password,
      blood_group: bloodGroup,
      city,
      phone,
      availability,
      can_donate_platelets: canDonatePlatelets,
    });
    if (!check.valid) {
      setError(check.error ?? 'Please check your input fields.');
      return;
    }

    // 2. Enforce push notification eligibility even if disabled state is bypassed.
    if (checkingPush) {
      setError('Checking browser notification support. Please wait a moment and try again.');
      return;
    }
    if (!pushSupported) {
      setError(NOTIFICATION_UNSUPPORTED_ERROR);
      return;
    }
    if (!webConfigured) {
      setError(NOTIFICATION_UNCONFIGURED_ERROR);
      return;
    }

    const currentPerm = readNotificationPermission();
    setPermission(currentPerm);
    if (currentPerm === 'unsupported') {
      setError(NOTIFICATION_UNSUPPORTED_ERROR);
      return;
    }
    if (currentPerm === 'denied') {
      setReadyToken(null);
      setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
      setError(NOTIFICATION_DENIED_ERROR);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      let fcmToken = readyToken;

      if (!fcmToken) {
        if (shouldPromptNotificationPermission(currentPerm)) {
          setSubmitStage('Requesting notification permission...');
          const nextPerm = await requestNotificationPermissionOnly();
          setPermission(nextPerm);
          if (nextPerm !== 'granted') {
            setReadyToken(null);
            setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
            setError(NOTIFICATION_DENIED_ERROR);
            return;
          }
        }

        setSubmitStage('Registering notification token...');
        const tokenResult = await obtainFcmToken({ requestPermission: false });
        fcmToken = tokenResult.token;
        setPermission('granted');
        setReadyToken(fcmToken);
      }

      if (readNotificationPermission() !== 'granted' || !fcmToken) {
        setReadyToken(null);
        setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
        setError(NOTIFICATION_DENIED_ERROR);
        return;
      }

      setSubmitStage('Creating donor account...');
      const res = await fetch('/api/auth/register/donor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          password,
          blood_group: bloodGroup,
          city,
          phone,
          availability,
          can_donate_platelets: canDonatePlatelets,
          notification_permission: 'granted',
          fcm_token: fcmToken,
        }),
      });

      let data: { message?: string; error?: string } = {};
      try {
        data = (await res.json()) as { message?: string; error?: string };
      } catch {
        data = {};
      }

      if (!res.ok) {
        if (res.status >= 500 || (data.error && /token|notification/i.test(data.error))) {
          setReadyToken(null);
        }
        setError(data.error ?? 'Registration failed. Please try again.');
        return;
      }

      onStatsRefresh();
      onPushEnabled?.();
      onFlash(
        'success',
        data.message ??
          'Donor registration successful! Browser push notifications are active for your account. Please login.'
      );
      onNavigate(loginRedirectUrl);
    } catch (err) {
      setPermission(readNotificationPermission());
      if (err instanceof PushSetupError) {
        setReadyToken(null);
        if (err.code === 'denied' || err.code === 'blocked_in_frame') {
          setNotificationFeedback({ type: 'error', text: NOTIFICATION_DENIED_ERROR });
          setError(NOTIFICATION_DENIED_ERROR);
        } else {
          setNotificationFeedback({ type: 'error', text: err.message });
          setError(err.message);
        }
      } else {
        setError('Network error while registering. Your details are preserved; please try again.');
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setSubmitStage(null);
    }
  };

  const cardToneClass =
    notificationState === 'ready' || notificationState === 'granted'
      ? 'bg-emerald-50/70 border-emerald-200'
      : notificationState === 'denied' || notificationState === 'unsupported'
        ? 'bg-red-50/80 border-red-200'
        : notificationState === 'unconfigured'
          ? 'bg-amber-50/80 border-amber-200'
          : 'bg-[#FFF1F2] border-rose-200';

  const iconToneClass =
    notificationState === 'ready' || notificationState === 'granted'
      ? 'bg-emerald-100 text-emerald-700'
      : notificationState === 'denied' || notificationState === 'unsupported'
        ? 'bg-red-100 text-red-700'
        : notificationState === 'unconfigured'
          ? 'bg-amber-100 text-amber-800'
          : 'bg-rose-100 text-[#9F1239]';

  const showExtraFeedback =
    notificationFeedback &&
    (notificationFeedback.type === 'success' ||
      (notificationState !== 'denied' &&
        notificationState !== 'unsupported' &&
        notificationState !== 'unconfigured'));

  return (
    <div className="max-w-lg mx-auto px-4 py-10">
      <div className="mb-4">
        <a
          href="/search"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/search');
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-[#9F1239] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Donor Search</span>
        </a>
      </div>

      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl font-bold text-gray-900 text-center">
          Register as a Blood Donor
        </h1>
        <p className="mt-2 text-sm text-gray-600 text-center">
          Create a donor profile and enable browser notifications for matching urgent blood requests.
        </p>

        {error && (
          <div
            ref={alertRef}
            role="alert"
            className="mt-5 p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg scroll-mt-24"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <div>
            <label htmlFor="donor-name" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Full Name
            </label>
            <input
              id="donor-name"
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Aarav Nair"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="donor-email" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Email Address
            </label>
            <input
              id="donor-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@domain.com"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label htmlFor="donor-password" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Password
            </label>
            <input
              id="donor-password"
              type="password"
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="donor-blood-group" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Blood Group
              </label>
              <select
                id="donor-blood-group"
                required
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              >
                <option value="">-- Select Blood Group --</option>
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="donor-city" className="block text-sm font-semibold text-gray-800 mb-1.5">
                City
              </label>
              <input
                id="donor-city"
                type="text"
                required
                autoComplete="address-level2"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g., Bengaluru"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="donor-phone" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Phone Number
              </label>
              <input
                id="donor-phone"
                type="tel"
                required
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile number"
                className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label htmlFor="donor-availability" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Availability Status
              </label>
              <select
                id="donor-availability"
                value={availability}
                onChange={(e) => setAvailability(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              >
                <option value="Available">Available</option>
                <option value="Unavailable">Unavailable</option>
              </select>
            </div>
          </div>

          <div className="pt-1">
            <label className="inline-flex items-start gap-2.5 text-sm text-gray-700 cursor-pointer">
              <input
                id="donor-platelets"
                type="checkbox"
                checked={canDonatePlatelets}
                onChange={(e) => setCanDonatePlatelets(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-[#9F1239] focus:ring-rose-200"
              />
              <span>I am willing to donate platelets (apheresis) for urgent platelet requests</span>
            </label>
          </div>

          <section
            aria-labelledby="donor-notifications-heading"
            data-testid="donor-notification-card"
            data-notification-state={notificationState}
            className={`mt-2 rounded-xl border p-4 transition-colors ${cardToneClass}`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${iconToneClass}`}
              >
                {notificationState === 'checking' || enablingNotifications ? (
                  <Loader2 className="w-4.5 h-4.5 animate-spin" aria-hidden="true" />
                ) : notificationState === 'ready' ? (
                  <CheckCircle2 className="w-4.5 h-4.5" aria-hidden="true" />
                ) : notificationState === 'granted' ? (
                  <BellRing className="w-4.5 h-4.5" aria-hidden="true" />
                ) : notificationState === 'denied' || notificationState === 'unsupported' ? (
                  <BellOff className="w-4.5 h-4.5" aria-hidden="true" />
                ) : notificationState === 'unconfigured' ? (
                  <AlertCircle className="w-4.5 h-4.5" aria-hidden="true" />
                ) : (
                  <Bell className="w-4.5 h-4.5" aria-hidden="true" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2
                    id="donor-notifications-heading"
                    className="text-sm font-semibold text-gray-900"
                  >
                    Urgent Blood Alert Notifications
                  </h2>
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#9F1239] shrink-0">
                    Required
                  </span>
                </div>

                <p className="text-xs sm:text-sm leading-relaxed text-gray-700">
                  {NOTIFICATION_EXPLANATION_TEXT}
                </p>

                <div aria-live="polite" className="text-xs leading-relaxed space-y-2">
                  {notificationState === 'checking' && (
                    <p className="text-gray-600 font-medium">
                      Checking browser notification support...
                    </p>
                  )}

                  {notificationState === 'prompt' && (
                    <>
                      <p className="text-gray-700 font-medium">
                        Status: Waiting for permission. Click Allow Notifications now, or we will
                        prompt you when you submit.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleAllowNotifications()}
                        disabled={enablingNotifications || submitting}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#9F1239] bg-white border border-[#9F1239] rounded-lg hover:bg-rose-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {enablingNotifications
                            ? 'Requesting permission...'
                            : 'Allow Notifications'}
                        </span>
                      </button>
                    </>
                  )}

                  {notificationState === 'granted' && (
                    <p className="text-emerald-800 font-medium">
                      Status: Permission granted. Your Firebase push token will be registered
                      automatically when you click Sign Up as Donor.
                    </p>
                  )}

                  {notificationState === 'ready' && (
                    <p className="text-emerald-800 font-medium">
                      Status: Notifications enabled and device token verified. Alerts stay active
                      even after you log out.
                    </p>
                  )}

                  {notificationState === 'denied' && (
                    <div className="space-y-2">
                      <p className="text-red-800 font-medium">{NOTIFICATION_DENIED_ERROR}</p>
                      <p className="text-red-900/80">
                        Open your browser site settings (lock or tune icon next to the address bar),
                        change Notifications to Allow, then click Check Permission Again.
                        {insideFrame
                          ? ' If you are inside an embedded preview, open this site directly in a new browser tab first.'
                          : ''}
                      </p>
                      <button
                        type="button"
                        onClick={handleCheckPermissionAgain}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-50 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Check Permission Again</span>
                      </button>
                    </div>
                  )}

                  {notificationState === 'unsupported' && (
                    <p className="text-red-800 font-medium">{NOTIFICATION_UNSUPPORTED_ERROR}</p>
                  )}

                  {notificationState === 'unconfigured' && (
                    <p className="text-amber-900 font-medium">
                      {NOTIFICATION_UNCONFIGURED_ERROR} Add your Firebase web configuration and
                      VAPID key in the server environment settings (Settings → Secrets).
                    </p>
                  )}

                  {showExtraFeedback && (
                    <p
                      className={
                        notificationFeedback.type === 'success'
                          ? 'text-emerald-800 font-medium'
                          : 'text-red-800 font-medium'
                      }
                    >
                      {notificationFeedback.text}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>

          <button
            type="submit"
            disabled={isSignupBlocked}
            className="w-full mt-2 py-3 px-6 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] disabled:opacity-55 disabled:cursor-not-allowed transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
          >
            {(submitting || enablingNotifications) && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? submitStage ?? 'Creating donor account...'
                : enablingNotifications
                  ? 'Requesting notification permission...'
                  : 'Sign Up as Donor'}
            </span>
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-gray-600">
          Already registered?{' '}
          <a
            href={loginRedirectUrl}
            onClick={(e) => {
              e.preventDefault();
              onNavigate(loginRedirectUrl);
            }}
            className="font-semibold text-[#9F1239] hover:underline"
          >
            Login here
          </a>
        </p>
      </div>
    </div>
  );
}
