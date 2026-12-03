import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  findVerseAtTime,
  frameToTime,
  getAyahSpan,
  getByteSlice,
  getSurahDurationMs,
  hasSurahSegments,
  isSurahLevelSource,
  isVariableBitrate,
  probeMp3Header,
  seekTableOffsets,
  timeToFrame,
  type SurahSegmentData,
} from '../services/surahAudio';
import { getAudioSourceUrl, getSourcesForReciter, PER_AYAH_RECITER_IDS, resolveAudioSource } from '../services/audioSources';
import { hasWordTimingsForSource } from '../services/recitationWordTimings';
import { ALL_SURAHS } from '../data/surahs';

const DATA_DIR = path.resolve(__dirname, '../../public/data');

/** یک فریم MP3 ساختگی (MPEG-1 Layer III، ۱۲۸ کیلوبیت، ۴۴٫۱ کیلوهرتز، استریو) به طول ۴۱۷ بایت */
function fakeFrame(): Uint8Array {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return frame;
}

describe('getAyahSpan', () => {
  const cuts = [0, 1000, 2500, 4000];

  it('returns the exact range of an ayah', () => {
    expect(getAyahSpan({ size: 1, cuts }, 2)).toEqual({
      startMs: 1000,
      endMs: 2500,
      approximate: false,
      firstVerse: 2,
      lastVerse: 2,
    });
  });

  it('returns null for out-of-range ayahs', () => {
    expect(getAyahSpan({ size: 1, cuts }, 0)).toBeNull();
    expect(getAyahSpan({ size: 1, cuts }, 4)).toBeNull();
  });

  it('treats an unknown end of the last ayah as "until the end of the file"', () => {
    expect(getAyahSpan({ size: 1, cuts: [0, 1000, null] }, 2)).toEqual({
      startMs: 1000,
      endMs: null,
      approximate: false,
      firstVerse: 2,
      lastVerse: 2,
    });
  });

  it('splits a block of ayahs without cuts proportionally to their letter counts', () => {
    const segment: SurahSegmentData = { size: 1, cuts: [0, 1000, null, null, 4000] };
    const letters: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 1 };
    const count = (v: number) => letters[v];

    expect(getAyahSpan(segment, 2, count)).toEqual({
      startMs: 1000,
      endMs: 1750,
      approximate: true,
      firstVerse: 2,
      lastVerse: 4,
    });
    expect(getAyahSpan(segment, 3, count)).toEqual({
      startMs: 1750,
      endMs: 3250,
      approximate: true,
      firstVerse: 2,
      lastVerse: 4,
    });
    expect(getAyahSpan(segment, 4, count)).toEqual({
      startMs: 3250,
      endMs: 4000,
      approximate: true,
      firstVerse: 2,
      lastVerse: 4,
    });
    // آیهٔ قبل از بلوک تغییری نمی‌کند
    expect(getAyahSpan(segment, 1, count)?.approximate).toBe(false);
  });

  it('returns null when the start of the surah is unknown', () => {
    expect(getAyahSpan({ size: 1, cuts: [null, 1000, 2000] }, 1)).toBeNull();
  });
});

describe('findVerseAtTime', () => {
  const cuts = [0, 1000, 2500, 4000];

  it('maps a time inside an ayah to that ayah', () => {
    expect(findVerseAtTime({ size: 1, cuts }, 0)).toBe(1);
    expect(findVerseAtTime({ size: 1, cuts }, 999)).toBe(1);
    expect(findVerseAtTime({ size: 1, cuts }, 1000)).toBe(2);
    expect(findVerseAtTime({ size: 1, cuts }, 2499)).toBe(2);
    expect(findVerseAtTime({ size: 1, cuts }, 2500)).toBe(3);
    expect(findVerseAtTime({ size: 1, cuts }, 3999)).toBe(3);
  });

  it('keeps the last ayah for times at or after the end of the surah', () => {
    expect(findVerseAtTime({ size: 1, cuts }, 4000)).toBe(3);
    expect(findVerseAtTime({ size: 1, cuts }, 99999)).toBe(3);
  });

  it('falls back to the first ayah before the first known cut', () => {
    expect(findVerseAtTime({ size: 1, cuts: [null, 1000, 2500] }, 500)).toBe(1);
    expect(findVerseAtTime({ size: 1, cuts: [500, 1000, 2500] }, 100)).toBe(1);
  });

  it('uses the letter-proportional split inside a block of ayahs without cuts', () => {
    const segment: SurahSegmentData = { size: 1, cuts: [0, 1000, null, null, 4000] };
    const letters: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 1 };
    const count = (v: number) => letters[v];
    expect(findVerseAtTime(segment, 1500, count)).toBe(2);
    expect(findVerseAtTime(segment, 1750, count)).toBe(3);
    expect(findVerseAtTime(segment, 3000, count)).toBe(3);
    expect(findVerseAtTime(segment, 3250, count)).toBe(4);
    expect(findVerseAtTime(segment, 3999, count)).toBe(4);
  });

  it('returns the last ayah when the end of the surah is unknown', () => {
    expect(findVerseAtTime({ size: 1, cuts: [0, 1000, null] }, 1500)).toBe(2);
  });

  it('returns null without any ayah', () => {
    expect(findVerseAtTime({ size: 1, cuts: [] }, 0)).toBeNull();
    expect(findVerseAtTime({ size: 1, cuts: [0] }, 0)).toBeNull();
  });
});

