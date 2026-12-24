import { createHash } from 'node:crypto';
import webPush from 'web-push';
import { TADABBUR_POOL } from '../src/data/tadabburPool';
import { ALL_SURAHS } from '../src/data/surahs';
import { dailyPoolIndex } from '../src/services/tadabbur/tadabburCore';
import { toPersianDigits } from '../src/utils/textNormalization';

const SUBSCRIPTIONS_INDEX = 'quran-push:subscriptions';
const SUBSCRIPTION_TTL_SECONDS = 90 * 24 * 60 * 60; // ۹۰ روز؛ کاربر هر بار باز کردن برنامه تمدید می‌کند

export interface StoredPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  timeZone: string;
  createdAt: string;
}

export interface DailyTafsirPayload {
  title: string;
  body: string;
  url: string;
  icon: string;
  tag: string;
}

function env(name: string): string {
  return (process.env[name] || '').trim();
}

export function isPushServerConfigured(): boolean {
  return Boolean(
    env('UPSTASH_REDIS_REST_URL') &&
    env('UPSTASH_REDIS_REST_TOKEN') &&
    env('VAPID_PUBLIC_KEY') &&
    env('VAPID_PRIVATE_KEY') &&
    env('VAPID_SUBJECT'),
  );
}

/** تاریخ محلی YYYY-MM-DD برای منطقهٔ زمانی کاربر (تا آیهٔ اعلان با «آیهٔ منتخب امروز» دستگاهش یکسان باشد) */
export function localDateKeyForTimeZone(date: Date, timeZone: string): string {
  let tz = 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    tz = timeZone;
  } catch {
    tz = 'UTC';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '01';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** ساخت متن اعلان صرفاً از ارجاع معتبر آیه و موضوع آن؛ بدون متن تفسیری حدسی یا AI */
export function buildDailyTafsirMessage(dateKey: string, origin = ''): DailyTafsirPayload {
  const index = dailyPoolIndex(dateKey, TADABBUR_POOL.length);
  const item = TADABBUR_POOL[index];
  const surah = ALL_SURAHS.find((s) => s.id === item.surahId);
  const surahName = surah?.namePersian || `سوره ${item.surahId}`;
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    title: 'تفسیر آیهٔ امروز',
    body: `سورهٔ ${surahName}، آیهٔ ${toPersianDigits(item.verseNumber)} · ${item.theme} — برای خواندن تفسیر لمس کنید.`,
    url: `${cleanOrigin}/quran/${item.surahId}/${item.verseNumber}?action=daily-tafsir`,
    icon: '/icon-192.png',
    tag: `daily-tafsir-${dateKey}`,
  };
}

function subscriptionKey(endpoint: string): string {
  return `quran-push:sub:${createHash('sha256').update(endpoint).digest('hex')}`;
}

export function validateSubscriptionInput(raw: unknown): StoredPushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const s = r.subscription as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') return null;
  const endpoint = s.endpoint;
  const keys = s.keys as Record<string, unknown> | undefined;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 2048) return null;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (!keys.p256dh || !keys.auth || keys.p256dh.length > 256 || keys.auth.length > 256) return null;
  const timeZone = typeof r.timeZone === 'string' && r.timeZone.length <= 64 ? r.timeZone : 'Asia/Tehran';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return null;
  }
  return {
    endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    timeZone,
    createdAt: new Date().toISOString(),
  };
}

type UpstashCommand = Array<string | number>;

async function upstashPipeline(commands: UpstashCommand[]): Promise<Array<{ result?: unknown; error?: string }>> {
  const url = env('UPSTASH_REDIS_REST_URL');
  const token = env('UPSTASH_REDIS_REST_TOKEN');
  if (!url || !token) throw new Error('Upstash Redis تنظیم نشده است.');
  const response = await fetch(`${url.replace(/\/+$/, '')}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  });
  if (!response.ok) throw new Error(`Upstash error ${response.status}`);
  const data = await response.json();
  return Array.isArray(data) ? data : [];
}

export async function savePushSubscription(sub: StoredPushSubscription): Promise<void> {
  const key = subscriptionKey(sub.endpoint);
  await upstashPipeline([
    ['SET', key, JSON.stringify(sub), 'EX', SUBSCRIPTION_TTL_SECONDS],
    ['SADD', SUBSCRIPTIONS_INDEX, key],
  ]);
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  const key = subscriptionKey(endpoint);
  await upstashPipeline([
    ['DEL', key],
    ['SREM', SUBSCRIPTIONS_INDEX, key],
  ]);
}

export async function getPushSubscriptions(): Promise<StoredPushSubscription[]> {
  const membersResult = await upstashPipeline([['SMEMBERS', SUBSCRIPTIONS_INDEX]]);
  const keys = membersResult[0]?.result;
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const out: StoredPushSubscription[] = [];
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50).map(String);
    const res = await upstashPipeline([['MGET', ...chunk]]);
    const values = res[0]?.result;
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      if (typeof value !== 'string') continue;
      try {
        const parsed = JSON.parse(value) as StoredPushSubscription;
        if (typeof parsed.endpoint === 'string' && parsed.keys?.p256dh && parsed.keys?.auth) {
          out.push(parsed);
        }
      } catch {
        // رکورد ناقص نادیده گرفته می‌شود
      }
    }
  }
  return out;
}

export interface DailyTafsirSendResult {
  sent: number;
  failed: number;
  removed: number;
  skipped: number;
  dateKeys: string[];
}

/** ارسال یک اعلان به هر اشتراک بر اساس تاریخ محلی همان کاربر */
export async function sendDailyTafsirPush(now: Date = new Date()): Promise<DailyTafsirSendResult> {
  const result: DailyTafsirSendResult = { sent: 0, failed: 0, removed: 0, skipped: 0, dateKeys: [] };
  if (!isPushServerConfigured()) return result;

  const publicKey = env('VAPID_PUBLIC_KEY');
  const privateKey = env('VAPID_PRIVATE_KEY');
  const subject = env('VAPID_SUBJECT');
  webPush.setVapidDetails(subject, publicKey, privateKey);

  const origin = (env('PUBLIC_APP_URL') || `https://${env('VERCEL_URL')}`).replace(/\/+$/, '');
  if (!origin.startsWith('https://')) throw new Error('PUBLIC_APP_URL برای لینک اعلان تنظیم نشده است.');

  const subscriptions = await getPushSubscriptions();
  const dateKeys = new Set<string>();

  await Promise.all(subscriptions.map(async (sub) => {
    const dateKey = localDateKeyForTimeZone(now, sub.timeZone);
    dateKeys.add(dateKey);
    const payload = buildDailyTafsirMessage(dateKey, origin);
    try {
      await webPush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(payload),
        { TTL: 24 * 60 * 60 },
      );
      result.sent += 1;
      // تمدید ۹۰ روزهٔ اشتراک فعال
      await savePushSubscription(sub).catch(() => {});
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await removePushSubscription(sub.endpoint).catch(() => {});
        result.removed += 1;
      } else {
        result.failed += 1;
      }
    }
  }));

  result.dateKeys = Array.from(dateKeys).sort();
  result.skipped = subscriptions.length - result.sent - result.failed - result.removed;
  return result;
}
