import React, { useEffect, useMemo, useRef } from 'react';
import { ArabicFont } from '../types';
import { getArabicFontFamily } from '../utils/fontHelper';
import { toPersianDigits } from '../utils/textNormalization';
import { parseTafsirBlocks, parseTafsirInline, TafsirBlock } from '../services/tafsir/tafsirMarkdown';

interface TafsirContentProps {
  /** متن عیناً همان چیزی است که در بستهٔ آفلاین ذخیره شده است (بدون تغییر). */
  text: string;
  darkMode: boolean;
  arabicFont?: ArabicFont;
  /** شمارهٔ آیه‌ای که باید به آن پیمایش شود (لنگرهای درون متن المیزان). */
  focusAyah?: number | null;
}

const Inline: React.FC<{ text: string }> = ({ text }) => {
  const nodes = useMemo(() => parseTafsirInline(text), [text]);
  return (
    <>
      {nodes.map((node, index) => {
        if (node.type === 'text') return <React.Fragment key={index}>{node.value}</React.Fragment>;
        if (node.type === 'bold') {
          return (
            <strong key={index} className="font-bold text-slate-900 dark:text-slate-100">
              {node.value}
            </strong>
          );
        }
        return (
          <sup key={index} className="text-[10px] text-teal-600 dark:text-teal-400 px-0.5">
            {toPersianDigits(node.id)}
          </sup>
        );
      })}
    </>
  );
};

const HEADING_CLASSES: Record<number, string> = {
  1: 'text-base sm:text-lg font-bold',
  2: 'text-sm sm:text-base font-bold',
  3: 'text-sm font-bold',
  4: 'text-xs sm:text-sm font-bold',
  5: 'text-xs font-bold',
  6: 'text-xs font-bold',
};

/**
 * نمایش امن متن تفسیر: خروجی فقط React element است (بدون dangerouslySetInnerHTML).
 * متن ذخیره‌شده تغییر نمی‌کند؛ تنها شکستِ خطوط و نشانه‌گذاری منبع به بلوک‌های نمایشی تبدیل می‌شود.
 */
export const TafsirContent: React.FC<TafsirContentProps> = React.memo(({ text, darkMode, arabicFont, focusAyah }) => {
  const blocks = useMemo(() => parseTafsirBlocks(text), [text]);
  const focusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (focusRef.current) {
      focusRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [blocks, focusAyah]);

  let pendingFocus = false;

  const renderBlock = (block: TafsirBlock, index: number) => {
    const isFocused = pendingFocus;
    pendingFocus = false;
    const focusProps = isFocused
      ? {
          ref: (el: HTMLElement | null) => {
            focusRef.current = el;
          },
          className: 'ring-2 ring-teal-500/40 rounded-xl',
        }
      : {};

    switch (block.type) {
      case 'anchor':
        if (focusAyah && block.ayah === focusAyah) pendingFocus = true;
        return null;
      case 'heading':
        return (
          <h4
            key={index}
            {...focusProps}
            className={`${HEADING_CLASSES[block.level] ?? HEADING_CLASSES[6]} text-teal-800 dark:text-teal-300 pt-1`}
          >
            <Inline text={block.text} />
          </h4>
        );
      case 'arabic':
        return (
          <p
            key={index}
            {...focusProps}
            dir="rtl"
            className="text-lg sm:text-xl leading-loose text-center text-slate-900 dark:text-slate-100 py-1"
            style={{ fontFamily: getArabicFontFamily(arabicFont) }}
          >
            {block.text}
          </p>
        );
      case 'farsi':
        return (
          <p key={index} {...focusProps} className="text-sm leading-7 whitespace-pre-line text-justify text-slate-700 dark:text-slate-300">
            <Inline text={block.text} />
          </p>
        );
      case 'preformatted':
        return (
          <p key={index} {...focusProps} className="text-sm leading-7 whitespace-pre-line text-slate-700 dark:text-slate-300">
            <Inline text={block.text} />
          </p>
        );
      case 'quote':
        return (
          <p
            key={index}
            {...focusProps}
            className="border-r-2 border-teal-500/40 pr-3 text-sm leading-7 whitespace-pre-line text-slate-700 dark:text-slate-200"
          >
            <Inline text={block.text} />
          </p>
        );
      case 'rule':
        return <hr key={index} className="border-t border-slate-200 dark:border-slate-700" />;
      case 'footnotes':
        return (
          <div
            key={index}
            className={`border-r-2 border-amber-400/50 pr-3 space-y-1 text-[11px] leading-6 ${
              darkMode ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            <div className="font-bold">پانویس‌های منبع</div>
            {block.items.map((item, itemIndex) => (
              <p key={itemIndex} className="whitespace-pre-line">
                <span className="text-teal-600 dark:text-teal-400">{toPersianDigits(item.id)}</span>
                {item.text ? ` — ${item.text}` : ''}
              </p>
            ))}
          </div>
        );
      case 'paragraph':
      default:
        return (
          <p key={index} {...focusProps} className="text-sm leading-7 whitespace-pre-line text-justify text-slate-700 dark:text-slate-300">
            <Inline text={block.text} />
          </p>
        );
    }
  };

  return <div className="space-y-3">{blocks.map(renderBlock)}</div>;
});

TafsirContent.displayName = 'TafsirContent';
