import type { AudioSource, ReciterId } from './audioSources';

/**
 * پخش آیه‌به‌آیه از فایل کامل سوره.
 *
 * بعضی قاریان (فعلاً فقط «شیخ محمد الفقیه») فایل جداگانه برای هر آیه ندارند و تنها یک MP3 برای کل سوره
 * در دسترس است. برای این قاریان، بازهٔ زمانی هر آیه در فایل سوره از دادهٔ `surah-segments` خوانده می‌شود
 * و پلیر با seek به ابتدای آیه می‌رود و در انتهای آیه متوقف می‌شود.
 *
 * دادهٔ `public/data/surah-segments/faqih.json` با scripts/build-faqih-timings.mjs ساخته می‌شود.
 */

export interface SurahSeekTable {
  /** فاصلهٔ جدول: افست بایتی فریم‌های 0، n، 2n، … (فریم 0 = نخستین فریم صوتی پس از فریم Xing/Info) */
  n: number;
  /** اختلاف بایتی هر خانه با خانهٔ قبلی (خانهٔ اول: افست مطلق فریم 0) */
  d: number[];
}

export interface SurahSegmentData {
  /** اندازهٔ فایل سوره بر حسب بایت (زمان‌بندی‌ها برای همین نسخهٔ فایل معتبرند) */
  size: number;
  /** n+1 مرز بر حسب میلی‌ثانیه: cuts[i] ابتدای آیهٔ i+1 و cuts[n] انتهای آخرین آیه؛ null = نامشخص */
  cuts: (number | null)[];
  /** فقط برای فایل‌های VBR: جدول افست فریم‌ها جهت برش دقیق با Range */
  seek?: SurahSeekTable;
}

interface SurahSegmentsDataset {
  schemaVersion: number;
  reciterId: string;
  surahs: Record<string, SurahSegmentData>;
}

const SEGMENT_FILES: Partial<Record<ReciterId, string>> = {
  faqih: 'faqih.json',
};

/** آیا برای این قاری دادهٔ نقاط برش سوره وجود دارد؟ */
export const hasSurahSegments = (reciterId: ReciterId): boolean => reciterId in SEGMENT_FILES;

/** منبع «فایل کامل سوره» است یا «فایل جداگانهٔ هر آیه»؟ */
export const isSurahLevelSource = (
  source: Pick<AudioSource, 'granularity'> | null | undefined
): boolean => source?.granularity === 'surah';

const datasetPromises: Partial<Record<ReciterId, Promise<SurahSegmentsDataset>>> = {};

function loadDataset(reciterId: ReciterId): Promise<SurahSegmentsDataset> | null {
  const file = SEGMENT_FILES[reciterId];
  if (!file) return null;
  if (!datasetPromises[reciterId]) {
    datasetPromises[reciterId] = fetch(`/data/surah-segments/${file}`)
      .then((response) => {
        if (!response.ok) throw new Error(`Surah segment data request failed: ${response.status}`);
        return response.json() as Promise<SurahSegmentsDataset>;
      })
      .catch((error) => {
        delete datasetPromises[reciterId];
        throw error;
      });
  }
  return datasetPromises[reciterId]!;
}

/** کل دادهٔ نقاط برش یک قاری (یا null اگر داده‌ای ثبت نشده یا بارگذاری نشد). */
export async function loadSurahSegmentsDataset(reciterId: ReciterId): Promise<SurahSegmentsDataset | null> {
  const pending = loadDataset(reciterId);
  if (!pending) return null;
  try {
    return await pending;
  } catch {
    return null;
  }
}

/** نقاط برش یک سورهٔ مشخص (یا null). */
export async function loadSurahSegments(
  reciterId: ReciterId,
  surahId: number
): Promise<SurahSegmentData | null> {
  const dataset = await loadSurahSegmentsDataset(reciterId);
  return dataset?.surahs[String(surahId)] ?? null;
}

export interface AyahSpan {
  /** ابتدای آیه در فایل سوره (میلی‌ثانیه) */
  startMs: number;
  /** انتهای آیه؛ null یعنی تا پایان فایل */
  endMs: number | null;
  /** true وقتی یکی از مرزها به‌علت نبود نقطهٔ برش، تخمینی است */
  approximate: boolean;
  /** اولین و آخرین آیهٔ بلوکی که پخش می‌شود (برای آیهٔ دقیق، هر دو برابر شمارهٔ آیه‌اند) */
  firstVerse: number;
  lastVerse: number;
}

