import type { ReciterId } from './audioSources';
import { getCachedAudioBlobUrl } from './audioCacheService';
import type { AyahFitPoint } from './ayahTimeline';

/**
 * نگهداری طول واقعی فایل صوتی هر آیه (میلی‌ثانیه) برای ساخت نوار پیشرفت «کل سوره».
 *
 * این داده فقط یک «کمکیِ رابط کاربری» است و هیچ ارتباطی با صوت‌های دانلودشدهٔ کاربر ندارد:
 * فایل‌های صوتی در Cache Storage (quran-audio-v1) دست‌نخورده می‌مانند و از این ماژول هیچ حذفی روی آن‌ها انجام نمی‌شود.
 * اندازه‌گیری آیه‌های دانلودشده صرفاً خواندنِ همان فایل‌های موجود در کش است.
 */

/** ورودی ذخیره‌شده برای هر آیه: [طول فایل (میلی‌ثانیه)، تعداد حروف آیه یا null] */
type StoredEntry = readonly [ms: number, letters: number | null];

const STORAGE_PREFIX = 'mobin_ayah_durations_v1:';
const MIN_RECORDED_MS = 200;
const MAX_RECORDED_MS = 30 * 60 * 1000;

const memory = new Map<string, (StoredEntry | null)[]>();
const listeners = new Set<() => void>();

const storageKey = (reciterId: ReciterId, surahId: number): string => `${STORAGE_PREFIX}${reciterId}:${surahId}`;

const isValidMs = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= MIN_RECORDED_MS && value <= MAX_RECORDED_MS;

const toLetters = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;

function parseEntry(value: unknown): StoredEntry | null {
  if (isValidMs(value)) return [Math.round(value), null];
  if (Array.isArray(value) && isValidMs(value[0])) return [Math.round(value[0]), toLetters(value[1])];
  return null;
}

function read(reciterId: ReciterId, surahId: number): (StoredEntry | null)[] {
  const key = storageKey(reciterId, surahId);
  const cached = memory.get(key);
  if (cached) return cached;

  let values: (StoredEntry | null)[] = [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) values = parsed.map(parseEntry);
    }
  } catch {
    // حافظهٔ محلی در دسترس نیست یا داده خراب است؛ فقط حافظهٔ موقت استفاده می‌شود
  }
  memory.set(key, values);
  return values;
}

/** طول اندازه‌گیری‌شدهٔ فایل آیه‌های یک سوره؛ خانهٔ i مربوط به آیهٔ i+1 و null یعنی اندازه‌گیری نشده. */
export function getMeasuredAyahDurations(reciterId: ReciterId, surahId: number): (number | null)[] {
  // آیه‌های ثبت‌نشده ممکن است حفره باشند؛ به null صریح تبدیل می‌شوند
  return Array.from(read(reciterId, surahId), (entry) => entry?.[0] ?? null);
}

/**
 * همهٔ آیه‌های اندازه‌گیری‌شدهٔ یک قاری (در همهٔ سوره‌ها) به‌صورت نقاط برازش «تعداد حروف ← طول فایل».
 * آیه‌هایی که تعداد حروفشان ثبت نشده است در نتیجه نمی‌آیند.
 */
export function getReciterFitPoints(reciterId: ReciterId): AyahFitPoint[] {
  const prefix = `${STORAGE_PREFIX}${reciterId}:`;
  const surahIds = new Set<number>();

  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) surahIds.add(Number(key.slice(prefix.length)));
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const surahId = Number(key.slice(prefix.length));
      if (Number.isInteger(surahId) && surahId > 0) surahIds.add(surahId);
    }
  } catch {
    // حافظهٔ محلی در دسترس نیست؛ فقط داده‌های بارگذاری‌شده در این نشست استفاده می‌شوند
  }

  const points: AyahFitPoint[] = [];
  for (const surahId of surahIds) {
    for (const entry of read(reciterId, surahId)) {
      if (entry && entry[1] !== null) points.push({ letters: entry[1], ms: entry[0] });
    }
  }
  return points;
}

/**
 * ثبت طول واقعی فایل یک آیه. در صورت تغییر، true برمی‌گرداند و مشترک‌ها را خبر می‌کند.
 * مقادیر نامعتبر (بی‌نهایت، صفر، منفی یا خارج از بازهٔ منطقی) نادیده گرفته می‌شوند.
 * letterCount تعداد حروف آیه است (برای کالیبره‌کردن مدل تخمین) و در صورت نامشخص‌بودن null/undefined می‌گیرد.
 */
