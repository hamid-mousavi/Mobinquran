/**
 * سرویس «بسته‌های آفلاین تفسیر»: دریافت فهرست، دانلود، بررسی صحت، ذخیره در IndexedDB و بازیابی متن.
 *
 * متنِ بسته‌ها تحت مجوز CC BY-ND 4.0 و بدون هیچ تغییری بازنشر می‌شود؛ این سرویس هیچ پردازش
 * متنی روی محتوا انجام نمی‌دهد (تنها بستهٔ فشرده را باز و اعتبارسنجی می‌کند).
 */

import { db } from '../../db/quranDb';
import { parseTafsirCatalog, validatePackFile } from './tafsirIntegrity';
import type {
  InstalledTafsirPack,
  TafsirCatalogEntry,
  TafsirDownloadProgress,
  TafsirPassageRecord,
} from './tafsirTypes';

export const TAFSIR_CATALOG_URL = '/tafsir/catalog.json';
export const TAFSIR_PACKS_CHANGED_EVENT = 'mobin-tafsir-packs-changed';

const INSTALL_CHUNK_SIZE = 200;

let catalogPromise: Promise<TafsirCatalogEntry[]> | null = null;

function notifyPacksChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(TAFSIR_PACKS_CHANGED_EVENT));
  }
}

/** دریافت فهرست بسته‌ها (نتیجه در حافظه cache می‌شود). */
export function loadTafsirCatalog(): Promise<TafsirCatalogEntry[]> {
  if (!catalogPromise) {
    catalogPromise = (async () => {
      const response = await fetch(TAFSIR_CATALOG_URL, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`دریافت فهرست بسته‌های تفسیر ناموفق بود (کد ${response.status}).`);
      }
      return parseTafsirCatalog(await response.json());
    })().catch((err) => {
      catalogPromise = null;
      throw err;
    });
  }
  return catalogPromise;
}

/** پاک‌کردن cache فهرست (برای تست و تلاش مجدد). */
export function resetTafsirCatalogCache(): void {
  catalogPromise = null;
}

export async function getInstalledTafsirPacks(): Promise<InstalledTafsirPack[]> {
  return db.tafsirPacks.toArray();
}

export async function getTafsirPassage(
  tafsirId: string,
  surahId: number,
  ayah: number,
): Promise<TafsirPassageRecord | null> {
  const row = await db.tafsirPassages
    .where('[tafsirId+surahId+fromVerse]')
    .between([tafsirId, surahId, 0], [tafsirId, surahId, ayah], true, true)
    .last();
  return row && row.toVerse >= ayah ? row : null;
}

export async function getTafsirPackIntro(tafsirId: string): Promise<string | null> {
  const pack = await db.tafsirPacks.get(tafsirId);
  return pack?.intro ?? null;
}

async function isGzip(blob: Blob): Promise<boolean> {
  if (blob.size < 2) return false;
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return head[0] === 0x1f && head[1] === 0x8b;
}

async function gunzipToText(blob: Blob): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('مرورگر یا دستگاه شما از بازگشایی فایل فشرده (gzip) پشتیبانی نمی‌کند.');
  }
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

async function fetchPackBlob(
  entry: TafsirCatalogEntry,
  onProgress?: (progress: TafsirDownloadProgress) => void,
): Promise<Blob> {
  const response = await fetch(entry.file, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`دانلود بستهٔ تفسیر ناموفق بود (کد ${response.status}).`);
  }

  // اگر سرور فایل .gz را با Content-Encoding بفرستد، مرورگر خودش آن را باز می‌کند و بایت‌های دریافتی
  // دیگر فشرده نیستند؛ در این حالت برای نمایش درصد پیشرفت از اندازهٔ تقریبی متنِ بازشده استفاده می‌شود.
  const transportDecoded = !!response.headers.get('content-encoding');
  const headerLength = Number(response.headers.get('content-length'));
  const total = transportDecoded
    ? entry.textBytes
    : Number.isFinite(headerLength) && headerLength > 0
      ? headerLength
      : entry.downloadBytes;

  if (!response.body) {
    const blob = await response.blob();
    onProgress?.({ phase: 'download', loaded: blob.size, total });
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ phase: 'download', loaded, total });
    }
  }
  return new Blob(chunks as unknown as BlobPart[]);
}

