export const textColors = {
  red: '绯红',
  coral: '珊瑚橙',
  orange: '活力橙',
  amber: '琥珀金',
  green: '翠绿',
  teal: '青碧',
  cyan: '晴空青',
  blue: '宝石蓝',
  indigo: '靛蓝',
  violet: '紫罗兰',
  pink: '樱桃玫',
  slate: '石墨灰',
} as const;

export const textBackgrounds = {
  yellow: '荧光黄',
  orange: '暖杏橙',
  pink: '樱花粉',
  green: '嫩芽绿',
  blue: '晴空蓝',
  purple: '丁香紫',
  gray: '柔和灰',
} as const;

export type PresetTextColor = keyof typeof textColors;
export type TextColor = PresetTextColor | `#${string}`;
export type PresetTextBackground = keyof typeof textBackgrounds;
export type TextBackground = PresetTextBackground | `#${string}`;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is `#${string}` {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

export function isValidTextColor(value: unknown): value is TextColor {
  return typeof value === 'string' && (Object.hasOwn(textColors, value) || HEX_COLOR_RE.test(value));
}

export function isValidTextBackground(value: unknown): value is TextBackground {
  return typeof value === 'string' && (Object.hasOwn(textBackgrounds, value) || HEX_COLOR_RE.test(value));
}

export interface TextStyleSpan {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  color?: TextColor;
  background?: TextBackground;
}
export type TextStyle = Omit<TextStyleSpan, 'start' | 'end'>;
export interface TextSelection { start: number; end: number }

const emptyStyles: readonly TextStyleSpan[] = [];

export function sameTextStyles(a = emptyStyles, b = emptyStyles) {
  return a.length === b.length && a.every((span, index) => {
    const other = b[index];
    return span.start === other.start && span.end === other.end && equalStyle(span, other);
  });
}

function equalStyle(a: TextStyle, b: TextStyle) {
  return Boolean(a.bold) === Boolean(b.bold)
    && Boolean(a.italic) === Boolean(b.italic)
    && a.color === b.color
    && a.background === b.background;
}

function splitsCharacter(text: string, offset: number) {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

export function validTextStyles(text: string, styles: unknown): boolean {
  if (styles === undefined) return true;
  if (!Array.isArray(styles) || styles.length > text.length) return false;
  let end = 0;
  return styles.every((span: TextStyleSpan | null) => {
    if (!span || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) ||
        span.start < end || span.start >= span.end || span.end > text.length ||
        splitsCharacter(text, span.start) || splitsCharacter(text, span.end) ||
        (span.bold !== undefined && typeof span.bold !== 'boolean') || (span.italic !== undefined && typeof span.italic !== 'boolean') ||
        (span.color !== undefined && !isValidTextColor(span.color)) ||
        (span.background !== undefined && !isValidTextBackground(span.background)) ||
        !(span.bold || span.italic || span.color || span.background)) return false;
    end = span.end;
    return true;
  });
}

function append(target: TextStyleSpan[], start: number, end: number, style: TextStyle) {
  if (start >= end || !(style.bold || style.italic || style.color || style.background)) return;
  const previous = target.at(-1);
  if (previous?.end === start && equalStyle(previous, style)) previous.end = end;
  else target.push({
    start,
    end,
    bold: style.bold || undefined,
    italic: style.italic || undefined,
    color: style.color,
    background: style.background,
  });
}

export function textareaDocument(text: string, styles: TextStyleSpan[], start: number) {
  if (!text.includes('\r')) return { text, styles, start };
  // WebView 将 CRLF 显示为一个换行，旧数据中的下标也按同样规则折算。
  const offsets = [0];
  let missing = 0;
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\n' && text[index - 1] === '\r') missing++;
    offsets.push(index + 1 - missing);
  }
  const normalized = text.replace(/\r\n?/g, '\n');
  const spans: TextStyleSpan[] = [];
  for (const span of styles) append(spans, offsets[span.start], offsets[span.end], span);
  return { text: normalized, styles: spans, start: start - (Math.min(start, text.length) - offsets[Math.min(start, text.length)]) };
}

export function styleSelection(text: string, spans: readonly TextStyleSpan[], selected: TextSelection, patch: TextStyle) {
  const start = selected.start - Number(splitsCharacter(text, selected.start));
  const end = selected.end + Number(splitsCharacter(text, selected.end));
  if (start >= end) return [...spans];
  const result: TextStyleSpan[] = [];
  let cursor = start;
  for (const span of spans) {
    if (span.end <= start) append(result, span.start, span.end, span);
    else if (span.start >= end) {
      append(result, cursor, end, patch);
      cursor = end;
      append(result, span.start, span.end, span);
    } else {
      append(result, span.start, start, span);
      append(result, cursor, span.start, patch);
      append(result, Math.max(start, span.start), Math.min(end, span.end), { ...span, ...patch });
      append(result, end, span.end, span);
      cursor = Math.max(cursor, Math.min(end, span.end));
    }
  }
  append(result, cursor, end, patch);
  return result;
}

export function selectionHasStyle<T extends keyof TextStyle>(spans: readonly TextStyleSpan[], { start, end }: TextSelection, field: T, value: TextStyle[T]) {
  if (start >= end) return false;
  for (const span of spans) {
    if (span.end <= start) continue;
    if (span.start > start || span[field] !== value) return false;
    start = span.end;
    if (start >= end) return true;
  }
  return false;
}

export function remapTextStyles(previous: string, next: string, spans = emptyStyles, hint?: TextSelection, inputType = ''): TextStyleSpan[] {
  if (!spans.length || next === previous) return [...spans];
  if (hint && hint.start === hint.end && inputType.startsWith('delete')) {
    // 相同文字连续出现时，以删除前的光标和方向定位被删字符。
    const removed = previous.length - next.length;
    if (removed > 0 && inputType.endsWith('Backward')) hint = { start: hint.start - removed, end: hint.end };
    else if (removed > 0 && inputType.endsWith('Forward')) hint = { start: hint.start, end: hint.end + removed };
    else hint = undefined;
  }
  let start = 0;
  let oldEnd = previous.length;
  let newEnd = next.length;
  const limit = Math.min(oldEnd, newEnd);
  while (start < limit && previous[start] === next[start]) start++;
  if (hint && hint.start >= 0 && hint.start <= start && hint.end <= previous.length) {
    const candidate = hint.end + next.length - previous.length;
    if (candidate >= hint.start && next.slice(candidate) === previous.slice(hint.end)) {
      start = hint.start;
      oldEnd = hint.end;
      newEnd = candidate;
    }
  }
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
  while (splitsCharacter(previous, start) || splitsCharacter(next, start)) start--;
  while (splitsCharacter(previous, oldEnd) || splitsCharacter(next, newEnd)) { oldEnd++; newEnd++; }
  const offset = newEnd - oldEnd;
  const result: TextStyleSpan[] = [];
  for (const span of spans) {
    if (span.end <= start) append(result, span.start, span.end, span);
    else if (span.start >= oldEnd) append(result, span.start + offset, span.end + offset, span);
    else {
      append(result, span.start, start, span);
      if (span.start <= start && span.end >= oldEnd) append(result, start, newEnd, span);
      append(result, newEnd, span.end + offset, span);
    }
  }
  return result;
}
