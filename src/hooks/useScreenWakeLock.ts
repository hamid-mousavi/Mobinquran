import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
};

/**
 * نگه داشتن صفحه روشن فقط در صفحات قرائت.
 * با پشتیبانی از Screen Wake Lock API (مرورگرها و TWA اندروید) و بدون نیاز به پلاگین بومی.
 * هنگام رفتن به پس‌زمینه یا خروج از صفحهٔ قرائت قفل آزاد می‌شود تا باتری هدر نرود.
 */
export function useScreenWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || typeof document === 'undefined') return;
    const wakeLock = (navigator as WakeLockNavigator).wakeLock;
    if (!wakeLock) return;

    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
      try {
        const next = await wakeLock.request('screen');
        if (cancelled) {
          await next.release().catch(() => {});
          return;
        }
        sentinel = next;
        next.addEventListener?.('release', () => {
          if (sentinel === next) sentinel = null;
        });
      } catch {
        // در صورت عدم پشتیبانی دستگاه یا رد مجوز، بدون مزاحمت ادامه می‌دهیم
        sentinel = null;
      }
    };

    const release = async () => {
      const current = sentinel;
      sentinel = null;
      if (current && !current.released) {
        await current.release().catch(() => {});
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire();
      else void release();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    void acquire();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void release();
    };
  }, [enabled]);
}