/**
 * بازهٔ زمانی یک آیه در فایل سوره.
 *
 * اگر مرزهای آیه نامشخص باشند (چند آیهٔ پیاپی بدون نقطهٔ برش)، نزدیک‌ترین مرزهای معلومِ قبل و بعد
 * گرفته می‌شوند و مرزهای میانی به نسبت تعداد حروف آیه‌ها تقسیم می‌شوند؛ نتیجه در این حالت تقریبی است.
 */
export function getAyahSpan(
  segment: SurahSegmentData,
  verseNumber: number,
  letterCount: (verseNumber: number) => number = () => 1
): AyahSpan | null {
  const cuts = segment.cuts;
  const verseCount = cuts.length - 1;
  if (verseNumber < 1 || verseNumber > verseCount || verseCount < 1) return null;

  const start = cuts[verseNumber - 1];
  const end = cuts[verseNumber];
  if (start !== null && end !== null) {
    return { startMs: start, endMs: end, approximate: false, firstVerse: verseNumber, lastVerse: verseNumber };
  }

  // گسترش به بلوک: نزدیک‌ترین مرز معلوم قبل و بعد
  let first = verseNumber;
  while (first > 1 && cuts[first - 1] === null) first--;
  let last = verseNumber;
  while (last < verseCount && cuts[last] === null) last++;

  const blockStart = cuts[first - 1];
  const blockEnd = cuts[last];
  if (blockStart === null) return null; // ابتدای سوره نامشخص است
  if (blockEnd === null) {
    // بلوک تا پایان فایل ادامه دارد؛ فقط اگر تک‌آیه باشد قابل پخش است
    if (last !== verseNumber) return null;
    return { startMs: blockStart, endMs: null, approximate: false, firstVerse: verseNumber, lastVerse: verseNumber };
  }

  // تقسیم زمان بلوک به نسبت تعداد حروف آیه‌ها
  const weights: number[] = [];
  for (let v = first; v <= last; v++) weights.push(Math.max(1, letterCount(v)));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const boundaryAfter = (verse: number): number => {
    let cumulative = 0;
    for (let v = first; v <= verse; v++) cumulative += weights[v - first];
    return Math.round(blockStart + ((blockEnd - blockStart) * cumulative) / totalWeight);
  };

  return {
    startMs: verseNumber === first ? blockStart : boundaryAfter(verseNumber - 1),
    endMs: verseNumber === last ? blockEnd : boundaryAfter(verseNumber),
    approximate: true,
    firstVerse: first,
    lastVerse: last,
  };
}

/**
 * طول کل سوره بر اساس آخرین نقطهٔ برش (میلی‌ثانیه)؛ null اگر انتهای سوره نقطهٔ برش نداشته باشد.
 */
export function getSurahDurationMs(segment: SurahSegmentData): number | null {
  const last = segment.cuts[segment.cuts.length - 1];
  return typeof last === 'number' ? last : null;
}

/**
 * شمارهٔ آیه‌ای که زمان داده‌شده در آن قرار دارد.
 *
 * مرزهای نامشخص (نقطهٔ برش null) مانند getAyahSpan به‌صورت بلوکی با تقسیم به نسبت تعداد حروف در نظر گرفته می‌شوند.
 * اگر زمان پیش از اولین نقطهٔ برش معلوم باشد، آیهٔ اول و اگر پس از آخرین نقطهٔ برش باشد، آخرین آیه برگردانده می‌شود.
 */
