import { describe, it, expect } from 'vitest';
import { parseTafsirBlocks, parseTafsirInline } from '../services/tafsir/tafsirMarkdown';

describe('parseTafsirBlocks', () => {
  it('parses headings with their level', () => {
    const blocks = parseTafsirBlocks('# آیات\n\n## تفسیر\n\n#### نکته');
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'آیات' },
      { type: 'heading', level: 2, text: 'تفسیر' },
      { type: 'heading', level: 4, text: 'نکته' },
    ]);
  });

  it('parses fenced arabic and farsi blocks and skips empty fences', () => {
    const text = [
      '# آیات',
      '',
      '```',
      '',
      '```',
      '',
      '```arabic',
      'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ (١)',
      '```',
      '',
      '```farsi',
      'بنام خداى',
      'رحمان و رحیم',
      '```',
      '',
      '```unknown',
      'متن',
      '```',
    ].join('\n');
    expect(parseTafsirBlocks(text)).toEqual([
      { type: 'heading', level: 1, text: 'آیات' },
      { type: 'arabic', text: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ (١)' },
      { type: 'farsi', text: 'بنام خداى\nرحمان و رحیم' },
      { type: 'preformatted', text: 'متن', language: 'unknown' },
    ]);
  });

  it('turns source anchors into anchor blocks and never leaves raw HTML in the output', () => {
    // لنگر در خط مستقل (ساختار واقعی متن المیزان)
    const text = [
      '<span id="surah-2-ayah-255"></span>',
      '```arabic',
      'آیه',
      '```',
      '',
      '```',
      '<span id="surah-2-ayah-256"></span>',
      '```',
      '',
      'متن <b>خام</b> و <span>تگ</span>',
    ].join('\n');
    const blocks = parseTafsirBlocks(text);
    expect(blocks).toEqual([
      { type: 'anchor', surah: 2, ayah: 255 },
      { type: 'arabic', text: 'آیه' },
      { type: 'anchor', surah: 2, ayah: 256 },
      // تگ‌های خام فقط به‌صورت متن ساده در پاراگراف باقی می‌مانند (React آن‌ها را escape می‌کند)
      { type: 'paragraph', text: 'متن <b>خام</b> و <span>تگ</span>' },
    ]);
  });

  it('recognises horizontal rules and ignores a leading rule', () => {
    const blocks = parseTafsirBlocks('****\n\n## عنوان\n\n* * *\n\nمتن\n\n---\n\nپایان');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'rule', 'paragraph', 'rule', 'paragraph']);
  });

  it('parses pipe-prefixed lines as quotes and skips empty quote lines', () => {
    const blocks = parseTafsirBlocks('# آيه\n\n|  الْحَمْدُ ِللَّهِ\n\n# نکته ها\n\n|\n\nمتن');
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'آيه' },
      { type: 'quote', text: 'الْحَمْدُ ِللَّهِ' },
      { type: 'heading', level: 1, text: 'نکته ها' },
      { type: 'paragraph', text: 'متن' },
    ]);
  });

  it('groups footnote definitions and keeps the following paragraph separate', () => {
    const text = [
      'متن اول [^1] و متن دوم [^2].',
      '',
      '---',
      '',
      '[^1]: ',
      '" الميزان" جلد 20 صفحه 546',
      '',
      '[^2]: ',
      ' و [^3]: ',
      ' -" مجمع البيان" جلد 10',
      '',
      '',
      'ادامهٔ متن اصلی.',
    ].join('\n');
    const blocks = parseTafsirBlocks(text);
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'rule', 'footnotes', 'paragraph']);
    const footnotes = blocks[2];
    if (footnotes.type !== 'footnotes') throw new Error('expected footnotes');
    expect(footnotes.items).toEqual([
      { id: '1', text: '" الميزان" جلد 20 صفحه 546' },
      { id: '2', text: 'و [^3]:\n-" مجمع البيان" جلد 10' },
    ]);
    expect(blocks[3]).toEqual({ type: 'paragraph', text: 'ادامهٔ متن اصلی.' });
  });

  it('preserves line breaks inside a paragraph and trims line edges', () => {
    const blocks = parseTafsirBlocks(' خط اول\nخط دوم  \n\n\nخط سوم');
    expect(blocks).toEqual([
      { type: 'paragraph', text: 'خط اول\nخط دوم' },
      { type: 'paragraph', text: 'خط سوم' },
    ]);
  });

  it('skips lone star lines used as ornaments in the source', () => {
    expect(parseTafsirBlocks('تفسیر نمونه ؛ ج‌1 ؛ ص64\n\n*\n### شاهد گويا')).toEqual([
      { type: 'paragraph', text: 'تفسیر نمونه ؛ ج‌1 ؛ ص64' },
      { type: 'heading', level: 3, text: 'شاهد گويا' },
    ]);
  });

  it('handles an unterminated fence without losing text', () => {
    expect(parseTafsirBlocks('```arabic\nآیه')).toEqual([{ type: 'arabic', text: 'آیه' }]);
  });
});

describe('parseTafsirInline', () => {
  it('parses bold, footnote references and backslash escapes', () => {
    expect(parseTafsirInline('**1- آهنگ اين سوره‌** و ۱\\. و \\- و [^12]')).toEqual([
      { type: 'bold', value: '1- آهنگ اين سوره‌' },
      { type: 'text', value: ' و ۱. و - و ' },
      { type: 'footnoteRef', id: '12' },
    ]);
  });

  it('unwraps the extra stars of «*** متن ***» found in the source', () => {
    expect(parseTafsirInline('ذات نايافته از هستى بخش *** كى *** تواند')).toEqual([
      { type: 'text', value: 'ذات نايافته از هستى بخش ' },
      { type: 'bold', value: ' كى ' },
      { type: 'text', value: ' تواند' },
    ]);
  });

  it('returns a single text node for plain text and merges adjacent runs', () => {
    expect(parseTafsirInline('متن ساده')).toEqual([{ type: 'text', value: 'متن ساده' }]);
    expect(parseTafsirInline('a\\.b')).toEqual([{ type: 'text', value: 'a.b' }]);
  });

  it('does not treat a lone backslash as an escape', () => {
    expect(parseTafsirInline('مسیر C:\\ و پایان')).toEqual([{ type: 'text', value: 'مسیر C:\\ و پایان' }]);
  });
});
