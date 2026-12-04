/**
 * بررسی صحت و یکپارچگی بسته‌های آفلاین تفسیر (توابع خالص و قابل تست، بدون وابستگی به IndexedDB).
 *
 * «چک‌سام محتوا» روی متنِ بدون تغییرِ بسته محاسبه می‌شود و باید با مقداری که اسکریپت
 * scripts/build-tafsir-packs.mjs در catalog.json نوشته یکی باشد.
 */

import type {
  TafsirCatalogEntry,
  TafsirPackFile,
  TafsirPackPassage,
} from './tafsirTypes';

export const TAFSIR_PACK_FORMAT = 'mobin-tafsir-pack';
export const TAFSIR_CATALOG_FORMAT = 'mobin-tafsir-catalog';
export const TAFSIR_EXPECTED_AYAHS = 6236;
export const TAFSIR_EXPECTED_SURAHS = 114;

const utf8Encoder = new TextEncoder();

// ———————————————————————————— SHA-256 افزایشی ————————————————————————————

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * پیاده‌سازی کوچک و افزایشی SHA-256.
 *
 * چرا دست‌ساز؟ WebCrypto فقط یک‌باره هش می‌کند و برای بسته‌های بزرگ (ده‌ها مگابایت متن)
 * باید کل متنِ یکپارچه و آرایهٔ بایت آن هم‌زمان در حافظه باشند. این پیاده‌سازی متن را
 * بخش‌بخش می‌بلعد و حافظهٔ اضافی ناچیزی مصرف می‌کند. خروجی با crypto Node در تست‌ها مقایسه می‌شود.
 */
export class Sha256 {
  private readonly state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly buffer = new Uint8Array(64);
  private readonly words = new Uint32Array(64);
  private bufferLength = 0;
  private totalBytes = 0;

  update(bytes: Uint8Array): this {
    this.totalBytes += bytes.length;
    let offset = 0;

    if (this.bufferLength > 0) {
      const take = Math.min(64 - this.bufferLength, bytes.length);
      this.buffer.set(bytes.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset = take;
      if (this.bufferLength === 64) {
        this.compress(this.buffer, 0);
        this.bufferLength = 0;
      }
    }

    while (offset + 64 <= bytes.length) {
      this.compress(bytes, offset);
      offset += 64;
    }

    if (offset < bytes.length) {
      this.buffer.set(bytes.subarray(offset), 0);
      this.bufferLength = bytes.length - offset;
    }
    return this;
  }

  updateText(text: string): this {
    return this.update(utf8Encoder.encode(text));
  }

  digestHex(): string {
    const bitLength = this.totalBytes * 8;
    const padding = new Uint8Array(this.bufferLength < 56 ? 64 : 128);
    padding.set(this.buffer.subarray(0, this.bufferLength));
    padding[this.bufferLength] = 0x80;
    // طول پیام به بیت در ۸ بایت پایانی (big-endian). برای پیام‌های تا ۲^53 بایت کافی است.
    const view = new DataView(padding.buffer);
    view.setUint32(padding.length - 8, Math.floor(bitLength / 0x100000000), false);
    view.setUint32(padding.length - 4, bitLength >>> 0, false);

    for (let offset = 0; offset < padding.length; offset += 64) {
      this.compress(padding, offset);
    }

    let hex = '';
    for (let i = 0; i < 8; i++) {
      hex += this.state[i].toString(16).padStart(8, '0');
    }
    return hex;
  }

  private compress(block: Uint8Array, offset: number): void {
    const w = this.words;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) >>> 0;
      const s1 = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];
    let f = this.state[5];
    let g = this.state[6];
    let h = this.state[7];

    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
    this.state[5] = (this.state[5] + f) >>> 0;
    this.state[6] = (this.state[6] + g) >>> 0;
    this.state[7] = (this.state[7] + h) >>> 0;
  }
}

// ———————————————————————————— توابع محتوا ————————————————————————————

/**
 * شکل یکسان‌سازی‌شدهٔ محتوای متنی بسته برای محاسبهٔ چک‌سام.
 * همین قالب در scripts/build-tafsir-packs.mjs (تابع canonicalPackContent) هم پیاده شده است.
 */
export function canonicalPackContent(pack: Pick<TafsirPackFile, 'intro' | 'passages'>): string {
  const parts: string[] = [];
  if (typeof pack.intro === 'string') parts.push(`intro\n${pack.intro}`);
  for (const p of pack.passages) parts.push(`${p.surah}:${p.fromVerse}-${p.toVerse}\n${p.text}`);
  return parts.join('\n');
}

