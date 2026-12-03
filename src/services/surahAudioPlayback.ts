import {
  getProxiedAudioUrl,
  shouldUseProxy,
  type AudioSource,
  type ReciterId,
} from './audioSources';
import { getCachedSurahAudio } from './audioCacheService';
import {
  getAyahSpan,
  getByteSlice,
  isVariableBitrate,
  loadSurahSegments,
  probeMp3Header,
  type AyahSpan,
} from './surahAudio';

/**
 * برنامه‌ریزی پخش یک آیه از فایل کامل سوره.
 *
 * دو حالت دارد:
 *  - seek: کل فایل سوره به پلیر داده می‌شود و پلیر با seek زمانی به ابتدای آیه می‌رود (فایل‌های CBR).
 *  - slice: برای فایل‌های VBR که seek زمانی مرورگر در آن‌ها دقیق نیست، بایت‌های محدودهٔ آیه
 *    (بر پایهٔ جدول seek) جداگانه گرفته می‌شوند و به‌صورت یک فایل مستقل پخش می‌شوند.
 */

export type SurahPlaybackFailure =
  | 'no-segments' // دادهٔ نقاط برش این سوره موجود نیست
  | 'no-span' // زمان‌بندی این آیه قابل استخراج نیست
  | 'no-url' // منبع صوتی آدرسی برای این سوره ندارد
  | 'size-mismatch' // فایل روی سرور با فایلی که زمان‌بندی برایش ساخته شده یکسان نیست
  | 'offline'; // اینترنت قطع است و فایل سوره در کش آفلاین نیست

export interface SurahPlaybackPlan extends AyahSpan {
  url: string;
  mode: 'seek' | 'slice';
  /** زمان فایل (میلی‌ثانیه) متناظر با currentTime = 0 در پلیر */
  offsetMs: number;
  sourceIndex: number;
  viaProxy: boolean;
  host: AudioSource['host'];
  isOffline: boolean;
  /** اگر url از نوع blob: است، پس از تعویض باید آزاد شود */
  blobUrl: string | null;
}

export interface SurahPlaybackRequest {
  reciterId: ReciterId;
  source: AudioSource;
  sourceIndex: number;
  surahId: number;
  verseNumber: number;
  route: 'direct' | 'proxy' | null;
  /** تعداد حروف آیه (برای تخمین مرز آیاتی که نقطهٔ برش ندارند) */
  letterCount: (verseNumber: number) => number;
  /** پس از شکست حالت slice، پخش با seek زمانی امتحان شود */
  preferSeek?: boolean;
  signal?: AbortSignal;
}

const PROBE_BYTES = 16383;

/**
 * آخرین آدرس Blob ساخته‌شده برای فایل کامل یک سوره. با نگه‌داشتن آن، جابه‌جایی بین آیه‌های یک سوره
 * فقط یک seek است و فایل بزرگ دوباره بارگذاری نمی‌شود.
 */
let lastFullFile: { key: string; url: string } | null = null;

function fullFileBlobUrl(key: string, blob: Blob): string {
  if (lastFullFile?.key !== key) {
    lastFullFile = { key, url: URL.createObjectURL(blob) };
  }
  return lastFullFile.url;
}

/** آدرس Blob فایل کامل سوره اگر هم‌اکنون برای این کلید نگه‌داری شده باشد (وگرنه null) */
function getWholeFileBlobUrl(key: string): string | null {
  return lastFullFile?.key === key ? lastFullFile.url : null;
}

/**
 * آیا این آدرس Blob همان فایل کامل سوره است که این ماژول برای استفادهٔ مجدد نگه داشته است؟
 * پلیر پیش از آزادسازی آدرس‌های Blob باید این را بررسی کند، وگرنه آدرس نگه‌داشته‌شده باطل می‌شود.
 */
export function ownsSurahBlobUrl(url: string): boolean {
  return lastFullFile?.url === url;
}

/**
 * آزادسازی آدرس Blob فایل کامل سوره: هم از حافظهٔ مرورگر و هم از این ماژول حذف می‌شود
 * تا در استفادهٔ بعدی دوباره ساخته شود. برای سایر آدرس‌های Blob کاری انجام نمی‌دهد.
 */
export function releaseSurahBlobUrl(url: string): void {
  if (!ownsSurahBlobUrl(url)) return;
  lastFullFile = null;
  lastOfflineBlob = null;
  URL.revokeObjectURL(url);
}

