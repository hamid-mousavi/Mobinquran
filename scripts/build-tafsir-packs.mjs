#!/usr/bin/env node
/**
 * ساخت «بسته‌های آفلاین تفسیر» از مخزن دارای مجوز CC BY-ND 4.0.
 *
 * منبع: https://github.com/app-furqan/quran-app-data  (commit ثابت‌شده در UPSTREAM.commit)
 * مجوز: CC BY-ND 4.0 — بازنشر متنِ بدون تغییر با ذکر منبع آزاد است؛ هرگونه تغییر متن
 *       (حتی یکسان‌سازی «ي/ک» یا حذف نشانه‌گذاری) مجاز نیست. این اسکریپت عمداً متن را
 *       دست‌نخورده منتقل می‌کند و فقط ساختار ذخیره‌سازی (SQLite → JSON فشرده) را عوض می‌کند.
 *
 * خروجی:
 *   public/tafsir/<id>-v<version>.json.gz   بستهٔ متن (بدون تغییر)
 *   public/tafsir/catalog.json              فهرست بسته‌ها + منبع و مجوز
 *   public/tafsir/LICENSE.txt               متن مجوز مخزن منبع (CC BY-ND 4.0)
 *
 * پیش‌نیاز: Node.js ≥ 22.5 (ماژول node:sqlite) و ابزار `tar` با پشتیبانی xz.
 *
 * نمونهٔ اجرا:
 *   node scripts/build-tafsir-packs.mjs            # سه تفسیر فارسی
 *   node scripts/build-tafsir-packs.mjs --all      # به‌همراه المیزان عربی و صافی
 *   node scripts/build-tafsir-packs.mjs --only=noor-fa
 *   node scripts/build-tafsir-packs.mjs --verify   # فقط بررسی فایل‌های موجود (بدون دانلود)
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'tafsir');
const CACHE_DIR = path.join(os.tmpdir(), 'mobin-tafsir-src');

const UPSTREAM = {
  repository: 'app-furqan/quran-app-data',
  commit: '496a689fa8b5c0e082352022d0ad206e0c2801a9',
  licenseFile: 'LICENSE',
  expectedLicense: 'Creative Commons Attribution-NoDerivatives 4.0 International',
  repositoryUrl: 'https://github.com/app-furqan/quran-app-data',
  licenseUrl: 'https://creativecommons.org/licenses/by-nd/4.0/',
};

const EXPECTED_AYAHS = 6236;
const EXPECTED_SURAHS = 114;
const PACK_VERSION = 1;

/**
 * فهرست منابع. `default: false` یعنی فقط با --all ساخته می‌شود.
 * متنِ هر ردیفِ content عیناً (بدون هیچ پردازش متنی) وارد بسته می‌شود.
 */
