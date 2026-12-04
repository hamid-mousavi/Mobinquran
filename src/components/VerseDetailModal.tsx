import React, { useState, useEffect } from 'react';
import { X, BookOpen, Layers, Bookmark, Sparkles, Copy, Check, Save, Download, ExternalLink, Loader2 } from 'lucide-react';
import { Verse, Surah, ArabicFont } from '../types';
import { getArabicFontFamily } from '../utils/fontHelper';
import { toPersianDigits } from '../utils/textNormalization';
import { useModalA11y } from '../hooks/useModalA11y';
import { QuranService } from '../services/quranService';
import { TafsirContent } from './TafsirContent';
import { appStorage, STORAGE_KEYS } from '../services/storage/appStorage';
import { getInstalledTafsirPacks, getTafsirPassage, loadTafsirCatalog } from '../services/tafsir/tafsirPackService';
import type { TafsirCatalogEntry, TafsirPassageRecord } from '../services/tafsir/tafsirTypes';

interface VerseDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  verse: Verse | null;
  currentSurah: Surah;
  darkMode: boolean;
  arabicFont?: ArabicFont;
  onOpenAIForVerse: (verse: Verse) => void;
  onSaveNote: (surahId: number, verseNumber: number, note: string) => void;
  /** بازکردن صفحهٔ دانلود آفلاین روی بخش «تفسیرهای آفلاین». */
  onOpenTafsirDownloads?: () => void;
}

