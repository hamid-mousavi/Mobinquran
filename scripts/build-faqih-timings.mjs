#!/usr/bin/env node
/**
 * ساخت داده‌های زمان‌بندی قاری «شیخ محمد الفقیه» (شناسهٔ faqih) برای پخش آیه‌به‌آیه و کلمه‌به‌کلمه.
 *
 * منبع صوت: فایل کامل هر سوره در mp3quran.net
 *   https://cdn.mp3quran.net/audio/muhammad-faqih/r1/{SSS}.mp3
 * چون فایلِ جداگانه برای هر آیه وجود ندارد، برنامه از «نقاط برش» (زمان شروع/پایان هر آیه در فایل سوره)
 * استفاده می‌کند: public/data/surah-segments/faqih.json
 *
 * منبع زمان‌بندی: داده‌های پروژهٔ ayah-studio (بدون مجوز صریح؛ پیش از استفادهٔ نهایی مجوز آن را بررسی کنید)
 *   public/data/mp3quran/muhammad-faqih.json   نقاط برش (c و l)
 *   public/data/words/muhammad-faqih/{SSS}.json زمان‌بندی کلمه‌ها (نمایهٔ ۱-پایه، زمان در فایل سوره)
 *
 * خروجی‌ها:
 *   public/data/surah-segments/faqih.json
 *   public/data/word-timings/faqih.json   (هم‌ساختار با فایل‌های موجود؛ نمایهٔ ۰-پایه هم‌تراز با متن برنامه)
 *
 * اجرا:
 *   node scripts/build-faqih-timings.mjs --src=/path/to/ayah-studio
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.join('=') || 'true'];
  })
);

const SRC = args.src ? path.resolve(args.src) : null;
const CORE = path.resolve(args.core ?? path.join(ROOT, 'public/data/quran-core-v1.json'));
const OUT = path.resolve(args.out ?? path.join(ROOT, 'public/data'));
const RECITER_ID = 'faqih';
const READ_KEY = 'muhammad-faqih';

if (!SRC) {
  console.error('usage: node scripts/build-faqih-timings.mjs --src=/path/to/ayah-studio');
  process.exit(1);
}

const mp3quranPath = path.join(SRC, 'public/data/mp3quran', `${READ_KEY}.json`);
const wordsDir = path.join(SRC, 'public/data/words', READ_KEY);
const studioTextPath = path.join(SRC, 'public/data/quran-uthmani.json');
for (const p of [mp3quranPath, wordsDir, studioTextPath, CORE]) {
  if (!fs.existsSync(p)) {
    console.error(`missing input: ${p}`);
    process.exit(1);
  }
}

const mp3quran = JSON.parse(fs.readFileSync(mp3quranPath, 'utf8'));
const studioSurahs = JSON.parse(fs.readFileSync(studioTextPath, 'utf8')).surahs;
const core = JSON.parse(fs.readFileSync(CORE, 'utf8')).verses;

const coreText = new Map(core.map((v) => [`${v.surahId}:${v.verseNumber}`, v.textArabic]));
const verseCount = new Map();
for (const v of core) verseCount.set(v.surahId, Math.max(verseCount.get(v.surahId) ?? 0, v.verseNumber));

// ───────────────────────────── نقاط برش ─────────────────────────────

/** c: n+1 نقطه (null = مرز نامشخص)؛ l: جایگزین هم‌ترازی برای مرزهای null. */
function resolveCuts(s) {
  return s.c.map((x, i) => x ?? s.l?.[String(i + 1)] ?? null);
}

const segments = {};
const report = {
  surahs: 0,
  unresolvedCuts: [],
  missingSurahs: [],
};

for (let surah = 1; surah <= 114; surah++) {
  const s = mp3quran.surahs[String(surah)];
  const n = verseCount.get(surah);
  if (!s) {
    report.missingSurahs.push(surah);
    continue;
  }
  const cuts = resolveCuts(s);
  if (cuts.length !== n + 1) {
    throw new Error(`surah ${surah}: expected ${n + 1} cuts, got ${cuts.length}`);
  }
  let prev = -1;
  cuts.forEach((c, i) => {
    if (c === null) {
      report.unresolvedCuts.push(`${surah}:${i < n ? i + 1 : 'end'}`);
      return;
    }
    if (c < prev) throw new Error(`surah ${surah}: cut ${i} is not monotonic`);
    prev = c;
  });
  // فایل‌های VBR (سوره‌های ۲ و ۶۴) جدول seek دارند: افست بایتی هر n فریم، برای برش دقیق با Range
  segments[surah] = s.seek ? { size: s.size, cuts, seek: s.seek } : { size: s.size, cuts };
  report.surahs++;
}