/**
 * دانلود و نصب یک بستهٔ تفسیر.
 * مراحل: دانلود → بازگشایی فشرده → بررسی صحت (ساختار، پوشش آیات، چک‌سام متن) → ذخیرهٔ اتمیک.
 * در صورت خطا در هر مرحله، بستهٔ قبلیِ همان تفسیر دست‌نخورده باقی می‌ماند.
 */
export async function downloadTafsirPack(
  entry: TafsirCatalogEntry,
  onProgress?: (progress: TafsirDownloadProgress) => void,
): Promise<InstalledTafsirPack> {
  const blob = await fetchPackBlob(entry, onProgress);
  // اگر سرور یا CDN فایل .gz را از قبل باز کرده باشد، بدنهٔ دریافتی دیگر بایت‌های gzip ندارد؛
  // در آن حالت بررسی اندازهٔ فشرده و بازگشایی رد می‌شود و اعتبارسنجی نهایی (چک‌سام) تعیین‌کننده است.
  const compressed = await isGzip(blob);
  if (compressed && blob.size !== entry.downloadBytes) {
    throw new Error('اندازهٔ فایل دریافت‌شده با فهرست بسته‌ها هم‌خوانی ندارد؛ لطفاً دوباره تلاش کنید.');
  }

  onProgress?.({ phase: 'decode', loaded: 0, total: 1 });
  let raw: unknown;
  try {
    raw = JSON.parse(compressed ? await gunzipToText(blob) : await blob.text());
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error('محتوای بستهٔ تفسیر قابل خواندن نیست.');
    }
    throw err;
  }

  onProgress?.({ phase: 'verify', loaded: 0, total: 1 });
  const result = validatePackFile(raw, entry);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const { pack } = result;

  const records: TafsirPassageRecord[] = pack.passages.map((p) => ({
    tafsirId: pack.id,
    surahId: p.surah,
    fromVerse: p.fromVerse,
    toVerse: p.toVerse,
    text: p.text,
  }));

  const installed: InstalledTafsirPack = {
    id: pack.id,
    version: pack.version,
    installedAt: Date.now(),
    downloadBytes: entry.downloadBytes,
    textChars: pack.integrity.textChars,
    passageCount: pack.integrity.passageCount,
    ayahCount: pack.integrity.ayahCount,
    contentSha256: pack.integrity.contentSha256,
    intro: pack.intro,
  };

  onProgress?.({ phase: 'install', loaded: 0, total: records.length });
  await db.transaction('rw', db.tafsirPassages, db.tafsirPacks, async () => {
    await db.tafsirPassages.where('tafsirId').equals(pack.id).delete();
    for (let i = 0; i < records.length; i += INSTALL_CHUNK_SIZE) {
      const chunk = records.slice(i, i + INSTALL_CHUNK_SIZE);
      await db.tafsirPassages.bulkPut(chunk);
      onProgress?.({ phase: 'install', loaded: Math.min(i + chunk.length, records.length), total: records.length });
    }
    await db.tafsirPacks.put(installed);
  });

  onProgress?.({ phase: 'done', loaded: 1, total: 1 });
  notifyPacksChanged();
  return installed;
}

export async function removeTafsirPack(tafsirId: string): Promise<void> {
  await db.transaction('rw', db.tafsirPassages, db.tafsirPacks, async () => {
    await db.tafsirPassages.where('tafsirId').equals(tafsirId).delete();
    await db.tafsirPacks.delete(tafsirId);
  });
  notifyPacksChanged();
}

/** اشتراک در تغییرات بسته‌های نصب‌شده (نصب یا حذف). */
export function subscribeTafsirPacks(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = () => listener();
  window.addEventListener(TAFSIR_PACKS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(TAFSIR_PACKS_CHANGED_EVENT, handler);
}
