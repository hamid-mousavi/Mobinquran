import { describe, it, expect, beforeEach, vi } from 'vitest';

const getCachedAudioBlobUrl = vi.hoisted(() => vi.fn());
vi.mock('../services/audioCacheService', () => ({ getCachedAudioBlobUrl }));

import {
  getMeasuredAyahDurations,
  getReciterFitPoints,
  measureCachedAyahDurations,
  recordAyahDuration,
  resetAyahDurations,
  subscribeAyahDurations,
} from '../services/ayahDurations';

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    get length() {
      return Object.keys(store).length;
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = String(v);
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    clear: () => {
      store = {};
    },
  };
})();

const cachedFile = (verseNumber: number) => ({
  blobUrl: `blob:mock/${verseNumber}`,
  sourceIndex: 0,
  reciterId: 'parhizgar' as const,
});

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, writable: true });
  localStorageMock.clear();
  resetAyahDurations();
  getCachedAudioBlobUrl.mockReset();
  vi.restoreAllMocks();
});

describe('measured ayah durations store', () => {
  it('records a duration and reads it back', () => {
    expect(recordAyahDuration('parhizgar', 1, 3, 12345.6, 17)).toBe(true);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([null, null, 12346]);
    expect(localStorage.getItem('mobin_ayah_durations_v1:parhizgar:1')).toBe('[null,null,[12346,17]]');
  });

  it('records a duration without a letter count', () => {
    expect(recordAyahDuration('parhizgar', 1, 1, 1000)).toBe(true);
    expect(localStorage.getItem('mobin_ayah_durations_v1:parhizgar:1')).toBe('[[1000,null]]');
    expect(getReciterFitPoints('parhizgar')).toEqual([]);
  });

  it('keeps reciters and surahs separate', () => {
    recordAyahDuration('parhizgar', 1, 1, 1000, 10);
    recordAyahDuration('husary', 1, 1, 2000, 10);
    recordAyahDuration('parhizgar', 2, 1, 3000, 10);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([1000]);
    expect(getMeasuredAyahDurations('husary', 1)).toEqual([2000]);
    expect(getMeasuredAyahDurations('parhizgar', 2)).toEqual([3000]);
  });

  it('returns a copy that cannot mutate the store', () => {
    recordAyahDuration('parhizgar', 1, 1, 1000);
    const copy = getMeasuredAyahDurations('parhizgar', 1);
    copy[0] = 5;
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([1000]);
  });

  it('rejects invalid values', () => {
    const invalid = [NaN, Infinity, -Infinity, 0, -5, 199, 30 * 60 * 1000 + 1];
    for (const value of invalid) {
      expect(recordAyahDuration('parhizgar', 1, 1, value)).toBe(false);
    }
    expect(recordAyahDuration('parhizgar', 1, 0, 1000)).toBe(false);
    expect(recordAyahDuration('parhizgar', 1, 1.5, 1000)).toBe(false);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([]);
  });

  it('does not notify when nothing changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAyahDurations(listener);
    expect(recordAyahDuration('parhizgar', 1, 1, 1000, 10)).toBe(true);
    expect(recordAyahDuration('parhizgar', 1, 1, 1000, 10)).toBe(false);
    expect(recordAyahDuration('parhizgar', 1, 1, 1000.4, 10)).toBe(false);
    // اندازه‌گیری بدون تعداد حروف، حروف ثبت‌شدهٔ قبلی را تغییر نمی‌دهد
    expect(recordAyahDuration('parhizgar', 1, 1, 1000, null)).toBe(false);
    expect(recordAyahDuration('parhizgar', 1, 1, 1500, 10)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    recordAyahDuration('parhizgar', 1, 1, 2000, 10);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps the known letter count when a later measurement has none', () => {
    recordAyahDuration('parhizgar', 1, 1, 1000, 10);
    expect(recordAyahDuration('parhizgar', 1, 1, 2000)).toBe(true);
    expect(getReciterFitPoints('parhizgar')).toEqual([{ letters: 10, ms: 2000 }]);
    expect(recordAyahDuration('parhizgar', 1, 1, 2000, 12)).toBe(true);
    expect(getReciterFitPoints('parhizgar')).toEqual([{ letters: 12, ms: 2000 }]);
  });

  it('collects fit points of all surahs of a reciter', () => {
    recordAyahDuration('parhizgar', 1, 2, 2000, 20);
    recordAyahDuration('parhizgar', 36, 1, 9000, 80);
    recordAyahDuration('parhizgar', 36, 2, 4000);
    recordAyahDuration('husary', 1, 1, 5000, 50);
    expect(getReciterFitPoints('parhizgar').sort((a, b) => a.ms - b.ms)).toEqual([
      { letters: 20, ms: 2000 },
      { letters: 80, ms: 9000 },
    ]);
    expect(getReciterFitPoints('husary')).toEqual([{ letters: 50, ms: 5000 }]);
    expect(getReciterFitPoints('minshawi')).toEqual([]);
  });

  it('loads persisted values and sanitises them', () => {
    localStorage.setItem(
      'mobin_ayah_durations_v1:husary:2',
      JSON.stringify([1000, null, [3000, 20], 'x', -4, [0, 5], [99999999, 10], [4000, 'many']])
    );
    expect(getMeasuredAyahDurations('husary', 2)).toEqual([1000, null, 3000, null, null, null, null, 4000]);
    expect(getReciterFitPoints('husary')).toEqual([{ letters: 20, ms: 3000 }]);
  });

  it('treats corrupted storage as empty', () => {
    localStorage.setItem('mobin_ayah_durations_v1:husary:3', '{bad json');
    expect(getMeasuredAyahDurations('husary', 3)).toEqual([]);
  });

  it('keeps measuring in memory when storage fails', () => {
    vi.spyOn(localStorageMock, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(recordAyahDuration('parhizgar', 1, 2, 4000, 30)).toBe(true);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([null, 4000]);
    expect(getReciterFitPoints('parhizgar')).toEqual([{ letters: 30, ms: 4000 }]);
  });
});

describe('measureCachedAyahDurations', () => {
  it('measures the cached ayah files and records their durations', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) =>
      verseNumber <= 3 ? cachedFile(verseNumber) : null
    );
    const probe = vi.fn(async (url: string) => Number(url.split('/')[1]) * 1000);
    const onMeasured = vi.fn();
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const measured = await measureCachedAyahDurations('parhizgar', 1, 4, {
      probe,
      onMeasured,
      letterCount: (verseNumber) => verseNumber * 10,
    });

    expect(measured).toBe(3);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([1000, 2000, 3000]);
    expect(getReciterFitPoints('parhizgar')).toEqual([
      { letters: 10, ms: 1000 },
      { letters: 20, ms: 2000 },
      { letters: 30, ms: 3000 },
    ]);
    expect(onMeasured.mock.calls.map(([verse]) => verse).sort()).toEqual([1, 2, 3]);
    expect(getCachedAudioBlobUrl).toHaveBeenCalledTimes(4);
    // آدرس‌های Blob ساخته‌شده برای اندازه‌گیری پس از اتمام آزاد می‌شوند
    expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual(['blob:mock/1', 'blob:mock/2', 'blob:mock/3']);
  });

  it('skips ayahs that are already measured', async () => {
    recordAyahDuration('parhizgar', 1, 2, 1234, 20);
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => cachedFile(verseNumber));
    const probe = vi.fn(async () => 5000);

    const measured = await measureCachedAyahDurations('parhizgar', 1, 3, { probe });

    expect(measured).toBe(2);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([5000, 1234, 5000]);
    expect(getCachedAudioBlobUrl.mock.calls.map(([, , verse]) => verse)).toEqual([1, 3]);
  });

  it('does nothing when the signal is already aborted', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => cachedFile(verseNumber));
    const controller = new AbortController();
    controller.abort();

    expect(await measureCachedAyahDurations('parhizgar', 1, 3, { signal: controller.signal })).toBe(0);
    expect(getCachedAudioBlobUrl).not.toHaveBeenCalled();
  });

  it('stops when the signal is aborted while measuring', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => cachedFile(verseNumber));
    const controller = new AbortController();
    const probe = vi.fn(async (url: string) => {
      if (url.endsWith('/1')) controller.abort();
      return 1000;
    });

    expect(await measureCachedAyahDurations('parhizgar', 1, 6, { probe, signal: controller.signal, concurrency: 1 })).toBe(1);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([1000]);
  });

  it('ignores files whose duration cannot be read', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => cachedFile(verseNumber));
    const probe = vi.fn(async (url: string) => (url.endsWith('/2') ? null : 3000));

    expect(await measureCachedAyahDurations('parhizgar', 1, 3, { probe })).toBe(2);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([3000, null, 3000]);
  });

  it('continues when reading one file fails', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => {
      if (verseNumber === 1) throw new Error('cache read failed');
      return cachedFile(verseNumber);
    });
    const probe = vi.fn(async () => 3000);

    expect(await measureCachedAyahDurations('parhizgar', 1, 3, { probe })).toBe(2);
    expect(getMeasuredAyahDurations('parhizgar', 1)).toEqual([null, 3000, 3000]);
  });

  it('reads at most `concurrency` files at the same time', async () => {
    getCachedAudioBlobUrl.mockImplementation(async (_r: string, _s: number, verseNumber: number) => cachedFile(verseNumber));
    let inFlight = 0;
    let maxInFlight = 0;
    const probe = vi.fn(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return 1000;
    });

    expect(await measureCachedAyahDurations('parhizgar', 1, 6, { probe, concurrency: 2 })).toBe(6);
    expect(maxInFlight).toBe(2);
  });

  it('measures nothing when the surah is not cached', async () => {
    getCachedAudioBlobUrl.mockResolvedValue(null);
    const probe = vi.fn(async () => 1000);

    expect(await measureCachedAyahDurations('parhizgar', 1, 3, { probe })).toBe(0);
    expect(probe).not.toHaveBeenCalled();
  });
});
