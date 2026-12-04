/**
 * انواع دادهٔ «بسته‌های آفلاین تفسیر».
 *
 * متنِ تفسیر تحت مجوز CC BY-ND 4.0 بازنشر می‌شود؛ بنابراین متن داخل بسته و داخل
 * پایگاه دادهٔ محلی عیناً (بدون هیچ تغییری) نگهداری می‌شود و فقط «نمایش» آن در UI
 * قالب‌بندی می‌شود.
 */

export interface TafsirLicenseInfo {
  /** کد کوتاه مجوز، مثلاً «CC BY-ND 4.0» */
  code: string;
  /** نام کامل مجوز */
  name: string;
  /** پیوند متن مجوز */
  url: string;
  /** خط کپی‌رایت اعلام‌شده در فایل LICENSE منبع */
  copyright: string;
}

export interface TafsirSourceInfo {
  repository: string;
  commit: string;
  archive: string;
  archiveSha256: string;
  url: string;
}

export interface TafsirPackIntegrity {
  algorithm: 'sha256';
  /** چک‌سام محتوای متنی بسته (نگاه کنید به canonicalPackContent) */
  contentSha256: string;
  ayahCount: number;
  surahCount: number;
  passageCount: number;
  /** تعداد کل کاراکترهای متن (مقدمه + بخش‌ها) */
  textChars: number;
}

/** یک بخش پیوسته از تفسیر که آیات fromVerse تا toVerse یک سوره را پوشش می‌دهد. */
export interface TafsirPackPassage {
  surah: number;
  fromVerse: number;
  toVerse: number;
  /** متن عیناً همان چیزی است که در منبع آمده است. */
  text: string;
}

export interface TafsirPackFile {
  format: 'mobin-tafsir-pack';
  formatVersion: 1;
  id: string;
  version: number;
  title: string;
  author: string;
  translator?: string;
  language: string;
  license: TafsirLicenseInfo;
  source: TafsirSourceInfo;
  changes: string;
  integrity: TafsirPackIntegrity;
  intro: string | null;
  passages: TafsirPackPassage[];
}

export interface TafsirCatalogEntry {
  id: string;
  version: number;
  title: string;
  shortTitle: string;
  author: string;
  translator?: string;
  language: string;
  languageLabel: string;
  description: string;
  /** نشانی فایل فشردهٔ بسته (نسبت به ریشهٔ سایت) */
  file: string;
  /** اندازهٔ فایل دانلودی (بایت) */
  downloadBytes: number;
  /** اندازهٔ متن پس از بازگشایی (بایت UTF-8) */
  textBytes: number;
  textChars: number;
  passageCount: number;
  ayahCount: number;
  contentSha256: string;
  license: TafsirLicenseInfo;
  source: TafsirSourceInfo;
  changes: string;
  provenanceNote: string;
}

export interface TafsirCatalogFile {
  format: 'mobin-tafsir-catalog';
  formatVersion: 1;
  generatedAt: string;
  packs: TafsirCatalogEntry[];
}

/** رکورد بستهٔ نصب‌شده در IndexedDB. */
export interface InstalledTafsirPack {
  id: string;
  version: number;
  installedAt: number;
  downloadBytes: number;
  textChars: number;
  passageCount: number;
  ayahCount: number;
  contentSha256: string;
  /** متن مقدمه (در صورت وجود در منبع) */
  intro: string | null;
}

/** رکورد یک بخش تفسیر در IndexedDB؛ کلید اصلی ترکیبی [tafsirId+surahId+fromVerse] است. */
export interface TafsirPassageRecord {
  tafsirId: string;
  surahId: number;
  fromVerse: number;
  toVerse: number;
  text: string;
}

export type TafsirDownloadPhase = 'download' | 'decode' | 'verify' | 'install' | 'done';

export interface TafsirDownloadProgress {
  phase: TafsirDownloadPhase;
  loaded: number;
  total: number;
}
