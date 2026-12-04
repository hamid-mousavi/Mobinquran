/**
 * تجزیه‌گر سبک و امنِ نشانه‌گذاری متن تفاسیر (بدون HTML خام).
 *
 * متنِ بسته‌ها عیناً و بدون تغییر ذخیره می‌شود؛ این ماژول فقط برای «نمایش» آن را به بلوک‌ها
 * و قطعات درون‌خطی می‌شکند. هیچ تگ HTMLای تولید یا تفسیر نمی‌شود (خروجی React element است)،
 * بنابراین تگ‌هایی مثل لنگرهای <span> که در متن منبع هستند به‌صورت متن خام نمایش داده نمی‌شوند
 * بلکه به لنگر پیمایش تبدیل می‌شوند.
 *
 * ساختارهای پشتیبانی‌شده (بر اساس نشانه‌گذاری واقعی منبع):
 *  - عنوان‌های # تا ######
 *  - بلوک‌های محصور با ``` با برچسب arabic / farsi (آیات و ترجمهٔ آیات)
 *  - لنگر آیه به شکل <span id="surah-S-ayah-A"></span> (در یک خط مستقل یا درون بلوک محصور)
 *  - خط جداکننده (**** ، * * * ، ---)
 *  - خط نقل‌قول با پیشوند | (تفسیر نور)
 *  - پانویس‌ها به شکل [^1] و تعریف آن‌ها با [^1]: (تفسیر نمونه)
 *  - متن ضخیم **…** و escapeهای بک‌اسلش (\. \-)
 *  - پاراگراف‌ها با حفظ شکستِ خطوط
 */

export type TafsirBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'arabic'; text: string }
  | { type: 'farsi'; text: string }
  | { type: 'preformatted'; text: string; language: string }
  | { type: 'quote'; text: string }
  | { type: 'rule' }
  | { type: 'anchor'; surah: number; ayah: number }
  | { type: 'footnotes'; items: Array<{ id: string; text: string }> };

export type TafsirInline =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'footnoteRef'; id: string };

const ANCHOR_RE = /^<span\s+id="surah-(\d+)-ayah-(\d+)"><\/span>$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const RULE_RE = /^(?:\*{3,}|\*(?:\s+\*)+|-{3,}|_{3,})$/;
const STAR_ONLY_RE = /^\*$/;
const QUOTE_RE = /^\|\s?(.*)$/;
const FENCE_RE = /^```(.*)$/;
const FOOTNOTE_DEF_RE = /^\[\^([^\]]+)\]:\s?(.*)$/;

function isBlockStart(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    RULE_RE.test(line.trim()) ||
    ANCHOR_RE.test(line.trim()) ||
    QUOTE_RE.test(line) ||
    FOOTNOTE_DEF_RE.test(line)
  );
}

export function parseTafsirBlocks(text: string): TafsirBlock[] {
  const lines = text.split('\n');
  const blocks: TafsirBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === '' || STAR_ONLY_RE.test(trimmed)) {
      i++;
      continue;
    }

    // ۰. لنگر آیه در یک خط مستقل (ساختار متن المیزان: لنگر، سپس بلوک عربی همان آیه)
    const anchorLine = ANCHOR_RE.exec(trimmed);
    if (anchorLine) {
      blocks.push({ type: 'anchor', surah: Number(anchorLine[1]), ayah: Number(anchorLine[2]) });
      i++;
      continue;
    }

    // ۱. بلوک محصور با ```
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const language = fence[1].trim().toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && lines[i].trimEnd() !== '```') {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // خط بستن
      const content = body.join('\n').trim();
      if (content === '') continue;

      const anchor = ANCHOR_RE.exec(content);
      if (anchor) {
        blocks.push({ type: 'anchor', surah: Number(anchor[1]), ayah: Number(anchor[2]) });
        continue;
      }
      if (language.startsWith('arabic') || language === 'ar') {
        blocks.push({ type: 'arabic', text: content });
      } else if (language.startsWith('farsi') || language.startsWith('persian') || language === 'fa') {
        blocks.push({ type: 'farsi', text: content });
      } else {
        blocks.push({ type: 'preformatted', text: content, language });
      }
      continue;
    }

    // ۲. عنوان
    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }

    // ۳. خط جداکننده (اولین بلوکِ جداکنندهٔ متن نادیده گرفته می‌شود)
    if (RULE_RE.test(trimmed)) {
      if (blocks.length > 0) blocks.push({ type: 'rule' });
      i++;
      continue;
    }

    // ۴. خط نقل‌قول با پیشوند |
    if (QUOTE_RE.test(line)) {
      const parts: string[] = [];
      while (i < lines.length) {
        const quote = QUOTE_RE.exec(lines[i]);
        if (!quote) break;
        const value = quote[1].trim();
        if (value) parts.push(value);
        i++;
      }
      if (parts.length) blocks.push({ type: 'quote', text: parts.join('\n') });
      continue;
    }

    // ۵. تعریف پانویس‌ها (تعریف‌های پیاپی که با خط خالی از هم جدا شده‌اند یک بلوک می‌شوند)
    if (FOOTNOTE_DEF_RE.test(line)) {
      const items: Array<{ id: string; text: string }> = [];
      while (i < lines.length) {
        const def = FOOTNOTE_DEF_RE.exec(lines[i]);
        if (!def) {
          let j = i;
          while (j < lines.length && lines[j].trim() === '') j++;
          if (j < lines.length && FOOTNOTE_DEF_RE.test(lines[j])) {
            i = j;
            continue;
          }
          break;
        }
        const parts = [def[2]];
        i++;
        while (
          i < lines.length &&
          lines[i].trim() !== '' &&
          !FOOTNOTE_DEF_RE.test(lines[i]) &&
          !isBlockStart(lines[i])
        ) {
          parts.push(lines[i].trim());
          i++;
        }
        items.push({ id: def[1], text: parts.join('\n').trim() });
      }
      blocks.push({ type: 'footnotes', items });
      continue;
    }

    // ۶. پاراگراف (شکست خطوط حفظ می‌شود)
    const parts = [line.trim()];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrimmed = next.trim();
      if (nextTrimmed === '' || STAR_ONLY_RE.test(nextTrimmed) || isBlockStart(next)) break;
      parts.push(nextTrimmed);
      i++;
    }
    blocks.push({ type: 'paragraph', text: parts.join('\n') });
  }

  return blocks;
}

// ترتیب جایگزین‌ها مهم است: «*** متن ***» پیش از «** متن **» بررسی می‌شود.
const INLINE_RE = /\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|\[\^([^\]]+)\]|\\([\\`*_{}[\]()#+\-.!|])/g;

/** تجزیهٔ درون‌خطی: متن ساده، ضخیم و ارجاع پانویس. */
export function parseTafsirInline(text: string): TafsirInline[] {
  const nodes: TafsirInline[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === 'text') prev.value += value;
    else nodes.push({ type: 'text', value });
  };

  INLINE_RE.lastIndex = 0;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text)) !== null) {
    pushText(text.slice(last, match.index));
    const bold = match[1] ?? match[2];
    if (bold !== undefined) {
      nodes.push({ type: 'bold', value: bold });
    } else if (match[3] !== undefined) {
      nodes.push({ type: 'footnoteRef', id: match[3] });
    } else {
      pushText(match[4]);
    }
    last = match.index + match[0].length;
  }
  pushText(text.slice(last));
  return nodes;
}