describe('getSurahDurationMs', () => {
  it('returns the last cut', () => {
    expect(getSurahDurationMs({ size: 1, cuts: [0, 1000, 4000] })).toBe(4000);
  });

  it('returns null when the end of the surah is unknown', () => {
    expect(getSurahDurationMs({ size: 1, cuts: [0, 1000, null] })).toBeNull();
    expect(getSurahDurationMs({ size: 1, cuts: [] })).toBeNull();
  });
});

describe('probeMp3Header', () => {
  it('reads sample rate, frame size and encoder delay from an ID3 + Info/LAME header', () => {
    const id3 = new Uint8Array(10);
    id3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]); // 'ID3', size 0

    const infoFrame = fakeFrame();
    const tagAt = 4 + 32; // side info for MPEG-1 stereo
    infoFrame.set([0x49, 0x6e, 0x66, 0x6f], tagAt); // 'Info'
    infoFrame.set([0, 0, 0, 0], tagAt + 4); // no optional fields
    const lameAt = tagAt + 8;
    infoFrame.set([0x4c, 0x41, 0x4d, 0x45], lameAt); // 'LAME'
    infoFrame[lameAt + 21] = 0x24; // encoder delay 576 = (0x24 << 4) | 0
    infoFrame[lameAt + 22] = 0x00;

    const bytes = new Uint8Array(10 + 417 * 3);
    bytes.set(id3, 0);
    bytes.set(infoFrame, 10);
    bytes.set(fakeFrame(), 10 + 417);
    bytes.set(fakeFrame(), 10 + 417 * 2);

    expect(probeMp3Header(bytes)).toEqual({ sampleRate: 44100, samplesPerFrame: 1152, skipSamples: 576 + 529 });
  });

  it('returns null for data that is not an MP3 stream', () => {
    expect(probeMp3Header(new Uint8Array(2048))).toBeNull();
  });
});

describe('getByteSlice', () => {
  const info = { sampleRate: 44100, samplesPerFrame: 1152, skipSamples: 0 };
  const seek = { n: 10, d: [1000, ...Array.from({ length: 99 }, () => 400)] };
  const segment: SurahSegmentData = { size: 1000 + 400 * 100, cuts: [0, 2000, 2500, 3000], seek };

  it('expands seek table deltas to absolute offsets', () => {
    expect(seekTableOffsets(seek).slice(0, 3)).toEqual([1000, 1400, 1800]);
  });

  it('converts between time and frame index', () => {
    expect(timeToFrame(2000, info)).toBe(76);
    expect(frameToTime(76, info)).toBeCloseTo((76 * 1152 * 1000) / 44100, 6);
  });

  it('slices whole table steps around the ayah', () => {
    const slice = getByteSlice(segment, info, 2000, 2500);
    expect(slice).not.toBeNull();
    // شروع از خانهٔ ۶ (فریم ۶۰) و پایان در ابتدای خانهٔ ۱۰
    expect(slice!.start).toBe(1000 + 400 * 6);
    expect(slice!.end).toBe(1000 + 400 * 10 - 1);
    expect(slice!.startTimeMs).toBeCloseTo((60 * 1152 * 1000) / 44100, 6);
  });

  it('slices to the end of the file when the ayah has no end', () => {
    expect(getByteSlice(segment, info, 2000, null)!.end).toBe(segment.size - 1);
  });

  it('returns null without a seek table', () => {
    expect(getByteSlice({ size: 10, cuts: [0, 1000] }, info, 0, 1000)).toBeNull();
  });
});