/** چک‌سام محتوای بسته، بدون ساختن رشتهٔ یکپارچهٔ بزرگ در حافظه. */
export function computePackContentSha256(pack: Pick<TafsirPackFile, 'intro' | 'passages'>): string {
  const hash = new Sha256();
  let first = true;
  if (typeof pack.intro === 'string') {
    hash.updateText(`intro\n${pack.intro}`);
    first = false;
  }
  for (const p of pack.passages) {
    if (!first) hash.updateText('\n');
    first = false;
    hash.updateText(`${p.surah}:${p.fromVerse}-${p.toVerse}\n${p.text}`);
  }
  return hash.digestHex();
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isTafsirCatalogEntry(value: unknown): value is TafsirCatalogEntry {
  if (!isObject(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    typeof value.version === 'number' &&
    isNonEmptyString(value.title) &&
    isNonEmptyString(value.shortTitle) &&
    isNonEmptyString(value.author) &&
    isNonEmptyString(value.language) &&
    isNonEmptyString(value.languageLabel) &&
    isNonEmptyString(value.description) &&
    isNonEmptyString(value.file) &&
    typeof value.downloadBytes === 'number' &&
    value.downloadBytes > 0 &&
    typeof value.textBytes === 'number' &&
    typeof value.textChars === 'number' &&
    typeof value.passageCount === 'number' &&
    typeof value.ayahCount === 'number' &&
    isNonEmptyString(value.contentSha256) &&
    isObject(value.license) &&
    isNonEmptyString((value.license as Record<string, unknown>).code) &&
    isNonEmptyString((value.license as Record<string, unknown>).url) &&
    isNonEmptyString((value.license as Record<string, unknown>).copyright) &&
    isObject(value.source) &&
    isNonEmptyString((value.source as Record<string, unknown>).url) &&
    isNonEmptyString(value.changes) &&
    isNonEmptyString(value.provenanceNote)
  );
}

/** اعتبارسنجی ساختار فایل فهرست (catalog.json). */
export function parseTafsirCatalog(raw: unknown): TafsirCatalogEntry[] {
  if (!isObject(raw) || raw.format !== TAFSIR_CATALOG_FORMAT || raw.formatVersion !== 1) {
    throw new Error('فایل فهرست بسته‌های تفسیر معتبر نیست.');
  }
  if (!Array.isArray(raw.packs) || raw.packs.length === 0) {
    throw new Error('فهرست بسته‌های تفسیر خالی است.');
  }
  const packs = raw.packs.filter(isTafsirCatalogEntry);
  if (packs.length !== raw.packs.length) {
    throw new Error('یکی از بسته‌های فهرست تفسیر ناقص است.');
  }
  return packs;
}

/** بررسی پوشش کامل و بدون هم‌پوشانی آیات (۶۲۳۶ آیه در ۱۱۴ سوره). */
function checkCoverage(passages: TafsirPackPassage[]): string | null {
  const counts = new Map<number, Uint8Array>();
  let total = 0;
  for (const p of passages) {
    const arr = counts.get(p.surah) ?? new Uint8Array(300);
    counts.set(p.surah, arr);
    for (let a = p.fromVerse; a <= p.toVerse; a++) {
      if (a > 286) return `شمارهٔ آیهٔ نامعتبر (${p.surah}:${a}).`;
      arr[a] += 1;
      total += 1;
    }
  }
  if (total !== TAFSIR_EXPECTED_AYAHS) return `تعداد آیات پوشش‌داده‌شده ${total} است، نه ${TAFSIR_EXPECTED_AYAHS}.`;
  if (counts.size !== TAFSIR_EXPECTED_SURAHS) return `تعداد سوره‌ها ${counts.size} است، نه ${TAFSIR_EXPECTED_SURAHS}.`;
  for (const [surah, arr] of counts) {
    for (let a = 1; a < arr.length; a++) {
      if (arr[a] > 1) return `آیهٔ ${surah}:${a} بیش از یک بار پوشش داده شده است.`;
    }
  }
  return null;
}

export type TafsirPackValidation =
  | { ok: true; pack: TafsirPackFile }
  | { ok: false; error: string };

/**
 * اعتبارسنجی کامل یک بستهٔ بازشده: ساختار، پوشش آیات، تطابق با فهرست و چک‌سام متن.
 * هیچ تغییری در متن داده نمی‌شود.
 */
export function validatePackFile(raw: unknown, expected?: TafsirCatalogEntry): TafsirPackValidation {
  if (!isObject(raw)) return { ok: false, error: 'محتوای بستهٔ تفسیر خوانا نیست.' };
  if (raw.format !== TAFSIR_PACK_FORMAT || raw.formatVersion !== 1) {
    return { ok: false, error: 'قالب بستهٔ تفسیر پشتیبانی نمی‌شود.' };
  }
  if (!isNonEmptyString(raw.id) || typeof raw.version !== 'number') {
    return { ok: false, error: 'شناسه یا نسخهٔ بستهٔ تفسیر نامعتبر است.' };
  }
  if (!Array.isArray(raw.passages) || raw.passages.length === 0) {
    return { ok: false, error: 'بستهٔ تفسیر هیچ متنی ندارد.' };
  }
  if (raw.intro !== null && typeof raw.intro !== 'string') {
    return { ok: false, error: 'بخش مقدمهٔ بستهٔ تفسیر نامعتبر است.' };
  }

  const passages: TafsirPackPassage[] = [];
  let textChars = raw.intro ? raw.intro.length : 0;
  for (const item of raw.passages) {
    if (
      !isObject(item) ||
      !Number.isInteger(item.surah) ||
      !Number.isInteger(item.fromVerse) ||
      !Number.isInteger(item.toVerse) ||
      typeof item.text !== 'string' ||
      item.text.length === 0
    ) {
      return { ok: false, error: 'یکی از بخش‌های متن بستهٔ تفسیر نامعتبر است.' };
    }
    const surah = item.surah as number;
    const fromVerse = item.fromVerse as number;
    const toVerse = item.toVerse as number;
    if (surah < 1 || surah > TAFSIR_EXPECTED_SURAHS || fromVerse < 1 || toVerse < fromVerse) {
      return { ok: false, error: 'بازهٔ آیات یکی از بخش‌های بستهٔ تفسیر نامعتبر است.' };
    }
    passages.push({ surah, fromVerse, toVerse, text: item.text });
    textChars += item.text.length;
  }

  const coverageError = checkCoverage(passages);
  if (coverageError) return { ok: false, error: `پوشش آیات بستهٔ تفسیر کامل نیست: ${coverageError}` };

  const integrity = isObject(raw.integrity) ? raw.integrity : null;
  if (
    !integrity ||
    typeof integrity.contentSha256 !== 'string' ||
    integrity.passageCount !== passages.length ||
    integrity.textChars !== textChars
  ) {
    return { ok: false, error: 'اطلاعات یکپارچگی بستهٔ تفسیر با محتوای آن هم‌خوانی ندارد.' };
  }

  if (expected) {
    if (raw.id !== expected.id || raw.version !== expected.version) {
      return { ok: false, error: 'بستهٔ دریافت‌شده با بستهٔ انتخاب‌شده در فهرست یکی نیست.' };
    }
    if (
      integrity.contentSha256 !== expected.contentSha256 ||
      passages.length !== expected.passageCount ||
      textChars !== expected.textChars
    ) {
      return { ok: false, error: 'مشخصات بستهٔ دریافت‌شده با فهرست بسته‌ها هم‌خوانی ندارد.' };
    }
  }

  const digest = computePackContentSha256({ intro: raw.intro, passages });
  if (digest !== integrity.contentSha256) {
    return { ok: false, error: 'چک‌سام متن بستهٔ تفسیر نادرست است؛ فایل تغییر کرده یا ناقص دریافت شده است.' };
  }

  return {
    ok: true,
    pack: {
      format: TAFSIR_PACK_FORMAT,
      formatVersion: 1,
      id: raw.id,
      version: raw.version,
      title: typeof raw.title === 'string' ? raw.title : '',
      author: typeof raw.author === 'string' ? raw.author : '',
      ...(typeof raw.translator === 'string' ? { translator: raw.translator } : {}),
      language: typeof raw.language === 'string' ? raw.language : 'fa',
      license: raw.license as TafsirPackFile['license'],
      source: raw.source as TafsirPackFile['source'],
      changes: typeof raw.changes === 'string' ? raw.changes : '',
      integrity: integrity as unknown as TafsirPackFile['integrity'],
      intro: raw.intro,
      passages,
    },
  };
}

/**
 * یافتن بخشی که آیهٔ مورد نظر را پوشش می‌دهد (برای فهرست‌های مرتب‌شده بر اساس شمارهٔ آیهٔ شروع).
 * در پایگاه دادهٔ محلی از کلید ترکیبی استفاده می‌شود؛ این تابع برای تست و حالت‌های درون‌حافظه است.
 */
export function findPassage<T extends { surahId: number; fromVerse: number; toVerse: number }>(
  passages: readonly T[],
  surahId: number,
  ayah: number,
): T | null {
  let candidate: T | null = null;
  for (const p of passages) {
    if (p.surahId !== surahId || p.fromVerse > ayah) continue;
    if (!candidate || p.fromVerse > candidate.fromVerse) candidate = p;
  }
  return candidate && candidate.toVerse >= ayah ? candidate : null;
}
