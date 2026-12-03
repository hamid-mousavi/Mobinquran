/**
 * نوار پیشرفت «کل سوره» برای قاریانی که هر آیه‌شان فایل صوتی جداگانه دارد.
 *
 * در این حالت فایل واحدی برای سوره وجود ندارد؛ بنابراین خط زمانی سوره از کنار هم گذاشتن طول فایل آیه‌ها ساخته می‌شود:
 * ۱. آیه‌هایی که طول فایلشان واقعاً اندازه‌گیری شده است (پخش‌شده یا از کش آفلاین خوانده‌شده) عیناً استفاده می‌شوند.
 * ۲. برای بقیهٔ آیه‌ها، اگر زمان‌بندی واژه‌های آن قاری موجود باشد، پایان آخرین واژهٔ آیه + سکوت انتهاییِ تخمینی ملاک است.
 * ۳. در غیر این صورت، طول آیه از تعداد حروف آن تخمین زده می‌شود؛ ضرایب این تخمین با آیه‌های اندازه‌گیری‌شدهٔ همان قاری
 *    (در همهٔ سوره‌ها) کالیبره می‌شوند.
 *
 * مدل تخمین از روی حروف یک خط است: «طول = بخش ثابت + ضریب × تعداد حروف». برازش این خط با تعداد کمی آیهٔ اندازه‌گیری‌شده
 * (معمولاً آیه‌های کوتاه ابتدای سوره) ناپایدار است؛ بنابراین برازش با نقاط پیش‌فرض وزن‌دار (رگرسیون منظم) انجام می‌شود
 * تا هم با یکی‌دو آیه افراط نکند و هم با افزایش داده‌ها به سمت داده‌های واقعی برود.
 *
 * این ماژول خالص است (بدون شبکه و بدون دسترسی به حافظه) تا به‌سادگی تست شود.
 */

export interface AyahTimeline {
  /** تعداد آیه‌های سوره */
  verseCount: number;
  /** starts[i]: ابتدای آیهٔ i+1 در سوره (میلی‌ثانیه) */
  starts: number[];
  /** durations[i]: طول فایل آیهٔ i+1 (میلی‌ثانیه) */
  durations: number[];
  /** طول کل سوره (میلی‌ثانیه) */
  totalMs: number;
  /** تعداد آیه‌هایی که طولشان واقعاً اندازه‌گیری شده است */
  measuredCount: number;
}

export interface AyahFitPoint {
  /** تعداد حروف آیه (بدون اعراب) */
  letters: number;
  /** طول واقعی فایل آیه (میلی‌ثانیه) */
  ms: number;
}

export interface AyahTimelineInput {
  verseCount: number;
  /** تعداد حروف هر آیه (بدون اعراب)؛ خانهٔ i مربوط به آیهٔ i+1 */
  letterCounts: number[];
  /** طول اندازه‌گیری‌شدهٔ فایل آیه (میلی‌ثانیه)؛ null یعنی اندازه‌گیری نشده */
  measured?: (number | null | undefined)[];
  /** پایان آخرین واژهٔ آیه در فایل همان آیه (میلی‌ثانیه)؛ null یعنی موجود نیست */
  priors?: (number | null | undefined)[] | null;
  /**
   * همهٔ آیه‌های اندازه‌گیری‌شدهٔ این قاری (در همهٔ سوره‌ها) برای کالیبره‌کردن مدل حروف.
   * اگر داده نشود، فقط آیه‌های اندازه‌گیری‌شدهٔ همین سوره به کار می‌روند.
   */
  fitPoints?: AyahFitPoint[];
}

/** میانگین تعداد حروف هر آیه در کل قرآن (برای آیه‌هایی که متنشان در دسترس نیست) */
export const DEFAULT_LETTER_COUNT = 52;

export const MIN_AYAH_DURATION_MS = 300;
export const MAX_AYAH_DURATION_MS = 30 * 60 * 1000;

/**
 * ضرایب پیش‌فرض تخمین طول آیه از روی تعداد حروف (وقتی کمتر از دو آیه اندازه‌گیری شده است).
 * از برازش خطی روی زمان‌بندی واقعی سه قاری (حصری، منشاوی، عبدالباسط) به دست آمده‌اند.
 */
export const DEFAULT_MS_PER_LETTER = 360;
export const DEFAULT_OVERHEAD_MS = -200;

/** سکوت انتهایی پیش‌فرض پس از آخرین واژه (تا وقتی هیچ آیه‌ای برای کالیبراسیون اندازه‌گیری نشده است) */
const DEFAULT_PRIOR_PADDING_MS = 400;

/** نقاط پیش‌فرض برازش منظم: مدل پیش‌فرض در سه طول typical آیه، با وزن PRIOR_WEIGHT در برابر هر آیهٔ اندازه‌گیری‌شده */
const PRIOR_LETTERS = [15, 60, 200];
const PRIOR_WEIGHT = 1.5;

const MIN_MS_PER_LETTER = 100;
const MAX_MS_PER_LETTER = 800;
const MIN_OVERHEAD_MS = -3000;
const MAX_OVERHEAD_MS = 5000;