/**
 * آخرین فایل کامل سوره‌ای که از کش آفلاین خوانده شده است. نگه‌داشتن آن باعث می‌شود در آیه‌های بعدی همان سوره،
 * فایل بزرگ دوباره از Cache Storage به حافظه کپی نشود (تعویض آیه بدون مکث).
 */
let lastOfflineBlob: { key: string; blob: Blob; sourceIndex: number } | null = null;

async function getOfflineSurahBlob(
  reciterId: ReciterId,
  surahId: number
): Promise<{ blob: Blob; sourceIndex: number } | null> {
  const key = `${reciterId}:${surahId}`;
  if (lastOfflineBlob?.key === key) return lastOfflineBlob;
  const cached = await getCachedSurahAudio(reciterId, surahId);
  lastOfflineBlob = cached ? { key, blob: cached.blob, sourceIndex: cached.sourceIndex } : null;
  return cached;
}

/** نتیجهٔ بررسی فایل برای هر آدرس در طول نشست (فقط نتایج موفق ذخیره می‌شوند) */
const remoteProbes = new Map<string, RemoteProbe>();

/**
 * خواندن بایت‌های start..end از یک فایل راه دور. اگر سرور Range را نادیده بگیرد (پاسخ ۲۰۰)،
 * فقط به‌اندازهٔ نیاز از جریان خوانده می‌شود و ادامهٔ دانلود لغو می‌گردد.
 */
async function fetchByteRange(
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<{ bytes: Uint8Array; totalSize: number | null; partial: boolean } | null> {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal, mode: 'cors' });
  const contentRange = response.headers.get('Content-Range');
  const totalFromRange = contentRange ? Number(contentRange.split('/')[1]) : null;
  if (response.status === 206) {
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      totalSize: totalFromRange && Number.isFinite(totalFromRange) ? totalFromRange : null,
      partial: true,
    };
  }
  if (!response.ok || !response.body) return null;

  const totalSize = Number(response.headers.get('Content-Length') ?? 0) || null;
  const wanted = end - start + 1;
  const out = new Uint8Array(wanted);
  const reader = response.body.getReader();
  let position = 0;
  let got = 0;
  while (got < wanted) {
    const { done, value } = await reader.read();
    if (done) break;
    const lo = Math.max(start - position, 0);
    const hi = Math.min(value.length, end + 1 - position);
    if (hi > lo) {
      out.set(value.subarray(lo, hi), got);
      got += hi - lo;
    }
    position += value.length;
  }
  await reader.cancel().catch(() => undefined);
  return got === wanted ? { bytes: out, totalSize, partial: false } : null;
}

interface RemoteProbe {
  /** اندازهٔ کل فایل روی سرور (اگر سرور اعلام کند) */
  size: number | null;
  /** آیا سرور به درخواست Range پاسخ ۲۰۶ داد (پخش مستقیم قابل seek است) */
  acceptsRanges: boolean;
}

/**
 * بررسی فایل روی سرور با یک درخواست یک‌بایتی: اندازهٔ واقعی و پشتیبانی از Range.
 * در صورت خطای شبکه null برمی‌گردد (نتیجهٔ ناموفق ذخیره نمی‌شود تا بعداً دوباره بررسی شود).
 */
async function probeRemoteFile(url: string, signal?: AbortSignal): Promise<RemoteProbe | null> {
  if (remoteProbes.has(url)) return remoteProbes.get(url)!;
  let probe: RemoteProbe | null = null;
  try {
    const result = await fetchByteRange(url, 0, 0, signal);
    if (result) probe = { size: result.totalSize, acceptsRanges: result.partial };
  } catch {
    probe = null;
  }
  if (probe) remoteProbes.set(url, probe);
  return probe;
}

/**
 * دریافت کل فایل سوره در حافظه (ویژهٔ سرورهایی که Range را نادیده می‌گیرند و پخش مستقیمشان قابل seek نیست).
 * فایل فقط در صورتی برگردانده می‌شود که اندازه‌اش با دادهٔ زمان‌بندی یکسان باشد.
 */
