import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  User,
  Repeat,
  Info,
  Check,
  CheckCircle2,
  Timer,
  TimerOff,
  ListMusic,
  SlidersHorizontal,
  Search,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  DownloadCloud,
} from 'lucide-react';
import { Verse, Surah } from '../types';
import {
  ReciterId,
  getSourcesForReciter,
  getAudioSourceUrl,
  resolveAudioSource,
  getWorkingSourceIndex,
  setWorkingSourceIndex,
  getProxiedAudioUrl,
  shouldUseProxy,
  markProxyWorking,
  RECITER_NAMES,
  type AudioSource,
} from '../services/audioSources';
import {
  getCachedAudioBlobUrl,
  getAnyCachedAudioBlobUrl,
  getDownloadedReciterForSurah,
  isSurahAudioCached,
  downloadSurahAudio,
  getAudioCacheStatus,
} from '../services/audioCacheService';
import {
  saveAudioResumePosition,
  loadAudioResumePosition,
  clearAudioResumePosition,
  loadSleepTimerPrefs,
  saveSleepTimerPrefs,
  formatSleepTimeRemaining,
} from '../services/audioPlaybackPrefs';
import {
  logAudioError,
  classifyAudioError,
  describeAudioError,
} from '../services/audioErrorLog';
import { toPersianDigits } from '../utils/textNormalization';
import {
  findActiveWordRange,
  hasWordTimingsForSource,
  loadAyahRecitationEnds,
  loadWordTimingSegments,
  type ActiveWordRange,
  type WordTimingSegment,
} from '../services/recitationWordTimings';
import {
  isSurahLevelSource,
  loadSurahSegments,
  findVerseAtTime,
  getSurahDurationMs,
  type SurahSegmentData,
} from '../services/surahAudio';
import {
  planSurahPlayback,
  prefetchSurahPlayback,
  ownsSurahBlobUrl,
  releaseSurahBlobUrl,
  type SurahPlaybackFailure,
} from '../services/surahAudioPlayback';
import {
  buildAyahTimeline,
  findVerseInTimeline,
  getTimelinePositionMs,
  type AyahFitPoint,
  type AyahTimeline,
} from '../services/ayahTimeline';
import {
  getMeasuredAyahDurations,
  getReciterFitPoints,
  measureCachedAyahDurations,
  recordAyahDuration,
  subscribeAyahDurations,
} from '../services/ayahDurations';

/**
 * آزادسازی با تأخیر آدرس Blob قبلی (جهت جلوگیری از خطای ناگهانی پخش).
 * آدرس فایل کامل سوره در ماژول پخش سوره نگه‌داری می‌شود و باید از همان مسیر آزاد شود.
 */
/** تعداد حروف متن عربی (بدون اعراب، کشیده و فاصله‌ها) */
const countArabicLetters = (text: string): number =>
  text.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/gu, '').replace(/\s+/gu, '').length;

const revokeBlobLater = (url: string) => {
  setTimeout(() => {
    if (ownsSurahBlobUrl(url)) {
      releaseSurahBlobUrl(url);
    } else {
      URL.revokeObjectURL(url);
    }
  }, 2500);
};

interface AudioPlayerBarProps {
  currentSurah: Surah;
  verses: Verse[];
  activeVerseNumber: number | null;
  onSelectVerseToPlay: (verseNumber: number) => void;
  onClose: () => void;
  darkMode: boolean;
  onAutoAdvanceToNextSurah?: () => void;
  onJumpToSurah?: (surahId: number) => void;
  allSurahs?: { id: number; nameArabic: string; namePersian?: string; versesCount?: number }[];
  hasBottomNav?: boolean;
  autoPlay?: boolean;
  wordByWordEnabled?: boolean;
  onActiveWordChange?: (range: ActiveWordRange | null) => void;
}

export type { ReciterId } from '../services/audioSources';

interface Reciter {
  id: ReciterId;
  name: string;
  subname: string;
  bio: string;
  initials: string;
  avatarColor: string;
}

const RECITERS: Reciter[] = [
  {
    id: 'parhizgar',
    name: 'استاد شهریار پرهیزگار',
    subname: 'ترتیل آموزشی و تجوید دقیق',
    bio: 'قاری بین‌المللی و حافظ کل قرآن کریم از ایران؛ دارنده رتبه اول مسابقات جهانی و استانداردترین دوره ترتیل آموزشی جهت یادگیری روخوانی و حفظ.',
    initials: 'ش‌پ',
    avatarColor: 'bg-emerald-700 text-white',
  },
  {
    id: 'abdulbasit',
    name: 'استاد عبدالباسط عبدالصمد',
    subname: 'ترتیل مجلسی و لحن حزین',
    bio: 'ملقب به «صوت مکه»؛ یکی از بزرگ‌ترین و نامدارترین قاریان تاریخ جهان اسلام از مصر با لحنی دلنشین، عمیق و پرصلابت.',
    initials: 'ع‌ب',
    avatarColor: 'bg-amber-700 text-white',
  },
  {
    id: 'minshawi',
    name: 'استاد محمدصدیق منشاوی',
    subname: 'ترتیل باوقار و خاشعانه',
    bio: 'ملقب به «شهید القراء»؛ دارای سبک ترتیل بی‌نظیر حزن‌آلود و خاشعانه با کامل‌ترین قواعد تجوید و وقف و ابتدا.',
    initials: 'م‌ص',
    avatarColor: 'bg-blue-700 text-white',
  },
  {
    id: 'afasy',
    name: 'شیخ مشاری بن راشد العفاسی',
    subname: 'ترتیل استودیویی مدرن',
    bio: 'امام جماعت مسجد کبیر کویت و قاری سرشناس معاصر با ضبط‌های صوتی دیجیتال باکیفیت و صوت رسا.',
    initials: 'م‌ع',
    avatarColor: 'bg-teal-700 text-white',
  },
  {
    id: 'husary',
    name: 'شیخ محمود خلیل الحصری',
    subname: 'شیخ القراء و مرجع تجوید جهان اسلام',
    bio: 'بزرگ‌ترین استاد تجوید و ترتیل جهان اسلام از مصر؛ نخستین قاری که قرآن کامل را به سبک ترتیل آموزشی ضبط و در سراسر جهان منتشر نمود.',
    initials: 'م‌ح',
    avatarColor: 'bg-emerald-800 text-white',
  },
  {
    id: 'ghamadi',
    name: 'شیخ سعد الغامدی',
    subname: 'ترتیل روان، دلنشین و آرامش‌بخش',
    bio: 'امام و خطیب مشهور با تلاوتی زلال و آرامش‌بخش؛ از محبوب‌ترین ترتیل‌ها در میان جوانان و خانواده‌ها.',
    initials: 'س‌غ',
    avatarColor: 'bg-cyan-700 text-white',
  },
  {
    id: 'muaiqly',
    name: 'شیخ ماهر المعیقلی',
    subname: 'امام مسجدالحرام و لحن حزین',
    bio: 'امام و خطیب سرشناس حرم امن الهی در مکه مکرمه با صوتی دلنشین، خاشع و طنین‌انداز در نمازهای تراویح و جماعت.',
    initials: 'م‌م',
    avatarColor: 'bg-purple-700 text-white',
  },
  {
    id: 'shatri',
    name: 'شیخ ابوبکر الشاطری',
    subname: 'ترتیل خاشع و پرجاذبه',
    bio: 'قاری ممتاز از جده عربستان با لحن ویژهٔ بم، اثرگذار و خاشعانه که معانی آیات را در دل مستمع زنده می‌کند.',
    initials: 'ا‌ش',
    avatarColor: 'bg-indigo-700 text-white',
  },
  {
    id: 'hudhaify',
    name: 'شیخ علی بن عبدالرحمن الحذیفی',
    subname: 'امام مسجد النبی (ترتیل شمرده و مسجدی)',
    bio: 'امام جماعت باسابقه مسجد مطهر نبوی در مدینه منوره؛ تلاوت آرام، دقیق و شمرده مناسب حفظ و روان‌خوانی.',
    initials: 'ع‌ح',
    avatarColor: 'bg-slate-700 text-white',
  },
  {
    id: 'sudais',
    name: 'شیخ عبدالرحمن السدیس',
    subname: 'امام مسجد الحرام و ترتیل پرشور',
    bio: 'رئیس کل امور مسجدالحرام و مسجدالنبی و نام‌آشناترین صدای نمازهای مکه مکرمه با لحنی حماسی و پرحرارت.',
    initials: 'ع‌س',
    avatarColor: 'bg-rose-700 text-white',
  },
  {
    id: 'shuraim',
    name: 'شیخ سعود الشریم',
    subname: 'ترتیل ماندگار و لحن اصیل حجازی',
    bio: 'امام و خطیب پیشین مسجدالحرام با بیش از ۳۰ سال امامت و ترتیلی تند، روان و لحن ماندگار حجازی.',
    initials: 'س‌ش',
    avatarColor: 'bg-violet-700 text-white',
  },
  {
    id: 'mustafa_ismail',
    name: 'استاد مصطفی اسماعیل',
    subname: 'اکبر القراء مصر و الحان ملکوتی',
    bio: 'قاری اسطوره‌ای و نابغهٔ مقامات صوتی جهان اسلام؛ ترتیلی نادر و سرشار از معنویت و وقار قرآنی.',
    initials: 'م‌ا',
    avatarColor: 'bg-amber-800 text-white',
  },
  {
    id: 'faqih',
    name: 'شیخ محمد الفقیه',
    subname: 'ترتیل یمنی به روایت حفص از عاصم',
    bio: 'قاری سرشناس یمنی با ترتیلی خاشع و شمرده؛ تلاوت کامل قرآن کریم به روایت حفص از عاصم که به‌صورت فایل کامل هر سوره منتشر شده است.',
    initials: 'م‌ف',
    avatarColor: 'bg-lime-700 text-white',
  },
];

/** پیام قابل‌فهم برای شکست برنامه‌ریزی پخش از فایل کامل سوره */
const describeSurahFailure = (failure: SurahPlaybackFailure | null): string => {
  switch (failure) {
    case 'offline':
      return 'ارتباط اینترنت قطع است و فایل این سوره در حافظه آفلاین موجود نیست؛ لطفاً سوره را از بخش دانلودها دریافت کنید.';
    case 'size-mismatch':
      return 'فایل صوتی این سوره روی سرور با فایلی که زمان‌بندی آیه‌ها برایش ساخته شده یکسان نیست؛ پخش آیه‌به‌آیهٔ آن ممکن نیست.';
    case 'no-span':
      return 'زمان‌بندی این آیه در فایل سوره ثبت نشده است؛ آیهٔ دیگری را انتخاب کنید.';
    case 'no-url':
      return 'فایل صوتی این سوره برای این قاری یافت نشد.';
    default:
      return 'اطلاعات زمان‌بندی آیه‌های این سوره در دسترس نیست.';
  }
};

const REPEAT_OPTIONS = [
  { value: 1, label: '۱ بار' },
  { value: 2, label: '۲ بار' },
  { value: 3, label: '۳ بار' },
  { value: 5, label: '۵ بار' },
  { value: 10, label: '۱۰ بار' },
  { value: 999, label: 'پیوسته' },
];

const SPEEDS = [0.75, 1, 1.25, 1.5];

