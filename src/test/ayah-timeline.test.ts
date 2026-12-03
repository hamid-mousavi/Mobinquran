import { describe, it, expect } from 'vitest';
import {
  buildAyahTimeline,
  findVerseInTimeline,
  fitLetterModel,
  getTimelinePositionMs,
  DEFAULT_LETTER_COUNT,
  DEFAULT_MS_PER_LETTER,
  DEFAULT_OVERHEAD_MS,
  MAX_AYAH_DURATION_MS,
  MIN_AYAH_DURATION_MS,
  type AyahFitPoint,
} from '../services/ayahTimeline';

const defaultDuration = (letters: number): number => DEFAULT_OVERHEAD_MS + DEFAULT_MS_PER_LETTER * letters;

/** نقاطی روی خط «طول = overhead + slope × حروف» */
const linePoints = (count: number, overhead: number, slope: number): AyahFitPoint[] =>
  Array.from({ length: count }, (_, i) => {
    const letters = (i + 1) * 10;
    return { letters, ms: overhead + slope * letters };
  });

describe('fitLetterModel', () => {
  it('returns the default model without measured ayahs', () => {
    expect(fitLetterModel([])).toEqual({ overheadMs: -200, msPerLetter: 360 });
  });

  it('returns the default model with a single measured ayah', () => {
    expect(fitLetterModel([{ letters: 20, ms: 8000 }])).toEqual({ overheadMs: -200, msPerLetter: 360 });
  });

  it('keeps the default model for ayahs that follow it', () => {
    const model = fitLetterModel([
      { letters: 20, ms: defaultDuration(20) },
      { letters: 90, ms: defaultDuration(90) },
    ]);
    expect(model.msPerLetter).toBeCloseTo(360, 6);
    expect(model.overheadMs).toBeCloseTo(-200, 6);
  });

  it('moves toward the measured line as more ayahs are measured', () => {
    const model = fitLetterModel(linePoints(60, 500, 300));
    expect(model.msPerLetter).toBeGreaterThan(290);
    expect(model.msPerLetter).toBeLessThan(310);
    expect(model.overheadMs).toBeGreaterThan(300);
    expect(model.overheadMs).toBeLessThan(1500);
  });

  it('does not overreact to two measured ayahs', () => {
    const model = fitLetterModel([{ letters: 10, ms: 3500 }, { letters: 20, ms: 6500 }]);
    // خط داده‌ها ۵۰۰ + ۳۰۰ × حروف است، اما دو نقطه برای کنارگذاشتن مدل پیش‌فرض کافی نیست
    expect(model.msPerLetter).toBeGreaterThan(340);
    expect(model.msPerLetter).toBeLessThan(380);
    expect(model.overheadMs).toBeLessThan(0);
  });

  it('clamps the slope to the allowed range', () => {
    expect(fitLetterModel(linePoints(40, 100, 2000)).msPerLetter).toBe(800);
    expect(fitLetterModel(linePoints(40, 10000, 10)).msPerLetter).toBe(100);
  });
});