export interface LetterModel {
  /** بخش ثابت طول فایل آیه (سکوت ابتدا/انتها) */
  overheadMs: number;
  /** میلی‌ثانیه به ازای هر حرف */
  msPerLetter: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function toFixedArray(
  values: (number | null | undefined)[] | null | undefined,
  verseCount: number
): (number | null)[] {
  const out: (number | null)[] = new Array<number | null>(verseCount).fill(null);
  if (!values) return out;
  for (let i = 0; i < verseCount; i++) {
    const value = values[i];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) out[i] = value;
  }
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * برازش منظمِ خط «طول آیه = بخش ثابت + ضریب × تعداد حروف» روی آیه‌های اندازه‌گیری‌شده.
 * با کمتر از دو آیه، مدل پیش‌فرض برگردانده می‌شود (یک آیه برای تعیین شیب و عرض از مبدأ کافی نیست).
 */
export function fitLetterModel(points: AyahFitPoint[]): LetterModel {
  if (points.length < 2) return { overheadMs: DEFAULT_OVERHEAD_MS, msPerLetter: DEFAULT_MS_PER_LETTER };

  let weight = 0;
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    weight += 1;
    sumX += point.letters;
    sumY += point.ms;
  }
  for (const letters of PRIOR_LETTERS) {
    weight += PRIOR_WEIGHT;
    sumX += PRIOR_WEIGHT * letters;
    sumY += PRIOR_WEIGHT * (DEFAULT_OVERHEAD_MS + DEFAULT_MS_PER_LETTER * letters);
  }
  const meanX = sumX / weight;
  const meanY = sumY / weight;

  let sxx = 0;
  let sxy = 0;
  for (const point of points) {
    const dx = point.letters - meanX;
    sxx += dx * dx;
    sxy += dx * (point.ms - meanY);
  }
  for (const letters of PRIOR_LETTERS) {
    const dx = letters - meanX;
    sxx += PRIOR_WEIGHT * dx * dx;
    sxy += PRIOR_WEIGHT * dx * (DEFAULT_OVERHEAD_MS + DEFAULT_MS_PER_LETTER * letters - meanY);
  }

  const msPerLetter = clamp(sxy / sxx, MIN_MS_PER_LETTER, MAX_MS_PER_LETTER);
  const overheadMs = clamp(meanY - msPerLetter * meanX, MIN_OVERHEAD_MS, MAX_OVERHEAD_MS);
  return { overheadMs, msPerLetter };
}

/** ساخت خط زمانی کل سوره از روی طول آیه‌های اندازه‌گیری‌شده و تخمینی. */
export function buildAyahTimeline(input: AyahTimelineInput): AyahTimeline {
  const verseCount = Math.max(0, Math.floor(input.verseCount));
  const measured = toFixedArray(input.measured, verseCount);
  const priors = toFixedArray(input.priors, verseCount);

  const letters: number[] = [];
  for (let i = 0; i < verseCount; i++) {
    const count = input.letterCounts[i];
    letters.push(typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : DEFAULT_LETTER_COUNT);
  }

  const fitPoints = input.fitPoints
    ? input.fitPoints.filter(
        (point) =>
          Number.isFinite(point.letters) && point.letters > 0 && Number.isFinite(point.ms) && point.ms > 0
      )
    : measured
        .map((ms, i) => (ms === null ? null : { letters: letters[i], ms }))
        .filter((point): point is AyahFitPoint => point !== null);
  const model = fitLetterModel(fitPoints);

  // سکوت انتهایی فایل (فاصلهٔ پایان آخرین واژه تا پایان فایل) از آیه‌های اندازه‌گیری‌شده کالیبره می‌شود
  const paddings: number[] = [];
  for (let i = 0; i < verseCount; i++) {
    if (measured[i] !== null && priors[i] !== null) paddings.push(measured[i]! - priors[i]!);
  }
  const padding = paddings.length > 0 ? median(paddings) : DEFAULT_PRIOR_PADDING_MS;

  const starts: number[] = [];
  const durations: number[] = [];
  let totalMs = 0;
  let measuredCount = 0;

  for (let i = 0; i < verseCount; i++) {
    let ms: number;
    if (measured[i] !== null) {
      ms = measured[i]!;
      measuredCount++;
    } else if (priors[i] !== null) {
      ms = priors[i]! + padding;
    } else {
      ms = model.overheadMs + model.msPerLetter * letters[i];
    }
    ms = clamp(Math.round(ms), MIN_AYAH_DURATION_MS, MAX_AYAH_DURATION_MS);
    starts.push(totalMs);
    durations.push(ms);
    totalMs += ms;
  }

  return { verseCount, starts, durations, totalMs, measuredCount };
}

/**
 * شمارهٔ آیه‌ای که زمان داده‌شده در بازهٔ آن قرار می‌گیرد (جست‌وجوی دودویی).
 * زمان‌های بیرون از محدوده به اولین/آخرین آیه نگاشت می‌شوند؛ برای سورهٔ خالی صفر برمی‌گردد.
 */
export function findVerseInTimeline(timeline: AyahTimeline, timeMs: number): number {
  const { starts, verseCount } = timeline;
  if (verseCount === 0) return 0;
  if (!(timeMs > starts[0])) return 1;

  let low = 0;
  let high = verseCount - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= timeMs) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/**
 * موقعیت پخش در کل سوره (میلی‌ثانیه): ابتدای آیهٔ جاری + زمان فعلی در فایل همان آیه.
 * زمان فعلی به بازهٔ طول آیه محدود می‌شود تا از محدودهٔ آیهٔ بعدی بیرون نزند.
 */
export function getTimelinePositionMs(
  timeline: AyahTimeline,
  verseNumber: number,
  currentTimeMs: number
): number {
  const index = verseNumber - 1;
  if (index < 0 || index >= timeline.verseCount) return 0;
  const within = Number.isFinite(currentTimeMs)
    ? clamp(currentTimeMs, 0, timeline.durations[index])
    : 0;
  return timeline.starts[index] + within;
}