export function recordAyahDuration(
  reciterId: ReciterId,
  surahId: number,
  verseNumber: number,
  durationMs: number,
  letterCount?: number | null
): boolean {
  if (!Number.isInteger(verseNumber) || verseNumber < 1) return false;
  if (!Number.isFinite(durationMs)) return false;
  const rounded = Math.round(durationMs);
  if (rounded < MIN_RECORDED_MS || rounded > MAX_RECORDED_MS) return false;

  const letters = toLetters(letterCount);
  const key = storageKey(reciterId, surahId);
  const values = read(reciterId, surahId);
  const existing = values[verseNumber - 1] ?? null;
  if (existing && existing[0] === rounded && (letters === null || existing[1] === letters)) return false;

  values[verseNumber - 1] = [rounded, letters ?? existing?.[1] ?? null];
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // سهمیهٔ ذخیره‌سازی پر است یا حالت خصوصی؛ اندازه‌گیری‌ها فقط در حافظهٔ موقت می‌مانند
  }
  listeners.forEach((listener) => listener());
  return true;
}

/** اشتراک در تغییرات اندازه‌گیری‌ها (برای به‌روزرسانی نوار پیشرفت). */
export function subscribeAyahDurations(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** پاک‌کردن اندازه‌گیری‌های ذخیره‌شده (فقط برای تست‌ها؛ برنامه آن را صدا نمی‌زند). */
export function resetAyahDurations(): void {
  memory.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    // ignore
  }
  listeners.forEach((listener) => listener());
}

/** خواندن طول یک فایل صوتی از روی آدرس Blob (بدون پخش). */
export type BlobDurationProbe = (blobUrl: string, signal?: AbortSignal) => Promise<number | null>;

const defaultProbe: BlobDurationProbe = (blobUrl, signal) =>
  new Promise<number | null>((resolve) => {
    if (typeof Audio === 'undefined') {
      resolve(null);
      return;
    }

    const audio = new Audio();
    audio.preload = 'metadata';
    let settled = false;

    const finish = (ms: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeEventListener('loadedmetadata', read);
      audio.removeEventListener('durationchange', read);
      audio.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      try {
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // ignore
      }
      resolve(ms);
    };
    const read = () => {
      const duration = audio.duration;
      if (Number.isFinite(duration) && duration > 0) finish(Math.round(duration * 1000));
    };
    const onError = () => finish(null);
    const onAbort = () => finish(null);
    const timer = window.setTimeout(() => finish(null), 8000);

    audio.addEventListener('loadedmetadata', read);
    audio.addEventListener('durationchange', read);
    audio.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);

    if (signal?.aborted) {
      finish(null);
      return;
    }
    audio.src = blobUrl;
    audio.load();
  });

export interface MeasureCachedOptions {
  signal?: AbortSignal;
  /** تعداد فایل‌هایی که هم‌زمان خوانده می‌شوند */
  concurrency?: number;
  probe?: BlobDurationProbe;
  /** تعداد حروف هر آیه (برای کالیبره‌کردن مدل تخمین)؛ null یعنی نامشخص */
  letterCount?: (verseNumber: number) => number | null;
  onMeasured?: (verseNumber: number, durationMs: number) => void;
}

/**
 * اندازه‌گیری طول فایل آیه‌هایی که کاربر قبلاً برای پخش آفلاین دانلود کرده است.
 *
 * هیچ درخواست شبکه‌ای انجام نمی‌شود و هیچ فایلی از کش حذف یا جابه‌جا نمی‌شود؛ فقط فایل‌های موجود خوانده می‌شوند
 * تا نوار پیشرفت کل سوره از همان ابتدا دقیق باشد. آیه‌هایی که قبلاً اندازه‌گیری شده‌اند نادیده گرفته می‌شوند.
 *
 * @returns تعداد آیه‌هایی که اندازه‌گیری جدید برایشان ثبت شد
 */
export async function measureCachedAyahDurations(
  reciterId: ReciterId,
  surahId: number,
  verseCount: number,
  options: MeasureCachedOptions = {}
): Promise<number> {
  const { signal, concurrency = 3, probe = defaultProbe, letterCount, onMeasured } = options;

  const stored = read(reciterId, surahId);
  const pending: number[] = [];
  for (let verseNumber = 1; verseNumber <= verseCount; verseNumber++) {
    if (stored[verseNumber - 1] == null) pending.push(verseNumber);
  }

  let measured = 0;
  let next = 0;

  const worker = async () => {
    while (next < pending.length) {
      if (signal?.aborted) return;
      const verseNumber = pending[next++];
      let blobUrl: string | null = null;
      try {
        const cached = await getCachedAudioBlobUrl(reciterId, surahId, verseNumber);
        if (!cached) continue;
        blobUrl = cached.blobUrl;
        const durationMs = await probe(blobUrl, signal);
        if (
          durationMs !== null &&
          recordAyahDuration(reciterId, surahId, verseNumber, durationMs, letterCount?.(verseNumber) ?? null)
        ) {
          measured++;
          onMeasured?.(verseNumber, durationMs);
        }
      } catch {
        // خطای خواندن یک فایل نباید کل اندازه‌گیری را متوقف کند
      } finally {
        if (blobUrl) {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
            // ignore
          }
        }
      }
    }
  };

  const workers = Math.min(Math.max(1, concurrency), pending.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return measured;
}