const SOURCES = [
  {
    id: 'mizan-fa',
    archive: 'data/tafsir_almizan_fa.db.tar.xz',
    archiveSha256: '3f9176cc6c6ed3a9f474cfb625b496052c199898dfc7d54906ebc73f7a07daec',
    dbName: 'tafsir_almizan_fa.db',
    contentColumn: 'content',
    includeIntro: true,
    title: 'تفسیر المیزان (ترجمهٔ فارسی)',
    shortTitle: 'المیزان',
    author: 'سید محمدحسین طباطبایی',
    translator: 'سید محمدباقر موسوی همدانی',
    language: 'fa',
    languageLabel: 'فارسی',
    description: 'تفسیر فلسفی و جامع علامه طباطبایی با روش «قرآن به قرآن»؛ ترجمهٔ فارسی در ۲۰ جلد.',
  },
  {
    id: 'noor-fa',
    archive: 'data/tafsir-noor.tar.xz',
    archiveSha256: '2efaf628872494a23ef2842d9e66fe6ee5770254ea952ecadab3bdf9e69e8948',
    dbName: 'tafsir-noor.db',
    contentColumn: 'content_fa',
    includeIntro: false,
    title: 'تفسیر نور',
    shortTitle: 'نور',
    author: 'محسن قرائتی',
    language: 'fa',
    languageLabel: 'فارسی',
    description: 'تفسیر موضوعی و روان با بخش‌های «نکته‌ها» و «پیام‌ها» برای هر آیه.',
  },
  {
    id: 'nemouneh-fa',
    archive: 'data/tafsir_nemouneh_fa_en_ur.tar.xz',
    archiveSha256: 'abdd37f09340796d0635c0deb0a4ffff9bb34095fe424122e93430bb9da6a27c',
    dbName: 'tafsir_namouneh.db',
    contentColumn: 'content',
    includeIntro: true,
    title: 'تفسیر نمونه',
    shortTitle: 'نمونه',
    author: 'ناصر مکارم شیرازی و همکاران',
    language: 'fa',
    languageLabel: 'فارسی',
    description: 'تفسیر اجتماعی و کاربردی قرآن با زبان روز و پانویس‌های ارجاع به منابع.',
  },
  {
    id: 'mizan-ar',
    default: false,
    archive: 'data/tafsir_almizan_ar.db.tar.xz',
    archiveSha256: 'e7aedbc1c405e7965d670d1d3ff3192fbf9d19a4586cf1488464764a7e330bd7',
    dbName: 'tafsir_almizan_ar.db',
    contentColumn: 'content',
    includeIntro: true,
    title: 'تفسیر المیزان (متن عربی)',
    shortTitle: 'المیزان عربی',
    author: 'سید محمدحسین طباطبایی',
    language: 'ar',
    languageLabel: 'عربی',
    description: 'متن عربی تفسیر المیزان.',
  },
  {
    id: 'safi-ar',
    default: false,
    archive: 'data/tafsir_safi_ar_en_ur.db.tar.xz',
    archiveSha256: 'ede398a939be7cbd2af2b2eae928ec42544947f8e310cc216c1a9bf90349545e',
    dbName: 'tafsir_safi_ar.db',
    contentColumn: 'content',
    includeIntro: true,
    title: 'تفسیر الصافی',
    shortTitle: 'صافی',
    author: 'ملا محسن فیض کاشانی',
    language: 'ar',
    languageLabel: 'عربی',
    description: 'تفسیر روایی (حدیث‌محور) قرآن کریم.',
  },
];

const CHANGES_NOTE =
  'متن تفسیر بدون هیچ‌گونه تغییر (حرف‌به‌حرف) از پایگاه دادهٔ منبع استخراج و تنها در قالب JSON فشرده بسته‌بندی شده است؛ هیچ واژه‌ای حذف، افزوده یا جایگزین نشده است.';
const PROVENANCE_NOTE =
  'نسخهٔ چاپی یا ناشرِ متن در مخزن منبع ذکر نشده است؛ برای ارجاع دقیق به منبع چاپی، به نسخهٔ منتشرشدهٔ کتاب مراجعه شود.';

// ———————————————————————————— ابزارها ————————————————————————————

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function parseArgs(argv) {
  const args = { all: false, only: null, verify: false };
  for (const raw of argv) {
    if (raw === '--all') args.all = true;
    else if (raw === '--verify') args.verify = true;
    else if (raw.startsWith('--only=')) args.only = raw.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean);
    else throw new Error(`گزینهٔ ناشناخته: ${raw}`);
  }
  return args;
}

function selectSources(args) {
  let list = SOURCES.filter((s) => s.default !== false);
  if (args.all) list = SOURCES.slice();
  if (args.only) {
    const unknown = args.only.filter((id) => !SOURCES.some((s) => s.id === id));
    if (unknown.length) throw new Error(`شناسهٔ ناشناخته در --only: ${unknown.join(', ')}`);
    list = SOURCES.filter((s) => args.only.includes(s.id));
  }
  if (list.length === 0) throw new Error('هیچ منبعی برای ساخت انتخاب نشد.');
  return list;
}

