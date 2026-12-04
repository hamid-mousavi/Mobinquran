import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createHash } from 'crypto';
import { beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '../db/quranDb';
import { ALL_SURAHS } from '../data/surahs';
import {
  computePackContentSha256,
  TAFSIR_PACK_FORMAT,
} from '../services/tafsir/tafsirIntegrity';
import {
  downloadTafsirPack,
  getInstalledTafsirPacks,
  getTafsirPackIntro,
  getTafsirPassage,
  loadTafsirCatalog,
  removeTafsirPack,
  resetTafsirCatalogCache,
} from '../services/tafsir/tafsirPackService';
import type { TafsirCatalogEntry, TafsirPackFile } from '../services/tafsir/tafsirTypes';

const originalFetch = globalThis.fetch;
const CATALOG_TEXT = fs.readFileSync(path.resolve(process.cwd(), 'public/tafsir/catalog.json'), 'utf8');
const NOOR_GZ = fs.readFileSync(path.resolve(process.cwd(), 'public/tafsir/noor-fa-v1.json.gz'));

const toBody = (buffer: Buffer): BodyInit => new Uint8Array(buffer) as unknown as BodyInit;

function gzipped(pack: TafsirPackFile): Buffer {
  return zlib.gzipSync(Buffer.from(JSON.stringify(pack), 'utf8'));
}

/** بستهٔ آزمایشی کوچک با پوشش کامل ۶۲۳۶ آیه (یک بخش برای هر سوره). */
function makePack(id = 'test-fa', version = 1): TafsirPackFile {
  const passages = ALL_SURAHS.map((s) => ({
    surah: s.id,
    fromVerse: 1,
    toVerse: s.versesCount,
    text: `متن آزمایشی سوره ${s.id} آیات ۱ تا ${s.versesCount}`,
  }));
  const pack: TafsirPackFile = {
    format: TAFSIR_PACK_FORMAT,
    formatVersion: 1,
    id,
    version,
    title: 'بستهٔ آزمایشی',
    author: 'آزمون',
    language: 'fa',
    license: {
      code: 'CC BY-ND 4.0',
      name: 'Creative Commons Attribution-NoDerivatives 4.0 International',
      url: 'https://creativecommons.org/licenses/by-nd/4.0/',
      copyright: '© 2025 Furqan Apps',
    },
    source: {
      repository: 'app-furqan/quran-app-data',
      commit: '0'.repeat(40),
      archive: 'data/test.tar.xz',
      archiveSha256: '0'.repeat(64),
      url: 'https://github.com/app-furqan/quran-app-data',
    },
    changes: 'بدون هیچ‌گونه تغییر',
    integrity: {
      algorithm: 'sha256',
      contentSha256: '',
      ayahCount: 6236,
      surahCount: 114,
      passageCount: passages.length,
      textChars: passages.reduce((sum, p) => sum + p.text.length, 0),
    },
    intro: null,
    passages,
  };
  pack.integrity.contentSha256 = computePackContentSha256(pack);
  return pack;
}

function toEntry(pack: TafsirPackFile, downloadBytes: number): TafsirCatalogEntry {
  return {
    id: pack.id,
    version: pack.version,
    title: pack.title,
    shortTitle: pack.title,
    author: pack.author,
    language: pack.language,
    languageLabel: 'فارسی',
    description: 'بستهٔ آزمایشی',
    file: `/tafsir/${pack.id}-v${pack.version}.json.gz`,
    downloadBytes,
    textBytes: 1,
    textChars: pack.integrity.textChars,
    passageCount: pack.integrity.passageCount,
    ayahCount: pack.integrity.ayahCount,
    contentSha256: pack.integrity.contentSha256,
    license: pack.license,
    source: pack.source,
    changes: pack.changes,
    provenanceNote: 'یادداشت آزمایشی',
  };
}

function mockFetch(routes: Record<string, () => Response>): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    return route ? route() : new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

const okGz = (buffer: Buffer) => () =>
  new Response(toBody(buffer), { status: 200, headers: { 'content-length': String(buffer.length) } });

beforeEach(async () => {
  await db.tafsirPassages.clear();
  await db.tafsirPacks.clear();
  resetTafsirCatalogCache();
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe('tafsir pack service (IndexedDB)', () => {
  it('loads the catalog once and caches it', async () => {
    mockFetch({ '/tafsir/catalog.json': () => new Response(CATALOG_TEXT, { status: 200 }) });
    const first = await loadTafsirCatalog();
    const second = await loadTafsirCatalog();
    expect(first.map((e) => e.id)).toEqual(['mizan-fa', 'noor-fa', 'nemouneh-fa']);
    expect(second).toBe(first);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports a clear error when the catalog is unavailable and allows a retry', async () => {
    mockFetch({});
    await expect(loadTafsirCatalog()).rejects.toThrow('کد 404');
    mockFetch({ '/tafsir/catalog.json': () => new Response(CATALOG_TEXT, { status: 200 }) });
    await expect(loadTafsirCatalog()).resolves.toHaveLength(3);
  });

  it('downloads, verifies and installs a pack, then serves the passage of each ayah', async () => {
    const pack = makePack();
    const gz = gzipped(pack);
    const entry = toEntry(pack, gz.length);
    mockFetch({ [entry.file]: okGz(gz) });

    const phases: string[] = [];
    const installed = await downloadTafsirPack(entry, (p) => phases.push(p.phase));
    expect(installed.id).toBe('test-fa');
    expect(installed.passageCount).toBe(114);
    expect(phases[0]).toBe('download');
    expect(phases).toContain('decode');
    expect(phases).toContain('verify');
    expect(phases).toContain('install');
    expect(phases[phases.length - 1]).toBe('done');

    expect(await getInstalledTafsirPacks()).toHaveLength(1);
    expect(await getTafsirPackIntro('test-fa')).toBeNull();

    const first = await getTafsirPassage('test-fa', 1, 1);
    expect(first?.text).toBe('متن آزمایشی سوره 1 آیات ۱ تا 7');
    const last = await getTafsirPassage('test-fa', 2, 286);
    expect(last?.fromVerse).toBe(1);
    expect(last?.toVerse).toBe(286);
    expect((await getTafsirPassage('test-fa', 114, 6))?.surahId).toBe(114);
    expect(await getTafsirPassage('test-fa', 1, 8)).toBeNull();
    expect(await getTafsirPassage('other', 1, 1)).toBeNull();
  });

  it('installs the real Noor pack and returns the verbatim source text', async () => {
    mockFetch({
      '/tafsir/catalog.json': () => new Response(CATALOG_TEXT, { status: 200 }),
      '/tafsir/noor-fa-v1.json.gz': okGz(NOOR_GZ),
    });
    const entry = (await loadTafsirCatalog()).find((e) => e.id === 'noor-fa')!;
    await downloadTafsirPack(entry);

    const passage = await getTafsirPassage('noor-fa', 1, 2);
    expect(passage).not.toBeNull();
    expect(passage!.fromVerse).toBe(2);
    // چک‌سام متنِ خوانده‌شده از پایگاه دادهٔ منبع
    expect(createHash('sha256').update(Buffer.from(passage!.text, 'utf8')).digest('hex')).toBe(
      '64fed4199b31c2d5ab9490b6bddcd3d0a7f6465ce97600460d1b16b695400add',
    );
    expect(await db.tafsirPassages.where('tafsirId').equals('noor-fa').count()).toBe(entry.passageCount);
  });

  it('removes an installed pack together with all of its passages', async () => {
    const pack = makePack();
    const gz = gzipped(pack);
    const entry = toEntry(pack, gz.length);
    mockFetch({ [entry.file]: okGz(gz) });
    await downloadTafsirPack(entry);
    expect(await db.tafsirPassages.count()).toBe(114);

    await removeTafsirPack('test-fa');
    expect(await getInstalledTafsirPacks()).toHaveLength(0);
    expect(await db.tafsirPassages.count()).toBe(0);
    expect(await getTafsirPassage('test-fa', 1, 1)).toBeNull();
  });

  it('rejects a truncated download and stores nothing', async () => {
    const pack = makePack();
    const gz = gzipped(pack);
    const entry = toEntry(pack, gz.length);
    mockFetch({ [entry.file]: okGz(gz.subarray(0, gz.length - 10)) });

    await expect(downloadTafsirPack(entry)).rejects.toThrow('اندازهٔ فایل');
    expect(await getInstalledTafsirPacks()).toHaveLength(0);
    expect(await db.tafsirPassages.count()).toBe(0);
  });

  it('rejects tampered content of the same size and keeps the previously installed version', async () => {
    const v1 = makePack('test-fa', 1);
    const v1Gz = gzipped(v1);
    const v1Entry = toEntry(v1, v1Gz.length);
    mockFetch({ [v1Entry.file]: okGz(v1Gz) });
    await downloadTafsirPack(v1Entry);

    const v2 = makePack('test-fa', 2);
    v2.passages[0].text = v2.passages[0].text.replace('آزمایشی', 'آزمایشی'.replace('آ', 'ا'));
    v2.integrity.contentSha256 = computePackContentSha256(v2);
    const v2Gz = gzipped(v2);
    const v2Entry = toEntry(v2, v2Gz.length);
    mockFetch({ [v2Entry.file]: okGz(v2Gz) });

    // متن بسته با چک‌سام فهرست هم‌خوانی ندارد → نصب انجام نمی‌شود
    v2Entry.contentSha256 = v1Entry.contentSha256;
    await expect(downloadTafsirPack(v2Entry)).rejects.toThrow('فهرست');
    expect((await getInstalledTafsirPacks()).map((p) => p.version)).toEqual([1]);
    expect((await getTafsirPassage('test-fa', 1, 1))?.text).toBe(v1.passages[0].text);

    // حتی با چک‌سام درستِ فهرست، تغییر متن درون بسته (بدون اصلاح چک‌سام خود بسته) تشخیص داده می‌شود
    const v3 = makePack('test-fa', 3);
    v3.passages[0].text = `${v3.passages[0].text}!`;
    const v3Gz = gzipped(v3);
    const v3Entry = toEntry(v3, v3Gz.length);
    v3Entry.contentSha256 = v3.integrity.contentSha256;
    v3Entry.textChars = v3.integrity.textChars;
    mockFetch({ [v3Entry.file]: okGz(v3Gz) });
    await expect(downloadTafsirPack(v3Entry)).rejects.toThrow('یکپارچگی');
    expect((await getInstalledTafsirPacks()).map((p) => p.version)).toEqual([1]);
  });

  it('reports HTTP errors', async () => {
    const pack = makePack();
    const gz = gzipped(pack);
    const entry = toEntry(pack, gz.length);
    mockFetch({});
    await expect(downloadTafsirPack(entry)).rejects.toThrow('کد 404');
  });
});