// ───────────────────────────── هم‌ترازی واژه‌ها ─────────────────────────────

/** واژه‌های نمایشی متن ayah-studio (معادل displayWords در آن پروژه). */
function studioDisplayWords(text) {
  const words = text.split(' ').filter(Boolean);
  for (let i = words.length - 1; i > 0; i--) {
    if (/^[٠-٩]+$/.test(words[i])) words.splice(i - 1, 2, `${words[i - 1]} ${words[i]}`);
  }
  return words;
}

/** واژه‌های قابل‌شمارش متن برنامه (همان قاعدهٔ renderArabicWithActiveWord در QuranReader). */
function appVisibleWords(text) {
  const out = [];
  for (const part of text.split(/(\s+)/u)) {
    if (!part || /^\s+$/u.test(part)) continue;
    if (!part.replace(/[\u06D6-\u06ED]/gu, '').trim()) continue; // نشانهٔ وقف/تزیین تنها
    out.push(part);
  }
  return out;
}

/** حذف اعراب و نشانه‌ها برای مقایسهٔ دو رسم‌الخط. */
function normalizeWord(word) {
  return word
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ؤ/gu, 'و')
    .replace(/ئ/gu, 'ي')
    .replace(/ة/gu, 'ه')
    .replace(/[٠-٩0-9]/gu, '')
    .trim();
}

const letterCount = (word) => normalizeWord(word).length;

/** بیش‌ترین زیررشتهٔ مشترک (LCS) روی واژه‌های نرمال‌شده → جفت‌های هم‌تراز. */
function lcsPairs(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j] && dp[i][j] === dp[i + 1][j + 1] + 1) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/**
 * نگاشت هر واژهٔ برنامه (نمایهٔ ۰-پایه) به واژه‌های متن مرجع (نمایهٔ ۱-پایه).
 * واژه‌های هم‌معنا که در دو متن یکی/دو تا شده‌اند به‌صورت بلوکی نگاشت می‌شوند.
 */
function mapAppWordsToStudioWords(appWords, studioWords) {
  const a = appWords.map(normalizeWord);
  const b = studioWords.map(normalizeWord);
  const pairs = lcsPairs(a, b);
  const map = appWords.map(() => []);
  let ai = 0;
  let sj = 0;
  const flushBlock = (aiEnd, sjEnd) => {
    const appSlice = [];
    for (let k = ai; k < aiEnd; k++) appSlice.push(k);
    const studioSlice = [];
    for (let k = sj; k < sjEnd; k++) studioSlice.push(k + 1);
    if (appSlice.length === studioSlice.length) {
      appSlice.forEach((k, idx) => map[k].push(studioSlice[idx]));
    } else if (appSlice.length && studioSlice.length) {
      appSlice.forEach((k) => map[k].push(...studioSlice));
    }
    // بلوک خالی در یک طرف: واژه‌ای بدون زمان‌بندی که در خروجی نادیده گرفته می‌شود
  };
  for (const [i, j] of pairs) {
    flushBlock(i, j);
    map[i].push(j + 1);
    ai = i + 1;
    sj = j + 1;
  }
  flushBlock(a.length, b.length);
  return map;
}

const verses = [];
const remapped = [];
let wordSegments = 0;
let repeatedAyahs = 0;
let droppedWords = 0;

