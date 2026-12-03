import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadAyahRecitationEnds } from '../services/recitationWordTimings';

const DATA_DIR = path.resolve(__dirname, '../../public/data/word-timings');

const dataset = {
  verses: [
    { surahId: 1, verseNumber: 1, segments: [[0, 1, 100, 900], [1, 2, 900, 2500]] },
    { surahId: 1, verseNumber: 3, segments: [[0, 1, 50, 700]] },
    { surahId: 11, verseNumber: 1, segments: [[0, 1, 0, 5000]] },
  ],
};

const stubFetch = (body: unknown, ok = true) => {
  const fetchMock = vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadAyahRecitationEnds', () => {
  it('returns the end of the last word of every ayah of the surah', async () => {
    const fetchMock = stubFetch(dataset);
    expect(await loadAyahRecitationEnds('husary', 1, 0)).toEqual([2500, null, 700]);
    // سورهٔ ۱۱ نباید با سورهٔ ۱ قاطی شود و نمایهٔ هر قاری فقط یک بار بارگذاری می‌شود
    expect(await loadAyahRecitationEnds('husary', 11, 0)).toEqual([5000]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/data/word-timings/husary-64kbps.json');
  });

  it('returns null for reciters or sources without timing data', async () => {
    const fetchMock = stubFetch(dataset);
    expect(await loadAyahRecitationEnds('parhizgar', 1, 0)).toBeNull();
    expect(await loadAyahRecitationEnds('husary', 1, 1)).toBeNull();
    expect(await loadAyahRecitationEnds('faqih', 1, 1)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns null when the timing data cannot be loaded', async () => {
    stubFetch(null, false);
    expect(await loadAyahRecitationEnds('minshawi', 1, 1)).toBeNull();
  });

  it('fills ayahs without timings with null', async () => {
    stubFetch({
      verses: [
        { surahId: 1, verseNumber: 1, segments: [[0, 1, 0, 1200]] },
        { surahId: 1, verseNumber: 4, segments: [] },
        { surahId: 1, verseNumber: 3, segments: [[0, 1, 10, 800]] },
      ],
    });
    // آیهٔ چهارم زمان‌بندی ندارد و اصلاً در آرایه نمی‌آید
    expect(await loadAyahRecitationEnds('minshawi', 1, 1)).toEqual([1200, null, 800]);
  });

  it('reads the real timing data of Abdul Basit', async () => {
    const real = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'abdul-basit-murattal-64kbps.json'), 'utf-8'));
    stubFetch(real);

    const surah1 = await loadAyahRecitationEnds('abdulbasit', 1, 0);
    expect(surah1).toHaveLength(7);
    expect(surah1!.every((end) => typeof end === 'number' && end > 0)).toBe(true);
    expect(surah1![0]).toBeGreaterThan(2000);
    expect(surah1![0]).toBeLessThan(20000);

    const surah2 = await loadAyahRecitationEnds('abdulbasit', 2, 1);
    expect(surah2).toHaveLength(286);
    expect(surah2![285] as number).toBeGreaterThan(surah2![0] as number);
  });
});