describe('Al-Faqih source registration', () => {
  it('is a surah-level mp3quran source', () => {
    const sources = getSourcesForReciter('faqih');
    expect(sources).toHaveLength(1);
    expect(sources[0].host).toBe('mp3quran');
    expect(isSurahLevelSource(sources[0])).toBe(true);
    expect(isSurahLevelSource(getSourcesForReciter('parhizgar')[0])).toBe(false);
    // یک فایل برای کل سوره، مستقل از شمارهٔ آیه
    expect(sources[0].buildUrl(2, 286)).toBe('https://cdn.mp3quran.net/audio/muhammad-faqih/r1/002.mp3');
    expect(sources[0].buildUrl(114, 6)).toBe('https://cdn.mp3quran.net/audio/muhammad-faqih/r1/114.mp3');
    expect(hasSurahSegments('faqih')).toBe(true);
    expect(hasSurahSegments('parhizgar')).toBe(false);
  });

  it('is not offered as a per-ayah source to direct ayah players', () => {
    // فایل مستقل آیه وجود ندارد؛ پخش فقط از مسیر نقاط برش (پلیر اصلی) ممکن است
    expect(getAudioSourceUrl('faqih', 2, 286, 0)).toBeNull();
    expect(resolveAudioSource('faqih', 2, 286)).toBeNull();
    expect(PER_AYAH_RECITER_IDS).not.toContain('faqih');
    expect(PER_AYAH_RECITER_IDS).toHaveLength(12);
    expect(PER_AYAH_RECITER_IDS).toContain('parhizgar');
  });

  it('has word timings only for its only source', () => {
    expect(hasWordTimingsForSource('faqih', 0)).toBe(true);
    expect(hasWordTimingsForSource('faqih', 1)).toBe(false);
    expect(hasWordTimingsForSource('parhizgar', 0)).toBe(false);
  });
});

describe('Al-Faqih timing data', () => {
  const segments = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'surah-segments/faqih.json'), 'utf8')) as {
    surahs: Record<string, SurahSegmentData>;
  };
  const wordTimings = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'word-timings/faqih.json'), 'utf8')) as {
    verses: { surahId: number; verseNumber: number; segments: [number, number, number, number][] }[];
  };

  it('has one cut list per surah, sized for its ayah count, in ascending order', () => {
    expect(Object.keys(segments.surahs)).toHaveLength(114);
    for (const surah of ALL_SURAHS) {
      const segment = segments.surahs[String(surah.id)];
      expect(segment, `surah ${surah.id}`).toBeDefined();
      expect(segment.cuts, `surah ${surah.id}`).toHaveLength(surah.versesCount + 1);
      expect(segment.size, `surah ${surah.id}`).toBeGreaterThan(0);
      let previous = -1;
      for (const cut of segment.cuts) {
        if (cut === null) continue;
        expect(cut, `surah ${surah.id}`).toBeGreaterThanOrEqual(previous);
        previous = cut;
      }
    }
  });

  it('can locate every ayah of the Quran inside its surah file', () => {
    for (const surah of ALL_SURAHS) {
      const segment = segments.surahs[String(surah.id)];
      for (let verse = 1; verse <= surah.versesCount; verse++) {
        const span = getAyahSpan(segment, verse);
        expect(span, `${surah.id}:${verse}`).not.toBeNull();
        expect(span!.endMs ?? Number.POSITIVE_INFINITY, `${surah.id}:${verse}`).toBeGreaterThan(span!.startMs);
      }
    }
  });

  it('maps the start and the middle of every ayah back to that ayah', () => {
    for (const [id, segment] of Object.entries(segments.surahs)) {
      const verseCount = segment.cuts.length - 1;
      for (let verse = 1; verse <= verseCount; verse++) {
        const span = getAyahSpan(segment, verse)!;
        const endMs = span.endMs ?? span.startMs + 1000;
        expect(findVerseAtTime(segment, span.startMs + 1), `${id}:${verse}`).toBe(verse);
        expect(findVerseAtTime(segment, Math.floor((span.startMs + endMs) / 2)), `${id}:${verse}`).toBe(verse);
      }
    }
  });

  it('marks only surahs 2 and 64 as variable bitrate', () => {
    const vbr = Object.entries(segments.surahs)
      .filter(([, segment]) => isVariableBitrate(segment))
      .map(([id]) => Number(id));
    expect(vbr).toEqual([2, 64]);
  });

  it('keeps every word timing inside its ayah and in order', () => {
    expect(wordTimings.verses).toHaveLength(6194);
    for (const verse of wordTimings.verses) {
      const cuts = segments.surahs[String(verse.surahId)].cuts;
      const start = cuts[verse.verseNumber - 1];
      const end = cuts[verse.verseNumber];
      let previousStart = -1;
      let previousEnd = -1;
      for (const [wordStart, wordEnd, startMs, endMs] of verse.segments) {
        expect(wordEnd, `${verse.surahId}:${verse.verseNumber}`).toBeGreaterThan(wordStart);
        expect(endMs).toBeGreaterThan(startMs);
        expect(startMs).toBeGreaterThanOrEqual(previousStart);
        expect(startMs, `${verse.surahId}:${verse.verseNumber}`).toBeGreaterThanOrEqual(previousEnd - 1);
        if (start !== null) expect(startMs).toBeGreaterThanOrEqual(start - 1);
        if (end !== null) expect(endMs).toBeLessThanOrEqual(end + 1);
        previousStart = startMs;
        previousEnd = endMs;
      }
    }
  });
});