async function fetchBuffer(repoPath) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const rawUrl = `https://github.com/${UPSTREAM.repository}/raw/${UPSTREAM.commit}/${repoPath}`;
  const apiUrl = `https://api.github.com/repos/${UPSTREAM.repository}/contents/${repoPath}?ref=${UPSTREAM.commit}`;
  const attempts = [
    { url: rawUrl, headers: {} },
    {
      url: apiUrl,
      headers: {
        Accept: 'application/vnd.github.raw',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'mobin-tafsir-pack-builder',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  ];
  const errors = [];
  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.url, { headers: attempt.headers, redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      errors.push(`${attempt.url} → ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`دانلود «${repoPath}» ناموفق بود:\n  ${errors.join('\n  ')}`);
}

async function downloadArchive(source) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cached = path.join(CACHE_DIR, `${source.archiveSha256}.tar.xz`);
  if (fs.existsSync(cached)) {
    const buf = fs.readFileSync(cached);
    if (sha256(buf) === source.archiveSha256) return cached;
    fs.rmSync(cached);
  }
  console.log(`  ⬇ دانلود ${source.archive}`);
  const buf = await fetchBuffer(source.archive);
  const digest = sha256(buf);
  if (digest !== source.archiveSha256) {
    throw new Error(
      `چک‌سام آرشیو «${source.archive}» با مقدار ثبت‌شده نمی‌خواند.\n  انتظار: ${source.archiveSha256}\n  دریافت: ${digest}`,
    );
  }
  fs.writeFileSync(cached, buf);
  return cached;
}

function extractArchive(archivePath, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  execFileSync('tar', ['-xJf', archivePath, '-C', targetDir], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function findDatabase(dir, dbName) {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name === dbName) return full;
    }
  }
  throw new Error(`فایل پایگاه دادهٔ «${dbName}» درون آرشیو پیدا نشد.`);
}

function readUpstreamLicense() {
  const text = fs.readFileSync(path.join(CACHE_DIR, 'LICENSE.txt'), 'utf8');
  if (!text.includes(UPSTREAM.expectedLicense)) {
    throw new Error('متن مجوز مخزن منبع با «CC BY-ND 4.0» که در این اسکریپت ثبت شده هم‌خوان نیست.');
  }
  const match = text.match(/Copyright \(c\) (\d{4})\s+(.+)/);
  if (!match) throw new Error('خط کپی‌رایت در فایل LICENSE منبع پیدا نشد.');
  return { year: match[1], holder: match[2].trim() };
}

/**
 * خواندن متن‌های تفسیر از پایگاه دادهٔ منبع و تبدیل به «بخش‌های پیوستهٔ آیه».
 * متن هر ردیف بدون هیچ تغییری منتقل می‌شود.
 */
function readPassages(dbPath, source) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT c.content_id AS contentId, c.${source.contentColumn} AS text, m.surah_number AS surah, m.ayah_number AS ayah
         FROM content c
         JOIN ayah_mapping m ON m.content_id = c.content_id
         ORDER BY m.surah_number, m.ayah_number`,
      )
      .all();

    const byContent = new Map();
    for (const row of rows) {
      if (typeof row.text !== 'string' || row.text.length === 0) {
        throw new Error(`متن خالی برای سوره ${row.surah} آیه ${row.ayah} در «${source.id}».`);
      }
      if (row.text.includes('\uFFFD')) {
        throw new Error(`کاراکتر نامعتبر (U+FFFD) در سوره ${row.surah} آیه ${row.ayah} در «${source.id}».`);
      }
      let entry = byContent.get(row.contentId);
      if (!entry) {
        entry = { text: row.text, ranges: [] };
        byContent.set(row.contentId, entry);
      } else if (entry.text !== row.text) {
        throw new Error(`ردیف تکراری با متن متفاوت برای content_id=${row.contentId} در «${source.id}».`);
      }
      const last = entry.ranges[entry.ranges.length - 1];
      if (last && last.surah === row.surah && row.ayah === last.toVerse + 1) {
        last.toVerse = row.ayah;
      } else if (last && last.surah === row.surah && row.ayah <= last.toVerse) {
        throw new Error(`نگاشت تکراری آیه ${row.surah}:${row.ayah} در «${source.id}».`);
      } else {
        entry.ranges.push({ surah: row.surah, fromVerse: row.ayah, toVerse: row.ayah });
      }
    }

    const passages = [];
    const covered = new Map(); // کلید «سوره:آیه» ← تعداد پوشش
    let coveredCount = 0;
    const surahs = new Set();
    for (const entry of byContent.values()) {
      for (const range of entry.ranges) {
        passages.push({ surah: range.surah, fromVerse: range.fromVerse, toVerse: range.toVerse, text: entry.text });
        surahs.add(range.surah);
        for (let a = range.fromVerse; a <= range.toVerse; a++) {
          const key = `${range.surah}:${a}`;
          covered.set(key, (covered.get(key) ?? 0) + 1);
          coveredCount += 1;
        }
      }
    }
    passages.sort((a, b) => a.surah - b.surah || a.fromVerse - b.fromVerse);

    if (coveredCount !== EXPECTED_AYAHS || surahs.size !== EXPECTED_SURAHS) {
      throw new Error(`پوشش ناقص در «${source.id}»: ${coveredCount} آیه، ${surahs.size} سوره.`);
    }
    for (const [key, count] of covered) {
      if (count !== 1) throw new Error(`آیهٔ ${key} در «${source.id}» دقیقاً یک بار پوشش داده نشده است (${count} بار).`);
    }

    let intro = null;
    if (source.includeIntro) {
      const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='muqadimah'").get();
      if (table) {
        const row = db.prepare('SELECT content FROM muqadimah ORDER BY id LIMIT 1').get();
        if (row && typeof row.content === 'string' && row.content.length > 0) intro = row.content;
      }
    }

    return { passages, intro };
  } finally {
    db.close();
  }
}

/**
 * چک‌سام محتوای متنی بسته. باید دقیقاً با تابع `canonicalPackContent` در
 * src/services/tafsir/tafsirIntegrity.ts یکسان بماند (تست، هر دو را روی بسته‌های واقعی مقایسه می‌کند).
 */
function canonicalPackContent(pack) {
  const parts = [];
  if (typeof pack.intro === 'string') parts.push(`intro\n${pack.intro}`);
  for (const p of pack.passages) parts.push(`${p.surah}:${p.fromVerse}-${p.toVerse}\n${p.text}`);
  return parts.join('\n');
}

function buildPack(source, data, copyright) {
  const pack = {
    format: 'mobin-tafsir-pack',
    formatVersion: 1,
    id: source.id,
    version: PACK_VERSION,
    title: source.title,
    author: source.author,
    ...(source.translator ? { translator: source.translator } : {}),
    language: source.language,
    license: {
      code: 'CC BY-ND 4.0',
      name: 'Creative Commons Attribution-NoDerivatives 4.0 International',
      url: UPSTREAM.licenseUrl,
      copyright: `© ${copyright.year} ${copyright.holder}`,
    },
    source: {
      repository: UPSTREAM.repository,
      commit: UPSTREAM.commit,
      archive: source.archive,
      archiveSha256: source.archiveSha256,
      url: `${UPSTREAM.repositoryUrl}/tree/${UPSTREAM.commit}/data`,
    },
    changes: CHANGES_NOTE,
    integrity: null,
    intro: data.intro,
    passages: data.passages,
  };
  const textChars = data.passages.reduce((sum, p) => sum + p.text.length, 0) + (data.intro ? data.intro.length : 0);
  pack.integrity = {
    algorithm: 'sha256',
    contentSha256: sha256(Buffer.from(canonicalPackContent(pack), 'utf8')),
    ayahCount: EXPECTED_AYAHS,
    surahCount: EXPECTED_SURAHS,
    passageCount: data.passages.length,
    textChars,
  };
  return pack;
}

function toCatalogEntry(source, pack, fileName, downloadBytes, textBytes) {
  return {
    id: pack.id,
    version: pack.version,
    title: pack.title,
    shortTitle: source.shortTitle,
    author: pack.author,
    ...(pack.translator ? { translator: pack.translator } : {}),
    language: pack.language,
    languageLabel: source.languageLabel,
    description: source.description,
    file: `/tafsir/${fileName}`,
    downloadBytes,
    textBytes,
    textChars: pack.integrity.textChars,
    passageCount: pack.integrity.passageCount,
    ayahCount: pack.integrity.ayahCount,
    contentSha256: pack.integrity.contentSha256,
    license: pack.license,
    source: pack.source,
    changes: pack.changes,
    provenanceNote: PROVENANCE_NOTE,
  };
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function ensureLicense() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cached = path.join(CACHE_DIR, 'LICENSE.txt');
  if (!fs.existsSync(cached)) {
    console.log('⬇ دانلود فایل LICENSE مخزن منبع');
    fs.writeFileSync(cached, await fetchBuffer(UPSTREAM.licenseFile));
  }
  return readUpstreamLicense();
}

function verifyExisting(entries) {
  console.log('🔍 بررسی بسته‌های موجود در public/tafsir …');
  for (const entry of entries) {
    const filePath = path.join(ROOT, 'public', entry.file.replace(/^\//, ''));
    if (!fs.existsSync(filePath)) throw new Error(`فایل بسته پیدا نشد: ${entry.file}`);
    const gz = fs.readFileSync(filePath);
    if (gz.length !== entry.downloadBytes) throw new Error(`اندازهٔ فایل با فهرست نمی‌خواند: ${entry.file}`);
    const pack = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
    const digest = sha256(Buffer.from(canonicalPackContent(pack), 'utf8'));
    if (digest !== entry.contentSha256) throw new Error(`چک‌سام محتوا با فهرست نمی‌خواند: ${entry.file}`);
    console.log(`  ✔ ${entry.id}: ${formatMb(gz.length)} دانلود / ${formatMb(entry.textBytes)} متن، چک‌سام ${digest.slice(0, 12)}…`);
  }
  console.log('✅ همهٔ بسته‌ها سالم‌اند.');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sources = selectSources(args);
  const catalogPath = path.join(OUT_DIR, 'catalog.json');

  if (args.verify) {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    verifyExisting(catalog.packs);
    return;
  }

  console.log(`📦 ساخت بسته‌های تفسیر از ${UPSTREAM.repository}@${UPSTREAM.commit.slice(0, 10)}`);
  const copyright = await ensureLicense();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const entries = [];
  for (const source of sources) {
    console.log(`\n• ${source.title} (${source.id})`);
    const archivePath = await downloadArchive(source);
    const extractDir = path.join(CACHE_DIR, `extract-${source.id}`);
    extractArchive(archivePath, extractDir);
    const dbPath = findDatabase(extractDir, source.dbName);
    const data = readPassages(dbPath, source);
    const pack = buildPack(source, data, copyright);

    const json = Buffer.from(JSON.stringify(pack), 'utf8');
    const gz = zlib.gzipSync(json, { level: 9 });
    const fileName = `${source.id}-v${PACK_VERSION}.json.gz`;
    fs.writeFileSync(path.join(OUT_DIR, fileName), gz);

    const textBytes = Buffer.byteLength(canonicalPackContent(pack), 'utf8');
    entries.push(toCatalogEntry(source, pack, fileName, gz.length, textBytes));
    console.log(
      `  ✔ ${data.passages.length} بخش، ${pack.integrity.textChars.toLocaleString('en-US')} کاراکتر، ` +
        `دانلود ${formatMb(gz.length)}، متن ${formatMb(textBytes)}`,
    );
    if (!args.all && !args.only) fs.rmSync(extractDir, { recursive: true, force: true });
  }

  const catalog = {
    format: 'mobin-tafsir-catalog',
    formatVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    packs: entries,
  };
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);

  // کپی متن LICENSE منبع در کنار بسته‌ها (برای ذکر منبع و مجوز)
  fs.copyFileSync(path.join(CACHE_DIR, 'LICENSE.txt'), path.join(OUT_DIR, 'LICENSE.txt'));

  const total = entries.reduce((sum, e) => sum + e.downloadBytes, 0);
  console.log(`\n✅ ${entries.length} بسته نوشته شد (مجموع دانلود: ${formatMb(total)}).`);
  console.log(`   فهرست: ${path.relative(ROOT, catalogPath)}`);
}

main().catch((err) => {
  console.error(`\n❌ خطا: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
