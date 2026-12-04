import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VerseDetailModal } from '../components/VerseDetailModal';
import type { Surah, Verse } from '../types';

const verse = {
  id: 1,
  surahId: 1,
  verseNumber: 3,
  textArabic: 'UNIQUE-VERSE-TEXT-ARABIC',
  translationMakarem: 'ترجمه مکارم',
  translationFooladvand: 'ترجمه فولادوند',
  translationAnsarian: 'ترجمه انصاریان',
  juzNumber: 1,
  pageNumber: 1,
} as unknown as Verse;

const surah = { id: 1, nameArabic: 'الفاتحة', namePersian: 'فاتحه' } as unknown as Surah;

function render(): string {
  return renderToStaticMarkup(
    <VerseDetailModal
      isOpen
      onClose={() => {}}
      verse={verse}
      currentSurah={surah}
      darkMode={false}
      onOpenAIForVerse={() => {}}
      onSaveNote={() => {}}
    />,
  );
}

describe('VerseDetailModal layout', () => {
  it('opens as a full-screen sheet', () => {
    const html = render();
    // ارتفاع برابر کل صفحه (با fallback برای مرورگرهای قدیمی‌تر) و بدون قاب گردِ باتم‌شیت
    expect(html).toContain('h-screen');
    expect(html).toContain('height:100dvh');
    expect(html).not.toContain('h-[85vh]');
    expect(html).not.toContain('sm:h-[80vh]');
    expect(html).not.toContain('rounded-t-3xl');
    expect(html).not.toContain('max-w-2xl');
    // ستون متن و سربرگ روی نمایشگرهای بزرگ هم‌تراز و خوانا می‌مانند
    expect(html.match(/max-w-3xl/g)).toHaveLength(3);
    expect(html).toContain('safe-area-inset-top');
    expect(html).toContain('safe-area-inset-bottom');
  });

  it('does not repeat the verse text under the header', () => {
    const html = render();
    expect(html).not.toContain('UNIQUE-VERSE-TEXT-ARABIC');
    // سربرگ، تب‌ها و محتوای تب فعال همچنان پابرجاست
    expect(html).toContain('سوره الفاتحة');
    expect(html).toContain('آیه ۳');
    expect(html).toContain('مقایسه ۳ ترجمه');
    expect(html).toContain('تحلیل لغوی و ریشه‌ها');
    expect(html).toContain('یادداشت شخصی');
  });
});
