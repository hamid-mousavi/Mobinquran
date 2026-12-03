import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const { getCachedSurahAudio } = vi.hoisted(() => ({ getCachedSurahAudio: vi.fn() }));

vi.mock('../services/audioCacheService', () => ({
  getCachedSurahAudio,
}));

import {
  planSurahPlayback,
  prefetchSurahPlayback,
  ownsSurahBlobUrl,
  releaseSurahBlobUrl,
} from '../services/surahAudioPlayback';
import { getSourcesForReciter } from '../services/audioSources';
import { getAyahSpan, getByteSlice, probeMp3Header, type SurahSegmentData } from '../services/surahAudio';

const DATA_DIR = path.resolve(__dirname, '../../public/data');
const dataset = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'surah-segments/faqih.json'), 'utf8')) as {
  surahs: Record<string, SurahSegmentData>;
};

const source = getSourcesForReciter('faqih')[0];
const letterCount = () => 1;

/** ۱۶ کیلوبایت ابتدای یک فایل MP3 ساختگی (بدون تگ ID3 و بدون Xing) */
function fakeMp3Head(): Uint8Array {
  const head = new Uint8Array(16384);
  for (let at = 0; at + 417 <= head.length; at += 417) {
    head.set([0xff, 0xfb, 0x90, 0x00], at); // MPEG-1 Layer III، ۱۲۸ کیلوبیت، ۴۴٫۱ کیلوهرتز
  }
  return head;
}

interface RangeCall {
  url: string;
  range: string;
}

let rangeCalls: RangeCall[] = [];
let remoteSize: number | null = null;
/** شبیه‌سازی سروری که هدر Range را نادیده می‌گیرد و همیشه کل فایل را با وضعیت ۲۰۰ برمی‌گرداند */
let ignoreRange = false;
/** تعداد درخواست‌های بدون Range (دریافت کل فایل) */
let fullFetches = 0;