async function fetchWholeFile(url: string, expectedSize: number, signal?: AbortSignal): Promise<Blob | null> {
  const response = await fetch(url, { mode: 'cors', signal });
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  if (expectedSize && size !== expectedSize) return null;
  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

/**
 * تکه‌های از پیش دریافت‌شده (حالت برش بایتی آنلاین) تا تعویض آیه بدون مکث شبکه انجام شود.
 * کلید: قاری، سوره، آیه، منبع، مسیر مؤثر (مستقیم/پروکسی) و حالت seek.
 */
const prefetchedPlans = new Map<string, SurahPlaybackPlan>();
const pendingPrefetches = new Map<string, Promise<void>>();
const MAX_PREFETCHED_PLANS = 3;

/** ابتدای فایل (۱۶ کیلوبایت) برای تشخیص هدر MP3؛ در طول نشست نگه داشته می‌شود تا برای هر آیه دوباره دریافت نشود */
const headerProbes = new Map<string, { bytes: Uint8Array; totalSize: number | null }>();

function planKey(request: SurahPlaybackRequest): string {
  const viaProxy = request.route ? request.route === 'proxy' : shouldUseProxy(request.source.host);
  return [
    request.reciterId,
    request.surahId,
    request.verseNumber,
    request.sourceIndex,
    viaProxy ? 'proxy' : 'direct',
    request.preferSeek ? 'seek' : 'auto',
  ].join('|');
}

function takePrefetched(key: string): SurahPlaybackPlan | null {
  const plan = prefetchedPlans.get(key);
  if (!plan) return null;
  prefetchedPlans.delete(key);
  return plan;
}

function trimPrefetchedPlans(): void {
  while (prefetchedPlans.size > MAX_PREFETCHED_PLANS) {
    const oldestKey = prefetchedPlans.keys().next().value;
    if (oldestKey === undefined) break;
    const plan = prefetchedPlans.get(oldestKey);
    prefetchedPlans.delete(oldestKey);
    if (plan?.blobUrl && !ownsSurahBlobUrl(plan.blobUrl)) URL.revokeObjectURL(plan.blobUrl);
  }
}

/**
 * پیش‌دریافت برنامهٔ پخش آیه (بدون مصرف آن): پلیر پس از شروع پخش آیهٔ جاری، آیهٔ بعدی را در پس‌زمینه آماده می‌کند
 * تا هنگام رسیدن به مرز آیه، تکهٔ بعدی بدون انتظار شبکه در دسترس باشد. فقط برنامه‌های «برش بایتی» نگه داشته می‌شوند.
 */
export function prefetchSurahPlayback(request: SurahPlaybackRequest): void {
  const key = planKey(request);
  if (prefetchedPlans.has(key) || pendingPrefetches.has(key)) return;
  const pending = buildPlan(request)
    .then(({ plan }) => {
      if (plan?.mode === 'slice' && plan.blobUrl) {
        prefetchedPlans.set(key, plan);
        trimPrefetchedPlans();
      }
    })
    .catch(() => undefined)
    .finally(() => {
      pendingPrefetches.delete(key);
    });
  pendingPrefetches.set(key, pending);
}

export async function planSurahPlayback(
  request: SurahPlaybackRequest
): Promise<{ plan: SurahPlaybackPlan | null; failure: SurahPlaybackFailure | null }> {
  const key = planKey(request);
  // اگر پیش‌دریافت این آیه هنوز در جریان است، به‌جای درخواست تکراری منتظر آن می‌مانیم
  const pending = pendingPrefetches.get(key);
  if (pending) await pending;
  const prefetched = takePrefetched(key);
  if (prefetched) return { plan: prefetched, failure: null };
  return buildPlan(request);
}

async function buildPlan(
  request: SurahPlaybackRequest
): Promise<{ plan: SurahPlaybackPlan | null; failure: SurahPlaybackFailure | null }> {
  const { reciterId, source, sourceIndex, surahId, verseNumber, route, letterCount, preferSeek, signal } = request;

  const segment = await loadSurahSegments(reciterId, surahId);
  if (!segment) return { plan: null, failure: 'no-segments' };

  const span = getAyahSpan(segment, verseNumber, letterCount);
  if (!span) return { plan: null, failure: 'no-span' };

  const rawUrl = source.buildUrl(surahId, verseNumber);
  if (!rawUrl) return { plan: null, failure: 'no-url' };

  const vbr = isVariableBitrate(segment) && !preferSeek;
  const base = {
    ...span,
    sourceIndex,
    host: source.host,
    blobUrl: null as string | null,
  };

  // ۱. فایل کامل سوره در کش آفلاین
  const cached = await getOfflineSurahBlob(reciterId, surahId);
  if (cached && (!segment.size || cached.blob.size === segment.size)) {
    if (vbr) {
      try {
        const head = new Uint8Array(await cached.blob.slice(0, PROBE_BYTES + 1).arrayBuffer());
        const info = probeMp3Header(head);
        const slice = info ? getByteSlice(segment, info, span.startMs, span.endMs) : null;
        if (slice) {
          const url = URL.createObjectURL(cached.blob.slice(slice.start, slice.end + 1, 'audio/mpeg'));
          return {
            plan: { ...base, url, mode: 'slice', offsetMs: slice.startTimeMs, viaProxy: false, isOffline: true, blobUrl: url },
            failure: null,
          };
        }
      } catch {
        // ادامه با پخش کل فایل
      }
    }
    const url = fullFileBlobUrl(`offline:${reciterId}:${surahId}:${cached.sourceIndex}:${cached.blob.size}`, cached.blob);
    return {
      plan: { ...base, url, mode: 'seek', offsetMs: 0, viaProxy: false, isOffline: true, blobUrl: url },
      failure: null,
    };
  }

  // ۲. پخش آنلاین
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!isOnline) return { plan: null, failure: 'offline' };

  const viaProxy = route ? route === 'proxy' : shouldUseProxy(source.host);
  const url = viaProxy ? getProxiedAudioUrl(rawUrl) : rawUrl;

  if (vbr) {
    try {
      let head = headerProbes.get(url);
      if (!head) {
        const fetched = await fetchByteRange(url, 0, PROBE_BYTES, signal);
        // فقط نتیجهٔ موفق ذخیره می‌شود تا در صورت خطای موقت شبکه، درخواست بعدی دوباره امتحان شود
        if (fetched) headerProbes.set(url, fetched);
        head = fetched ?? undefined;
      }
      if (head?.totalSize && segment.size && head.totalSize !== segment.size) {
        return { plan: null, failure: 'size-mismatch' };
      }
      const info = head ? probeMp3Header(head.bytes) : null;
      const slice = info ? getByteSlice(segment, info, span.startMs, span.endMs) : null;
      if (slice) {
        const body = await fetchByteRange(url, slice.start, slice.end, signal);
        if (body) {
          // کست صرفاً برای سازگاری تایپی Uint8Array با BlobPart در نسخه‌های جدید TypeScript است
          const blobUrl = URL.createObjectURL(new Blob([body.bytes as BlobPart], { type: 'audio/mpeg' }));
          return {
            plan: { ...base, url: blobUrl, mode: 'slice', offsetMs: slice.startTimeMs, viaProxy, isOffline: false, blobUrl },
            failure: null,
          };
        }
      }
    } catch {
      // در صورت خطای شبکه یا نبود پشتیبانی Range، به seek زمانی برمی‌گردیم
    }
  } else {
    const probe = await probeRemoteFile(url, signal);
    if (probe?.size && segment.size && probe.size !== segment.size) {
      return { plan: null, failure: 'size-mismatch' };
    }
    if (probe && !probe.acceptsRanges) {
      // سرور Range را نادیده می‌گیرد: پخش مستقیم قابل seek نیست؛ کل فایل یک‌بار خوانده می‌شود و از روی Blob پخش می‌گردد
      const wholeKey = `online:${reciterId}:${surahId}:${sourceIndex}:${segment.size}:${viaProxy ? 'proxy' : 'direct'}`;
      const kept = getWholeFileBlobUrl(wholeKey);
      if (kept) {
        return {
          plan: { ...base, url: kept, mode: 'seek', offsetMs: 0, viaProxy, isOffline: false, blobUrl: kept },
          failure: null,
        };
      }
      try {
        const blob = await fetchWholeFile(url, segment.size, signal);
        if (blob) {
          const blobUrl = fullFileBlobUrl(wholeKey, blob);
          return {
            plan: { ...base, url: blobUrl, mode: 'seek', offsetMs: 0, viaProxy, isOffline: false, blobUrl },
            failure: null,
          };
        }
      } catch {
        // در صورت شکست، همان پخش مستقیم امتحان می‌شود
      }
    }
  }

  return {
    plan: { ...base, url, mode: 'seek', offsetMs: 0, viaProxy, isOffline: false, blobUrl: null },
    failure: null,
  };
}
