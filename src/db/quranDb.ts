import Dexie, { Table } from 'dexie';
import { Surah, Verse, UserBookmark, ReadingState, ContentMetadata, KhatmPlan, AudioDownloadRecord, AudioErrorLogEntry, AppSettingsRecord } from '../types';
import { ALL_SURAHS } from '../data/surahs';
import type { AyahProgress } from '../services/progress/progressCore';
import type { InstalledTafsirPack, TafsirPassageRecord } from '../services/tafsir/tafsirTypes';

export class QuranDatabase extends Dexie {
  surahs!: Table<Surah, number>;
  verses!: Table<Verse, number>;
  bookmarks!: Table<UserBookmark, number>;
  readingState!: Table<ReadingState, string>;
  contentMetadata!: Table<ContentMetadata, string>;
  khatmPlans!: Table<KhatmPlan, string>;
  audioDownloads!: Table<AudioDownloadRecord, string>;
  audioErrorLog!: Table<AudioErrorLogEntry, number>;
  appSettings!: Table<AppSettingsRecord, string>;
  ayahProgress!: Table<AyahProgress, string>;
  tafsirPassages!: Table<TafsirPassageRecord, [string, number, number]>;
  tafsirPacks!: Table<InstalledTafsirPack, string>;

  constructor() {
    super('QuranMobinDB');

    this.version(1).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber',
      bookmarks: '++id, surahId, verseNumber, createdAt',
      readingState: 'id',
    });

    this.version(2).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber',
      bookmarks: '++id, surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt',
    });

    // Version 3: افزودن ایندکس یکتا بر روی بوکمارک‌ها و ایندکس‌های تکمیلی آیات
    this.version(3).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
    });

    // Version 4: افزودن جدول برنامه‌های ختم (P3-T9) — انتقال از localStorage به IndexedDB
    this.version(4).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
    });

    // Version 5: افزودن ابردادهٔ کش صوتی per-surah (P5-T2) — باینری در Cache Storage می‌ماند (ADR-8)
    this.version(5).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
      audioDownloads: 'key, reciterId, surahId, downloadedAt',
    });

    // Version 6: افزودن لاگ خطاهای صوتی برای مشاهده‌پذیری (P5-T5)
    this.version(6).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
      audioDownloads: 'key, reciterId, surahId, downloadedAt',
      audioErrorLog: '++id, createdAt, reciterId, surahId',
    });

    // Version 7: افزودن جدول تنظیمات یکپارچه (اذان، ختم، ورد و اعلان‌ها) با مهاجرت امن از localStorage
    this.version(7).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
      audioDownloads: 'key, reciterId, surahId, downloadedAt',
      audioErrorLog: '++id, createdAt, reciterId, surahId',
      appSettings: 'key, updatedAt',
    });

    // Version 8: پیشرفت یکپارچهٔ هر آیه (حفظ + جعبهٔ مرور) — جایگزین دو ساختار جدای localStorage (مرحلهٔ ۰)
    this.version(8).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
      audioDownloads: 'key, reciterId, surahId, downloadedAt',
      audioErrorLog: '++id, createdAt, reciterId, surahId',
      appSettings: 'key, updatedAt',
      ayahProgress: 'key, surahId, nextReviewDate',
    });

    // Version 9: بسته‌های آفلاین تفسیر — متنِ بدون تغییر (CC BY-ND 4.0) با کلید ترکیبی برای بازیابی سریع هر آیه
    this.version(9).stores({
      surahs: 'id, nameArabic, namePersian, revelationType, juzNumber, startPage',
      verses: 'id, surahId, [surahId+verseNumber], juzNumber, pageNumber, hizbQuarter',
      bookmarks: '++id, [surahId+verseNumber], surahId, verseNumber, createdAt',
      readingState: 'id',
      contentMetadata: 'id, lastSyncedAt, schemaVersion',
      khatmPlans: 'id, type, isActive',
      audioDownloads: 'key, reciterId, surahId, downloadedAt',
      audioErrorLog: '++id, createdAt, reciterId, surahId',
      appSettings: 'key, updatedAt',
      ayahProgress: 'key, surahId, nextReviewDate',
      tafsirPassages: '[tafsirId+surahId+fromVerse], tafsirId',
      tafsirPacks: 'id',
    });
  }

  async populateInitialData() {
    const surahsCount = await this.surahs.count();
    if (surahsCount === 0) {
      await this.surahs.bulkAdd(ALL_SURAHS);
    }
  }
}

export const db = new QuranDatabase();

// Seed surahs immediately in background on app load
db.on('ready', () => {
  return db.populateInitialData();
});