export const AudioPlayerBar: React.FC<AudioPlayerBarProps> = ({
  currentSurah,
  verses,
  activeVerseNumber,
  onSelectVerseToPlay,
  onClose,
  darkMode,
  onAutoAdvanceToNextSurah,
  onJumpToSurah,
  allSurahs = [],
  hasBottomNav = true,
  autoPlay = true,
  wordByWordEnabled = true,
  onActiveWordChange,
}) => {
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [selectedReciterId, setSelectedReciterId] = useState<ReciterId>(() => {
    try {
      const saved = localStorage.getItem('mobin_selected_reciter') ||
                    localStorage.getItem('quran_reciter') ||
                    loadAudioResumePosition()?.reciterId;
      if (saved && RECITERS.some((r) => r.id === saved)) {
        return saved as ReciterId;
      }
    } catch (e) {
      // ignore
    }
    return 'parhizgar';
  });
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [audioProgress, setAudioProgress] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [sourceIndex, setSourceIndex] = useState(() => {
    try {
      const saved = localStorage.getItem('mobin_selected_reciter') ||
                    localStorage.getItem('quran_reciter') ||
                    loadAudioResumePosition()?.reciterId;
      if (saved && RECITERS.some((r) => r.id === saved)) {
        return getWorkingSourceIndex(saved as ReciterId);
      }
    } catch (e) {
      // ignore
    }
    return getWorkingSourceIndex('parhizgar');
  });

  // تضمین ماندگاری انتخاب قاری در حافظه دائمی مرورگر
  useEffect(() => {
    try {
      localStorage.setItem('mobin_selected_reciter', selectedReciterId);
      localStorage.setItem('quran_reciter', selectedReciterId);
    } catch (e) {
      // ignore
    }
  }, [selectedReciterId]);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [wordTimingSegments, setWordTimingSegments] = useState<WordTimingSegment[] | null>(null);
  // منبع «فایل کامل سوره»: نقاط برش سورهٔ جاری و بازهٔ آیهٔ در حال پخش (برای نوار پیشرفت کل سوره)
  const [surahSegment, setSurahSegment] = useState<SurahSegmentData | null>(null);
  const [ayahSpan, setAyahSpan] = useState<{ startMs: number; endMs: number | null } | null>(null);
  // قاریان «آیه‌به‌آیه»: طول واقعی فایل آیه‌هایی که اندازه‌گیری شده‌اند و تخمین اولیه از روی زمان‌بندی واژه‌ها
  const [measuredDurations, setMeasuredDurations] = useState<(number | null)[]>([]);
  const [ayahPriors, setAyahPriors] = useState<(number | null)[] | null>(null);

  // مودال‌ها و کشوهای دسته‌بندی‌شده
  const [showReciterModal, setShowReciterModal] = useState(false);
  const [reciterSearchQuery, setReciterSearchQuery] = useState('');
  const [reciterDownloadId, setReciterDownloadId] = useState<ReciterId | null>(null);
  const [reciterDownloadProgress, setReciterDownloadProgress] = useState({ current: 0, total: 0 });
  const [reciterDownloadMessage, setReciterDownloadMessage] = useState<string | null>(null);
  const reciterDownloadCancelRef = useRef(false);
  const [currentSurahOfflineByReciter, setCurrentSurahOfflineByReciter] = useState<Record<string, { downloaded: number; total: number }>>({});
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [showQueueMenu, setShowQueueMenu] = useState(false);
  const [queueSearchQuery, setQueueSearchQuery] = useState('');
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);

  // حالت تکرار آیه
  const [repeatTarget, setRepeatTarget] = useState<number>(1);
  const [currentRepeatIndex, setCurrentRepeatIndex] = useState<number>(1);

  // تایمر خواب
  const [sleepTimer, setSleepTimer] = useState<{ mode: 'time' | 'verses'; value: number } | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [sleepShowNotice, setSleepShowNotice] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preloadAudioRef = useRef<HTMLAudioElement | null>(null);
  // مسیر پخش: مستقیم یا پروکسی سرور (برای شبکه‌هایی که دامنهٔ منبع صوت در آن‌ها فیلتر/کند است)
  const forceRouteRef = useRef<'direct' | 'proxy' | null>(null);
  const lastRouteKeyRef = useRef('');
  const currentRouteRef = useRef<{
    viaProxy: boolean;
    host: AudioSource['host'] | null;
    sourceIndex: number | null;
    reciterId: ReciterId | null;
    surahId: number | null;
    verseNumber: number | null;
  }>({
    viaProxy: false,
    host: null,
    sourceIndex: null,
    reciterId: null,
    surahId: null,
    verseNumber: null,
  });
  const triedRoutesRef = useRef<{ key: string; routes: Set<string> }>({ key: '', routes: new Set() });
  const handleAudioErrorRef = useRef<() => void>(() => {});
  const [retryNonce, setRetryNonce] = useState(0);
  const isPlayingRef = useRef(autoPlay);
  const activeBlobUrlRef = useRef<string | null>(null);
  const currentRawUrlRef = useRef<string | null>(null);
  const lastActiveWordKeyRef = useRef('');
  // پخش از «فایل کامل سوره»: بازهٔ آیهٔ جاری در فایل سوره (null = منبع آیه‌به‌آیه است)
  const surahPlaybackRef = useRef<{
    key: string;
    mode: 'seek' | 'slice';
    /** زمان فایل سوره (میلی‌ثانیه) متناظر با currentTime = 0 */
    offsetMs: number;
    startMs: number;
    endMs: number | null;
    /** مقدار currentTime برای شروع آیه */
    seekToSec: number;
  } | null>(null);
  const ayahBoundaryDoneRef = useRef('');
  const preferSeekRef = useRef(false);
  const finishAyahRef = useRef<
    (audio: HTMLAudioElement, span: NonNullable<typeof surahPlaybackRef.current>) => void
  >(() => {});
  // شمارهٔ آیه‌ای که پخش پیوسته (بدون توقف) از آیهٔ قبلی به آن رسیده است؛ در این حالت نباید به ابتدای آیه seek شود
  const continuousAdvanceVerseRef = useRef<number | null>(null);
  // آیه‌ای که فایل صوتی آن در تگ پیش‌بارگذاری در حال بارگذاری است (برای ثبت طول فایل، پیش از پخش)
  const preloadRouteRef = useRef<{ reciterId: ReciterId; surahId: number; verseNumber: number; url: string } | null>(null);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // نقاط برش سورهٔ جاری برای قاریانی که منبعشان «فایل کامل سوره» است (نوار پیشرفت کل سوره و تبدیل کلیک به آیه)
  useEffect(() => {
    let isCancelled = false;
    if (!isSurahLevelSource(getSourcesForReciter(selectedReciterId)[0])) {
      setSurahSegment(null);
      return;
    }
    loadSurahSegments(selectedReciterId, currentSurah.id).then((segment) => {
      if (!isCancelled) setSurahSegment(segment);
    });
    return () => {
      isCancelled = true;
    };
  }, [selectedReciterId, currentSurah.id]);

  /** طول کل سوره (میلی‌ثانیه) برای نوار پیشرفت؛ صفر یعنی داده‌ای در دسترس نیست */
  const surahTotalMs = useMemo(() => {
    if (!surahSegment) return 0;
    const known = getSurahDurationMs(surahSegment);
    if (known !== null) return known;
    // انتهای سوره نقطهٔ برش ندارد (سورهٔ شمس): کمی فراتر از آخرین نقطهٔ معلوم تخمین زده می‌شود
    const cuts = surahSegment.cuts;
    for (let i = cuts.length - 1; i >= 0; i--) {
      if (cuts[i] !== null) return Math.round((cuts[i] as number) * 1.05);
    }
    return 0;
  }, [surahSegment]);
  const surahEndIsEstimated = surahSegment !== null && getSurahDurationMs(surahSegment) === null;

  /** طول کل سوره با احتساب طول واقعی فایل، وقتی انتهای سوره نقطهٔ برش ندارد */
  const getSurahTotalMs = (): number => {
    if (!surahEndIsEstimated) return surahTotalMs;
    const audio = audioRef.current;
    const span = surahPlaybackRef.current;
    if (audio && span && span.mode === 'seek' && Number.isFinite(audio.duration) && audio.duration > 0) {
      return Math.max(surahTotalMs, span.offsetMs + audio.duration * 1000);
    }
    return surahTotalMs;
  };

  // طول فایل آیه‌های اندازه‌گیری‌شدهٔ سورهٔ جاری (ثبت‌شده هنگام پخش یا خوانده‌شده از کش آفلاین)
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => setMeasuredDurations(getMeasuredAyahDurations(selectedReciterId, currentSurah.id));
    refresh();
    // حداکثر هر ۱۲۰ میلی‌ثانیه یک‌بار به‌روزرسانی می‌شود (اندازه‌گیری گروهی فایل‌های دانلودشده باعث رندر پیاپی نمی‌شود)
    const unsubscribe = subscribeAyahDurations(() => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        refresh();
      }, 120);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [selectedReciterId, currentSurah.id]);

  // تخمین طول آیه‌ها از روی زمان‌بندی واژه‌ها (فقط قاریانی که فایل زمان‌بندی دارند و منبعشان آیه‌به‌آیه است)
  useEffect(() => {
    let isCancelled = false;
    setAyahPriors(null);
    const sources = getSourcesForReciter(selectedReciterId);
    if (isSurahLevelSource(sources[Math.min(sourceIndex, sources.length - 1)])) return;
    if (!hasWordTimingsForSource(selectedReciterId, sourceIndex)) return;
    loadAyahRecitationEnds(selectedReciterId, currentSurah.id, sourceIndex).then((ends) => {
      if (!isCancelled) setAyahPriors(ends);
    });
    return () => {
      isCancelled = true;
    };
  }, [selectedReciterId, currentSurah.id, sourceIndex]);

  // سورهٔ دانلودشده: طول همهٔ فایل‌های آیه از همان کش آفلاین خوانده می‌شود (بدون شبکه و بدون حذف هیچ فایلی)
  useEffect(() => {
    const sources = getSourcesForReciter(selectedReciterId);
    if (isSurahLevelSource(sources[Math.min(sourceIndex, sources.length - 1)])) return;
    const controller = new AbortController();
    let isCancelled = false;
    isSurahAudioCached(selectedReciterId, currentSurah.id)
      .then((cached) => {
        if (!cached || isCancelled) return undefined;
        return measureCachedAyahDurations(selectedReciterId, currentSurah.id, currentSurah.versesCount, {
          signal: controller.signal,
          letterCount: getLetterCountOrNull,
        });
      })
      .catch(() => {
        // اندازه‌گیری نشد؛ نوار پیشرفت با تخمین کار می‌کند
      });
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [selectedReciterId, currentSurah.id, currentSurah.versesCount, sourceIndex]);

  useEffect(() => {
    lastActiveWordKeyRef.current = '';
    if (!wordByWordEnabled) onActiveWordChange?.(null);
  }, [wordByWordEnabled, onActiveWordChange]);

  // پخش فوری هنگام تپ روی آیکون پخش آیه
  useEffect(() => {
    if (activeVerseNumber !== null && autoPlay) {
      setIsPlaying(true);
      isPlayingRef.current = true;
    }
  }, [activeVerseNumber, autoPlay]);

  // اعمال پیش‌فرض تایمر خواب از تنظیمات ذخیره‌شده
  useEffect(() => {
    const prefs = loadSleepTimerPrefs();
    if (prefs) {
      setSleepTimer(prefs);
      if (prefs.mode === 'time') setSleepRemainingSec(prefs.value * 60);
    }
  }, []);

  // ذخیرهٔ انتخاب تایمر خواب
  useEffect(() => {
    if (sleepTimer) {
      saveSleepTimerPrefs(sleepTimer);
    }
  }, [sleepTimer]);

  // هشدار تایمر خواب پس از اتمام: خودکار پنهان شود
  useEffect(() => {
    if (!sleepShowNotice) return;
    const t = window.setTimeout(() => setSleepShowNotice(false), 4000);
    return () => window.clearTimeout(t);
  }, [sleepShowNotice]);

  // تایمر خواب بر حسب زمان
  useEffect(() => {
    if (!sleepTimer || sleepTimer.mode !== 'time') return;
    if (sleepRemainingSec === null || sleepRemainingSec <= 0) return;
    if (!isPlaying) return;

    const interval = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (audioRef.current) audioRef.current.pause();
          setIsPlaying(false);
          setSleepTimer(null);
          setSleepShowNotice(true);
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [sleepTimer, sleepRemainingSec, isPlaying]);

  const currentReciter = RECITERS.find((r) => r.id === selectedReciterId) || RECITERS[0];
  const currentPlayingVerseNumber = activeVerseNumber || (verses.length > 0 ? verses[0].verseNumber : 1);
  const currentSources = getSourcesForReciter(selectedReciterId);

  /** تعداد حروف آیه (برای تخمین مرز آیاتی که نقطهٔ برش ندارند) */
  const getLetterCount = (verseNumber: number): number => {
    const verse = verses.find((v) => v.verseNumber === verseNumber);
    if (!verse) return 1;
    return Math.max(1, countArabicLetters(verse.textArabic));
  };
  /** تعداد حروف آیه، یا null اگر متن آیه در دسترس نباشد (برای ثبت در کنار طول فایل) */
  const getLetterCountOrNull = (verseNumber: number): number | null => {
    const verse = verses.find((v) => v.verseNumber === verseNumber);
    if (!verse) return null;
    const letters = countArabicLetters(verse.textArabic);
    return letters > 0 ? letters : null;
  };
  const currentAudioSource = currentSources[Math.min(sourceIndex, currentSources.length - 1)];
  const isPerAyahSource = !isSurahLevelSource(currentAudioSource);

  /** همهٔ آیه‌های اندازه‌گیری‌شدهٔ قاری جاری (در همهٔ سوره‌ها) برای کالیبره‌کردن تخمین طول آیه‌ها */
  const reciterFitPoints = useMemo<AyahFitPoint[]>(
    () => (isPerAyahSource ? getReciterFitPoints(selectedReciterId) : []),
    [isPerAyahSource, selectedReciterId, measuredDurations]
  );

  /** خط زمانی کل سوره برای قاریان «آیه‌به‌آیه» (null برای منبع «فایل کامل سوره») */
  const ayahTimeline = useMemo<AyahTimeline | null>(() => {
    if (!isPerAyahSource) return null;
    const verseCount = currentSurah.versesCount || verses.length;
    if (verseCount < 1) return null;
    const knownVerses = new Set(verses.map((v) => v.verseNumber));
    const letterCounts: number[] = [];
    for (let verseNumber = 1; verseNumber <= verseCount; verseNumber++) {
      // آیه‌ای که متنش در دسترس نیست با تعداد حروف پیش‌فرض تخمین زده می‌شود
      letterCounts.push(knownVerses.has(verseNumber) ? getLetterCount(verseNumber) : 0);
    }
    return buildAyahTimeline({
      verseCount,
      letterCounts,
      measured: measuredDurations,
      priors: ayahPriors,
      fitPoints: reciterFitPoints,
    });
  }, [isPerAyahSource, currentSurah.versesCount, verses, measuredDurations, ayahPriors, reciterFitPoints]);

  useEffect(() => {
    let cancelled = false;
    setWordTimingSegments(null);
    lastActiveWordKeyRef.current = '';
    onActiveWordChange?.(null);

    if (!wordByWordEnabled) return;
    if (!hasWordTimingsForSource(selectedReciterId, sourceIndex)) return;

    loadWordTimingSegments(selectedReciterId, currentSurah.id, currentPlayingVerseNumber, sourceIndex).then((segments) => {
      if (!cancelled) setWordTimingSegments(segments);
    });

    return () => {
      cancelled = true;
    };
  }, [currentSurah.id, currentPlayingVerseNumber, selectedReciterId, sourceIndex, wordByWordEnabled, onActiveWordChange]);

  // Media Session API — کنترل از قفل صفحه / اعلان
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    navigator.mediaSession.metadata = new MediaMetadata({
      title: `آیه ${currentPlayingVerseNumber} — ${currentSurah.namePersian || currentSurah.nameArabic}`,
      artist: currentReciter.name,
      album: 'قرآن مبین',
    });

    navigator.mediaSession.setActionHandler('play', () => togglePlay());
    navigator.mediaSession.setActionHandler('pause', () => togglePlay());
    navigator.mediaSession.setActionHandler('previoustrack', () => handlePrevVerse());
    navigator.mediaSession.setActionHandler('nexttrack', () => handleNextVerse());
  }, [currentSurah.id, currentPlayingVerseNumber, currentReciter.name, isPlaying]);

  // ذخیره آخرین موقعیت پخش جهت بازیابی
  useEffect(() => {
    if (currentPlayingVerseNumber) {
      saveAudioResumePosition({
        surahId: currentSurah.id,
        verseNumber: currentPlayingVerseNumber,
        reciterId: selectedReciterId,
        playbackRate,
        updatedAt: Date.now(),
      });
    }
  }, [currentSurah.id, currentPlayingVerseNumber, selectedReciterId, playbackRate]);

  // تبدیل آدرس صوتی به URL قابل پخش با اولویت قطعی کش آفلاین
  const resolvePlayableUrl = async (
    reciterId: ReciterId,
    surahId: number,
    verseNumber: number,
    targetSourceIndex: number,
    forcedRoute: 'direct' | 'proxy' | null = null
  ): Promise<{
    url: string;
    isOffline: boolean;
    sourceIndex: number;
    reciterId: ReciterId;
    viaProxy?: boolean;
    host?: AudioSource['host'] | null;
  }> => {
    // ۱. بررسی فوری کش آفلاین برای قاری انتخابی کاربر
    const cached = await getCachedAudioBlobUrl(reciterId, surahId, verseNumber);
    if (cached) {
      return { url: cached.blobUrl, isOffline: true, sourceIndex: cached.sourceIndex, reciterId: cached.reciterId };
    }

    // بررسی اتصال اینترنت
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    // ۲. در صورت آنلاین بودن، پخش آنلاین مستقیم قاری انتخابی کاربر (بدون پرش یا بازگشت به قاری دانلودشده قبلی)
    if (isOnline) {
      const resolved = resolveAudioSource(reciterId, surahId, verseNumber, targetSourceIndex);
      if (!resolved) {
        return { url: '', isOffline: false, sourceIndex: targetSourceIndex, reciterId };
      }
      const viaProxy = forcedRoute ? forcedRoute === 'proxy' : shouldUseProxy(resolved.source.host);
      return {
        url: viaProxy ? getProxiedAudioUrl(resolved.url) : resolved.url,
        isOffline: false,
        sourceIndex: resolved.sourceIndex,
        reciterId,
        viaProxy,
        host: resolved.source.host,
      };
    }

    // ۳. در صورت قطع ارتباط شبکه، فایل آفلاین برای این قاری انتخابی یافت نشده است
    return { url: '', isOffline: true, sourceIndex: targetSourceIndex, reciterId };
  };

  // بارگذاری فایل صوتی هنگام تغییر آیه، قاری یا سوره
  useEffect(() => {
    let isCancelled = false;
    let watchdog: number | undefined;
    let detachReady: (() => void) | null = null;
    let detachMetadata: (() => void) | null = null;

    // مسیر اجباری فقط برای همین آیه معتبر است؛ با عوض‌شدن آیه/قاری ریست می‌شود
    const routeKey = `${currentSurah.id}:${currentPlayingVerseNumber}:${selectedReciterId}`;
    if (lastRouteKeyRef.current !== routeKey) {
      lastRouteKeyRef.current = routeKey;
      forceRouteRef.current = null;
      preferSeekRef.current = false;
    }
    const forcedRoute = forceRouteRef.current;
    forceRouteRef.current = null;

    // پیام «در حال امتحان مسیر جایگزین» را پاک نکن؛ فقط خطاهای قبلی پاک شوند
    if (!forcedRoute) setPlaybackError(null);
    // در پخش پیوسته (رسیدن طبیعی به آیهٔ بعدی) نشانگر بارگذاری نمایش داده نمی‌شود
    if (continuousAdvanceVerseRef.current !== currentPlayingVerseNumber) setIsLoadingAudio(true);

    const sources = getSourcesForReciter(selectedReciterId);
    const baseSource = sources[Math.min(sourceIndex, sources.length - 1)];
    const surahLevel = isSurahLevelSource(baseSource);

    const startPlayback = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (isPlayingRef.current) {
        const p = audio.play();
        if (p !== undefined) {
          p.then(() => {
            if (isCancelled) return;
            setIsPlaying(true);
            setIsLoadingAudio(false);
            setPlaybackError(null);
          }).catch((err) => {
            if (err?.name === 'AbortError') return;
            console.warn('Audio playback error:', err);
            setIsLoadingAudio(false);
            if (audioRef.current?.error) {
              handleAudioErrorRef.current();
            }
          });
        }
      } else {
        setIsLoadingAudio(false);
      }
    };

    // نگهبان زمان: در شبکه‌های فیلترشده اتصال اغلب خطا نمی‌دهد و فقط معطل می‌ماند.
    // seek روی فایل بزرگ سوره در شبکهٔ کند ممکن است طولانی شود؛ تا تکمیل seek (با سقف) صبر می‌کنیم.
    const armWatchdog = (ms: number) => {
      window.clearTimeout(watchdog);
      let seekWaits = 0;
      const check = () => {
        if (isCancelled) return;
        const el = audioRef.current;
        if (!el || el.readyState >= 2) return;
        if (el.seeking && seekWaits < 4) {
          seekWaits++;
          watchdog = window.setTimeout(check, ms);
          return;
        }
        handleAudioErrorRef.current();
      };
      watchdog = window.setTimeout(check, ms);
    };

    if (surahLevel) {
      // منبع «فایل کامل سوره»: آیه با نقاط برش از داخل فایل سوره پخش می‌شود
      const letterCount = getLetterCount;

      const seekToAyahStart = () => {
        const audio = audioRef.current;
        const span = surahPlaybackRef.current;
        if (!audio || !span) return;
        // پخش پیوسته: اگر صدا به‌طور طبیعی از آیهٔ قبلی به این آیه رسیده است، به عقب برنگرد (تکرار تکهٔ آیه)
        const isContinuation = continuousAdvanceVerseRef.current === currentPlayingVerseNumber;
        continuousAdvanceVerseRef.current = null;
        if (isContinuation && !audio.paused && span.offsetMs + audio.currentTime * 1000 >= span.startMs - 5) return;
        try {
          audio.currentTime = span.seekToSec;
        } catch {
          // metadata not ready yet
        }
      };

      planSurahPlayback({
        reciterId: selectedReciterId,
        source: baseSource,
        sourceIndex,
        surahId: currentSurah.id,
        verseNumber: currentPlayingVerseNumber,
        route: forcedRoute,
        letterCount,
        preferSeek: preferSeekRef.current,
      }).then(({ plan, failure }) => {
        if (isCancelled || !audioRef.current) return;
        const audio = audioRef.current;

        if (!plan) {
          surahPlaybackRef.current = null;
          setAyahSpan(null);
          audioRef.current?.pause();
          setIsPlaying(false);
          setIsLoadingAudio(false);
          setPlaybackError(describeSurahFailure(failure));
          return;
        }

        surahPlaybackRef.current = {
          key: routeKey,
          mode: plan.mode,
          offsetMs: plan.offsetMs,
          startMs: plan.startMs,
          endMs: plan.endMs,
          seekToSec: Math.max(0, (plan.startMs - plan.offsetMs) / 1000),
        };
        ayahBoundaryDoneRef.current = '';
        setAyahSpan({ startMs: plan.startMs, endMs: plan.endMs });
        setPlaybackNotice(
          plan.approximate
            ? `نقطهٔ برش دقیقی برای این بخش ثبت نشده است؛ زمان‌بندی آیات ${toPersianDigits(plan.firstVerse)} تا ${toPersianDigits(plan.lastVerse)} تقریبی است.`
            : null
        );

        currentRawUrlRef.current = plan.url;
        currentRouteRef.current = {
          viaProxy: plan.viaProxy,
          host: plan.host,
          sourceIndex: plan.sourceIndex,
          reciterId: selectedReciterId,
          surahId: currentSurah.id,
          verseNumber: currentPlayingVerseNumber,
        };

        const oldBlob = activeBlobUrlRef.current;
        activeBlobUrlRef.current = plan.blobUrl;

        // اگر همین فایل سوره از قبل بارگذاری شده، فقط به ابتدای آیه seek می‌کنیم (بدون بارگذاری دوباره)
        const sameSource =
          !audio.error &&
          audio.readyState >= 1 &&
          audio.src === new URL(plan.url, window.location.href).href;

        if (sameSource) {
          seekToAyahStart();
        } else {
          audio.src = plan.url;
          audio.playbackRate = playbackRate;
          audio.addEventListener('loadedmetadata', seekToAyahStart, { once: true });
          detachMetadata = () => audio.removeEventListener('loadedmetadata', seekToAyahStart);

          // نگهبان زمان: در شبکه‌های فیلترشده اتصال اغلب خطا نمی‌دهد و فقط معطل می‌ماند
          if (!plan.url.startsWith('blob:')) {
            const onReady = () => {
              window.clearTimeout(watchdog);
              // اگر پخش با پروکسی موفق شد، برای آیه‌های بعدی هم همین مسیر انتخاب می‌شود
              if (plan.viaProxy && plan.host) markProxyWorking(plan.host);
            };
            const readyEvents = ['loadeddata', 'canplay', 'playing', 'seeked'];
            readyEvents.forEach((event) => audio.addEventListener(event, onReady, { once: true }));
            detachReady = () => readyEvents.forEach((event) => audio.removeEventListener(event, onReady));
            armWatchdog(plan.viaProxy ? 15000 : 7000);
          }
        }

        // رهاسازی با تاخیر آدرس قبلی جهت جلوگیری از خطای ناگهانی پخش
        if (oldBlob && oldBlob !== plan.url) {
          revokeBlobLater(oldBlob);
        }

        startPlayback();

        // پیش‌دریافت تکهٔ آیهٔ بعدی تا تعویض آیه بدون مکث شبکه انجام شود (فقط برش بایتی آنلاین)
        if (plan.mode === 'slice' && !plan.isOffline && isPlayingRef.current) {
          const nextVerseNumber = currentPlayingVerseNumber + 1;
          if (nextVerseNumber <= currentSurah.versesCount) {
            prefetchSurahPlayback({
              reciterId: selectedReciterId,
              source: baseSource,
              sourceIndex,
              surahId: currentSurah.id,
              verseNumber: nextVerseNumber,
              route: plan.viaProxy ? 'proxy' : 'direct',
              letterCount,
              preferSeek: preferSeekRef.current,
            });
          }
        }
      });
    } else {
      surahPlaybackRef.current = null;
      ayahBoundaryDoneRef.current = '';
      setAyahSpan(null);
      setPlaybackNotice(null);

      resolvePlayableUrl(
        selectedReciterId,
        currentSurah.id,
        currentPlayingVerseNumber,
        sourceIndex,
        forcedRoute
      ).then(({ url: playableUrl, sourceIndex: matchedIndex, viaProxy, host }) => {
        if (isCancelled || !audioRef.current) return;

        if (!playableUrl) {
          setIsPlaying(false);
          setIsLoadingAudio(false);
          const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
          if (!isOnline) {
            setPlaybackError(`صوت آیه ${toPersianDigits(currentPlayingVerseNumber)} در حافظه آفلاین موجود نیست؛ لطفاً سوره را از بخش دانلودها دریافت کنید.`);
          } else {
            setPlaybackError(`فایل صوتی آیه ${toPersianDigits(currentPlayingVerseNumber)} برای این قاری یافت نشد.`);
          }
          return;
        }

        currentRawUrlRef.current = playableUrl;
        currentRouteRef.current = {
          viaProxy: !!viaProxy,
          host: host ?? null,
          sourceIndex: matchedIndex,
          reciterId: selectedReciterId,
          surahId: currentSurah.id,
          verseNumber: currentPlayingVerseNumber,
        };

        if (matchedIndex !== sourceIndex) {
          setWorkingSourceIndex(selectedReciterId, matchedIndex);
        }

        const oldBlob = activeBlobUrlRef.current;
        if (playableUrl.startsWith('blob:')) {
          activeBlobUrlRef.current = playableUrl;
        } else {
          activeBlobUrlRef.current = null;
        }

        audioRef.current.src = playableUrl;
        audioRef.current.playbackRate = playbackRate;

        // نگهبان زمان: در شبکه‌های فیلترشده اتصال اغلب خطا نمی‌دهد و فقط معطل می‌ماند
        if (!playableUrl.startsWith('blob:')) {
          const el = audioRef.current;
          const onReady = () => {
            window.clearTimeout(watchdog);
            // اگر پخش با پروکسی موفق شد، برای آیه‌های بعدی هم همین مسیر انتخاب می‌شود
            if (viaProxy && host) markProxyWorking(host);
          };
          el.addEventListener('loadeddata', onReady, { once: true });
          el.addEventListener('canplay', onReady, { once: true });
          detachReady = () => {
            el.removeEventListener('loadeddata', onReady);
            el.removeEventListener('canplay', onReady);
          };
          armWatchdog(viaProxy ? 15000 : 7000);
        }

        // رهاسازی با تاخیر آدرس قبلی جهت جلوگیری از خطای ناگهانی پخش
        if (oldBlob && oldBlob !== playableUrl) {
          revokeBlobLater(oldBlob);
        }

        startPlayback();
      });
    }

    // پیش‌بارگذاری هوشمند آیه بعدی جهت پخش پیوسته (فقط برای منابع آیه‌به‌آیه)
    const nextVerseNum = currentPlayingVerseNumber + 1;
    const hasNext = verses.some((v) => v.verseNumber === nextVerseNum) || nextVerseNum <= currentSurah.versesCount;
    if (!surahLevel && hasNext && preloadAudioRef.current) {
      resolvePlayableUrl(
        selectedReciterId,
        currentSurah.id,
        nextVerseNum,
        sourceIndex
      ).then(({ url: nextUrl }) => {
        if (preloadAudioRef.current && !isCancelled && nextUrl && !nextUrl.startsWith('blob:')) {
          preloadRouteRef.current = {
            reciterId: selectedReciterId,
            surahId: currentSurah.id,
            verseNumber: nextVerseNum,
            url: nextUrl,
          };
          preloadAudioRef.current.src = nextUrl;
          preloadAudioRef.current.load();
        }
      });
    }

    return () => {
      isCancelled = true;
      window.clearTimeout(watchdog);
      detachReady?.();
      detachMetadata?.();
    };
    // sourceIndex و retryNonce عمداً در وابستگی‌ها هستند؛ بدون آن‌ها سرور/مسیر جایگزین هرگز بارگذاری نمی‌شد
  }, [currentSurah.id, currentPlayingVerseNumber, selectedReciterId, sourceIndex, retryNonce]);

  // اعمال سرعت پخش
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      setIsLoadingAudio(false);
    } else {
      setPlaybackError(null);
      setIsLoadingAudio(true);
      const p = audioRef.current.play();
      if (p !== undefined) {
        p.then(() => {
          setIsPlaying(true);
          setIsLoadingAudio(false);
        }).catch((err) => {
          if (err?.name === 'AbortError') return;
          console.warn('Audio playback error:', err);
          setIsPlaying(false);
          setIsLoadingAudio(false);
          handleAudioError();
        });
      } else {
        setIsPlaying(true);
        setIsLoadingAudio(false);
      }
    }
  };

  const handleNextVerse = (continuous = false) => {
    continuousAdvanceVerseRef.current = continuous ? currentPlayingVerseNumber + 1 : null;
    const currentIndex = verses.findIndex((v) => v.verseNumber === currentPlayingVerseNumber);
    if (currentIndex !== -1 && currentIndex < verses.length - 1) {
      setCurrentRepeatIndex(1);
      setPlaybackError(null);
      if (!continuous) setIsLoadingAudio(true);
      onSelectVerseToPlay(verses[currentIndex + 1].verseNumber);
    } else if (currentIndex !== -1 && currentIndex === verses.length - 1) {
      if (onAutoAdvanceToNextSurah) {
        setCurrentRepeatIndex(1);
        setPlaybackError(null);
        setIsLoadingAudio(true);
        onAutoAdvanceToNextSurah();
      } else {
        setCurrentRepeatIndex(1);
        setIsLoadingAudio(false);
        setPlaybackError('پایان آیات این سوره.');
      }
    } else {
      // پشتیبانی در صورت عدم تطابق موقت آرایه verses با سوره جاری
      const nextNum = currentPlayingVerseNumber + 1;
      if (nextNum <= currentSurah.versesCount) {
        setCurrentRepeatIndex(1);
        setPlaybackError(null);
        if (!continuous) setIsLoadingAudio(true);
        onSelectVerseToPlay(nextNum);
      } else if (onAutoAdvanceToNextSurah) {
        setCurrentRepeatIndex(1);
        setPlaybackError(null);
        setIsLoadingAudio(true);
        onAutoAdvanceToNextSurah();
      }
    }
  };

  const handlePrevVerse = () => {
    continuousAdvanceVerseRef.current = null;
    const currentIndex = verses.findIndex((v) => v.verseNumber === currentPlayingVerseNumber);
    if (currentIndex > 0) {
      setCurrentRepeatIndex(1);
      setPlaybackError(null);
      setIsLoadingAudio(true);
      onSelectVerseToPlay(verses[currentIndex - 1].verseNumber);
    }
  };

  /**
   * پایان آیه: تکرار آیه، تایمر خواب و رفتن به آیهٔ بعدی.
   * continuous یعنی پخش «فایل کامل سوره» بدون توقف ادامه دارد و صدا نباید متوقف شود.
   */
  const advanceAfterAyah = (continuous: boolean) => {
    if (repeatTarget > 1) {
      if (repeatTarget >= 999 || currentRepeatIndex < repeatTarget) {
        setCurrentRepeatIndex((prev) => prev + 1);
        if (audioRef.current) {
          const span = surahPlaybackRef.current;
          ayahBoundaryDoneRef.current = '';
          audioRef.current.currentTime = span ? span.seekToSec : 0;
          setIsLoadingAudio(true);
          audioRef.current.play().catch(() => {});
        }
        return;
      }
    }

    if (sleepTimer && sleepTimer.mode === 'verses') {
      const next = { ...sleepTimer, value: sleepTimer.value - 1 };
      if (next.value <= 0) {
        if (audioRef.current) audioRef.current.pause();
        setIsPlaying(false);
        setIsLoadingAudio(false);
        setSleepTimer(null);
        setSleepShowNotice(true);
        return;
      }
      setSleepTimer(next);
      saveSleepTimerPrefs(next);
    }

    setCurrentRepeatIndex(1);
    handleNextVerse(continuous);
  };

  /** پایان طبیعی فایل صوتی (رویداد ended) */
  const handleAudioEnded = () => advanceAfterAyah(false);

  /**
   * رسیدن به مرز پایان آیه در «فایل کامل سوره».
   * در حالت seek (کل فایل سوره بارگذاری است) صدا متوقف نمی‌شود و پخش پیوسته ادامه می‌یابد؛
   * در حالت slice (سوره‌های VBR) برای تعویض تکه، صدا متوقف می‌شود.
   */
  const finishAyah = (audio: HTMLAudioElement, span: NonNullable<typeof surahPlaybackRef.current>) => {
    ayahBoundaryDoneRef.current = span.key;
    const isLastAyah = currentPlayingVerseNumber >= currentSurah.versesCount;
    const continuous = span.mode === 'seek' && !isLastAyah;
    if (!continuous) audio.pause();
    advanceAfterAyah(continuous);
  };
  finishAyahRef.current = finishAyah;

  // منبع «فایل کامل سوره»: رویداد timeupdate حدوداً هر ۲۵۰ میلی‌ثانیه رخ می‌دهد و برای تشخیص به‌موقع مرز آیه کافی نیست؛
  // با این پایش، تغییر آیه در همان لحظهٔ عبور از مرز انجام می‌شود تا تکهٔ ابتدای آیهٔ بعدی پیش از تغییر وضعیت شنیده نشود.
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      const span = surahPlaybackRef.current;
      if (!audio || !span || audio.paused || audio.seeking || span.endMs === null) return;
      if (ayahBoundaryDoneRef.current === span.key) return;
      if (span.offsetMs + audio.currentTime * 1000 < span.endMs) return;
      finishAyahRef.current(audio, span);
    }, 20);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio) return;

    // منبع «فایل کامل سوره»: زمان جاری در فایل سوره و پایان آیه با نقطهٔ برش سنجیده می‌شود
    const span = surahPlaybackRef.current;
    const fileTimeMs = span ? span.offsetMs + audio.currentTime * 1000 : audio.currentTime * 1000;

    if (span) {
      // نوار پیشرفت، کل سوره را نشان می‌دهد (نه فقط آیهٔ جاری)
      const totalMs = getSurahTotalMs();
      if (totalMs > 0) {
        setAudioProgress(Math.min(100, Math.max(0, (fileTimeMs / totalMs) * 100)));
      }
      if (!audio.seeking && span.endMs !== null && fileTimeMs >= span.endMs && ayahBoundaryDoneRef.current !== span.key) {
        finishAyahRef.current(audio, span);
        return;
      }
    } else if (ayahTimeline && ayahTimeline.totalMs > 0) {
      // منبع آیه‌به‌آیه: نوار پیشرفت، کل سوره را نشان می‌دهد (ابتدای آیهٔ جاری + زمان فعلی در فایل همان آیه)
      const positionMs = getTimelinePositionMs(ayahTimeline, currentPlayingVerseNumber, audio.currentTime * 1000);
      setAudioProgress(Math.min(100, Math.max(0, (positionMs / ayahTimeline.totalMs) * 100)));
    } else if (audio.duration) {
      const progress = (audio.currentTime / audio.duration) * 100;
      setAudioProgress(progress);
    }

    const route = currentRouteRef.current;
    const activeRange = wordByWordEnabled
      && hasWordTimingsForSource(selectedReciterId, route.sourceIndex)
      && route.reciterId === selectedReciterId
      && route.surahId === currentSurah.id
      && route.verseNumber === currentPlayingVerseNumber
      ? findActiveWordRange(
          selectedReciterId,
          wordTimingSegments,
          currentSurah.id,
          currentPlayingVerseNumber,
          fileTimeMs
        )
      : null;
    const activeKey = activeRange
      ? `${activeRange.surahId}:${activeRange.verseNumber}:${activeRange.wordStartIndex}:${activeRange.wordEndIndex}`
      : '';
    if (activeKey !== lastActiveWordKeyRef.current) {
      lastActiveWordKeyRef.current = activeKey;
      onActiveWordChange?.(activeRange);
    }
  };

  // با تغییر آیه/سوره/قاری، نوار پیشرفت بلافاصله روی ابتدای آیهٔ جدید قرار می‌گیرد (نه اینکه تا رویداد timeupdate صبر کند)
  const timelineSnapKeyRef = useRef('');
  useEffect(() => {
    if (!ayahTimeline || ayahTimeline.totalMs <= 0) return;
    const key = `${selectedReciterId}:${currentSurah.id}:${currentPlayingVerseNumber}`;
    if (timelineSnapKeyRef.current === key) return;
    timelineSnapKeyRef.current = key;
    const index = currentPlayingVerseNumber - 1;
    if (index < 0 || index >= ayahTimeline.verseCount) return;
    setAudioProgress((ayahTimeline.starts[index] / ayahTimeline.totalMs) * 100);
  }, [ayahTimeline, selectedReciterId, currentSurah.id, currentPlayingVerseNumber]);

  /**
   * نوار پیشرفت کل سوره: آیهٔ زیر نقطهٔ کلیک انتخاب می‌شود و پخش از ابتدای همان آیه انجام می‌گیرد.
   * وضعیت پخش/مکث حفظ می‌شود (مانند دکمه‌های آیهٔ بعد/قبل).
   * offsetSec فقط برای منابع آیه‌به‌آیه است: کلیک روی آیهٔ جاری به همان نقطه در فایل آیه می‌برد.
   */
  const selectAyahFromSlider = (verseNumber: number, offsetSec?: number) => {
    const audio = audioRef.current;
    const span = surahPlaybackRef.current;
    continuousAdvanceVerseRef.current = null;
    setCurrentRepeatIndex(1);
    setPlaybackError(null);
    if (audio && verseNumber === currentPlayingVerseNumber && (span || offsetSec !== undefined)) {
      ayahBoundaryDoneRef.current = '';
      try {
        if (span) {
          // منبع «فایل کامل سوره»: همان آیهٔ جاری، بازگشت به ابتدای آیه
          audio.currentTime = span.seekToSec;
        } else {
          // منبع آیه‌به‌آیه: پرش به همان نقطه در فایل آیهٔ جاری
          const limit = Number.isFinite(audio.duration) && audio.duration > 0
            ? Math.max(0, audio.duration - 0.05)
            : Math.max(0, offsetSec as number);
          audio.currentTime = Math.min(Math.max(0, offsetSec as number), limit);
        }
      } catch {
        // metadata not ready yet
      }
      return;
    }
    setIsLoadingAudio(true);
    onSelectVerseToPlay(verseNumber);
  };

  /** ثبت طول واقعی فایل آیهٔ در حال پخش (برای نوار پیشرفت کل سوره) */
  const recordCurrentAudioDuration = (audio: HTMLAudioElement) => {
    const route = currentRouteRef.current;
    if (!route.reciterId || route.surahId === null || route.verseNumber === null) return;
    // رویدادِ فایل قبلی (پس از تعویض سریع آیه) نباید به آیهٔ جدید نسبت داده شود
    const rawUrl = currentRawUrlRef.current;
    if (!rawUrl || audio.src !== new URL(rawUrl, window.location.href).href) return;
    const sources = getSourcesForReciter(route.reciterId);
    if (isSurahLevelSource(sources[Math.min(route.sourceIndex ?? 0, sources.length - 1)])) return;
    const letters = route.reciterId === selectedReciterId && route.surahId === currentSurah.id
      ? getLetterCountOrNull(route.verseNumber)
      : null;
    recordAyahDuration(route.reciterId, route.surahId, route.verseNumber, audio.duration * 1000, letters);
  };

  /** ثبت طول فایل آیهٔ بعدی که در تگ پیش‌بارگذاری بارگذاری شده است */
  const recordPreloadedAudioDuration = (audio: HTMLAudioElement) => {
    const route = preloadRouteRef.current;
    if (!route || audio.src !== new URL(route.url, window.location.href).href) return;
    const letters = route.reciterId === selectedReciterId && route.surahId === currentSurah.id
      ? getLetterCountOrNull(route.verseNumber)
      : null;
    recordAyahDuration(route.reciterId, route.surahId, route.verseNumber, audio.duration * 1000, letters);
  };

  // مدیریت خطای پخش با اولویت قطعی کش آفلاین و چرخش بین سرورها
  const handleAudioError = async () => {
    setIsLoadingAudio(false);

    // منبع «فایل کامل سوره»: ابتدا در صورت شکست برش بایتی، seek زمانی؛ سپس مسیر دیگر (مستقیم ↔ پروکسی)
    const errorSources = getSourcesForReciter(selectedReciterId);
    if (isSurahLevelSource(errorSources[Math.min(sourceIndex, errorSources.length - 1)])) {
      const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const reciterName = RECITER_NAMES[selectedReciterId] || selectedReciterId;
      const route = currentRouteRef.current;
      const triedKey = `${currentSurah.id}:${currentPlayingVerseNumber}:${selectedReciterId}`;
      if (triedRoutesRef.current.key !== triedKey) {
        triedRoutesRef.current = { key: triedKey, routes: new Set() };
      }
      triedRoutesRef.current.routes.add(route.viaProxy ? 'proxy' : 'direct');
      const otherRoute: 'direct' | 'proxy' = route.viaProxy ? 'direct' : 'proxy';

      if (isOnline && surahPlaybackRef.current?.mode === 'slice' && !preferSeekRef.current) {
        preferSeekRef.current = true;
        forceRouteRef.current = route.viaProxy ? 'proxy' : 'direct';
        setIsLoadingAudio(true);
        setRetryNonce((n) => n + 1);
        return;
      }

      if (isOnline && !triedRoutesRef.current.routes.has(otherRoute)) {
        forceRouteRef.current = otherRoute;
        setIsLoadingAudio(true);
        setPlaybackError(
          otherRoute === 'proxy'
            ? 'اتصال مستقیم به منبع صوت برقرار نشد؛ در حال امتحان مسیر جایگزین از طریق سرور برنامه…'
            : 'در حال امتحان مسیر مستقیم…'
        );
        setRetryNonce((n) => n + 1);
        return;
      }

      if (!isOnline) {
        setIsPlaying(false);
        const anyCached = await getAnyCachedAudioBlobUrl(currentSurah.id, currentPlayingVerseNumber);
        if (anyCached) {
          const altReciterName = RECITER_NAMES[anyCached.reciterId] || anyCached.reciterId;
          setPlaybackError(`ارتباط اینترنت قطع است و صوت «${reciterName}» برای این سوره دانلود نشده است. (صوت «${altReciterName}» به‌صورت آفلاین موجود است و می‌توانید آن را از لیست قاری‌ها انتخاب کنید).`);
        } else {
          setPlaybackError(`ارتباط اینترنت قطع است و فایل آفلاین سورهٔ ${currentSurah.nameArabic} با صوت «${reciterName}» یافت نشد. لطفاً سوره را از بخش دانلودها دریافت کنید.`);
        }
        return;
      }

      const mediaCode = audioRef.current?.error ? (audioRef.current.error as MediaError).code : null;
      const kind = classifyAudioError(mediaCode, navigator.onLine);
      const failedIndex = Math.min(route.sourceIndex ?? sourceIndex, errorSources.length - 1);
      logAudioError({
        surahId: currentSurah.id,
        verseNumber: currentPlayingVerseNumber,
        reciterId: selectedReciterId,
        sourceIndex: failedIndex,
        sourceName: errorSources[failedIndex].name,
        kind,
        message: describeAudioError(kind),
        url: currentRawUrlRef.current ?? '',
      });
      setIsPlaying(false);
      setPlaybackError('پخش صوت این سوره از منبع mp3quran.net ممکن نشد؛ اتصال اینترنت را بررسی کنید (اگر فیلترشکن روشن است، خاموش یا عوض کنید) و «تلاش مجدد» را بزنید.');
      return;
    }

    // ۱. بررسی فوری مجدد کش آفلاین برای قاری جاری
    const cached = await getCachedAudioBlobUrl(selectedReciterId, currentSurah.id, currentPlayingVerseNumber);
    if (cached && audioRef.current) {
      currentRouteRef.current = {
        viaProxy: false,
        host: null,
        sourceIndex: cached.sourceIndex,
        reciterId: selectedReciterId,
        surahId: currentSurah.id,
        verseNumber: currentPlayingVerseNumber,
      };
      const oldBlob = activeBlobUrlRef.current;
      activeBlobUrlRef.current = cached.blobUrl;
      audioRef.current.src = cached.blobUrl;
      if (oldBlob && oldBlob !== cached.blobUrl) {
        revokeBlobLater(oldBlob);
      }
      setWorkingSourceIndex(selectedReciterId, cached.sourceIndex);
      audioRef.current.play().then(() => {
        setIsPlaying(true);
        setPlaybackError(null);
      }).catch(() => {});
      return;
    }

    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const sources = getSourcesForReciter(selectedReciterId);
    const reciterName = RECITER_NAMES[selectedReciterId] || selectedReciterId;

    // ۲. ابتدا مسیر دیگرِ همین منبع (مستقیم ↔ پروکسی سرور برنامه)، سپس منبع بعدی
    const route = currentRouteRef.current;
    const baseIdx = Math.min(route.sourceIndex ?? sourceIndex, sources.length - 1);
    const triedKey = `${currentSurah.id}:${currentPlayingVerseNumber}:${selectedReciterId}:${baseIdx}`;
    if (triedRoutesRef.current.key !== triedKey) {
      triedRoutesRef.current = { key: triedKey, routes: new Set() };
    }
    triedRoutesRef.current.routes.add(route.viaProxy ? 'proxy' : 'direct');
    const otherRoute: 'direct' | 'proxy' = route.viaProxy ? 'direct' : 'proxy';
    const srcAttr = audioRef.current?.src || '';
    if (isOnline && srcAttr && !srcAttr.startsWith('blob:') && !triedRoutesRef.current.routes.has(otherRoute)) {
      forceRouteRef.current = otherRoute;
      setIsLoadingAudio(true);
      setPlaybackError(
        otherRoute === 'proxy'
          ? 'اتصال مستقیم به منبع صوت برقرار نشد؛ در حال امتحان مسیر جایگزین از طریق سرور برنامه…'
          : 'در حال امتحان مسیر مستقیم…'
      );
      setRetryNonce((n) => n + 1);
      return;
    }

    if (isOnline && baseIdx < sources.length - 1) {
      const nextSourceIdx = baseIdx + 1;
      forceRouteRef.current = null;
      setSourceIndex(nextSourceIdx);
      setWorkingSourceIndex(selectedReciterId, nextSourceIdx);
      setPlaybackError(`خطا در سرور فعلی؛ در حال امتحان سرور جایگزین (${sources[nextSourceIdx].name})...`);
      return;
    }

    // ۳. در صورت قطع اینترنت
    if (!isOnline) {
      setIsPlaying(false);
      const anyCached = await getAnyCachedAudioBlobUrl(currentSurah.id, currentPlayingVerseNumber);
      if (anyCached) {
        const altReciterName = RECITER_NAMES[anyCached.reciterId] || anyCached.reciterId;
        setPlaybackError(`ارتباط اینترنت قطع است و صوت «${reciterName}» برای این سوره دانلود نشده است. (صوت «${altReciterName}» به‌صورت آفلاین موجود است و می‌توانید آن را از لیست قاری‌ها انتخاب کنید).`);
      } else {
        setPlaybackError(`ارتباط اینترنت قطع است و فایل آفلاین آیه ${toPersianDigits(currentPlayingVerseNumber)} با صوت «${reciterName}» یافت نشد. لطفاً سوره را از بخش دانلودها دریافت کنید.`);
      }
      return;
    }

    const mediaCode = audioRef.current?.error ? (audioRef.current.error as MediaError).code : null;
    const kind = classifyAudioError(mediaCode, navigator.onLine);
    const currentSource = sources[baseIdx];
    const url = getAudioSourceUrl(selectedReciterId, currentSurah.id, currentPlayingVerseNumber, baseIdx);

    logAudioError({
      surahId: currentSurah.id,
      verseNumber: currentPlayingVerseNumber,
      reciterId: selectedReciterId,
      sourceIndex: baseIdx,
      sourceName: currentSource.name,
      kind,
      message: describeAudioError(kind),
      url: url ?? '',
    });

    setIsPlaying(false);
    setPlaybackError(
      `پخش صوت آیه ${toPersianDigits(currentPlayingVerseNumber)} از هیچ‌کدام از منابع ممکن نشد؛ اتصال اینترنت را بررسی کنید (اگر فیلترشکن روشن است، خاموش یا عوض کنید) و «تلاش مجدد» را بزنید.`
    );
  };
  handleAudioErrorRef.current = handleAudioError;

  // فیلتر کردن لیست سوره‌ها در صف پخش
  const filteredSurahs = (allSurahs || []).filter((s) => {
    if (!queueSearchQuery.trim()) return true;
    const q = queueSearchQuery.trim().toLowerCase();
    return (
      s.nameArabic.toLowerCase().includes(q) ||
      (s.namePersian && s.namePersian.toLowerCase().includes(q)) ||
      String(s.id).includes(q)
    );
  });

  const hasActiveOptionsBadge = repeatTarget > 1 || sleepTimer !== null || playbackRate !== 1;

  /** محدودهٔ آیهٔ جاری روی نوار کل سوره (درصد از ابتدای سوره؛ نوار از راست پر می‌شود) */
  const ayahSegmentStyle = (() => {
    if (ayahSpan && surahTotalMs) {
      const endMs = ayahSpan.endMs ?? surahTotalMs;
      const start = Math.min(100, Math.max(0, (ayahSpan.startMs / surahTotalMs) * 100));
      const end = Math.min(100, Math.max(start, (endMs / surahTotalMs) * 100));
      return { start, width: Math.max(0.5, end - start) };
    }
    if (ayahTimeline && ayahTimeline.totalMs > 0) {
      // منبع آیه‌به‌آیه: محدودهٔ آیهٔ جاری روی نوار کل سوره
      const index = currentPlayingVerseNumber - 1;
      if (index < 0 || index >= ayahTimeline.verseCount) return null;
      const start = Math.min(100, Math.max(0, (ayahTimeline.starts[index] / ayahTimeline.totalMs) * 100));
      const width = Math.min(
        100 - start,
        Math.max(0.5, (ayahTimeline.durations[index] / ayahTimeline.totalMs) * 100)
      );
      return { start, width };
    }
    return null;
  })();

  const refreshCurrentSurahOfflineStatus = async () => {
    const status = await getAudioCacheStatus();
    const rows: Record<string, { downloaded: number; total: number }> = {};
    for (const record of status.records) {
      if (record.surahId === currentSurah.id && record.downloadedVerses > 0) {
        rows[record.reciterId] = { downloaded: record.downloadedVerses, total: record.totalVerses };
      }
    }
    setCurrentSurahOfflineByReciter(rows);
  };

  useEffect(() => {
    if (!showReciterModal) return;
    void refreshCurrentSurahOfflineStatus();
  }, [showReciterModal, currentSurah.id]);

  const handleDownloadReciterSurah = async (reciterId: ReciterId) => {
    if (reciterDownloadId) return;
    setReciterDownloadId(reciterId);
    reciterDownloadCancelRef.current = false;
    setReciterDownloadMessage(null);
    setReciterDownloadProgress({ current: 0, total: currentSurah.versesCount });
    try {
      if (await isSurahAudioCached(reciterId, currentSurah.id)) {
        setReciterDownloadMessage(`صوت سورهٔ ${currentSurah.nameArabic} از این قاری از قبل آفلاین است.`);
        return;
      }
      const result = await downloadSurahAudio(
        reciterId,
        currentSurah.id,
        (current, total) => setReciterDownloadProgress({ current, total }),
        () => reciterDownloadCancelRef.current,
      );
      if (reciterDownloadCancelRef.current) {
        const resumesCachedAyahs = !getSourcesForReciter(reciterId).some(isSurahLevelSource);
        setReciterDownloadMessage(
          resumesCachedAyahs
            ? `دانلود متوقف شد. برای ادامهٔ سورهٔ ${currentSurah.nameArabic} دوباره آیکن همین قاری را بزنید؛ آیه‌های ذخیره‌شده رد می‌شوند.`
            : `دانلود متوقف شد. برای دریافت سورهٔ ${currentSurah.nameArabic} دوباره آیکن همین قاری را بزنید؛ فایل یکپارچه از ابتدا دریافت می‌شود.`
        );
      } else if (result.failedVerses.length === 0 && result.downloadedVerses >= currentSurah.versesCount) {
        setReciterDownloadMessage(`صوت سورهٔ ${currentSurah.nameArabic} برای پخش آفلاین ذخیره شد.`);
      } else {
        setReciterDownloadMessage(`دانلود کامل نشد (${toPersianDigits(result.downloadedVerses)} از ${toPersianDigits(currentSurah.versesCount)} آیه). از صفحهٔ دانلودها می‌توانید ادامه دهید.`);
      }
    } catch (error) {
      setReciterDownloadMessage(error instanceof Error ? error.message : 'دانلود صوت ناموفق بود.');
    } finally {
      await refreshCurrentSurahOfflineStatus();
      setReciterDownloadId(null);
    }
  };

  return (
    <>
      <div
        id="audio-player-bar-container"
        className={`fixed left-0 right-0 z-40 border-t-2 backdrop-blur-md transition-all select-none ${
          hasBottomNav ? 'bottom-[60px]' : 'bottom-0'
        } ${
          darkMode
            ? 'bg-slate-900/95 border-amber-500/40 text-slate-100 shadow-[0_-4px_20px_rgba(0,0,0,0.5)]'
            : 'bg-stone-50/95 border-amber-600 text-slate-800 shadow-[0_-4px_20px_rgba(19,78,74,0.12)]'
        }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        dir="rtl"
      >
        {/* نوار پیشرفت (ناحیهٔ لمس بزرگ‌تر از خط نمایش) */}
        <div
          className="h-4 w-full flex items-center px-3 cursor-pointer"
          role="slider"
          aria-label="موقعیت پخش"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(audioProgress)}
          aria-valuetext={ayahSpan || ayahTimeline ? `آیه ${toPersianDigits(currentPlayingVerseNumber)}` : undefined}
          onClick={(e) => {
            if (!audioRef.current) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const width = rect.width;
            const percent = Math.min(1, Math.max(0, 1 - clickX / width));
            if (isSurahLevelSource(currentAudioSource)) {
              // منبع «فایل کامل سوره»: نوار کل سوره است؛ کلیک، آیهٔ زیر آن نقطه را از ابتدا پخش می‌کند
              const totalMs = getSurahTotalMs();
              const verse = totalMs > 0 && surahSegment
                ? findVerseAtTime(surahSegment, percent * totalMs, getLetterCount)
                : null;
              if (verse) selectAyahFromSlider(verse);
              return;
            }
            if (ayahTimeline && ayahTimeline.totalMs > 0) {
              // منبع آیه‌به‌آیه: نوار کل سوره است؛ کلیک، آیهٔ زیر آن نقطه را انتخاب می‌کند
              const timeMs = percent * ayahTimeline.totalMs;
              const verse = findVerseInTimeline(ayahTimeline, timeMs);
              if (verse > 0) {
                selectAyahFromSlider(verse, (timeMs - ayahTimeline.starts[verse - 1]) / 1000);
              }
              return;
            }
            if (!audioRef.current.duration) return;
            audioRef.current.currentTime = percent * audioRef.current.duration;
          }}
        >
          <div className="relative h-1.5 w-full rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
            {ayahSegmentStyle && (
              <div
                className="absolute top-0 bottom-0 bg-amber-500/30 dark:bg-amber-400/30"
                style={{ right: `${ayahSegmentStyle.start}%`, width: `${ayahSegmentStyle.width}%` }}
              />
            )}
            <div
              className="relative h-full rounded-full bg-gradient-to-l from-amber-400 to-teal-600 transition-all duration-150"
              style={{ width: `${audioProgress}%` }}
            />
          </div>
        </div>

        {/* پیام خطای پخش در صورت بروز با راهنمای شفاف و دکمه‌های کنشی */}
        {playbackError && (
          <div className="px-3 sm:px-4 py-2 text-[11px] sm:text-xs flex items-center justify-between gap-2 bg-rose-500/15 border-b border-rose-500/30 text-rose-700 dark:text-rose-300 animate-fadeIn">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span className="truncate font-medium">{playbackError}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => {
                  setPlaybackError(null);
                  forceRouteRef.current = null;
                  triedRoutesRef.current = { key: '', routes: new Set() };
                  isPlayingRef.current = true;
                  setIsPlaying(true);
                  setSourceIndex(0);
                  setIsLoadingAudio(true);
                  // بارگذاری دوباره از اول (همان مسیرِ مستقیم/پروکسی و منابع به ترتیب)
                  setRetryNonce((n) => n + 1);
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold transition-colors cursor-pointer"
              >
                تلاش مجدد
              </button>
              <button
                onClick={() => handleNextVerse()}
                className="px-2 py-1 rounded-lg bg-black/10 dark:bg-white/10 hover:bg-black/20 text-slate-700 dark:text-slate-200 text-[10px] font-bold transition-colors cursor-pointer"
                title="رفتن به آیه بعدی"
              >
                آیه بعد
              </button>
              <button
                onClick={() => setPlaybackError(null)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                title="بستن پیام"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* اطلاع‌رسانی غیرخطا (مثلاً تقریبی‌بودن زمان‌بندی یک بخش) */}
        {playbackNotice && !playbackError && (
          <div className="px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs flex items-center gap-1.5 bg-amber-500/10 border-b border-amber-500/30 text-amber-800 dark:text-amber-200">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{playbackNotice}</span>
          </div>
        )}

        {/* اعلان اتمام تایمر خواب */}
        {sleepShowNotice && (
          <div
            className={`px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs flex items-center justify-center gap-2 border-b ${
              darkMode
                ? 'bg-indigo-950/60 border-slate-800 text-indigo-200'
                : 'bg-indigo-50 border-stone-200 text-indigo-700'
            }`}
          >
            <Timer className="w-3.5 h-3.5 shrink-0" />
            <span>تایمر خواب به پایان رسید و پخش متوقف شد.</span>
          </div>
        )}

        <div className="max-w-4xl mx-auto px-3 sm:px-4 pt-0.5 pb-2 space-y-2">
          {/* ردیف اول: قاری و آیهٔ جاری + دکمه‌های اصلی پخش */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowReciterModal(true)}
              className="relative group shrink-0"
              title={`قاری: ${currentReciter.name} (کلیک جهت مشاهده بیوگرافی یا تغییر)`}
              aria-label={`قاری: ${currentReciter.name}`}
            >
              <div
                className={`w-11 h-11 rounded-full flex items-center justify-center font-bold text-sm border-2 border-amber-500 shadow-sm group-hover:scale-105 transition-transform ${currentReciter.avatarColor}`}
              >
                {currentReciter.initials}
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 bg-teal-700 border-2 border-white dark:border-slate-900 rounded-full flex items-center justify-center text-white">
                <Info className="w-2.5 h-2.5" />
              </span>
            </button>

            <div className="flex-1 min-w-0 text-right cursor-pointer" onClick={() => setShowReciterModal(true)}>
              <div className="font-bold text-[13px] sm:text-sm truncate hover:text-teal-600 dark:hover:text-teal-400 transition-colors">
                سوره {currentSurah.nameArabic} : آیه {toPersianDigits(currentPlayingVerseNumber)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                <span className="truncate">{currentReciter.name}</span>
                {repeatTarget > 1 && (
                  <span className="text-amber-700 dark:text-amber-400 font-bold bg-amber-500/10 px-1 rounded shrink-0">
                    تکرار {toPersianDigits(currentRepeatIndex)}/{repeatTarget >= 999 ? '∞' : toPersianDigits(repeatTarget)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              <button
                onClick={handlePrevVerse}
                className="w-9 h-9 sm:w-11 sm:h-11 flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 transition-colors active:scale-95 cursor-pointer"
                title="آیه قبلی"
                aria-label="آیه قبلی"
              >
                <SkipForward className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <button
                onClick={togglePlay}
                className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-teal-800 hover:bg-teal-900 text-amber-300 flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer"
                title={isLoadingAudio ? 'در حال بارگذاری صوت...' : isPlaying ? 'توقف' : 'پخش ترتیل'}
                aria-label={isPlaying ? 'توقف' : 'پخش ترتیل'}
              >
                {isLoadingAudio ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                ) : (
                  <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current mr-0.5" />
                )}
              </button>

              <button
                onClick={() => handleNextVerse()}
                className="w-9 h-9 sm:w-11 sm:h-11 flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 transition-colors active:scale-95 cursor-pointer"
                title="آیه بعدی"
                aria-label="آیه بعدی"
              >
                <SkipBack className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {/* کلید بازکردن ابزارهای تکمیلی در موبایل */}
              <button
                onClick={() => setIsMobileExpanded((v) => !v)}
                className={`w-9 h-9 sm:hidden relative flex items-center justify-center rounded-xl border transition-colors cursor-pointer active:scale-95 ${
                  isMobileExpanded || hasActiveOptionsBadge
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-slate-800 text-slate-500 hover:bg-black/5 dark:hover:bg-white/5'
                }`}
                title={isMobileExpanded ? 'فشرده‌سازی ابزارها' : 'ابزارها و تنظیمات ترتیل'}
                aria-label="ابزارها و تنظیمات ترتیل"
              >
                {isMobileExpanded ? <ChevronDown className="w-4 h-4" /> : <SlidersHorizontal className="w-4 h-4" />}
                {hasActiveOptionsBadge && !isMobileExpanded && (
                  <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                )}
              </button>

              {/* دکمه بستن سریع در حالت فشرده موبایل */}
              <button
                onClick={() => {
                  if (audioRef.current) audioRef.current.pause();
                  setIsPlaying(false);
                  onClose();
                }}
                className="w-8 h-8 sm:hidden flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                title="بستن پلیر"
                aria-label="بستن پلیر"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* ردیف دوم: ابزارها با برچسب (صف پخش، تنظیمات ترتیل، صدا، بستن) */}
          <div className={`${isMobileExpanded ? 'grid animate-fadeIn' : 'hidden sm:grid'} grid-cols-4 gap-1.5 pt-0.5`}>
            {[
              {
                key: 'queue',
                label: 'صف پخش',
                icon: <ListMusic className="w-4 h-4" />,
                title: 'صف پخش سوره‌ها',
                onClick: () => setShowQueueMenu(true),
              },
              {
                key: 'options',
                label: 'تنظیمات',
                icon: <SlidersHorizontal className="w-4 h-4" />,
                title: 'تنظیمات ترتیل (تکرار، سرعت و تایمر خواب)',
                active: hasActiveOptionsBadge,
                onClick: () => setShowOptionsModal(true),
              },
              {
                key: 'mute',
                label: isMuted ? 'صدا وصل' : 'بی‌صدا',
                icon: isMuted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4" />,
                title: isMuted ? 'صدا وصل' : 'بی‌صدا',
                onClick: () => {
                  if (audioRef.current) {
                    audioRef.current.muted = !isMuted;
                    setIsMuted(!isMuted);
                  }
                },
              },
              {
                key: 'close',
                label: 'بستن',
                icon: <X className="w-4 h-4" />,
                title: 'بستن پلیر',
                onClick: () => {
                  if (audioRef.current) audioRef.current.pause();
                  setIsPlaying(false);
                  onClose();
                },
              },
            ].map((btn) => (
              <button
                key={btn.key}
                onClick={btn.onClick}
                title={btn.title}
                aria-label={btn.title}
                className={`relative min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer active:scale-[0.97] ${
                  btn.active
                    ? 'border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    : 'border-amber-300/60 dark:border-slate-700 bg-white/60 dark:bg-transparent text-slate-700 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                {btn.icon}
                <span>{btn.label}</span>
                {btn.active && <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-amber-500 animate-pulse" />}
              </button>
            ))}
          </div>
        </div>

        {/* تگ‌های صوتی */}
        <audio
          ref={audioRef}
          onEnded={handleAudioEnded}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={(e) => recordCurrentAudioDuration(e.currentTarget)}
          onDurationChange={(e) => recordCurrentAudioDuration(e.currentTarget)}
          onError={handleAudioError}
          onWaiting={() => setIsLoadingAudio(true)}
          onLoadStart={() => setIsLoadingAudio(true)}
          onCanPlay={() => setIsLoadingAudio(false)}
          onPlaying={() => {
            setIsLoadingAudio(false);
            setIsPlaying(true);
            setPlaybackError(null);
          }}
          className="hidden"
        />
        <audio
          ref={preloadAudioRef}
          preload="auto"
          className="hidden"
          onLoadedMetadata={(e) => recordPreloadedAudioDuration(e.currentTarget)}
          onDurationChange={(e) => recordPreloadedAudioDuration(e.currentTarget)}
        />
      </div>

      {/* ۱. کشوی / مودال صف پخش سوره‌ها (حل باگ نصفه دیده شدن و خروج از صفحه) */}
      {showQueueMenu && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fadeIn"
          onClick={() => setShowQueueMenu(false)}
        >
          <div
            className={`w-full max-w-md rounded-3xl p-4 sm:p-5 shadow-2xl border transition-all max-h-[80vh] flex flex-col ${
              darkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-200 text-slate-800'
            }`}
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            {/* سربرگ کشوی صف پخش */}
            <div className="flex items-center justify-between border-b pb-3 mb-3 border-stone-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-teal-600/10 text-teal-600 dark:text-teal-400">
                  <ListMusic className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base">صف پخش پیوسته سوره‌ها</h3>
                  <p className="text-xs text-slate-400">پس از اتمام هر سوره، سورهٔ بعد خودکار پخش می‌شود</p>
                </div>
              </div>
              <button
                onClick={() => setShowQueueMenu(false)}
                className="p-1.5 rounded-xl hover:bg-stone-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* نوار جستجوی سریع سوره در صف */}
            <div className="relative mb-3">
              <input
                type="text"
                value={queueSearchQuery}
                onChange={(e) => setQueueSearchQuery(e.target.value)}
                placeholder="جستجوی سوره در صف..."
                className={`w-full pr-9 pl-3 py-2 text-xs rounded-xl border focus:outline-hidden focus:ring-2 focus:ring-teal-500 ${
                  darkMode ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-stone-50 border-stone-200'
                }`}
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            </div>

            {/* لیست اسکرول‌خور سوره‌ها */}
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {filteredSurahs.map((s) => {
                const isCurrent = s.id === currentSurah.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => {
                      if (!isCurrent && onJumpToSurah) {
                        onJumpToSurah(s.id);
                      }
                      setShowQueueMenu(false);
                    }}
                    className={`w-full text-right px-3 py-2.5 rounded-2xl flex items-center justify-between transition-all ${
                      isCurrent
                        ? 'bg-teal-600 text-white font-bold shadow-md'
                        : darkMode
                        ? 'hover:bg-slate-800 text-slate-200'
                        : 'hover:bg-stone-100 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs font-bold ${
                          isCurrent
                            ? 'bg-white/20 text-white'
                            : darkMode
                            ? 'bg-slate-800 text-slate-400'
                            : 'bg-stone-100 text-slate-500'
                        }`}
                      >
                        {s.id}
                      </span>
                      <div>
                        <div className="text-xs sm:text-sm font-bold">{s.nameArabic}</div>
                        {s.namePersian && (
                          <div className={`text-[10px] ${isCurrent ? 'text-teal-100' : 'text-slate-400'}`}>
                            {s.namePersian} {s.versesCount ? `• ${s.versesCount} آیه` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    {isCurrent && (
                      <span className="flex items-center gap-1 text-xs text-teal-100 bg-white/20 px-2 py-0.5 rounded-lg">
                        <Check className="w-3.5 h-3.5" />
                        در حال پخش
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ۲. کشوی / مودال دسته‌بندی‌شده تنظیمات ترتیل (تکرار، سرعت و تایمر خواب) */}
      {showOptionsModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fadeIn"
          onClick={() => setShowOptionsModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-3xl p-5 shadow-2xl border transition-all ${
              darkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-200 text-slate-800'
            }`}
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            {/* سربرگ تنظیمات */}
            <div className="flex items-center justify-between border-b pb-3 mb-4 border-stone-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base">تنظیمات ترتیل صوتی</h3>
                  <p className="text-xs text-slate-400">کنترل تکرار آیات، سرعت پخش و تایمر خواب</p>
                </div>
              </div>
              <button
                onClick={() => setShowOptionsModal(false)}
                className="p-1.5 rounded-xl hover:bg-stone-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {/* بخش ۱: تکرار هر آیه */}
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-slate-800/60 border border-stone-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <Repeat className="w-4 h-4 text-amber-500" />
                    <span>تکرار هر آیه (ویژه حفظ و تثبیت)</span>
                  </div>
                  <span className="text-[11px] text-amber-600 dark:text-amber-400 font-bold">
                    {repeatTarget >= 999 ? 'پیوسته' : `${repeatTarget} بار`}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {REPEAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => {
                        setRepeatTarget(opt.value);
                        setCurrentRepeatIndex(1);
                      }}
                      className={`py-1.5 text-xs rounded-xl font-bold transition-all text-center ${
                        repeatTarget === opt.value
                          ? 'bg-amber-500 text-white shadow-sm'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* بخش ۲: سرعت ترتیل */}
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-slate-800/60 border border-stone-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    سرعت پخش صوت
                  </span>
                  <span className="text-[11px] text-teal-600 dark:text-teal-400 font-bold">
                    {playbackRate} برابر
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      onClick={() => {
                        setPlaybackRate(sp);
                        if (audioRef.current) audioRef.current.playbackRate = sp;
                      }}
                      className={`py-1.5 text-xs rounded-xl font-bold transition-all ${
                        playbackRate === sp
                          ? 'bg-teal-600 text-white shadow-sm'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-teal-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>

              {/* بخش ۳: تایمر خواب */}
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-slate-800/60 border border-stone-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <Timer className="w-4 h-4 text-indigo-500" />
                    <span>تایمر خواب (توقف خودکار)</span>
                  </div>
                  {sleepTimer && (
                    <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold">
                      {sleepTimer.mode === 'time'
                        ? sleepRemainingSec !== null
                          ? formatSleepTimeRemaining(sleepRemainingSec)
                          : `${sleepTimer.value} دقیقه`
                        : `${sleepTimer.value} آیه`}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  <div className="text-[10px] text-slate-400">توقف بر حسب زمان:</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[10, 15, 30, 45].map((min) => (
                      <button
                        key={min}
                        onClick={() => {
                          setSleepTimer({ mode: 'time', value: min });
                          setSleepRemainingSec(min * 60);
                          setSleepShowNotice(false);
                        }}
                        className={`py-1.5 text-xs rounded-xl font-bold transition-all ${
                          sleepTimer?.mode === 'time' && sleepTimer.value === min
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {min} دقیقه
                      </button>
                    ))}
                  </div>

                  <div className="text-[10px] text-slate-400 pt-1">یا بر حسب تعداد آیه:</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[5, 10, 20].map((n) => (
                      <button
                        key={n}
                        onClick={() => {
                          setSleepTimer({ mode: 'verses', value: n });
                          setSleepShowNotice(false);
                        }}
                        className={`py-1.5 text-xs rounded-xl font-bold transition-all ${
                          sleepTimer?.mode === 'verses' && sleepTimer.value === n
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {n} آیه
                      </button>
                    ))}
                  </div>

                  {sleepTimer && (
                    <button
                      onClick={() => {
                        setSleepTimer(null);
                        setSleepRemainingSec(null);
                        setSleepShowNotice(false);
                      }}
                      className="mt-2 w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-red-600 dark:text-red-400 font-bold hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors"
                    >
                      <TimerOff className="w-3.5 h-3.5" />
                      خاموش کردن تایمر خواب
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ۳. مودال مشخصات و تغییر قاری (بسیار بزرگ، جادار، مدرن و با جستجوی هوشمند) */}
      {showReciterModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/70 backdrop-blur-sm animate-fadeIn"
          onClick={() => setShowReciterModal(false)}
        >
          <div
            className={`w-full max-w-4xl rounded-3xl p-5 sm:p-7 shadow-2xl border transition-all max-h-[92vh] sm:max-h-[88vh] flex flex-col ${
              darkMode ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-stone-200 text-slate-800'
            }`}
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            {/* سربرگ بزرگ مودال قاری */}
            <div className="flex items-center justify-between border-b pb-4 mb-4 border-stone-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-teal-600/10 text-teal-600 dark:text-teal-400">
                  <User className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
                <div>
                  <h3 className="font-bold text-lg sm:text-xl text-slate-900 dark:text-slate-100">
                    انتخاب قاری مصحف شریف
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-400 dark:text-slate-400 mt-0.5">
                    مجموعهٔ فاخر قاریان جهان اسلام با ترتیل‌های دقیق آموزشی، مجلسی، استودیویی و خاشعانه
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowReciterModal(false)}
                className="p-2 sm:p-2.5 rounded-2xl hover:bg-stone-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                title="بستن"
              >
                <X className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
            </div>

            {/* فیلد جستجوی سریع قاری */}
            <div className="mb-4 shrink-0">
              <div className="relative flex items-center">
                <Search className="w-4 h-4 sm:w-5 sm:h-5 text-slate-400 absolute right-3.5 pointer-events-none" />
                <input
                  type="text"
                  value={reciterSearchQuery}
                  onChange={(e) => setReciterSearchQuery(e.target.value)}
                  placeholder="جستجوی نام قاری یا سبک تلاوت (مثلاً: پرهیزگار، عبدالباسط، آموزشی، حزین...)"
                  className="w-full pl-3 pr-11 py-2.5 sm:py-3 rounded-2xl text-xs sm:text-sm bg-stone-50 dark:bg-slate-800/80 border border-stone-200 dark:border-slate-700 focus:outline-hidden focus:border-teal-500 text-slate-800 dark:text-slate-100 shadow-2xs"
                />
                {reciterSearchQuery && (
                  <button
                    onClick={() => setReciterSearchQuery('')}
                    className="absolute left-3 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {reciterDownloadMessage && (
              <div role="status" aria-live="polite" className="mb-3 rounded-xl bg-teal-500/10 px-3 py-2 text-xs font-bold text-teal-800 dark:text-teal-200">
                {reciterDownloadMessage}
              </div>
            )}
            {reciterDownloadId && (
              <div role="status" aria-live="polite" className="mb-3 rounded-xl bg-teal-600 px-3 py-2 text-xs font-bold text-white flex items-center justify-between gap-3">
                <span className="min-w-0">در حال دانلود/ادامهٔ سورهٔ {currentSurah.nameArabic} برای آفلاین: {toPersianDigits(reciterDownloadProgress.current)} از {toPersianDigits(reciterDownloadProgress.total)} آیه</span>
                <button
                  type="button"
                  onClick={() => { reciterDownloadCancelRef.current = true; }}
                  className="shrink-0 rounded-lg bg-white/20 px-2.5 py-1.5 hover:bg-white/30"
                >
                  توقف
                </button>
              </div>
            )}

            {/* فهرست ساده قاریان: انتخاب برای پخش و دانلود آفلاین سورهٔ جاری */}
            <div className="flex-1 overflow-y-auto pr-1">
              <div className="space-y-1.5">
                {RECITERS.filter((r) => {
                  if (!reciterSearchQuery.trim()) return true;
                  const q = reciterSearchQuery.trim().toLowerCase();
                  return (
                    r.name.toLowerCase().includes(q) ||
                    r.subname.toLowerCase().includes(q) ||
                    r.bio.toLowerCase().includes(q)
                  );
                }).map((r) => {
                  const isSelected = r.id === selectedReciterId;
                  const isDownloadingThisReciter = reciterDownloadId === r.id;
                  const offlineStatus = currentSurahOfflineByReciter[r.id];
                  const isCurrentSurahDownloaded = !!offlineStatus && offlineStatus.downloaded >= offlineStatus.total;
                  return (
                    <div
                      key={r.id}
                      className={`w-full min-h-12 px-2 py-1 rounded-xl border text-right transition-colors flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-100'
                          : darkMode
                            ? 'border-slate-800 bg-slate-800/40 text-slate-200'
                            : 'border-stone-200 bg-white text-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReciterId(r.id);
                          setSourceIndex(getWorkingSourceIndex(r.id));
                          try {
                            localStorage.setItem('mobin_selected_reciter', r.id);
                            localStorage.setItem('quran_reciter', r.id);
                            window.dispatchEvent(new CustomEvent('mobin-reciter-changed', { detail: r.id }));
                          } catch {}
                          setShowReciterModal(false);
                        }}
                        className="flex-1 min-w-0 min-h-10 text-right"
                        aria-pressed={isSelected}
                      >
                        <span className="truncate text-sm font-bold">{r.name}</span>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isSelected && <Check className="w-4 h-4 text-teal-600" aria-label="قاری انتخاب‌شده" />}
                        {isCurrentSurahDownloaded ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-label="صوت سوره برای این قاری آفلاین است" />
                        ) : offlineStatus ? (
                          <span title={`دانلود ناقص: ${offlineStatus.downloaded} از ${offlineStatus.total} آیه`} className="text-[10px] font-bold text-amber-600 dark:text-amber-400">ناقص</span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void handleDownloadReciterSurah(r.id)}
                          disabled={reciterDownloadId !== null}
                          title={`دانلود آفلاین سورهٔ ${currentSurah.nameArabic} با صدای ${r.name}`}
                          aria-label={`دانلود آفلاین سورهٔ ${currentSurah.nameArabic} با صدای ${r.name}`}
                          className="w-9 h-9 rounded-lg flex items-center justify-center text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 disabled:opacity-50"
                        >
                          {isDownloadingThisReciter ? <Loader2 className="w-4 h-4 animate-spin" /> : <DownloadCloud className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
