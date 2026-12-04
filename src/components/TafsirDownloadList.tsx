import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { formatBytes } from '../services/audioCacheService';
import {
  downloadTafsirPack,
  getInstalledTafsirPacks,
  loadTafsirCatalog,
  removeTafsirPack,
  subscribeTafsirPacks,
} from '../services/tafsir/tafsirPackService';
import type {
  InstalledTafsirPack,
  TafsirCatalogEntry,
  TafsirDownloadProgress,
} from '../services/tafsir/tafsirTypes';
import { toPersianDigits } from '../utils/textNormalization';

interface TafsirDownloadListProps {
  darkMode: boolean;
}

function phaseLabel(progress: TafsirDownloadProgress): string {
  switch (progress.phase) {
    case 'download': {
      const percent = progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;
      return `در حال دانلود… ${toPersianDigits(percent)}٪`;
    }
    case 'decode':
      return 'بازگشایی فایل فشرده…';
    case 'verify':
      return 'بررسی صحت و یکپارچگی متن…';
    case 'install':
      return `ذخیره در حافظهٔ دستگاه… ${toPersianDigits(progress.loaded)} از ${toPersianDigits(progress.total)} بخش`;
    case 'done':
    default:
      return 'نصب شد';
  }
}

/**
 * فهرست تفاسیر قابل دانلود به‌همراه منبع و مجوز.
 * کاربر خودش بستهٔ دلخواه را دانلود می‌کند؛ پس از نصب، متن در تب «تفسیر» جزئیات هر آیه در دسترس است.
 */
