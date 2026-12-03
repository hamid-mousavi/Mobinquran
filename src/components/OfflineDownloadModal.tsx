import React, { useState, useEffect, useRef } from 'react';
import { DownloadCloud, CheckCircle, Database, Trash2, X, AlertTriangle, Loader2, HardDrive, ShieldCheck, ShieldAlert, Headphones, Music2, Download, Check, Info, Bug } from 'lucide-react';
import { ALL_SURAHS } from '../data/surahs';
import { QuranService } from '../services/quranService';
import { ContentMetadata, AudioErrorLogEntry, AudioErrorKind } from '../types';
import { getStorageStatus, requestStoragePersistence, StorageStatus } from '../services/pwaManager';
import { ReciterId, getSourcesForReciter, RECITER_NAMES } from '../services/audioSources';
import {
  downloadSurahAudio,
  deleteSurahAudio,
  deleteAllAudioForReciter,
  getAudioCacheStatus,
  isSurahAudioCached,
  AudioCacheStatus,
  formatBytes,
  estimateSurahAudioBytes,
} from '../services/audioCacheService';
import { getAudioErrorLog, clearAudioErrorLog, describeAudioError } from '../services/audioErrorLog';
import { hasSurahSegments, loadSurahSegmentsDataset } from '../services/surahAudio';
import { toPersianDigits } from '../utils/textNormalization';

interface OfflineDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  darkMode: boolean;
  currentSurahId?: number;
  onDownloadedCountChange?: (count: number) => void;
}