export function findVerseAtTime(
  segment: SurahSegmentData,
  timeMs: number,
  letterCount: (verseNumber: number) => number = () => 1
): number | null {
  const cuts = segment.cuts;
  const verseCount = cuts.length - 1;
  if (verseCount < 1) return null;

  // آخرین نقطهٔ برش معلوم که پیش از زمان داده‌شده است (نقاط برش معلوم صعودی‌اند؛ تعدادشان کم است)
  let known = -1;
  for (let i = 0; i <= verseCount; i++) {
    const value = cuts[i];
    if (value !== null && value <= timeMs) known = i;
  }
  if (known === -1) return 1;
  if (known >= verseCount) return verseCount;

  const candidate = known + 1;
  if (cuts[candidate] !== null) return candidate;

  // بلوک آیاتی که نقطهٔ برش ندارند: مرزهای میانی با getAyahSpan تخمین زده می‌شوند
  for (let verse = candidate; verse <= verseCount; verse++) {
    const span = getAyahSpan(segment, verse, letterCount);
    if (!span) break;
    if (span.endMs === null || timeMs < span.endMs) return verse;
  }
  return candidate;
}

/** فایل سوره نرخ بیت متغیر دارد؟ (نیازمند برش بایتی به‌جای seek زمانی) */
export const isVariableBitrate = (segment: SurahSegmentData): boolean => !!segment.seek;

// ───────────────────────────── هندسهٔ فریم‌های MP3 ─────────────────────────────

export interface Mp3FrameInfo {
  sampleRate: number;
  samplesPerFrame: number;
  /** نمونه‌هایی که رمزگشا در ابتدای فایل حذف می‌کند (تأخیر رمزنگار + رمزگشا، از تگ LAME) */
  skipSamples: number;
}

const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44100, 48000, 32000];

interface FrameHeader {
  length: number;
  sampleRate: number;
  samplesPerFrame: number;
  bitrate: number;
  mpeg1: boolean;
  mono: boolean;
}

function readFrameHeader(bytes: Uint8Array, at: number): FrameHeader | null {
  if (at < 0 || at + 4 > bytes.length) return null;
  if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (bytes[at + 1] >> 3) & 3; // 3 = MPEG-1، 2 = MPEG-2، 0 = MPEG-2.5
  const layer = (bytes[at + 1] >> 1) & 3; // 1 = Layer III
  if (version === 1 || layer !== 1) return null;
  const bitrateIndex = bytes[at + 2] >> 4;
  const sampleRateIndex = (bytes[at + 2] >> 2) & 3;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return null;
  const mpeg1 = version === 3;
  const sampleRate = SAMPLE_RATES[sampleRateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const bitrate = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex] * 1000;
  const samplesPerFrame = mpeg1 ? 1152 : 576;
  const padding = (bytes[at + 2] >> 1) & 1;
  return {
    length: Math.floor(((samplesPerFrame / 8) * bitrate) / sampleRate) + padding,
    sampleRate,
    samplesPerFrame,
    bitrate,
    mpeg1,
    mono: bytes[at + 3] >> 6 === 3,
  };
}

const sameStream = (a: FrameHeader, b: FrameHeader): boolean =>
  a.sampleRate === b.sampleRate && a.samplesPerFrame === b.samplesPerFrame && a.mono === b.mono;

/** نخستین افست ≥ from که یک فریم معتبر است و دو فریم هم‌خانواده پس از آن می‌آید (پرهیز از sync کاذب). */
function findSync(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 4 <= bytes.length; i++) {
    const frame = readFrameHeader(bytes, i);
    if (!frame) continue;
    let cursor = i + frame.length;
    let ok = true;
    for (let k = 0; k < 2 && cursor + 4 <= bytes.length; k++) {
      const next = readFrameHeader(bytes, cursor);
      if (!next || !sameStream(frame, next)) {
        ok = false;
        break;
      }
      cursor += next.length;
    }
    if (ok) return i;
  }
  return -1;
}

const readAscii = (bytes: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let i = 0; i < length && at + i < bytes.length; i++) out += String.fromCharCode(bytes[at + i]);
  return out;
};

const readUint32 = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

/**
 * خواندن مشخصات فریم‌ها از ابتدای فایل MP3 (۱۶ کیلوبایت اول کافی است).
 * از روی هدر ID3v2 رد می‌شود، نخستین فریم معتبر را می‌یابد و در صورت وجود تگ Xing/Info،
 * تأخیر رمزنگار را از تگ LAME استخراج می‌کند. اگر ورودی MP3 معتبر نباشد null برمی‌گرداند.
 */
