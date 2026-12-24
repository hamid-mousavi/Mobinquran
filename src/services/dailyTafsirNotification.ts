import { VAPID_PUBLIC_KEY } from '../config/pushConfig';

const ENABLED_KEY = 'mobin_daily_tafsir_enabled_v1';

export interface PushSubscriptionJSON {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export type DailyTafsirResult = 'enabled' | 'disabled' | 'denied' | 'unsupported';

/** تبدیل کلید عمومی VAPID از base64url به Uint8Array مورد نیاز PushManager */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = typeof atob === 'function'
    ? atob(base64)
    : Buffer.from(base64, 'base64').toString('binary');
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) output[i] = rawData.charCodeAt(i);
  return output;
}

export function isDailyTafsirPushSupported(): boolean {
  return typeof window !== 'undefined'
    && 'Notification' in window
    && 'serviceWorker' in navigator
    && 'PushManager' in window;
}

export function getDailyTafsirPermission(): NotificationPermission | 'unsupported' {
  return isDailyTafsirPushSupported() ? Notification.permission : 'unsupported';
}

export function isDailyTafsirEnabledLocally(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1'
      && getDailyTafsirPermission() === 'granted';
  } catch {
    return false;
  }
}

async function getReadyRegistration(timeoutMs = 8000): Promise<ServiceWorkerRegistration | null> {
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

/** فعال‌سازی اعلان روزانه: مجوز مرورگر + اشتراک Push + ثبت subscription روی سرور */
export async function subscribeDailyTafsir(): Promise<DailyTafsirResult> {
  if (!isDailyTafsirPushSupported()) return 'unsupported';

  const permission = Notification.permission === 'default'
    ? await Notification.requestPermission()
    : Notification.permission;
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'unsupported';

  const registration = await getReadyRegistration();
  if (!registration) return 'unsupported';

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
    });
  }

  const payload = subscription.toJSON() as PushSubscriptionJSON;
  if (!payload.endpoint || !payload.keys?.p256dh || !payload.keys?.auth) {
    throw new Error('Subscription ناقص است.');
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tehran';
  const response = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: payload, timeZone }),
  });
  if (!response.ok) {
    throw new Error(`ثبت اعلان ناموفق بود (${response.status}).`);
  }

  try {
    localStorage.setItem(ENABLED_KEY, '1');
  } catch {
    // ذخیرهٔ محلی اختیاری است
  }
  return 'enabled';
}

/** غیرفعال‌سازی اعلان روزانه: حذف از سرور و لغو اشتراک در مرورگر */
export async function unsubscribeDailyTafsir(): Promise<void> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registration = await getReadyRegistration(3000);
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        }).catch(() => {});
        await subscription.unsubscribe().catch(() => {});
      }
    } catch {
      // حذف محلی حتی در صورت خطای شبکه انجام می‌شود
    }
  }
  try {
    localStorage.removeItem(ENABLED_KEY);
  } catch {
    // نادیده گرفته می‌شود
  }
}