export const OfflineDownloadModal: React.FC<OfflineDownloadModalProps> = ({
  isOpen,
  onClose,
  darkMode,
  currentSurahId,
  onDownloadedCountChange,
}) => {
  const [cachedSurahIds, setCachedSurahIds] = useState<Set<number>>(new Set());
  const [totalVersesCount, setTotalVersesCount] = useState<number>(0);
  const [contentMetadata, setContentMetadata] = useState<ContentMetadata | undefined>();
  const [isDownloading, setIsDownloading] = useState(false);
  const [failedSurahIds, setFailedSurahIds] = useState<number[]>([]);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'audio' | 'text' | 'storage'>('audio');
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);
  const cancelDownloadRef = useRef(false);
  const [downloadProgress, setDownloadProgress] = useState<{ current: number; total: number; surahName: string }>({
    current: 0,
    total: 0,
    surahName: '',
  });

  // ——— کش صوتی (P5-T2) ———
  const [audioReciterId, setAudioReciterId] = useState<ReciterId>(() => {
    try {
      const s = localStorage.getItem('mobin_selected_reciter') || localStorage.getItem('quran_reciter');
      if (s && RECITER_NAMES[s as ReciterId]) return s as ReciterId;
    } catch {
      // ignore
    }
    return 'parhizgar';
  });
  const [audioStatus, setAudioStatus] = useState<AudioCacheStatus | null>(null);
  const [isAudioDownloading, setIsAudioDownloading] = useState(false);
  const [audioDownloadingSurah, setAudioDownloadingSurah] = useState<string>('');
  const [audioProgress, setAudioProgress] = useState({ current: 0, total: 0 });
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const cancelAudioDownloadRef = useRef(false);
  // اندازهٔ واقعی فایل کامل سوره‌ها (برای قاریانی که فایل آیه‌به‌آیه ندارند)
  const [surahSizes, setSurahSizes] = useState<Record<number, number>>({});

  // ——— گزارش خطاهای صوتی (P5-T5) ———
  const [audioErrors, setAudioErrors] = useState<AudioErrorLogEntry[]>([]);

  const checkStorage = async () => {
    try {
      const status = await QuranService.getOfflineContentStatus();
      const surahIds = new Set(status.downloadedSurahIds);
      setTotalVersesCount(status.downloadedVerses);
      setCachedSurahIds(surahIds);
      setContentMetadata(await QuranService.getContentMetadata());
      const storage = await getStorageStatus();
      setStorageStatus(storage);
      if (onDownloadedCountChange) {
        onDownloadedCountChange(surahIds.size);
      }
    } catch (err) {
      console.error('Error checking db cache:', err);
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (!hasSurahSegments(audioReciterId)) {
      setSurahSizes({});
      return;
    }
    loadSurahSegmentsDataset(audioReciterId).then((dataset) => {
      if (cancelled) return;
      const sizes: Record<number, number> = {};
      for (const [id, segment] of Object.entries(dataset?.surahs ?? {})) {
        sizes[Number(id)] = segment.size;
      }
      setSurahSizes(sizes);
    });
    return () => {
      cancelled = true;
    };
  }, [audioReciterId]);

  /** برآورد حجم یک سوره: اندازهٔ واقعی فایل سوره در صورت وجود، وگرنه برآورد ~۵۵ کیلوبایت به‌ازای هر آیه */
  const estimateBytes = (reciterId: ReciterId, surahId: number): number =>
    surahSizes[surahId] ?? estimateSurahAudioBytes(reciterId, surahId);

  /** برچسب حجم بسته‌ها: مجموع اندازه‌های واقعی در صورت وجود، وگرنه برآورد قبلی */
  const packageSizeLabel = (surahIds: number[], fallback: string): string => {
    if (Object.keys(surahSizes).length === 0) return fallback;
    const total = surahIds.reduce((sum, id) => sum + (surahSizes[id] ?? 0), 0);
    return total > 0 ? `~${formatBytes(total)}` : fallback;
  };

  const refreshAudioStatus = async () => {
    const status = await getAudioCacheStatus();
    setAudioStatus(status);
  };

  const refreshAudioErrors = async () => {
    setAudioErrors(await getAudioErrorLog(50));
  };

  const handleRequestPersistence = async () => {
    setRequestingPersist(true);
    await requestStoragePersistence();
    const storage = await getStorageStatus();
    setStorageStatus(storage);
    setRequestingPersist(false);
  };

  useEffect(() => {
    if (isOpen) {
      checkStorage();
      refreshAudioStatus();
      refreshAudioErrors();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownloadBatch = async (surahList: number[]) => {
    setIsDownloading(true);
    cancelDownloadRef.current = false;
    setFailedSurahIds([]);
    setDownloadNotice(null);
    const needed = surahList.filter((id) => !cachedSurahIds.has(id));

    if (needed.length === 0) {
      alert('تمامی سوره‌های این بسته قبلاً دانلود و ذخیره شده‌اند.');
      setIsDownloading(false);
      return;
    }

    setDownloadProgress({ current: 0, total: needed.length, surahName: '' });
    const result = await QuranService.downloadSurahs(
      needed,
      (current, total, surah) => setDownloadProgress({ current, total, surahName: `سوره ${surah.nameArabic}` }),
      () => cancelDownloadRef.current,
    );

    await checkStorage();
    setIsDownloading(false);
    setFailedSurahIds(result.failedSurahIds);
    if (result.cancelled) {
      setDownloadNotice('دانلود متوقف شد؛ می‌توانید بعداً از همان بسته ادامه دهید.');
    } else if (result.failedSurahIds.length > 0) {
      setDownloadNotice(`${result.failedSurahIds.length} سوره کامل دریافت نشد. اتصال را بررسی و دوباره تلاش کنید.`);
    } else {
      setDownloadNotice('دانلود و بررسی کامل بودن داده‌ها با موفقیت انجام شد.');
    }
  };

  const handleDownloadJuz30 = () => {
    // سوره‌های جزء ۳۰: سوره‌های ۷۸ تا ۱۱۴
    const ids: number[] = [];
    for (let i = 78; i <= 114; i++) ids.push(i);
    handleDownloadBatch(ids);
  };

  const handleDownloadVirtueSurahs = () => {
    // یس(36)، الرحمن(55)، واقعه(56)، ملک(67)، کهف(18)، نور(24)، جمعه(62)
    handleDownloadBatch([36, 55, 56, 67, 18, 24, 62]);
  };

  const handleDownloadAllQuran = () => {
    const allIds: number[] = [];
    for (let i = 1; i <= 114; i++) allIds.push(i);
    handleDownloadBatch(allIds);
  };

  const handleRetryFailed = () => {
    if (failedSurahIds.length > 0) handleDownloadBatch(failedSurahIds);
  };

  const handleClearCache = async () => {
    if (window.confirm('آیا از پاکسازی تمام سوره‌ها و آیات ذخیره‌شده آفلاین اطمینان دارید؟ (تنظیمات و نشانه‌گذاری‌ها محفوظ خواهند ماند)')) {
      await QuranService.clearOfflineContent();
      await checkStorage();
    }
  };

  const handleDownloadAudioSurahs = async (surahIds: number[], label: string, reciterId: ReciterId = audioReciterId) => {
    cancelAudioDownloadRef.current = false;
    setIsAudioDownloading(true);
    setAudioNotice(null);

    // بررسی سقف فضای نرم قبل از دانلود (برآورد ~55KB/آیه)
    const status = await getAudioCacheStatus();
    for (const id of surahIds) {
      if (status.totalBytes + estimateBytes(reciterId, id) > status.softLimitBytes) {
        setAudioNotice('ظرفیت کش صوتی به سقف نزدیک است؛ ابتدا سوره‌های قبلی را حذف کنید.');
        setIsAudioDownloading(false);
        return;
      }
    }

    let done = 0;
    let totalFailedVersesCount = 0;
    let lastErrorDetail = '';
    for (const id of surahIds) {
      if (cancelAudioDownloadRef.current) break;
      const already = await isSurahAudioCached(reciterId, id);
      if (already) {
        done++;
        setAudioProgress({ current: done, total: surahIds.length });
        setAudioDownloadingSurah('');
        continue;
      }
      const surah = ALL_SURAHS.find((s) => s.id === id);
      setAudioDownloadingSurah(`${surah?.nameArabic ?? `سوره ${id}`}`);
      try {
        const res = await downloadSurahAudio(reciterId, id, (cur, total) => {
          setAudioProgress({ current: done + (cur / total), total: surahIds.length });
        }, () => cancelAudioDownloadRef.current);
        if (res.failedVerses.length > 0) {
          totalFailedVersesCount += res.failedVerses.length;
        }
        if (res.error) lastErrorDetail = res.error;
      } catch (err) {
        console.error(`Audio download failed for surah ${id}:`, err);
        totalFailedVersesCount += 1;
        lastErrorDetail = err instanceof Error ? err.message : String(err);
      }
      done++;
      setAudioProgress({ current: done, total: surahIds.length });
    }

    setAudioDownloadingSurah('');
    await refreshAudioStatus();
    setIsAudioDownloading(false);
    if (cancelAudioDownloadRef.current) {
      setAudioNotice('دانلود صوت متوقف شد. سورهٔ ناقص دوباره دانلود می‌شود.');
    } else if (totalFailedVersesCount > 0) {
      setAudioNotice(
        `${label} دانلود شد، اما ${toPersianDigits(totalFailedVersesCount)} آیه با خطا مواجه شد. لطفاً مجدداً دانلود را بزنید.${lastErrorDetail ? ` (${lastErrorDetail})` : ''}`
      );
    } else {
      const reciterName = RECITER_NAMES[reciterId]?.name || '';
      setAudioNotice(`${label} با صدای «${reciterName}» با موفقیت برای پخش بدون اینترنت ذخیره شد.`);
    }
  };

  const percent = downloadProgress.total > 0
    ? Math.round((downloadProgress.current / downloadProgress.total) * 100)
    : 0;

  const currentSurahEstBytes = currentSurahId ? estimateBytes(audioReciterId, currentSurahId) : 0;
  const currentSurahMeta = currentSurahId ? ALL_SURAHS.find((s) => s.id === currentSurahId) : null;

  return (
    <div
      id="offline-download-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
    >
      <div
        id="offline-download-modal-container"
        className={`w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl shadow-2xl border transition-all overflow-hidden ${
          darkMode
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-[#f7f3e8] border-stone-200 text-slate-800'
        }`}
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* هدر */}
        <div className="p-4 sm:p-5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-teal-600/10 text-teal-700 dark:text-teal-400">
              <DownloadCloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold">مدیریت ذخیره‌سازی آفلاین</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                دانلود صوت ترتیل و متن قرآن جهت استفاده بدون نیاز به اینترنت
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-stone-200 dark:hover:bg-slate-800 transition-colors text-slate-500 cursor-pointer"
            title="بستن"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* تب‌های انتخاب بخش */}
        <div className="flex border-b border-stone-200 dark:border-slate-800 bg-stone-100/60 dark:bg-slate-800/50 p-1.5 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('audio')}
            className={`flex-1 py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'audio'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>صوت ترتیل</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('text')}
            className={`flex-1 py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'text'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>متن و ترجمه‌ها</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('storage')}
            className={`flex-1 py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'storage'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>حافظه و گزارش</span>
          </button>
        </div>

        {/* محتوای تب‌ها */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* تب ۱: صوت‌های ترتیل آفلاین */}
          {activeTab === 'audio' && (
            <div className="space-y-3.5">
              <div className={`p-4 rounded-2xl border space-y-3 ${
                darkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-stone-200 shadow-xs'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                      <Headphones className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm">صوت ترتیل آفلاین</h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        دانلود صوت هر سوره جهت پخش بدون اینترنت
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      if (window.confirm('همهٔ صوت‌های دانلودشده با قاری انتخاب‌شده حذف می‌شوند. ادامه می‌دهید؟')) {
                        deleteAllAudioForReciter(audioReciterId).then(refreshAudioStatus);
                      }
                    }}
                    disabled={isAudioDownloading || (audioStatus?.records.filter((r) => r.reciterId === audioReciterId).length ?? 0) === 0}
                    className="p-2 text-slate-400 hover:text-red-500 disabled:opacity-30 transition-colors cursor-pointer"
                    title="حذف همهٔ صوت‌های این قاری"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* انتخاب قاری */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    انتخاب قاری جهت دانلود صوت:
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-0.5">
                    {(Object.keys(RECITER_NAMES) as ReciterId[]).map((rid) => {
                      const reciter = RECITER_NAMES[rid];
                      const isActive = rid === audioReciterId;
                      return (
                        <button
                          key={rid}
                          type="button"
                          onClick={() => {
                            setAudioReciterId(rid);
                            try {
                              localStorage.setItem('mobin_selected_reciter', rid);
                            } catch {}
                          }}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                            isActive
                              ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {reciter.shortName}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* وضعیت حجم کش صوتی */}
                {audioStatus && (
                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                    <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1 font-medium">
                      <Music2 className="w-3.5 h-3.5 text-indigo-500" />
                      {toPersianDigits(audioStatus.totalVerses)} آیه ذخیره‌شده
                      {audioStatus.totalBytes > 0 && ` • ${formatBytes(audioStatus.totalBytes)}`}
                    </span>
                    <span className="text-slate-400">
                      سقف نرم: {formatBytes(audioStatus.softLimitBytes)}
                    </span>
                  </div>
                )}

                {/* بسته‌های پیشنهادی دانلود صوت با نمایش حجم تخمینی */}
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    بسته‌های پیشنهادی صوت ({RECITER_NAMES[audioReciterId]?.shortName}):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => currentSurahId && handleDownloadAudioSurahs([currentSurahId], `سورهٔ ${currentSurahId}`, audioReciterId)}
                      disabled={!currentSurahId || isAudioDownloading}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs disabled:opacity-50 disabled:hover:bg-indigo-600 transition-all active:scale-95 cursor-pointer shadow-xs"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <DownloadCloud className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          {currentSurahMeta ? `سورهٔ ${currentSurahMeta.nameArabic}` : 'سورهٔ فعلی'}
                        </span>
                      </span>
                      <span className="text-[10px] opacity-90 shrink-0 mr-1">
                        {currentSurahEstBytes > 0 ? `~${formatBytes(currentSurahEstBytes)}` : 'تک‌سوره'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const ids: number[] = [];
                        for (let i = 78; i <= 114; i++) ids.push(i);
                        handleDownloadAudioSurahs(ids, 'صوت جزء ۳۰ (۳۷ سوره)', audioReciterId);
                      }}
                      disabled={isAudioDownloading}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs disabled:opacity-50 disabled:hover:bg-teal-600 transition-all active:scale-95 cursor-pointer shadow-xs"
                    >
                      <span className="flex items-center gap-1.5">
                        <Download className="w-4 h-4" />
                        صوت جزء ۳۰ (عمّ جزء)
                      </span>
                      <span className="text-[10px] opacity-90">
                        {packageSizeLabel(Array.from({ length: 37 }, (_, i) => 78 + i), '~۲۵ مگابایت')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleDownloadAudioSurahs([36, 55, 56, 67, 18, 76, 62], 'سوره‌های پرفضیلت', audioReciterId);
                      }}
                      disabled={isAudioDownloading}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs disabled:opacity-50 disabled:hover:bg-amber-600 transition-all active:scale-95 cursor-pointer shadow-xs"
                    >
                      <span className="flex items-center gap-1.5">
                        <Download className="w-4 h-4" />
                        سوره‌های پرفضیلت (۷ سوره)
                      </span>
                      <span className="text-[10px] opacity-90">
                        {packageSizeLabel([36, 55, 56, 67, 18, 76, 62], '~۳۰ مگابایت')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const ids: number[] = [];
                        for (let i = 1; i <= 114; i++) ids.push(i);
                        handleDownloadAudioSurahs(ids, 'کل قرآن کریم', audioReciterId);
                      }}
                      disabled={isAudioDownloading}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white font-bold text-xs disabled:opacity-50 disabled:hover:bg-slate-700 transition-all active:scale-95 cursor-pointer shadow-xs"
                    >
                      <span className="flex items-center gap-1.5">
                        <Download className="w-4 h-4" />
                        کل قرآن (۱۱۴ سوره)
                      </span>
                      <span className="text-[10px] opacity-90">
                        {packageSizeLabel(Array.from({ length: 114 }, (_, i) => i + 1), '~۱.۲ گیگابایت')}
                      </span>
                    </button>
                  </div>
                </div>

                {/* پیشرفت دانلود صوت */}
                {isAudioDownloading && (
                  <div className="space-y-1.5 p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800">
                    <div className="flex items-center justify-between text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {audioDownloadingSurah || 'در حال آماده‌سازی...'}
                      </span>
                      <span>{Math.round((audioProgress.current / (audioProgress.total || 1)) * 100)}٪</span>
                    </div>
                    <div className="w-full bg-indigo-200/60 dark:bg-indigo-900/60 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-indigo-600 h-full rounded-full transition-all duration-300"
                        style={{ width: `${(audioProgress.current / (audioProgress.total || 1)) * 100}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => { cancelAudioDownloadRef.current = true; }}
                      className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                    >
                      توقف دانلود
                    </button>
                  </div>
                )}

                {audioNotice && (
                  <div className={`p-2.5 rounded-xl text-[11px] leading-relaxed border ${
                    audioNotice.includes('سقف')
                      ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200'
                      : 'bg-teal-50 border-teal-200 text-teal-900 dark:bg-teal-950/30 dark:border-teal-800 dark:text-teal-200'
                  }`}>
                    {audioNotice}
                  </div>
                )}

                {/* لیست سوره‌های دانلودشده صوتی */}
                {audioStatus && audioStatus.records.length > 0 && (
                  <div className="max-h-40 overflow-y-auto space-y-1 border-t border-slate-200/60 dark:border-slate-700/60 pt-2">
                    <div className="text-[11px] font-bold text-slate-500 mb-1">
                      سوره‌های دانلودشده این قاری:
                    </div>
                    {audioStatus.records
                      .filter((r) => r.reciterId === audioReciterId)
                      .map((rec) => {
                        const surah = ALL_SURAHS.find((s) => s.id === rec.surahId);
                        const isComplete = rec.downloadedVerses === rec.totalVerses;
                        return (
                          <div key={rec.key} className="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                            <span className="flex items-center gap-1.5 min-w-0">
                              {isComplete ? (
                                <CheckCircle className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              )}
                              <span className="truncate">{surah?.nameArabic ?? `سوره ${toPersianDigits(rec.surahId)}`}</span>
                              <span className="text-slate-400 shrink-0">
                                ({toPersianDigits(rec.downloadedVerses)}/{toPersianDigits(rec.totalVerses)} آیه)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => deleteSurahAudio(audioReciterId, rec.surahId).then(refreshAudioStatus)}
                              disabled={isAudioDownloading}
                              className="p-1 text-slate-400 hover:text-red-500 disabled:opacity-30 transition-colors cursor-pointer"
                              title="حذف صوت این سوره"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}

                <p className="text-[10px] text-slate-400 leading-normal flex gap-1">
                  <Info className="w-3 h-3 shrink-0 mt-0.5" />
                  صوت از منابع استاندارد کش می‌شود و فقط برای قاری انتخابی ذخیره می‌شود. برای پخش آفلاین، سوره مورد نظر را دانلود نمایید.
                </p>
              </div>
            </div>
          )}

          {/* تب ۲: متن و ترجمه‌ها */}
          {activeTab === 'text' && (
            <div className="space-y-3.5">
              {/* کارت وضعیت حافظه محلی */}
              <div
                className={`p-4 rounded-2xl border flex items-center justify-between ${
                  darkMode
                    ? 'bg-slate-800/70 border-slate-700'
                    : 'bg-white border-stone-200 shadow-xs'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm">وضعیت دیتابیس محلی (IndexedDB)</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {toPersianDigits(cachedSurahIds.size)} از ۱۱۴ سوره • {toPersianDigits(totalVersesCount)} آیه ذخیره شده
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleClearCache}
                  disabled={cachedSurahIds.size === 0 || isDownloading}
                  className="p-2 text-slate-400 hover:text-red-500 disabled:opacity-30 transition-colors cursor-pointer"
                  title="پاکسازی حافظه کش متن"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* نوار پیشرفت در حین دانلود متن */}
              {isDownloading && (
                <div className="p-4 rounded-2xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-teal-800 dark:text-teal-300">
                    <div className="flex items-center gap-1.5">
                      <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                      <span>در حال دانلود: {downloadProgress.surahName}</span>
                    </div>
                    <span>
                      {downloadProgress.current} از {downloadProgress.total} ({percent}٪)
                    </span>
                  </div>
                  <div className="w-full bg-teal-200/60 dark:bg-teal-900/60 h-2.5 rounded-full overflow-hidden">
                    <div
                      className="bg-teal-600 h-full rounded-full transition-all duration-300"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => { cancelDownloadRef.current = true; }}
                    className="text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                  >
                    توقف پس از پایان سورهٔ جاری
                  </button>
                </div>
              )}

              {downloadNotice && (
                <div className={`p-3 rounded-xl text-xs leading-relaxed border ${
                  failedSurahIds.length > 0
                    ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200'
                    : 'bg-teal-50 border-teal-200 text-teal-900 dark:bg-teal-950/30 dark:border-teal-800 dark:text-teal-200'
                }`}>
                  <p>{downloadNotice}</p>
                  {failedSurahIds.length > 0 && (
                    <button type="button" onClick={handleRetryFailed} className="mt-2 font-bold underline cursor-pointer">
                      تلاش مجدد برای {failedSurahIds.length} سوره
                    </button>
                  )}
                </div>
              )}

              {/* لیست بسته‌های دانلود متن پیشنهادی */}
              <div className="space-y-2">
                <h4 className="font-bold text-xs text-slate-500 dark:text-slate-400">
                  بسته‌های دانلود پیشنهادی متن و ترجمه:
                </h4>

                {/* بسته ۱: جزء ۳۰ */}
                <div
                  className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                    darkMode
                      ? 'bg-slate-800/40 border-slate-700'
                      : 'bg-white border-stone-200 shadow-2xs'
                  }`}
                >
                  <div>
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      بسته جزء ۳۰ (۳۷ سوره پرکاربرد)
                    </span>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      سوره‌های نبأ تا ناس، مناسب برای حفظ، نماز و قرائت روزانه
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadJuz30}
                    disabled={isDownloading}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs disabled:opacity-50 transition-all active:scale-95 cursor-pointer shadow-xs"
                  >
                    <DownloadCloud className="w-3.5 h-3.5" />
                    <span>دانلود بسته</span>
                  </button>
                </div>

                {/* بسته ۲: سوره‌های منتخب و پرفضیلت */}
                <div
                  className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                    darkMode
                      ? 'bg-slate-800/40 border-slate-700'
                      : 'bg-white border-stone-200 shadow-2xs'
                  }`}
                >
                  <div>
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      سوره‌های پرفضیلت
                    </span>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      یس، الرحمن، واقعه، ملک، کهف، نور و جمعه
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadVirtueSurahs}
                    disabled={isDownloading}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs disabled:opacity-50 transition-all active:scale-95 cursor-pointer shadow-xs"
                  >
                    <DownloadCloud className="w-3.5 h-3.5" />
                    <span>دانلود بسته</span>
                  </button>
                </div>

                {/* بسته ۳: کل قرآن کریم */}
                <div
                  className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                    darkMode
                      ? 'bg-slate-800/40 border-slate-700'
                      : 'bg-white border-stone-200 shadow-2xs'
                  }`}
                >
                  <div>
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      دانلود کامل کل قرآن کریم
                    </span>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      تمامی ۱۱۴ سوره و ۶۲۳۶ آیه به همراه ۳ ترجمه رسمی (~۱۰ مگابایت)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadAllQuran}
                    disabled={isDownloading || (cachedSurahIds.size === 114 && totalVersesCount >= 6236)}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-xl font-bold text-xs transition-all active:scale-95 cursor-pointer ${
                      cachedSurahIds.size === 114 && totalVersesCount >= 6236
                        ? 'bg-stone-100 dark:bg-slate-800 text-slate-400 cursor-default'
                        : 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                    }`}
                  >
                    {cachedSurahIds.size === 114 && totalVersesCount >= 6236 ? (
                      <>
                        <CheckCircle className="w-3.5 h-3.5 text-teal-500" />
                        <span>کامل ذخیره شد</span>
                      </>
                    ) : (
                      <>
                        <DownloadCloud className="w-3.5 h-3.5" />
                        <span>دانلود کل مصحف</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-400 leading-normal pt-1">
                * فقط سوره‌هایی که شمار کامل آیاتشان ذخیره شده باشد «دانلودشده» محسوب می‌شوند.
              </p>
            </div>
          )}

          {/* تب ۳: حافظه مرورگر و گزارش‌ها */}
          {activeTab === 'storage' && (
            <div className="space-y-3.5">
              {/* وضعیت سهمیه حافظه و ماندگاری دائمی مرورگر */}
              {storageStatus && (
                <div
                  className={`p-3.5 rounded-2xl border text-xs space-y-2.5 ${
                    darkMode
                      ? 'bg-slate-800/40 border-slate-700 text-slate-300'
                      : 'bg-teal-50/50 border-teal-100 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold">
                      <HardDrive className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>فضای ذخیره‌سازی مرورگر</span>
                    </div>
                    <span className="text-[11px] text-teal-700 dark:text-teal-300 font-bold">
                      {toPersianDigits(storageStatus.usageMB)} مگابایت مصرف‌شده
                      {Number(storageStatus.quotaMB) > 0 && ` از ${toPersianDigits(storageStatus.quotaMB)} مگابایت`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-200/50 dark:border-slate-700/50">
                    <div className="flex items-center gap-1.5">
                      {storageStatus.isPersisted ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                      )}
                      <span className="text-[11px]">
                        {storageStatus.isPersisted
                          ? 'ماندگاری دائم فعال است (داده‌ها در پاکسازی مرورگر حذف نمی‌شوند)'
                          : 'ماندگاری موقت است (مرورگر ممکن است در کمبود فضا پاک کند)'}
                      </span>
                    </div>
                    {!storageStatus.isPersisted && (
                      <button
                        type="button"
                        onClick={handleRequestPersistence}
                        disabled={requestingPersist}
                        className="px-2 py-1 rounded-lg bg-teal-600 text-white font-bold text-[10px] hover:bg-teal-700 transition disabled:opacity-50 shrink-0 mr-2 cursor-pointer"
                      >
                        {requestingPersist ? 'در حال ثبت...' : 'دائمی کردن'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* منبع داده */}
              <div className={`p-3.5 rounded-2xl border text-xs leading-relaxed ${
                darkMode ? 'bg-slate-800/40 border-slate-700 text-slate-300' : 'bg-stone-50 border-stone-200 text-slate-600'
              }`}>
                <div className="font-bold text-slate-800 dark:text-slate-100 mb-1">منبع دادهٔ فعلی</div>
                <p>
                  {contentMetadata
                    ? `${contentMetadata.sourceName} • ${contentMetadata.datasetVersion}`
                    : 'پس از نخستین دریافت کامل آیات، منبع و زمان همگام‌سازی اینجا ثبت می‌شود.'}
                </p>
                {contentMetadata && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    آخرین همگام‌سازی: {new Date(contentMetadata.lastSyncedAt).toLocaleString('fa-IR')}
                  </p>
                )}
              </div>

              {/* گزارش خطاهای صوتی */}
              <div className={`p-4 rounded-2xl border space-y-2.5 ${
                darkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-stone-200 shadow-xs'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2.5 rounded-xl bg-red-500/10 text-red-500">
                      <Bug className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm">گزارش خطاهای صوت</h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {audioErrors.length === 0
                          ? 'هنوز خطایی ثبت نشده است.'
                          : `${toPersianDigits(audioErrors.length)} خطای اخیر (مشاهده‌پذیری)`}
                      </p>
                    </div>
                  </div>
                  {audioErrors.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (window.confirm('همهٔ گزارش‌های خطای صوت حذف می‌شوند. ادامه می‌دهید؟')) {
                          await clearAudioErrorLog();
                          refreshAudioErrors();
                        }
                      }}
                      className="p-2 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                      title="پاک کردن گزارش"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {audioErrors.length > 0 && (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 border-t border-slate-200/60 dark:border-slate-700/60 pt-2">
                    {audioErrors.map((e) => (
                      <div
                        key={e.id}
                        className={`p-2.5 rounded-xl border text-[11px] leading-relaxed ${
                          e.kind === 'network'
                            ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800'
                            : e.kind === 'corrupt'
                            ? 'bg-orange-50 border-orange-200 dark:bg-orange-950/30 dark:border-orange-800'
                            : 'bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-700 dark:text-slate-200">
                            سوره {toPersianDigits(e.surahId)} : آیه {toPersianDigits(e.verseNumber)}
                          </span>
                          <span className="font-bold shrink-0">
                            <BadgeKind kind={e.kind} />
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                          {e.message}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 text-left" dir="ltr">
                          {new Date(e.createdAt).toLocaleString('fa-IR')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const KIND_LABELS: Record<AudioErrorKind, string> = {
  network: 'شبکه',
  'not-found': '۴۰۴',
  corrupt: 'خراب',
  cors: 'CORS',
  cancelled: 'لغو',
  unknown: 'نامشخص',
};

const BadgeKind: React.FC<{ kind: AudioErrorKind }> = ({ kind }) => {
  return (
    <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[9px]">
      {KIND_LABELS[kind] ?? KIND_LABELS.unknown}
    </span>
  );
};