function installFetch() {
  rangeCalls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/data/surah-segments/faqih.json')) {
      return new Response(fs.readFileSync(path.join(DATA_DIR, 'surah-segments/faqih.json')), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const range = new Headers(init?.headers).get('Range') ?? '';
    rangeCalls.push({ url, range });
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (remoteSize === null) throw new TypeError('Failed to fetch');
    if (ignoreRange || !match) {
      if (!match) fullFetches++;
      return new Response(new Blob([new Uint8Array(remoteSize)]), {
        status: 200,
        headers: { 'Content-Length': String(remoteSize), 'Content-Type': 'audio/mpeg' },
      });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), remoteSize - 1);
    const body = start === 0 && end >= 16383 ? fakeMp3Head() : new Uint8Array(end - start + 1);
    return new Response(new Blob([body as BlobPart]), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${end}/${remoteSize}`, 'Content-Type': 'audio/mpeg' },
    });
  }));
}

beforeEach(() => {
  getCachedSurahAudio.mockReset();
  getCachedSurahAudio.mockResolvedValue(null);
  remoteSize = null;
  ignoreRange = false;
  fullFetches = 0;
  vi.stubGlobal('navigator', { onLine: true });
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('planSurahPlayback', () => {
  it('plays a constant-bitrate surah online with a time seek', async () => {
    const segment = dataset.surahs['1'];
    remoteSize = segment.size;

    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 2,
      route: null,
      letterCount,
    });

    expect(failure).toBeNull();
    expect(plan).not.toBeNull();
    expect(plan!.mode).toBe('seek');
    expect(plan!.url).toBe('https://cdn.mp3quran.net/audio/muhammad-faqih/r1/001.mp3');
    expect(plan!.isOffline).toBe(false);
    expect(plan!.blobUrl).toBeNull();
    expect(plan!.offsetMs).toBe(0);
    expect(plan!.startMs).toBe(segment.cuts[1]);
    expect(plan!.endMs).toBe(segment.cuts[2]);
    expect(plan!.approximate).toBe(false);
    // اندازهٔ فایل با یک درخواست یک‌بایتی بررسی می‌شود
    expect(rangeCalls.map((c) => c.range)).toEqual(['bytes=0-0']);
  });

  it('refuses to play when the remote file no longer matches the timing data', async () => {
    remoteSize = dataset.surahs['3'].size + 1;

    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 3,
      verseNumber: 1,
      route: null,
      letterCount,
    });

    expect(plan).toBeNull();
    expect(failure).toBe('size-mismatch');
  });

  it('slices the byte range of an ayah for a variable-bitrate surah', async () => {
    const segment = dataset.surahs['2'];
    remoteSize = segment.size;
    const span = getAyahSpan(segment, 3)!;
    const info = probeMp3Header(fakeMp3Head())!;
    const expected = getByteSlice(segment, info, span.startMs, span.endMs)!;

    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 3,
      route: null,
      letterCount,
    });

    expect(failure).toBeNull();
    expect(plan!.mode).toBe('slice');
    expect(plan!.url.startsWith('blob:')).toBe(true);
    expect(plan!.blobUrl).toBe(plan!.url);
    expect(plan!.offsetMs).toBeCloseTo(expected.startTimeMs, 6);
    expect(plan!.startMs).toBe(span.startMs);
    expect(plan!.endMs).toBe(span.endMs);
    expect(rangeCalls.at(-1)!.range).toBe(`bytes=${expected.start}-${expected.end}`);
    // ابتدای فایل برای تشخیص هدر MP3 حداکثر یک‌بار دریافت می‌شود
    expect(rangeCalls.filter((c) => c.range === 'bytes=0-16383').length).toBeLessThanOrEqual(1);
  });

  it('prefetches the next ayah slice so the switch needs no network request', async () => {
    const segment = dataset.surahs['2'];
    remoteSize = segment.size;
    const span = getAyahSpan(segment, 4)!;

    prefetchSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 4,
      route: 'direct',
      letterCount,
    });
    await vi.waitFor(() => {
      expect(rangeCalls.some((c) => c.range.startsWith('bytes=') && c.range !== 'bytes=0-16383')).toBe(true);
    });

    const callsBefore = rangeCalls.length;
    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 4,
      route: null,
      letterCount,
    });

    expect(failure).toBeNull();
    expect(plan!.mode).toBe('slice');
    expect(plan!.url.startsWith('blob:')).toBe(true);
    expect(plan!.startMs).toBe(span.startMs);
    expect(plan!.endMs).toBe(span.endMs);
    // هنگام تعویض آیه هیچ درخواست شبکه‌ای ارسال نمی‌شود
    expect(rangeCalls).toHaveLength(callsBefore);
  });

  it('waits for an in-flight prefetch instead of fetching the slice twice', async () => {
    const segment = dataset.surahs['2'];
    remoteSize = segment.size;

    prefetchSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 5,
      route: 'direct',
      letterCount,
    });
    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 5,
      route: null,
      letterCount,
    });

    expect(failure).toBeNull();
    expect(plan!.mode).toBe('slice');
    const sliceRequests = rangeCalls.filter((c) => c.range !== 'bytes=0-16383');
    expect(sliceRequests).toHaveLength(1);
  });

  it('does not use a prefetched slice for another ayah', async () => {
    const segment = dataset.surahs['2'];
    remoteSize = segment.size;

    prefetchSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 6,
      route: 'direct',
      letterCount,
    });
    await vi.waitFor(() => {
      expect(rangeCalls.some((c) => c.range.startsWith('bytes=') && c.range !== 'bytes=0-16383')).toBe(true);
    });

    const callsBefore = rangeCalls.length;
    const { plan } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 2,
      verseNumber: 7,
      route: null,
      letterCount,
    });

    expect(plan!.mode).toBe('slice');
    expect(rangeCalls.length).toBeGreaterThan(callsBefore);
  });

  it('falls back to a time seek when asked to prefer it', async () => {
    const segment = dataset.surahs['64'];
    remoteSize = segment.size;

    const { plan } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 64,
      verseNumber: 1,
      route: null,
      letterCount,
      preferSeek: true,
    });

    expect(plan!.mode).toBe('seek');
    expect(plan!.offsetMs).toBe(0);
    expect(plan!.url).toBe('https://cdn.mp3quran.net/audio/muhammad-faqih/r1/064.mp3');
  });

  it('plays the cached surah file when offline', async () => {
    const segment = dataset.surahs['1'];
    getCachedSurahAudio.mockResolvedValue({ blob: new Blob([new Uint8Array(segment.size)]), sourceIndex: 0 });

    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 1,
      route: null,
      letterCount,
    });

    expect(failure).toBeNull();
    expect(plan!.isOffline).toBe(true);
    expect(plan!.mode).toBe('seek');
    expect(plan!.url.startsWith('blob:')).toBe(true);
    expect(rangeCalls).toHaveLength(0);
  });

  it('reads the cached surah file once for consecutive ayahs', async () => {
    const segment = dataset.surahs['5'];
    getCachedSurahAudio.mockResolvedValue({ blob: new Blob([new Uint8Array(segment.size)]), sourceIndex: 0 });

    const first = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 5,
      verseNumber: 1,
      route: null,
      letterCount,
    });
    const second = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 5,
      verseNumber: 2,
      route: null,
      letterCount,
    });

    expect(first.plan!.isOffline).toBe(true);
    expect(second.plan!.url).toBe(first.plan!.url);
    expect(getCachedSurahAudio).toHaveBeenCalledTimes(1);
  });

  it('reports offline when nothing is cached', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    const { plan, failure } = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 4,
      verseNumber: 1,
      route: null,
      letterCount,
    });

    expect(plan).toBeNull();
    expect(failure).toBe('offline');
  });

  it('downloads the surah once when the server ignores Range requests', async () => {
    const segment = dataset.surahs['108'];
    remoteSize = segment.size;
    ignoreRange = true;

    const first = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 108,
      verseNumber: 1,
      route: null,
      letterCount,
    });

    expect(first.failure).toBeNull();
    expect(first.plan!.mode).toBe('seek');
    expect(first.plan!.isOffline).toBe(false);
    expect(first.plan!.url.startsWith('blob:')).toBe(true);
    expect(first.plan!.blobUrl).toBe(first.plan!.url);
    expect(fullFetches).toBe(1);

    // آیهٔ بعدی همان فایل را دوباره استفاده می‌کند و دانلود تکرار نمی‌شود
    const second = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 108,
      verseNumber: 2,
      route: null,
      letterCount,
    });

    expect(second.plan!.url).toBe(first.plan!.url);
    expect(second.plan!.startMs).toBe(segment.cuts[1]);
    expect(fullFetches).toBe(1);
  });

  it('reuses the cached surah blob across ayahs until it is released', async () => {
    const segment = dataset.surahs['1'];
    getCachedSurahAudio.mockResolvedValue({ blob: new Blob([new Uint8Array(segment.size)]), sourceIndex: 0 });

    const first = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 1,
      route: null,
      letterCount,
    });
    const second = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 2,
      route: null,
      letterCount,
    });

    expect(second.plan!.url).toBe(first.plan!.url);
    expect(ownsSurahBlobUrl(first.plan!.url)).toBe(true);

    // پلیر هنگام تعویض سوره آدرس قبلی را آزاد می‌کند؛ ماژول هم باید آن را فراموش کند
    releaseSurahBlobUrl(first.plan!.url);
    expect(ownsSurahBlobUrl(first.plan!.url)).toBe(false);

    const third = await planSurahPlayback({
      reciterId: 'faqih',
      source,
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 3,
      route: null,
      letterCount,
    });

    expect(third.plan!.url).not.toBe(first.plan!.url);
    expect(third.plan!.startMs).toBe(segment.cuts[2]);
  });

  it('ignores release requests for blob URLs it does not own', () => {
    expect(ownsSurahBlobUrl('blob:foreign')).toBe(false);
    expect(() => releaseSurahBlobUrl('blob:foreign')).not.toThrow();
  });

  it('reports missing timing data for a reciter without cut points', async () => {
    const { plan, failure } = await planSurahPlayback({
      reciterId: 'parhizgar',
      source: getSourcesForReciter('parhizgar')[0],
      sourceIndex: 0,
      surahId: 1,
      verseNumber: 1,
      route: null,
      letterCount,
    });

    expect(plan).toBeNull();
    expect(failure).toBe('no-segments');
  });
});
