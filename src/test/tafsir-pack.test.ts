import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createHash } from 'crypto';
import {
  Sha256,
  canonicalPackContent,
  computePackContentSha256,
  findPassage,
  parseTafsirCatalog,
  validatePackFile,
} from '../services/tafsir/tafsirIntegrity';
import { parseTafsirBlocks } from '../services/tafsir/tafsirMarkdown';
import type { TafsirCatalogEntry, TafsirPackFile } from '../services/tafsir/tafsirTypes';

const TAFSIR_DIR = path.resolve(process.cwd(), 'public/tafsir');

function loadCatalog(): TafsirCatalogEntry[] {
  return parseTafsirCatalog(JSON.parse(fs.readFileSync(path.join(TAFSIR_DIR, 'catalog.json'), 'utf8')));
}

function loadPack(entry: TafsirCatalogEntry): TafsirPackFile {
  const filePath = path.join(TAFSIR_DIR, path.basename(entry.file));
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8'));
  const result = validatePackFile(raw, entry);
  if (!result.ok) throw new Error(result.error);
  return result.pack;
}

describe('Sha256 (incremental)', () => {
  it('matches known vectors', () => {
    expect(new Sha256().digestHex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(new Sha256().updateText('abc').digestHex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(new Sha256().updateText('a'.repeat(1_000_000)).digestHex()).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });

  it('matches node crypto for random inputs split across many updates', () => {
    for (let i = 0; i < 20; i++) {
      const parts: Uint8Array[] = [];
      for (let j = 0; j < 1 + (i % 5); j++) {
        parts.push(new Uint8Array(Array.from({ length: 1 + ((i * 37 + j * 11) % 200) }, (_, k) => (i * 7 + j * 13 + k * 29) & 0xff)));
      }
      const hash = new Sha256();
      for (const part of parts) hash.update(part);
      const all = Buffer.concat(parts.map((p) => Buffer.from(p)));
      expect(hash.digestHex()).toBe(createHash('sha256').update(all).digest('hex'));
    }
  });
});

describe('tafsir catalog', () => {
  const catalog = loadCatalog();

  it('lists the three Persian tafsirs with attribution and licence', () => {
    expect(catalog.map((e) => e.id)).toEqual(['mizan-fa', 'noor-fa', 'nemouneh-fa']);
    for (const entry of catalog) {
      expect(entry.language).toBe('fa');
      expect(entry.ayahCount).toBe(6236);
      expect(entry.license.code).toBe('CC BY-ND 4.0');
      expect(entry.license.url).toBe('https://creativecommons.org/licenses/by-nd/4.0/');
      expect(entry.license.copyright).toBe('© 2025 Furqan Apps');
      expect(entry.source.repository).toBe('app-furqan/quran-app-data');
      expect(entry.source.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(entry.source.url).toContain(entry.source.commit);
      expect(entry.changes).toContain('بدون هیچ‌گونه تغییر');
      expect(entry.provenanceNote.length).toBeGreaterThan(10);
      expect(entry.file).toBe(`/tafsir/${entry.id}-v${entry.version}.json.gz`);
    }
  });

  it('points to existing pack files whose size matches the catalog', () => {
    for (const entry of catalog) {
      const stat = fs.statSync(path.join(TAFSIR_DIR, path.basename(entry.file)));
      expect(stat.size).toBe(entry.downloadBytes);
    }
  });

  it('rejects malformed catalogs', () => {
    expect(() => parseTafsirCatalog({ format: 'other', formatVersion: 1, packs: [] })).toThrow();
    expect(() => parseTafsirCatalog({ format: 'mobin-tafsir-catalog', formatVersion: 1, packs: [] })).toThrow();
    expect(() => parseTafsirCatalog({ format: 'mobin-tafsir-catalog', formatVersion: 1, packs: [{ id: 'x' }] })).toThrow();
  });
});

describe('tafsir packs (real files)', () => {
  const catalog = loadCatalog();
  const packs = new Map(catalog.map((entry) => [entry.id, loadPack(entry)] as const));

  it.each(catalog.map((e) => [e.id] as const))('%s passes full validation and the content checksum', (id) => {
    const entry = catalog.find((e) => e.id === id)!;
    const pack = packs.get(id)!;
    expect(pack.id).toBe(id);
    expect(pack.integrity.passageCount).toBe(entry.passageCount);
    // چک‌سام با پیاده‌سازی crypto Node (همان چیزی که اسکریپت ساخت استفاده می‌کند)
    const nodeDigest = createHash('sha256').update(Buffer.from(canonicalPackContent(pack), 'utf8')).digest('hex');
    expect(nodeDigest).toBe(entry.contentSha256);
    expect(computePackContentSha256(pack)).toBe(entry.contentSha256);
  });

  it.each(catalog.map((e) => [e.id] as const))('%s covers every ayah exactly once with sorted, non-overlapping ranges', (id) => {
    const pack = packs.get(id)!;
    const records = pack.passages.map((p) => ({ surahId: p.surah, fromVerse: p.fromVerse, toVerse: p.toVerse }));
    let total = 0;
    for (let s = 1; s <= 114; s++) {
      let expectedNext = 1;
      for (const r of records.filter((x) => x.surahId === s)) {
        expect(r.fromVerse).toBe(expectedNext);
        expect(r.toVerse).toBeGreaterThanOrEqual(r.fromVerse);
        expectedNext = r.toVerse + 1;
        total += r.toVerse - r.fromVerse + 1;
      }
      // هر آیهٔ سوره باید در یک بخش پیدا شود
      for (let a = 1; a < expectedNext; a++) {
        const found = findPassage(records, s, a);
        expect(found, `${id} ${s}:${a}`).not.toBeNull();
        expect(found!.fromVerse).toBeLessThanOrEqual(a);
        expect(found!.toVerse).toBeGreaterThanOrEqual(a);
      }
    }
    expect(total).toBe(6236);
  });

  it('keeps the source text verbatim (SHA-256 of passages read directly from the upstream databases)', () => {
    // این چک‌سام‌ها مستقیماً از جدول content پایگاه دادهٔ منبع (بدون عبور از اسکریپت ساخت) محاسبه شده‌اند.
    const expected: Array<[string, number, number, string]> = [
      ['mizan-fa', 1, 1, '691da4ffff0e702e149aa6b665709f1ef45f565b2ea43e41062438e490ed7cb2'],
      ['mizan-fa', 2, 255, '2f3145e091203cb6286ee73a5d84cd20debcc57b7a4a07124e3b85ef3ca5b389'],
      ['noor-fa', 1, 2, '64fed4199b31c2d5ab9490b6bddcd3d0a7f6465ce97600460d1b16b695400add'],
      ['noor-fa', 112, 1, '32b8cc3867c7a49c77f3ee55f3aed5019a79c6ad295e0fc224db19da1c359139'],
      ['nemouneh-fa', 112, 1, '10ef8f79a91dfa61112747c35207fbf41ee7a595128348e252ff1e8360cd9f40'],
      ['nemouneh-fa', 2, 255, '142ba51fe77321d3be740b6b8b5ede9a0e6b6723bb9fd208b766fb2611f22dad'],
    ];
    for (const [id, surah, ayah, digest] of expected) {
      const passage = packs.get(id)!.passages.find((p) => p.surah === surah && p.fromVerse <= ayah && p.toVerse >= ayah)!;
      expect(createHash('sha256').update(Buffer.from(passage.text, 'utf8')).digest('hex'), `${id} ${surah}:${ayah}`).toBe(digest);
    }

    const sha = (text: string) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
    expect(sha(packs.get('mizan-fa')!.intro!)).toBe('56cccac6fea6c98cd93b500384636c8428bf3ba799a59214766accf2e7509fc8');
    expect(sha(packs.get('nemouneh-fa')!.intro!)).toBe('a351e1b04bd56187ec1f49293ed7afbeeed364c554405dcbb702b3c3a6db870e');
    expect(packs.get('noor-fa')!.intro).toBeNull();
  });

  it('renders through the safe parser without leaking raw anchor tags', () => {
    const mizan = packs.get('mizan-fa')!;
    let anchors = 0;
    for (const passage of mizan.passages) {
      for (const block of parseTafsirBlocks(passage.text)) {
        if (block.type === 'anchor') anchors += 1;
        else if ('text' in block) expect(block.text).not.toContain('<span id="surah-');
      }
    }
    expect(anchors).toBe(6236);

    const nemouneh = packs.get('nemouneh-fa')!;
    const types = new Set(parseTafsirBlocks(nemouneh.passages[0].text).map((b) => b.type));
    expect(types.has('footnotes')).toBe(true);
    expect(types.has('arabic')).toBe(true);

    const noor = packs.get('noor-fa')!;
    const noorTypes = new Set(parseTafsirBlocks(noor.passages[1].text).map((b) => b.type));
    expect(noorTypes.has('quote')).toBe(true);
    expect(noorTypes.has('heading')).toBe(true);
  });
});

describe('validatePackFile', () => {
  const catalog = loadCatalog();
  const entry = catalog.find((e) => e.id === 'noor-fa')!;
  const pack = loadPack(entry);
  const clone = () => JSON.parse(JSON.stringify(pack)) as TafsirPackFile;

  it('accepts the unmodified pack', () => {
    expect(validatePackFile(clone(), entry).ok).toBe(true);
  });

  it('detects a single changed character in the text', () => {
    // تغییر هم‌طول (بدون تغییر تعداد کاراکترها) → خطای چک‌سام
    const tampered = clone();
    const original = tampered.passages[0].text;
    const index = original.indexOf('ب');
    expect(index).toBeGreaterThanOrEqual(0);
    tampered.passages[0].text = `${original.slice(0, index)}ت${original.slice(index + 1)}`;
    const result = validatePackFile(tampered, entry);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('چک‌سام');

    // تغییر با افزایش طول → خطای اطلاعات یکپارچگی
    const longer = clone();
    longer.passages[0].text = `${original}‌`;
    const longerResult = validatePackFile(longer, entry);
    expect(longerResult.ok).toBe(false);
    if (!longerResult.ok) expect(longerResult.error).toContain('یکپارچگی');
  });

  it('detects a pack that does not match the catalog entry', () => {
    const tampered = clone();
    tampered.id = 'other';
    expect(validatePackFile(tampered, entry).ok).toBe(false);

    const wrongVersion = clone();
    wrongVersion.version = 2;
    expect(validatePackFile(wrongVersion, entry).ok).toBe(false);
  });

  it('detects missing ayah coverage', () => {
    const tampered = clone();
    tampered.passages.pop();
    const result = validatePackFile(tampered);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('پوشش');
  });

  it('detects inconsistent integrity metadata and malformed shapes', () => {
    const tampered = clone();
    tampered.integrity.textChars += 1;
    expect(validatePackFile(tampered).ok).toBe(false);

    const badShape = clone() as unknown as { passages: unknown[] };
    badShape.passages[0] = { surah: 1, fromVerse: 1, toVerse: 1, text: '' };
    expect(validatePackFile(badShape).ok).toBe(false);
    expect(validatePackFile(null).ok).toBe(false);
    expect(validatePackFile({ format: 'mobin-tafsir-pack', formatVersion: 2 }).ok).toBe(false);
  });
});

describe('findPassage', () => {
  const passages = [
    { surahId: 2, fromVerse: 1, toVerse: 5 },
    { surahId: 2, fromVerse: 6, toVerse: 10 },
    { surahId: 3, fromVerse: 1, toVerse: 3 },
  ];

  it('finds the range containing the ayah', () => {
    expect(findPassage(passages, 2, 1)).toBe(passages[0]);
    expect(findPassage(passages, 2, 5)).toBe(passages[0]);
    expect(findPassage(passages, 2, 6)).toBe(passages[1]);
    expect(findPassage(passages, 3, 3)).toBe(passages[2]);
  });

  it('returns null outside any range', () => {
    expect(findPassage(passages, 2, 11)).toBeNull();
    expect(findPassage(passages, 4, 1)).toBeNull();
    expect(findPassage([], 1, 1)).toBeNull();
  });
});
