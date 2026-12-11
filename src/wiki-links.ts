import type { CanvasLink, Entry } from './types';
import type { TextStyleSpan } from './text-styles';
import { markdownToPlainSummary } from './markdown-preview';

export interface WikiLinkOccurrence {
  raw: string;
  target: string;
  alias: string | null;
  display: string;
  start: number;
  end: number;
}

export interface BacklinkItem {
  entry: Entry;
  title: string;
  snippet: string;
}

export interface WikiCanvasEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  autoWiki: true;
}

export function entryTitleOf(entry: Pick<Entry, 'text'>): string {
  const first = entry.text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return first || '未命名纸笺';
}

function normalizeTitle(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
}

function codeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lines = text.split('\n');
  let offset = 0;
  let fence: string | null = null;
  let fenceStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!fence && fenceMatch) {
      fence = fenceMatch[1][0].repeat(fenceMatch[1].length);
      fenceStart = offset;
    } else if (fence && trimmed.startsWith(fence[0].repeat(fence.length))) {
      ranges.push([fenceStart, offset + line.length]);
      fence = null;
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fenceStart, text.length]);

  // Inline code outside fenced blocks
  const inlineRe = /(`+)([^`\n]+?)\1/g;
  let match: RegExpExecArray | null;
  while ((match = inlineRe.exec(text)) !== null) {
    const s = match.index;
    const e = s + match[0].length;
    if (!ranges.some(([a, b]) => s >= a && e <= b)) {
      ranges.push([s, e]);
    }
  }
  return ranges;
}

export function extractWikiLinks(text: string): WikiLinkOccurrence[] {
  if (!text.includes('[[')) return [];
  const blocked = codeRanges(text);
  const re = /\[\[([^\[\]\r\n|]+?)(?:\|([^\[\]\r\n]+?))?\]\]/g;
  const results: WikiLinkOccurrence[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (blocked.some(([a, b]) => start >= a && start < b)) continue;
    const target = match[1].trim();
    if (!target) continue;
    const alias = match[2]?.trim() || null;
    results.push({
      raw: match[0],
      target,
      alias,
      display: alias ?? target,
      start,
      end,
    });
  }
  return results;
}

export function resolveWikiTarget(
  targetTitle: string,
  items: readonly Entry[],
  excludeId?: string,
): Entry | null {
  const needle = normalizeTitle(targetTitle);
  if (!needle) return null;
  const active = items.filter(item => !item.trashed && item.id !== excludeId);
  const exact = active.find(item => normalizeTitle(entryTitleOf(item)) === needle);
  if (exact) return exact;
  const prefixes = active.filter(item => normalizeTitle(entryTitleOf(item)).startsWith(needle));
  return prefixes.length === 1 ? prefixes[0] : null;
}

export function collectBacklinks(targetEntryId: string, items: readonly Entry[]): BacklinkItem[] {
  const target = items.find(item => item.id === targetEntryId);
  if (!target) return [];
  const results: BacklinkItem[] = [];
  for (const item of items) {
    if (item.trashed || item.id === targetEntryId) continue;
    const links = extractWikiLinks(item.text);
    const matched = links.find(link => resolveWikiTarget(link.target, items, item.id)?.id === targetEntryId);
    if (!matched) continue;
    const lineStart = item.text.lastIndexOf('\n', matched.start) + 1;
    const rawEnd = item.text.indexOf('\n', matched.end);
    const lineEnd = rawEnd === -1 ? item.text.length : rawEnd;
    const snippet = markdownToPlainSummary(item.text.slice(lineStart, lineEnd)).slice(0, 120);
    results.push({
      entry: item,
      title: entryTitleOf(item),
      snippet,
    });
  }
  return results;
}

export function computeWikiCanvasEdges(
  visibleItems: readonly Entry[],
  manualLinks: readonly CanvasLink[],
): WikiCanvasEdge[] {
  const visibleIds = new Set(visibleItems.map(item => item.id));
  const existingPairs = new Set(manualLinks.map(link => `${link.sourceId}->${link.targetId}`));
  const seen = new Set<string>();
  const edges: WikiCanvasEdge[] = [];

  for (const source of visibleItems) {
    for (const link of extractWikiLinks(source.text)) {
      const target = resolveWikiTarget(link.target, visibleItems, source.id);
      if (!target || !visibleIds.has(target.id) || target.id === source.id) continue;
      const pair = `${source.id}->${target.id}`;
      if (existingPairs.has(pair) || seen.has(pair)) continue;
      seen.add(pair);
      edges.push({
        id: `wiki:${pair}`,
        sourceId: source.id,
        targetId: target.id,
        label: '双链',
        autoWiki: true,
      });
    }
  }
  return edges;
}

export function transformWikiLinksToMarkdown(markdown: string): string {
  return transformWikiLinksWithStyles(markdown).markdown;
}

export function transformWikiLinksWithStyles(
  markdown: string,
  textStyles?: readonly TextStyleSpan[],
  start = 0,
): { markdown: string; textStyles?: readonly TextStyleSpan[] } {
  const links = extractWikiLinks(markdown);
  if (!links.length) return { markdown, textStyles };
  let out = '';
  let cursor = 0;
  const segments: Array<{ origStart: number; origEnd: number; outStart: number; outEnd: number }> = [];
  for (const link of links) {
    out += markdown.slice(cursor, link.start);
    const outStart = out.length;
    const escapedLabel = link.display.replace(/([\[\]\\])/g, '\\$1');
    const replacement = `[${escapedLabel}](edgenote-wiki://${encodeURIComponent(link.target)})`;
    out += replacement;
    segments.push({ origStart: link.start, origEnd: link.end, outStart, outEnd: out.length });
    cursor = link.end;
  }
  out += markdown.slice(cursor);

  if (!textStyles?.length) return { markdown: out, textStyles };

  const mapOffset = (globalPos: number, isEnd: boolean): number => {
    const local = globalPos - start;
    if (local <= 0) return globalPos;
    let delta = 0;
    for (const seg of segments) {
      if (local >= seg.origEnd) {
        delta += (seg.outEnd - seg.outStart) - (seg.origEnd - seg.origStart);
      } else if (local > seg.origStart) {
        return start + (isEnd ? seg.outEnd : seg.outStart);
      } else {
        break;
      }
    }
    return globalPos + delta;
  };

  const remapped: TextStyleSpan[] = [];
  for (const span of textStyles) {
    const nextStart = mapOffset(span.start, false);
    const nextEnd = mapOffset(span.end, true);
    if (nextEnd > nextStart) {
      remapped.push({ ...span, start: nextStart, end: nextEnd });
    }
  }
  return { markdown: out, textStyles: remapped };
}
