import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TafsirContent } from '../components/TafsirContent';

describe('TafsirContent (safe rendering)', () => {
  it('renders headings, verses, rules and paragraphs without raw source markup', () => {
    const text = [
      '## [سوره الفاتحة (1): آیات 1 تا 5]',
      '',
      '<span id="surah-1-ayah-1"></span>',
      '```arabic',
      'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ (١)',
      '```',
      '',
      '### ترجمه آيات',
      '',
      '```farsi',
      'بنام خداى',
      '```',
      '',
      '****',
      '',
      'متن **ضخیم** و ارجاع [^1]',
      '',
      '---',
      '',
      '[^1]: ',
      '" الميزان" جلد 1',
    ].join('\n');

    const html = renderToStaticMarkup(<TafsirContent text={text} darkMode={false} focusAyah={1} />);
    expect(html).toContain('سوره الفاتحة');
    expect(html).toContain('بِسْمِ ٱللَّهِ');
    expect(html).toContain('<strong');
    expect(html).toContain('پانویس‌های منبع');
    expect(html).toContain('<hr');
    // لنگر منبع به تگ واقعی تبدیل نمی‌شود و هیچ HTML خامی از متن وارد خروجی نمی‌شود
    expect(html).not.toContain('<span id="surah-');
  });

  it('escapes any other HTML-like text found in the source', () => {
    const html = renderToStaticMarkup(
      <TafsirContent text={'متن <script>alert(1)</script> و <img src=x onerror=y>'} darkMode={true} />,
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders pipe-prefixed lines as quotes', () => {
    const html = renderToStaticMarkup(<TafsirContent text={'# آيه\n\n|  الْحَمْدُ ِللَّهِ'} darkMode={false} />);
    expect(html).toContain('border-r-2');
    expect(html).toContain('الْحَمْدُ ِللَّهِ');
  });
});