export const VerseDetailModal: React.FC<VerseDetailModalProps> = ({
  isOpen,
  onClose,
  verse,
  currentSurah,
  darkMode,
  arabicFont,
  onOpenAIForVerse,
  onSaveNote,
  onOpenTafsirDownloads,
}) => {
  const modalRef = useModalA11y<HTMLDivElement>({ isOpen, onClose });
  const [activeTab, setActiveTab] = useState<'tafsir' | 'translations' | 'grammar' | 'note'>('tafsir');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [personalNote, setPersonalNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [isLoadingNote, setIsLoadingNote] = useState(false);

  // بارگذاری یادداشت ذخیره‌شدهٔ قبلی آیه از دیتابیس محلی
  useEffect(() => {
    let isCancelled = false;
    if (isOpen && verse) {
      setIsLoadingNote(true);
      QuranService.getBookmarkNote(currentSurah.id, verse.verseNumber)
        .then((savedNote) => {
          if (!isCancelled) {
            setPersonalNote(savedNote || '');
          }
        })
        .catch(() => {
          if (!isCancelled) setPersonalNote('');
        })
        .finally(() => {
          if (!isCancelled) setIsLoadingNote(false);
        });
    } else {
      setPersonalNote('');
    }
    return () => {
      isCancelled = true;
    };
  }, [isOpen, verse?.verseNumber, currentSurah.id]);


  // ——— بسته‌های آفلاین تفسیر (متنِ بدون تغییر، CC BY-ND 4.0) ———
  const [tafsirCatalog, setTafsirCatalog] = useState<TafsirCatalogEntry[]>([]);
  const [installedTafsirIds, setInstalledTafsirIds] = useState<Set<string>>(() => new Set());
  const [isTafsirListLoading, setIsTafsirListLoading] = useState(false);
  const [selectedTafsirId, setSelectedTafsirId] = useState<string | null>(() =>
    appStorage.getItem<string>(STORAGE_KEYS.SELECTED_TAFSIR),
  );
  const [tafsirPassage, setTafsirPassage] = useState<TafsirPassageRecord | null>(null);
  const [isTafsirLoading, setIsTafsirLoading] = useState(false);

  // فهرست بسته‌ها و بسته‌های نصب‌شده
  useEffect(() => {
    if (!isOpen) return;
    let isCancelled = false;
    setIsTafsirListLoading(true);
    Promise.allSettled([loadTafsirCatalog(), getInstalledTafsirPacks()])
      .then(([catalogResult, installedResult]) => {
        if (isCancelled) return;
        const catalog = catalogResult.status === 'fulfilled' ? catalogResult.value : [];
        const installed = installedResult.status === 'fulfilled' ? installedResult.value : [];
        const ids = new Set(installed.map((pack) => pack.id));
        setTafsirCatalog(catalog);
        setInstalledTafsirIds(ids);
        setSelectedTafsirId((prev) => (prev && ids.has(prev) ? prev : installed[0]?.id ?? null));
      })
      .finally(() => {
        if (!isCancelled) setIsTafsirListLoading(false);
      });
    return () => {
      isCancelled = true;
    };
  }, [isOpen]);

  // متن تفسیرِ آیهٔ جاری از بستهٔ انتخاب‌شده
  useEffect(() => {
    if (!isOpen || !verse || !selectedTafsirId || !installedTafsirIds.has(selectedTafsirId)) {
      setTafsirPassage(null);
      return;
    }
    let isCancelled = false;
    setIsTafsirLoading(true);
    getTafsirPassage(selectedTafsirId, currentSurah.id, verse.verseNumber)
      .then((passage) => {
        if (!isCancelled) setTafsirPassage(passage);
      })
      .catch(() => {
        if (!isCancelled) setTafsirPassage(null);
      })
      .finally(() => {
        if (!isCancelled) setIsTafsirLoading(false);
      });
    return () => {
      isCancelled = true;
    };
  }, [isOpen, verse?.verseNumber, currentSurah.id, selectedTafsirId, installedTafsirIds]);

  const handleSelectTafsir = (id: string) => {
    setSelectedTafsirId(id);
    appStorage.setItem(STORAGE_KEYS.SELECTED_TAFSIR, id);
  };

  const installedTafsirs = tafsirCatalog.filter((entry) => installedTafsirIds.has(entry.id));
  const selectedTafsir = installedTafsirs.find((entry) => entry.id === selectedTafsirId) ?? null;
  const passageRangeLabel = tafsirPassage
    ? tafsirPassage.fromVerse === tafsirPassage.toVerse
      ? `آیهٔ ${toPersianDigits(tafsirPassage.fromVerse)}`
      : `آیات ${toPersianDigits(tafsirPassage.fromVerse)} تا ${toPersianDigits(tafsirPassage.toVerse)}`
    : '';
  const formatDownloadSize = (bytes: number) => `${toPersianDigits((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;

  if (!isOpen || !verse) return null;

  const handleCopyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSaveNoteSubmit = () => {
    onSaveNote(currentSurah.id, verse.verseNumber, personalNote);
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2500);
  };

  return (
    <div
      id="modal-verse-detail-backdrop"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in"
      onClick={onClose}
    >
      <div
        ref={modalRef}
        id="modal-verse-detail-content"
        className={`w-full sm:max-w-2xl h-[85vh] sm:h-[80vh] flex flex-col rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden transition-all ${
          darkMode ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-800'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* سربرگ مشخصات آیه */}
        <div className={`p-4 border-b flex items-center justify-between ${
          darkMode ? 'border-slate-800 bg-slate-900/90' : 'border-slate-100 bg-teal-900 text-white'
        }`}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center font-bold text-xs border border-amber-400/30">
              {toPersianDigits(verse.verseNumber)}
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base flex items-center gap-1.5">
                <span>سوره {currentSurah.nameArabic}</span>
                <span className="opacity-70 text-xs">({currentSurah.namePersian})</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 font-normal">
                  آیه {toPersianDigits(verse.verseNumber)}
                </span>
              </h3>
              <span className="text-[11px] opacity-75">
                جزء {toPersianDigits(verse.juzNumber)} • صفحه {toPersianDigits(verse.pageNumber)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* دکمه انتقال مستقیم به هوش مصنوعی */}
            <button
              onClick={() => {
                onClose();
                onOpenAIForVerse(verse);
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow transition-all active:scale-95"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>تدبّر هوشمند</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* قاب نمایش متن عربی آیه */}
        <div className={`p-4 border-b text-center ${
          darkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-amber-50/40 border-amber-100'
        }`}>
          <p
            className={`font-medium leading-loose text-xl sm:text-2xl ${
              darkMode ? 'text-amber-200' : 'text-teal-950'
            }`}
            style={{ fontFamily: getArabicFontFamily(arabicFont) }}
          >
            {verse.textArabic}
          </p>
        </div>

        {/* تب‌های ناوبری جزئیات */}
        <div className={`flex border-b overflow-x-auto text-xs sm:text-sm font-semibold px-4 pt-2 gap-2 sm:gap-4 no-scrollbar ${
          darkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50'
        }`}>
          <button
            onClick={() => setActiveTab('tafsir')}
            className={`pb-2.5 border-b-2 flex items-center gap-1.5 transition-all shrink-0 ${
              activeTab === 'tafsir'
                ? 'border-teal-600 text-teal-600 dark:border-teal-400 dark:text-teal-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>تفسیر</span>
          </button>

          <button
            onClick={() => setActiveTab('translations')}
            className={`pb-2.5 border-b-2 flex items-center gap-1.5 transition-all shrink-0 ${
              activeTab === 'translations'
                ? 'border-teal-600 text-teal-600 dark:border-teal-400 dark:text-teal-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>مقایسه ۳ ترجمه</span>
          </button>

          <button
            onClick={() => setActiveTab('grammar')}
            className={`pb-2.5 border-b-2 flex items-center gap-1.5 transition-all shrink-0 ${
              activeTab === 'grammar'
                ? 'border-teal-600 text-teal-600 dark:border-teal-400 dark:text-teal-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <span>تحلیل لغوی و ریشه‌ها</span>
          </button>

          <button
            onClick={() => setActiveTab('note')}
            className={`pb-2.5 border-b-2 flex items-center gap-1.5 transition-all shrink-0 ${
              activeTab === 'note'
                ? 'border-teal-600 text-teal-600 dark:border-teal-400 dark:text-teal-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            <span>یادداشت شخصی</span>
          </button>
        </div>

        {/* محتوای تب فعال */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* تب تفسیر: متنِ بسته‌های آفلاینِ نصب‌شده */}
          {activeTab === 'tafsir' && (
            <div className="space-y-4">
              {isTafsirListLoading ? (
                <div className="p-6 rounded-2xl border border-stone-200 dark:border-slate-700 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>در حال بارگذاری فهرست تفاسیر…</span>
                </div>
              ) : installedTafsirs.length > 0 && selectedTafsir ? (
                <>
                  {installedTafsirs.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {installedTafsirs.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleSelectTafsir(entry.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            entry.id === selectedTafsir.id
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {entry.shortTitle}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className={`p-4 rounded-2xl border space-y-3 ${
                    darkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-stone-200 shadow-sm'
                  }`}>
                    <div className="flex items-start justify-between gap-2 border-b pb-2 border-slate-200 dark:border-slate-700">
                      <div className="space-y-0.5">
                        <h4 className="font-bold text-sm text-teal-700 dark:text-teal-300">{selectedTafsir.title}</h4>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedTafsir.author}
                          {selectedTafsir.translator ? ` • ترجمهٔ ${selectedTafsir.translator}` : ''}
                          {tafsirPassage ? ` • ${passageRangeLabel}` : ''}
                        </div>
                      </div>
                      {tafsirPassage && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(`tafsir-${selectedTafsir.id}`, tafsirPassage.text)}
                          className="text-slate-400 hover:text-teal-600 p-1 rounded shrink-0 cursor-pointer"
                          title="کپی متن تفسیر (عیناً مطابق منبع)"
                        >
                          {copiedKey === `tafsir-${selectedTafsir.id}` ? (
                            <Check className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>

                    {isTafsirLoading ? (
                      <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>در حال خواندن متن تفسیر…</span>
                      </div>
                    ) : tafsirPassage ? (
                      <TafsirContent
                        text={tafsirPassage.text}
                        darkMode={darkMode}
                        arabicFont={arabicFont}
                        focusAyah={verse.verseNumber}
                      />
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 py-2">
                        برای این آیه متنی در این بسته ثبت نشده است.
                      </p>
                    )}

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1 text-[10.5px] leading-5 text-slate-500 dark:text-slate-400">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>منبع: {selectedTafsir.source.repository}</span>
                        <a
                          href={selectedTafsir.source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 dark:text-teal-300 underline inline-flex items-center gap-1"
                        >
                          <span>مخزن منبع</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={selectedTafsir.license.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 dark:text-teal-300 underline inline-flex items-center gap-1"
                        >
                          <span>مجوز {selectedTafsir.license.code}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <span>{selectedTafsir.license.copyright}</span>
                      </div>
                      <div>{selectedTafsir.changes}</div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onOpenTafsirDownloads}
                    className="w-full py-2.5 px-4 rounded-xl border border-teal-600/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>مدیریت بسته‌های تفسیر (دانلود یا حذف)</span>
                  </button>
                </>
              ) : (
                <div className={`p-6 rounded-2xl border text-center space-y-3 ${
                  darkMode ? 'bg-slate-800/40 border-slate-700/60 text-slate-300' : 'bg-amber-50/60 border-amber-200/80 text-stone-700'
                }`}>
                  <div className="w-10 h-10 mx-auto rounded-full bg-amber-100 dark:bg-amber-950/50 flex items-center justify-center text-amber-600">
                    <BookOpen className="w-5 h-5" />
                  </div>
                  <h4 className="font-bold text-sm text-slate-800 dark:text-slate-200">
                    بستهٔ تفسیر آفلاینی نصب نشده است
                  </h4>
                  <p className="text-xs leading-relaxed max-w-md mx-auto text-slate-600 dark:text-slate-400">
                    برای مطالعهٔ تفسیر این آیه، یکی از بسته‌های زیر را دانلود کنید. متن تفاسیر بدون هیچ تغییری از منبع بازنشر می‌شود و پس از دانلود، مطالعهٔ آن آفلاین است.
                  </p>
                  {tafsirCatalog.length > 0 && (
                    <ul className="text-xs space-y-1 text-slate-600 dark:text-slate-300">
                      {tafsirCatalog.map((entry) => (
                        <li key={entry.id}>
                          <span className="font-bold">{entry.title}</span> — {entry.author} ({formatDownloadSize(entry.downloadBytes)})
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    onClick={onOpenTafsirDownloads}
                    className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>مشاهدهٔ فهرست تفاسیر و دانلود بستهٔ آفلاین</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ۲. تب مقایسه ۳ ترجمه فارسی */}
          {activeTab === 'translations' && (
            <div className="space-y-3">
              {/* ترجمه مکارم */}
              <div className={`p-4 rounded-xl border ${
                darkMode ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}>
                <div className="text-xs font-bold text-teal-700 dark:text-teal-400 mb-1.5">
                  ۱. ترجمه آیت‌الله ناصر مکارم شیرازی (روان و شیوا):
                </div>
                <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {verse.translationMakarem}
                </p>
              </div>

              {/* ترجمه فولادوند */}
              <div className={`p-4 rounded-xl border ${
                darkMode ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}>
                <div className="text-xs font-bold text-teal-700 dark:text-teal-400 mb-1.5">
                  ۲. ترجمه استاد محمدمهدی فولادوند (ساختاری و دقیق):
                </div>
                <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {verse.translationFooladvand}
                </p>
              </div>

              {/* ترجمه انصاریان */}
              <div className={`p-4 rounded-xl border ${
                darkMode ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}>
                <div className="text-xs font-bold text-teal-700 dark:text-teal-400 mb-1.5">
                  ۳. ترجمه استاد حسین انصاریان (عاطفی و ادبی):
                </div>
                <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {verse.translationAnsarian}
                </p>
              </div>
            </div>
          )}

          {/* ۳. تب صرف، نحو و واژه‌شناسی */}
          {activeTab === 'grammar' && (
            <div className="space-y-4">
              <div className={`p-4 rounded-2xl border ${
                darkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-stone-200'
              }`}>
                <h4 className="font-bold text-sm mb-3 text-teal-700 dark:text-teal-300">
                  ریشه‌های سه‌گانه واژگان اصلی آیه:
                </h4>
                <div className="flex flex-wrap gap-2">
                  {verse.rootWords && verse.rootWords.length > 0 ? (
                    verse.rootWords.map((root, idx) => (
                      <span
                        key={idx}
                        className="px-3 py-1.5 rounded-xl bg-teal-500/10 border border-teal-500/20 text-teal-700 dark:text-teal-300 font-bold text-sm"
                      >
                        ماده: {root}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">دادهٔ ریشه‌شناسی این آیه هنوز افزوده نشده است.</span>
                  )}
                </div>
              </div>

              <div className={`p-4 rounded-2xl border space-y-2 ${
                darkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-stone-200'
              }`}>
                <h4 className="font-bold text-sm text-teal-700 dark:text-teal-300">
                  راهنمای ادبی و صرفی:
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  تحلیل صرفی و نحویِ مستند برای این آیه هنوز افزوده نشده است. پاسخ هوش مصنوعی جایگزین منبع تخصصی یا پژوهش معتبر نیست.
                </p>
              </div>
            </div>
          )}

          {/* ۴. تب یادداشت شخصی */}
          {activeTab === 'note' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-500">
                  یادداشت، برداشت معنوی یا احساس شما نسبت به این آیه (به‌صورت کاملاً آفلاین روی دستگاه شما ذخیره می‌شود):
                </label>
                {isLoadingNote && (
                  <span className="text-[11px] text-teal-600 animate-pulse">در حال فراخوانی…</span>
                )}
              </div>
              <textarea
                rows={5}
                value={personalNote}
                onChange={(e) => setPersonalNote(e.target.value)}
                placeholder={isLoadingNote ? 'در حال بارگذاری یادداشت قبلی...' : 'تأملات و نکات خود را اینجا بنویسید...'}
                disabled={isLoadingNote}
                className={`w-full p-3 rounded-xl border text-sm outline-none transition-all ${
                  darkMode
                    ? 'bg-slate-800 border-slate-700 focus:border-teal-500 text-white placeholder-slate-500'
                    : 'bg-slate-50 border-slate-200 focus:border-teal-600 text-slate-900 placeholder-slate-400'
                }`}
              />
              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveNoteSubmit}
                  disabled={isLoadingNote}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all cursor-pointer active:scale-95 ${
                    noteSaved
                      ? 'bg-emerald-600 text-white'
                      : 'bg-teal-600 hover:bg-teal-700 text-white'
                  }`}
                >
                  {noteSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                  <span>{noteSaved ? 'با موفقیت ذخیره شد!' : 'ذخیره یادداشت'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