export function probeMp3Header(bytes: Uint8Array): Mp3FrameInfo | null {
  let base = 0;
  while (bytes.length - base >= 10 && readAscii(bytes, base, 3) === 'ID3') {
    const size =
      ((bytes[base + 6] & 0x7f) << 21) |
      ((bytes[base + 7] & 0x7f) << 14) |
      ((bytes[base + 8] & 0x7f) << 7) |
      (bytes[base + 9] & 0x7f);
    base += 10 + size + (bytes[base + 5] & 0x10 ? 10 : 0);
  }

  const at = findSync(bytes, base);
  if (at < 0) return null;
  const frame = readFrameHeader(bytes, at)!;
  const info: Mp3FrameInfo = {
    sampleRate: frame.sampleRate,
    samplesPerFrame: frame.samplesPerFrame,
    skipSamples: 0,
  };

  const sideInfo = frame.mpeg1 ? (frame.mono ? 17 : 32) : frame.mono ? 9 : 17;
  const tagAt = at + 4 + sideInfo;
  const tag = readAscii(bytes, tagAt, 4);
  if (tag === 'Xing' || tag === 'Info') {
    const flags = readUint32(bytes, tagAt + 4);
    // فیلدهای frames/bytes/TOC/quality به ترتیب با بیت‌های ۱، ۲، ۴، ۸ می‌آیند؛ سپس تگ LAME
    const lameAt =
      tagAt + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    if (/^(LAME|Lavc|Lavf|GOGO|L3\.9)/.test(readAscii(bytes, lameAt, 4)) && lameAt + 22 < bytes.length) {
      info.skipSamples = ((bytes[lameAt + 21] << 4) | (bytes[lameAt + 22] >> 4)) + 529;
    }
  }
  return info;
}

/** شمارهٔ فریم صوتی متناظر با یک زمان (میلی‌ثانیه) در فایل. */
export const timeToFrame = (timeMs: number, info: Mp3FrameInfo): number =>
  Math.floor((Math.max(0, timeMs / 1000) * info.sampleRate + info.skipSamples) / info.samplesPerFrame);

/** زمان شروع (میلی‌ثانیه) یک فریم صوتی در فایل. */
export const frameToTime = (frame: number, info: Mp3FrameInfo): number =>
  ((frame * info.samplesPerFrame - info.skipSamples) / info.sampleRate) * 1000;

/** افست‌های مطلق بایتی جدول seek (فریم‌های 0، n، 2n، …). */
export function seekTableOffsets(seek: SurahSeekTable): number[] {
  const offsets: number[] = [];
  let at = 0;
  for (const delta of seek.d) {
    at += delta;
    offsets.push(at);
  }
  return offsets;
}

export interface ByteSlice {
  /** بایت‌های start..end (شامل هر دو) */
  start: number;
  end: number;
  /** زمان فایل (میلی‌ثانیه) متناظر با ابتدای این برش */
  startTimeMs: number;
}

/**
 * بازهٔ بایتی لازم برای پخش [startMs, endMs] از یک فایل VBR، بر پایهٔ جدول seek.
 * برش از ابتدای یک خانهٔ جدول (مرز دقیق فریم) شروع می‌شود و تا نخستین خانهٔ جدول پس از انتهای آیه
 * ادامه می‌یابد؛ بنابراین زمان شروع برش دقیق است و حاشیهٔ کافی برای bit reservoir وجود دارد.
 */
export function getByteSlice(
  segment: SurahSegmentData,
  info: Mp3FrameInfo,
  startMs: number,
  endMs: number | null
): ByteSlice | null {
  const seek = segment.seek;
  if (!seek || seek.n <= 0) return null;
  const offsets = seekTableOffsets(seek);
  const marginFrames = 12; // حدود ۰٫۳ ثانیه پیش از آیه

  const firstFrame = Math.max(0, timeToFrame(startMs, info) - marginFrames);
  const from = Math.floor(firstFrame / seek.n);
  if (from >= offsets.length) return null;

  const lastFrame = endMs === null ? Number.POSITIVE_INFINITY : timeToFrame(endMs, info) + 4;
  const to = Math.ceil(lastFrame / seek.n);
  const start = offsets[from];
  const end = to < offsets.length ? offsets[to] - 1 : segment.size - 1;
  if (end <= start) return null;

  return { start, end, startTimeMs: frameToTime(from * seek.n, info) };
}
