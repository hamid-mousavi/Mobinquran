/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { RangeRequestsPlugin } from 'workbox-range-requests';

declare let self: ServiceWorkerGlobalScope & typeof globalThis;

// کنترل فعال‌سازی نسخه جدید با پیام SKIP_WAITING جهت جلوگیری از وقفه در صوت و قرائت
clientsClaim();

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// منیفست precache (تزریق‌شده توسط vite-plugin-pwa / injectManifest)
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// ناوبری (SPA fallback) — معادل navigateFallback generateSW
const navigationRoute = new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  denylist: [/^\/api/],
});
registerRoute(navigationRoute);

// /api → NetworkOnly (سرور بک‌اند؛ هرگز کش نمی‌شود)
registerRoute(/^\/api\/.*/i, new NetworkOnly());

// بسته‌های آفلاین تفسیر → NetworkOnly (فایل حجیم پس از دانلود در IndexedDB ذخیره می‌شود، نه در کش سرویس‌ورکر)
registerRoute(/^\/tafsir\/.*\.json\.gz$/i, new NetworkOnly());

// فونت‌های مصحف QCF4 (۴۷ فایل): فقط با دانلود کاربر در همین کش ذخیره می‌شوند و هرگز حذف خودکار ندارند
registerRoute(
  /\/fonts\/qcf4\/.*\.woff2$/i,
  new CacheFirst({
    cacheName: 'quran-qcf4-v1',
    plugins: [new CacheableResponsePlugin({ statuses: [200] })],
  })
);

// فونت‌های خودمیزبان → CacheFirst 365 روز
registerRoute(
  /\/fonts\/.*\.woff2$/i,
  new CacheFirst({
    cacheName: 'quran-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 365 * 24 * 60 * 60 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// دادهٔ هستهٔ قرآن → CacheFirst (دائمی)
registerRoute(
  /\/data\/.*\.json$/i,
  new CacheFirst({
    cacheName: 'quran-core-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 365 * 24 * 60 * 60 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// تصاویر → CacheFirst
registerRoute(
  /\.(?:png|jpg|jpeg|svg|ico|webp)$/i,
  new CacheFirst({
    cacheName: 'quran-images-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 90 * 24 * 60 * 60 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

/**
 * صوت ترتیل (P5-T2) — معماری ADR-8:
 * باینری mp3 در Cache Storage نگهداری می‌شود و این Route نقش Range را برای Safari
 * با RangeRequestsPlugin مدیریت می‌کند (Safari بدون پاسخ 206 نمی‌تواند seek/پخش کند).
 * Hostهای مجاز برای کش: everyayah.com (ACAO *)، آینهٔ Maqra روی Hugging Face و CDN Islamic Network.
 *
 * mp3quran.net عمداً در این فهرست نیست: فایل‌های آن «کل سوره» هستند (تا حدود ۱۱۷ مگابایت) و RangeRequestsPlugin
 * برای پاسخ به یک درخواست Range کوچک، کل فایل را دانلود و بدون هیچ سقف حجمی در همین کش نگه می‌دارد.
 * پخش و ذخیرهٔ آفلاین این قاری از مسیر اختصاصی برنامه (audioCacheService + surahAudioPlayback) انجام می‌شود.
 */
const audioHostPattern =
  /^(https:\/\/everyayah\.com\/data\/|https:\/\/huggingface\.co\/datasets\/maqra-project\/|https:\/\/cdn\.islamic\.network\/quran\/audio\/)/i;
registerRoute(
  ({ url }) => audioHostPattern.test(url.href) && url.pathname.endsWith('.mp3'),
  new CacheFirst({
    cacheName: 'quran-audio-v1',
    plugins: [new RangeRequestsPlugin()],
  })
);

// اعلان روزانهٔ تفسیر آیه (Web Push)
interface DailyTafsirNotificationData {
  title?: string;
  body?: string;
  url?: string;
  icon?: string;
  tag?: string;
}

self.addEventListener('push', (event) => {
  let data: DailyTafsirNotificationData = {};
  try {
    data = event.data ? (event.data.json() as DailyTafsirNotificationData) : {};
  } catch {
    data = { body: event.data?.text() };
  }
  const title = data.title || 'تفسیر آیهٔ امروز';
  const url = data.url || '/';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || 'برای خواندن تفسیر آیهٔ امروز لمس کنید.',
      icon: data.icon || '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || 'daily-tafsir',
      data: { url },
      dir: 'rtl',
      lang: 'fa',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data as { url?: string } | null)?.url || '/';
  const target = new URL(rawUrl, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client && 'navigate' in client) {
          void client.navigate(target.href);
          return client.focus();
        }
      }
      return self.clients.openWindow(target.href);
    }),
  );
});

export {};