describe('buildAyahTimeline', () => {
  it('lays measured ayahs end to end', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [10, 20, 30],
      measured: [1000, 2000, 3000],
    });
    expect(timeline).toEqual({
      verseCount: 3,
      starts: [0, 1000, 3000],
      durations: [1000, 2000, 3000],
      totalMs: 6000,
      measuredCount: 3,
    });
  });

  it('estimates every ayah from its letter count when nothing is measured', () => {
    const timeline = buildAyahTimeline({ verseCount: 3, letterCounts: [10, 20, 30] });
    expect(timeline.durations).toEqual([3400, 7000, 10600]);
    expect(timeline.starts).toEqual([0, 3400, 10400]);
    expect(timeline.totalMs).toBe(21000);
    expect(timeline.measuredCount).toBe(0);
  });

  it('moves the estimate toward the measured ayahs', () => {
    const timeline = buildAyahTimeline({
      verseCount: 4,
      letterCounts: [10, 20, 30, 40],
      measured: [3500, 6500, null, null],
    });
    // خط داده‌ها ۵۰۰ + ۳۰۰ × حروف و مدل پیش‌فرض ۲۰۰- + ۳۶۰ × حروف است
    expect(timeline.durations[0]).toBe(3500);
    expect(timeline.durations[1]).toBe(6500);
    expect(timeline.durations[2]).toBeGreaterThan(9500);
    expect(timeline.durations[2]).toBeLessThanOrEqual(10600);
    expect(timeline.durations[3]).toBeGreaterThan(12500);
    expect(timeline.durations[3]).toBeLessThanOrEqual(14200);
    expect(timeline.starts).toEqual([0, 3500, 10000, 10000 + timeline.durations[2]]);
    expect(timeline.totalMs).toBe(timeline.durations.reduce((sum, ms) => sum + ms, 0));
    expect(timeline.measuredCount).toBe(2);
  });

  it('keeps a measured value even when it disagrees with the model', () => {
    const timeline = buildAyahTimeline({
      verseCount: 2,
      letterCounts: [100, 100],
      measured: [1000, null],
    });
    expect(timeline.durations).toEqual([1000, 35800]);
    expect(timeline.measuredCount).toBe(1);
  });

  it('uses the recitation end plus a calibrated padding when timings exist', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [10, 20, 30],
      measured: [5500, null, null],
      priors: [5000, 6000, 7000],
    });
    expect(timeline.durations).toEqual([5500, 6500, 7500]);
  });

  it('takes the median padding of the measured ayahs', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [10, 20, 30],
      measured: [null, 6600, 7400],
      priors: [5000, 6000, 7000],
    });
    // فاصله‌ها ۶۰۰ و ۴۰۰ هستند؛ میانه ۵۰۰
    expect(timeline.durations).toEqual([5500, 6600, 7400]);
  });

  it('uses the default padding until an ayah with a prior is measured', () => {
    const timeline = buildAyahTimeline({
      verseCount: 2,
      letterCounts: [10, 20],
      priors: [5000, 6000],
    });
    expect(timeline.durations).toEqual([5400, 6400]);
  });

  it('falls back to the letter model for ayahs without a prior', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [10, 10, 20],
      measured: [5000, null, null],
      priors: [null, 6000, null],
    });
    // آیهٔ دوم: ۶۰۰۰ + ۴۰۰؛ آیهٔ سوم: مدل پیش‌فرض (یک آیهٔ اندازه‌گیری‌شده برای برازش کافی نیست)
    expect(timeline.durations).toEqual([5000, 6400, 7000]);
  });

  it('ignores invalid measured values and priors', () => {
    const timeline = buildAyahTimeline({
      verseCount: 6,
      letterCounts: [10, 10, 10, 10, 10, 10],
      measured: [NaN, Infinity, -5, 0, null, undefined],
      priors: [NaN, -100, 0, undefined, null, Infinity],
    });
    expect(timeline.measuredCount).toBe(0);
    expect(timeline.durations).toEqual([3400, 3400, 3400, 3400, 3400, 3400]);
  });

  it('clamps durations to the allowed range', () => {
    const tooShort = buildAyahTimeline({ verseCount: 1, letterCounts: [10], measured: [250] });
    expect(tooShort.durations[0]).toBe(MIN_AYAH_DURATION_MS);

    const tooLong = buildAyahTimeline({
      verseCount: 1,
      letterCounts: [10],
      priors: [31 * 60 * 1000],
    });
    expect(tooLong.durations[0]).toBe(MAX_AYAH_DURATION_MS);
  });

  it('substitutes the default letter count for missing counts', () => {
    const timeline = buildAyahTimeline({
      verseCount: 2,
      letterCounts: [0, NaN as unknown as number],
    });
    expect(timeline.durations).toEqual([defaultDuration(DEFAULT_LETTER_COUNT), defaultDuration(DEFAULT_LETTER_COUNT)]);
  });

  it('handles a surah without verses', () => {
    const timeline = buildAyahTimeline({ verseCount: 0, letterCounts: [] });
    expect(timeline).toEqual({ verseCount: 0, starts: [], durations: [], totalMs: 0, measuredCount: 0 });
  });

  it('ignores values beyond the verse count', () => {
    const timeline = buildAyahTimeline({
      verseCount: 2,
      letterCounts: [10, 10, 10, 10],
      measured: [1000, 2000, 3000, 4000],
    });
    expect(timeline.totalMs).toBe(3000);
  });

  it('calibrates the letter model with measured ayahs of other surahs', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [50, 100, 150],
      fitPoints: linePoints(40, 500, 300),
    });
    for (const [index, letters] of [50, 100, 150].entries()) {
      const expected = 500 + 300 * letters;
      expect(Math.abs(timeline.durations[index] - expected) / expected).toBeLessThan(0.05);
    }
    expect(timeline.measuredCount).toBe(0);
  });

  it('ignores invalid fit points', () => {
    const timeline = buildAyahTimeline({
      verseCount: 2,
      letterCounts: [50, 100],
      fitPoints: [
        { letters: NaN, ms: 5000 },
        { letters: 0, ms: 5000 },
        { letters: 50, ms: NaN },
        { letters: 50, ms: -1 },
        { letters: 50, ms: 18000 },
      ],
    });
    // فقط یک نقطهٔ معتبر باقی می‌ماند و مدل پیش‌فرض استفاده می‌شود
    expect(timeline.durations).toEqual([defaultDuration(50), defaultDuration(100)]);
  });

  it('uses only the given fit points for calibration', () => {
    const timeline = buildAyahTimeline({
      verseCount: 3,
      letterCounts: [10, 20, 30],
      measured: [3500, 6500, null],
      fitPoints: [],
    });
    // آیهٔ سوم با مدل پیش‌فرض تخمین زده می‌شود، نه با برازش روی دو آیهٔ اندازه‌گیری‌شدهٔ همین سوره
    expect(timeline.durations).toEqual([3500, 6500, defaultDuration(30)]);
  });
});