for (let surah = 1; surah <= 114; surah++) {
  const file = path.join(wordsDir, `${String(surah).padStart(3, '0')}.json`);
  if (!fs.existsSync(file)) continue;
  const ayahs = JSON.parse(fs.readFileSync(file, 'utf8')).a ?? {};
  for (const [ayahKey, segs] of Object.entries(ayahs)) {
    const verse = Number(ayahKey);
    const appText = coreText.get(`${surah}:${verse}`);
    if (!appText) throw new Error(`missing core text for ${surah}:${verse}`);

    const appWords = appVisibleWords(appText);
    const studioWords = studioDisplayWords(studioSurahs[surah - 1][verse - 1]);
    const map = mapAppWordsToStudioWords(appWords, studioWords);
    const simple = map.every((list, idx) => list.length === 1 && list[0] === idx + 1);
    if (!simple) remapped.push(`${surah}:${verse}`);

    // هر واژهٔ مرجع → واژه‌های برنامه که آن را پوشش می‌دهند
    const cover = new Map();
    map.forEach((list, appIdx) => {
      for (const studioIdx of list) {
        if (!cover.has(studioIdx)) cover.set(studioIdx, []);
        cover.get(studioIdx).push(appIdx);
      }
    });

    const mapped = [];
    for (const [studioIdx, start, end] of segs) {
      const appIdxs = cover.get(studioIdx);
      if (!appIdxs || appIdxs.length === 0) {
        droppedWords++;
        continue;
      }
      if (appIdxs.length === 1) {
        mapped.push({ app: appIdxs[0], start, end });
        continue;
      }
      // یک واژهٔ مرجع در متن برنامه به چند واژه شکسته شده: تقسیم زمان به نسبت تعداد حروف
      const weights = appIdxs.map((idx) => Math.max(1, letterCount(appWords[idx])));
      const total = weights.reduce((sum, w) => sum + w, 0);
      let at = start;
      appIdxs.forEach((appIdx, k) => {
        const span = ((end - start) * weights[k]) / total;
        const next = k === appIdxs.length - 1 ? end : Math.round(at + span);
        mapped.push({ app: appIdx, start: Math.round(at), end: next });
        at = next;
      });
    }

    // ادغام بازه‌های پیاپیِ یک واژهٔ برنامه (چند واژهٔ مرجع در یک واژهٔ برنامه ادغام شده‌اند)
    const out = [];
    for (const seg of mapped) {
      const last = out[out.length - 1];
      if (last && last[0] === seg.app) last[3] = seg.end;
      else out.push([seg.app, seg.app + 1, seg.start, seg.end]);
    }

    const cuts = segments[surah]?.cuts;
    const lo = cuts?.[verse - 1] ?? null;
    const hi = cuts?.[verse] ?? null;
    let previousStart = -1;
    for (const [w0, w1, start, end] of out) {
      if (!(end > start)) throw new Error(`${surah}:${verse} word ${w0} has an empty range`);
      if (start < previousStart) throw new Error(`${surah}:${verse} word ${w0} is out of order`);
      if (w0 < 0 || w1 > appWords.length) throw new Error(`${surah}:${verse} word ${w0} is out of range`);
      if (lo !== null && start < lo - 1) throw new Error(`${surah}:${verse} word ${w0} starts before the ayah`);
      if (hi !== null && end > hi + 1) throw new Error(`${surah}:${verse} word ${w0} ends after the ayah`);
      previousStart = start;
    }

    if (new Set(out.map((s) => s[0])).size !== out.length) repeatedAyahs++;
    wordSegments += out.length;
    verses.push({ surahId: surah, verseNumber: verse, segments: out });
  }
}

verses.sort((a, b) => a.surahId - b.surahId || a.verseNumber - b.verseNumber);

// ───────────────────────────── نوشتن خروجی ─────────────────────────────

const provenance = {
  source: 'ayah-studio (brandyCO/ayah-studio) — forced alignment of the mp3quran.net recording, checked against the audio',
  sourceVersion: `mp3quran/muhammad-faqih.json checked ${mp3quran.checked ?? 'unknown'}`,
  license: 'No licence is stated in the source repository; used with attribution — confirm permission before redistribution',
  licenseUrl: 'https://github.com/brandyCO/ayah-studio',
  audioSource: `${mp3quran.folder}{SSS}.mp3 (full surah; times are file times of the surah, not of an ayah file)`,
};

fs.mkdirSync(path.join(OUT, 'surah-segments'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'word-timings'), { recursive: true });

fs.writeFileSync(
  path.join(OUT, 'surah-segments', `${RECITER_ID}.json`),
  JSON.stringify({
    schemaVersion: 1,
    reciterId: RECITER_ID,
    ...provenance,
    generatedAt: new Date().toISOString(),
    surahs: segments,
  })
);

fs.writeFileSync(
  path.join(OUT, 'word-timings', `${RECITER_ID}.json`),
  JSON.stringify({
    schemaVersion: 1,
    ...provenance,
    generatedAt: new Date().toISOString(),
    verses,
  })
);

console.log(`surahs: ${report.surahs}/114`);
if (report.missingSurahs.length) console.log(`missing surahs: ${report.missingSurahs.join(', ')}`);
console.log(`unresolved cuts (${report.unresolvedCuts.length}): ${report.unresolvedCuts.join(', ')}`);
console.log(`ayahs with word timings: ${verses.length}/6236`);
console.log(`word segments: ${wordSegments}`);
console.log(`ayahs with repeated words: ${repeatedAyahs}`);
console.log(`ayahs remapped to the app's word split (${remapped.length}): ${remapped.join(', ')}`);
console.log(`timing entries dropped (words not in the app text): ${droppedWords}`);
