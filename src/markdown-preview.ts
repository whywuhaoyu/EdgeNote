import type { BodyFormat } from './types';

export interface MarkdownImageRef {
  alt: string;
  src: string;
}

const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const LOCAL_IMAGE_PREFIX_RE = /^(?:edgenote-asset:\/\/|data:image\/)/;

/**
 * 提取正文中所有本地/内嵌图片引用（去重且保留出现顺序）。
 */
export function extractMarkdownImages(text: string, limit = 6): MarkdownImageRef[] {
  if (!text || !text.includes('![')) return [];
  const results: MarkdownImageRef[] = [];
  const seen = new Set<string>();
  MD_IMAGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MD_IMAGE_RE.exec(text)) !== null) {
    const src = match[2];
    if (!LOCAL_IMAGE_PREFIX_RE.test(src) || seen.has(src)) continue;
    seen.add(src);
    results.push({ alt: (match[1] ?? '').trim(), src });
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * 统计正文中所有图片引用数量。
 */
export function countMarkdownImages(text: string): number {
  if (!text || !text.includes('![')) return 0;
  MD_IMAGE_RE.lastIndex = 0;
  let count = 0;
  while (MD_IMAGE_RE.exec(text) !== null) count++;
  return count;
}

/**
 * 将单行或多行 Markdown 清洗为干净、可读的纯文本摘要（剥离图片 URL、围栏、链接协议、格式符号）。
 */
export function stripMarkdownSyntax(text: string, options?: { keepImagePlaceholder?: boolean }): string {
  if (!text) return '';
  const keepPlaceholder = options?.keepImagePlaceholder ?? false;
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, code: string) => code.trim())
    .replace(/```[^\n]*/g, '')
    .replace(MD_IMAGE_RE, (_, alt: string) => {
      if (!keepPlaceholder) return ' ';
      const cleanAlt = alt.trim();
      return cleanAlt && !/^Snipaste_\d{4}-/i.test(cleanAlt) ? `[图片：${cleanAlt}]` : '[图片]';
    })
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|edgenote-[a-z-]+:\/\/|#)[^)]+\)/g, '$1')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, ' ')
    .replace(/^\s*(?:[-*_]){3,}\s*$/gm, ' ')
    .replace(/^\s*(?:[-*+]\s+)?\[[xX]\]\s+/gm, '☑ ')
    .replace(/^\s*(?:[-*+]\s+)?\[ \]\s+/gm, '☐ ')
    .replace(/^\s*(?:#{1,6}\s+|[-*+>]\s+|\d+[.)]\s+)/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(\*|_)([^*_\n]+)\1/g, '$2')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * 提取适合列表卡片、桌面面板、反链、月历议程与通知展示的一行干净摘要。
 * 自动跳过仅包含图片、空行或代码块围栏的行；若全文仅有图片，则返回空串（由缩略图或角标承载）。
 */
export function markdownToPlainSummary(rawBody: string, maxChars = 160): string {
  if (!rawBody) return '';
  const lines = rawBody.replace(/\r\n?/g, '\n').split('\n');
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const cleaned = stripMarkdownSyntax(trimmed, { keepImagePlaceholder: false }).replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned.slice(0, maxChars);
  }
  return '';
}

/**
 * 清理用于搜索匹配与高亮摘要的文本：移除 `edgenote-asset://` 图片协议路径，避免搜 `png`/`asset` 误命中。
 */
export function stripMarkdownForSearch(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n?/g, '\n')
    .replace(MD_IMAGE_RE, (_, alt: string) => {
      const cleanAlt = alt.trim();
      return cleanAlt && !/^Snipaste_\d{4}-/i.test(cleanAlt) ? ` ${cleanAlt} ` : ' ';
    })
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$1 $2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|edgenote-[a-z-]+:\/\/|#)[^)]+\)/g, '$1');
}

/**
 * 统一计算整篇纸笺的有效字数（剥离图片 URL 与 Markdown 标记，避免 1 张图算 80+ 字）。
 */
export function countPaperWords(text: string, bodyFormat?: BodyFormat): number {
  if (!text) return 0;
  if (bodyFormat !== 'markdown') {
    const cleaned = text.replace(MD_IMAGE_RE, '').replace(/\s+/g, '');
    return [...cleaned].length;
  }
  const plain = stripMarkdownSyntax(text, { keepImagePlaceholder: false });
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ').match(/[a-zA-Z0-9_]+/g) ?? []).length;
  return cjk + latin;
}