describe('findVerseInTimeline', () => {
  const timeline = {
    verseCount: 3,
    starts: [0, 1000, 3000],
    durations: [1000, 2000, 5000],
    totalMs: 8000,
    measuredCount: 0,
  };

  it('finds the ayah that contains a time', () => {
    expect(findVerseInTimeline(timeline, 0)).toBe(1);
    expect(findVerseInTimeline(timeline, 999)).toBe(1);
    expect(findVerseInTimeline(timeline, 1000)).toBe(2);
    expect(findVerseInTimeline(timeline, 2999)).toBe(2);
    expect(findVerseInTimeline(timeline, 3000)).toBe(3);
    expect(findVerseInTimeline(timeline, 7999)).toBe(3);
  });

  it('clamps times outside the surah', () => {
    expect(findVerseInTimeline(timeline, -500)).toBe(1);
    expect(findVerseInTimeline(timeline, NaN)).toBe(1);
    expect(findVerseInTimeline(timeline, 999999)).toBe(3);
  });

  it('returns zero for an empty timeline', () => {
    expect(findVerseInTimeline(buildAyahTimeline({ verseCount: 0, letterCounts: [] }), 100)).toBe(0);
  });

  it('round-trips every position of every ayah', () => {
    const durations = Array.from({ length: 40 }, (_, i) => 700 + ((i * 37) % 53) * 100);
    const built = buildAyahTimeline({ verseCount: durations.length, letterCounts: durations.map(() => 10), measured: durations });
    for (let verseNumber = 1; verseNumber <= built.verseCount; verseNumber++) {
      for (const offset of [0, 1, 250, built.durations[verseNumber - 1] - 1]) {
        const position = getTimelinePositionMs(built, verseNumber, offset);
        expect(findVerseInTimeline(built, position)).toBe(verseNumber);
      }
    }
  });
});

describe('getTimelinePositionMs', () => {
  const timeline = {
    verseCount: 3,
    starts: [0, 1000, 3000],
    durations: [1000, 2000, 5000],
    totalMs: 8000,
    measuredCount: 0,
  };

  it('adds the current time to the start of the ayah', () => {
    expect(getTimelinePositionMs(timeline, 2, 500)).toBe(1500);
  });

  it('keeps the position inside the ayah', () => {
    expect(getTimelinePositionMs(timeline, 2, 5000)).toBe(3000);
    expect(getTimelinePositionMs(timeline, 2, -100)).toBe(1000);
    expect(getTimelinePositionMs(timeline, 2, NaN)).toBe(1000);
  });

  it('returns zero for a verse outside the surah', () => {
    expect(getTimelinePositionMs(timeline, 0, 100)).toBe(0);
    expect(getTimelinePositionMs(timeline, 4, 100)).toBe(0);
  });
});
