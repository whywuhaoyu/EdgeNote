import type { Category, Entry, EntryKind } from './types';
import { stripMarkdownForSearch, stripMarkdownSyntax } from './markdown-preview';

const defaultResultLimit = 40;

interface SearchText {
  raw: string;
  lower: string;
}

interface SearchRecord {
  id: string;
  kind: EntryKind;
  category: string;
  archived: boolean;
  updatedAt: number;
  title: SearchText;
  body: SearchText;
  tags: SearchText[];
}

export type QuickFindIndex = readonly SearchRecord[];

export interface QuickFindResult {
  id: string;
  kind: EntryKind;
  title: string;
  exactTitle: boolean;
  category: string;
  archived: boolean;
  updatedAt: number;
  snippet: string;
}

interface Match {
  record: SearchRecord;
  rank: number;
  text: SearchText;
  offset: number;
}

const searchable = (raw: string): SearchText => ({ raw, lower: raw.toLowerCase() });

export function parsePaperQuery(value: string) {
  const raw = value.trim();
  const tagsOnly = raw.startsWith('#') || raw.startsWith('＃');
  return { tagsOnly, term: (tagsOnly ? raw.slice(1).trim() : raw).toLowerCase() };
}

export function matchesPaperQuery(item: Entry, { term, tagsOnly }: ReturnType<typeof parsePaperQuery>) {
  if (!term) return !tagsOnly;
  const tokens = term.split(/\s+/).filter(Boolean);
  if (!tokens.length) return !tagsOnly;
  const tagText = (item.tags ?? []).join(' ').toLowerCase();
  if (tagsOnly) {
    return tokens.every(tok => tagText.includes(tok));
  }
  const cleanText = stripMarkdownForSearch(item.text).toLowerCase();
  const checklistText = (item.checklist ?? []).map(c => c.text).join(' ').toLowerCase();
  const haystack = `${cleanText}\n${tagText}\n${checklistText}`;
  return tokens.every(tok => haystack.includes(tok));
}

export function createQuickFindIndex(items: readonly Entry[], categories: readonly Category[]): QuickFindIndex {
  const names = new Map(categories.map(category => [category.id, category.name]));
  return items.filter(item => !item.trashed).map(item => {
    const firstBreak = item.text.indexOf('\n');
    const title = firstBreak < 0 ? item.text : item.text.slice(0, firstBreak);
    const rawBody = firstBreak < 0 ? '' : item.text.slice(firstBreak + 1);
    const cleanBody = item.bodyFormat === 'markdown'
      ? stripMarkdownSyntax(rawBody, { keepImagePlaceholder: true })
      : stripMarkdownForSearch(rawBody);
    return {
      id: item.id,
      kind: item.kind,
      category: names.get(item.categoryId ?? '') ?? '未分类',
      archived: item.archived,
      updatedAt: Date.parse(item.updatedAt),
      title: searchable(title.trim()),
      body: searchable(cleanBody.trim()),
      tags: (item.tags ?? []).map(searchable),
    };
  }).sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0));
}

function findMatch(record: SearchRecord, term: string, tagsOnly: boolean): Match | null {
  if (!tagsOnly) {
    const offset = record.title.lower.indexOf(term);
    if (offset >= 0) {
      const rank = record.title.lower === term ? 0 : offset === 0 ? 1 : 2;
      return { record, rank, text: record.title, offset };
    }
  }
  const tag = record.tags.find(text => text.lower.includes(term));
  if (tag) return { record, rank: 3, text: tag, offset: tag.lower.indexOf(term) };
  if (tagsOnly) return null;
  const offset = record.body.lower.indexOf(term);
  return offset < 0 ? null : { record, rank: 4, text: record.body, offset };
}

function originalOffset(text: SearchText, foldedOffset: number) {
  if (text.raw.length === text.lower.length) return foldedOffset;

  // 大小写转换可能展开单个字符，例：İ 转为 i 和组合点。
  let source = 0;
  let folded = 0;
  for (const character of text.raw) {
    folded += character.toLowerCase().length;
    if (foldedOffset < folded) break;
    source += character.length;
  }
  return source;
}

function isLowSurrogate(text: string, index: number) {
  const unit = text.charCodeAt(index);
  return unit >= 0xDC00 && unit <= 0xDFFF;
}

/** A short excerpt around a match hidden below the title, or in a tag. */
export function paperMatchExcerpt(item: Entry, title: string, { term, tagsOnly }: ReturnType<typeof parsePaperQuery>) {
  const firstToken = term.split(/\s+/).find(Boolean) ?? '';
  if (!firstToken || (!tagsOnly && title.toLowerCase().includes(firstToken))) return;
  const tag = item.tags?.find(value => value.toLowerCase().includes(firstToken));
  const cleanedSource = item.bodyFormat === 'markdown'
    ? stripMarkdownSyntax(item.text, { keepImagePlaceholder: true })
    : stripMarkdownForSearch(item.text);
  const text = searchable(tag ? '#' + tag : cleanedSource);
  const offset = text.lower.indexOf(firstToken);
  if (offset < 0 || (tagsOnly && !tag)) return;
  const first = originalOffset(text, offset);
  const last = originalOffset(text, offset + firstToken.length - 1);
  const end = last + (text.raw.codePointAt(last)! > 0xffff ? 2 : 1);
  let start = Math.max(0, first - 8);
  let stop = Math.min(text.raw.length, end + 36);
  if (isLowSurrogate(text.raw, start)) start--;
  if (isLowSurrogate(text.raw, stop)) stop++;
  return {
    before: (start ? '…' : '') + text.raw.slice(start, first),
    hit: text.raw.slice(first, end),
    after: text.raw.slice(end, stop) + (stop < text.raw.length ? '…' : ''),
  };
}

function excerpt(text: SearchText, offset: number, queryLength: number) {
  const match = originalOffset(text, offset);
  let start = Math.max(0, match - 22);
  let end = Math.min(text.raw.length, start + Math.max(76, Math.min(96, 22 + queryLength)));
  if (isLowSurrogate(text.raw, start)) start--;
  if (isLowSurrogate(text.raw, end)) end++;
  const body = text.raw.slice(start, end).replace(/\s+/gu, ' ').trim();
  return (start > 0 ? '…' : '') + body + (end < text.raw.length ? '…' : '');
}

function resultSnippet({ record, rank, text, offset }: Match, term: string) {
  if (rank === 3) return '#' + excerpt(text, offset, term.length);
  if (rank === 4) return excerpt(text, offset, term.length);
  if (record.body.raw) return excerpt(record.body, Math.max(0, record.body.lower.indexOf(term)), term.length);
  return offset > 46 ? excerpt(text, offset, term.length) : '';
}

export function searchQuickFind(index: QuickFindIndex, query: string, includeArchived = false, limit = defaultResultLimit): QuickFindResult[] {
  const { tagsOnly, term } = parsePaperQuery(query);
  if (!term || limit <= 0) return [];

  const matches: Match[][] = [[], [], [], [], []];
  for (const record of index) {
    if (record.archived && !includeArchived) continue;
    const match = findMatch(record, term, tagsOnly);
    if (!match || matches[match.rank].length >= limit) continue;
    matches[match.rank].push(match);
    if (matches[tagsOnly ? 3 : 0].length === limit) break;
  }
  return matches.flat().slice(0, limit).map(match => ({
    id: match.record.id,
    kind: match.record.kind,
    title: match.record.title.raw || '未命名纸笺',
    exactTitle: match.rank === 0,
    category: match.record.category,
    archived: match.record.archived,
    updatedAt: match.record.updatedAt,
    snippet: resultSnippet(match, term),
  }));
}