export const TafsirDownloadList: React.FC<TafsirDownloadListProps> = ({ darkMode }) => {
  const [catalog, setCatalog] = useState<TafsirCatalogEntry[]>([]);
  const [installed, setInstalled] = useState<InstalledTafsirPack[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<TafsirDownloadProgress | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) setIsLoading(true);
    try {
      const [packs, installedPacks] = await Promise.all([loadTafsirCatalog(), getInstalledTafsirPacks()]);
      setCatalog(packs);
      setInstalled(installedPacks);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'بارگذاری فهرست تفاسیر ناموفق بود.');
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    return subscribeTafsirPacks(() => {
      void refresh(false);
    });
  }, [refresh]);

  const installedById = useMemo(() => {
    const map = new Map<string, InstalledTafsirPack>();
    for (const pack of installed) map.set(pack.id, pack);
    return map;
  }, [installed]);

  const handleDownload = async (entry: TafsirCatalogEntry) => {
    setBusyId(entry.id);
    setProgress({ phase: 'download', loaded: 0, total: entry.downloadBytes });
    setNotice(null);
    setErrors((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    try {
      await downloadTafsirPack(entry, (p) => setProgress(p));
      setNotice(`بستهٔ «${entry.title}» با موفقیت نصب شد. اکنون در تب «تفسیر» جزئیات هر آیه قابل مطالعه است.`);
      await refresh(false);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [entry.id]: err instanceof Error ? err.message : 'دانلود بستهٔ تفسیر ناموفق بود.',
      }));
    } finally {
      setBusyId(null);
      setProgress(null);
    }
  };

  const handleRemove = async (entry: TafsirCatalogEntry) => {
    if (!window.confirm(`بستهٔ «${entry.title}» از حافظهٔ دستگاه حذف شود؟`)) return;
    setBusyId(entry.id);
    setNotice(null);
    try {
      await removeTafsirPack(entry.id);
      setNotice(`بستهٔ «${entry.title}» حذف شد.`);
      await refresh(false);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [entry.id]: err instanceof Error ? err.message : 'حذف بستهٔ تفسیر ناموفق بود.',
      }));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          <h2 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">تفسیرهای آفلاین</h2>
        </div>
        <span className="text-[11px] text-slate-400">دانلود به انتخاب کاربر</span>
      </div>

      <p className="text-[11px] leading-6 text-slate-600 dark:text-slate-400">
        متن تفاسیر <strong className="font-bold">بدون هیچ تغییری</strong> از منبع بازنشر می‌شود و پس از دانلود، مطالعهٔ آن
        کاملاً آفلاین است. هر بسته را که بخواهید دانلود کنید؛ در تب «تفسیر»ِ جزئیات هر آیه نمایش داده می‌شود.
      </p>

      {notice && (
        <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/20 text-xs font-bold text-teal-800 dark:text-teal-300">
          {notice}
        </div>
      )}

      {isLoading ? (
        <div className="p-4 rounded-2xl border border-stone-200 dark:border-slate-700 flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>در حال بارگذاری فهرست تفاسیر…</span>
        </div>
      ) : loadError ? (
        <div className="p-4 rounded-2xl border border-red-300 dark:border-red-800/60 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400">
            <AlertCircle className="w-4 h-4" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void refresh(true)}
            className="px-3 py-1.5 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تلاش دوباره</span>
          </button>
        </div>
      ) : (
        catalog.map((entry) => {
          const pack = installedById.get(entry.id);
          const isBusy = busyId === entry.id;
          const isOutdated = !!pack && pack.version !== entry.version;
          const error = errors[entry.id];
          const percent =
            progress && progress.phase === 'download' && progress.total > 0
              ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
              : progress && progress.phase === 'install' && progress.total > 0
                ? Math.round((progress.loaded / progress.total) * 100)
                : progress && progress.phase === 'done'
                  ? 100
                  : 0;

          return (
            <div
              key={entry.id}
              className={`p-4 rounded-2xl border space-y-3 ${
                darkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-white border-stone-200 shadow-xs'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100">{entry.title}</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-stone-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                      {entry.languageLabel}
                    </span>
                    {pack && !isOutdated && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        نصب‌شده
                      </span>
                    )}
                    {isOutdated && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300">
                        نسخهٔ جدید موجود است
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {entry.author}
                    {entry.translator ? ` • ترجمهٔ ${entry.translator}` : ''}
                  </div>
                  <p className="text-[11px] leading-6 text-slate-600 dark:text-slate-300">{entry.description}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  حجم دانلود: <strong className="font-bold text-slate-700 dark:text-slate-200">{formatBytes(entry.downloadBytes)}</strong> • حجم متن: حدود{' '}
                  {formatBytes(entry.textBytes)}
                </span>
                <span>پوشش: {toPersianDigits(entry.ayahCount)} آیه</span>
              </div>

              {isBusy && progress && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[11px] font-bold text-teal-700 dark:text-teal-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{phaseLabel(progress)}</span>
                  </div>
                  <div className="w-full bg-stone-200 dark:bg-slate-700 rounded-full h-1.5 overflow-hidden">
                    <div className="bg-teal-600 h-full transition-all duration-200" style={{ width: `${percent}%` }} />
                  </div>
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-[11px] font-bold text-red-600 dark:text-red-400">
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!pack || isOutdated ? (
                  <button
                    type="button"
                    onClick={() => void handleDownload(entry)}
                    disabled={busyId !== null}
                    className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{pack ? 'به‌روزرسانی بسته' : 'دانلود بستهٔ آفلاین'}</span>
                  </button>
                ) : null}
                {pack ? (
                  <button
                    type="button"
                    onClick={() => void handleRemove(entry)}
                    disabled={busyId !== null}
                    className="px-3 py-2 rounded-xl border border-red-300 dark:border-red-800/60 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-50 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف بسته</span>
                  </button>
                ) : null}
              </div>

              <div className="pt-2 border-t border-stone-200/70 dark:border-slate-700/70 space-y-1 text-[10.5px] leading-5 text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>منبع: {entry.source.repository}</span>
                  <a
                    href={entry.source.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-teal-700 dark:text-teal-300 underline inline-flex items-center gap-1"
                  >
                    <span>مخزن منبع</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={entry.license.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-teal-700 dark:text-teal-300 underline inline-flex items-center gap-1"
                  >
                    <span>مجوز {entry.license.code}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <span>{entry.license.copyright}</span>
                </div>
                <div>تغییرات: {entry.changes}</div>
                <div>{entry.provenanceNote}</div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};
