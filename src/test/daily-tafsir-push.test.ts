import { describe, it, expect } from 'vitest';
import { buildDailyTafsirMessage, localDateKeyForTimeZone, validateSubscriptionInput } from '../../server/dailyTafsirPush';
import { TADABBUR_POOL } from '../data/tadabburPool';
import { dailyPoolIndex } from '../services/tadabbur/tadabburCore';
import { urlBase64ToUint8Array } from '../services/dailyTafsirNotification';
import { VAPID_PUBLIC_KEY } from '../config/pushConfig';

describe('اعلان روزانهٔ ارجاع به تفسیر آیه', () => {
  it('هر روز همان آیهٔ «آیهٔ منتخب امروز» صفحهٔ اصلی را اعلام می‌کند', () => {
    for (const dateKey of ['2026-12-24', '2026-12-25', '2027-01-01']) {
      const payload = buildDailyTafsirMessage(dateKey, 'https://mobinquran.vercel.app');
      const expected = TADABBUR_POOL[dailyPoolIndex(dateKey, TADABBUR_POOL.length)];
      expect(payload.title).toBe('تفسیر آیهٔ امروز');
      expect(payload.url).toBe(`https://mobinquran.vercel.app/quran/${expected.surahId}/${expected.verseNumber}?action=daily-tafsir`);
      expect(payload.body).toContain(expected.theme);
      expect(payload.tag).toBe(`daily-tafsir-${dateKey}`);
      expect(payload.icon).toBe('/icon-192.png');
    }
  });

  it('تاریخ محلی منطقهٔ زمانی را درست محاسبه می‌کند', () => {
    const instant = new Date('2026-12-24T00:30:00Z');
    expect(localDateKeyForTimeZone(instant, 'Asia/Tehran')).toBe('2026-12-24');
    expect(localDateKeyForTimeZone(instant, 'America/New_York')).toBe('2026-12-23');
    expect(localDateKeyForTimeZone(instant, 'Invalid/Zone')).toBe('2026-12-24');
  });

  it('ورودی اشتراک را اعتبارسنجی می‌کند', () => {
    const valid = {
      subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: { p256dh: 'key-p256dh', auth: 'key-auth' },
      },
      timeZone: 'Asia/Tehran',
    };
    expect(validateSubscriptionInput(valid)?.timeZone).toBe('Asia/Tehran');
    expect(validateSubscriptionInput({ ...valid, timeZone: 'Bad/Zone' })).toBeNull();
    expect(validateSubscriptionInput({ subscription: { endpoint: 'http://insecure.example', keys: valid.subscription.keys } })).toBeNull();
    expect(validateSubscriptionInput({ subscription: { endpoint: valid.subscription.endpoint, keys: { p256dh: '', auth: 'x' } } })).toBeNull();
    expect(validateSubscriptionInput(null)).toBeNull();
  });

  it('کلید عمومی VAPID را به بایت‌های Uint8Array تبدیل می‌کند', () => {
    const bytes = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(60);
    expect(Array.from(bytes).every((b) => b >= 0 && b <= 255)).toBe(true);
  });
});
