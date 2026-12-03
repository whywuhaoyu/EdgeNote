import { entryPriority } from './types';
import type { AppData, Draft, Entry, EntryTemplate, TemplateContent } from './types';
import { islandTextTitle } from './island-text';
import { textareaDocument, type TextStyleSpan } from './text-styles';
import { coloredMarkdownCopy, readableMarkdown } from './template-markdown';
import presets from './template-presets.json';

export const builtInTemplates: EntryTemplate[] = presets.map(preset => ({
  id: preset.id, name: preset.name, favorite: false,
  text: `${preset.title}\n${preset.body}`, bodyFormat: 'markdown',
  kind: preset.kind === 'task' ? 'task' : 'note', categoryId: null,
  priorityLevel: 'normal', tags: [], checklist: [], revision: 1,
}));

function sliceStyles(styles: TextStyleSpan[], start: number, end: number) {
  if (start >= end) return [];
  return styles.filter(span => span.end > start && span.start < end)
    .map(span => ({ ...span, start: Math.max(span.start, start) - start, end: Math.min(span.end, end) - start }));
}

export function templateDocument(content: Pick<TemplateContent, 'text' | 'textStyles'>) {
  const { text, styles } = textareaDocument(content.text, content.textStyles ?? [], 0);
  const title = islandTextTitle(text);
  return {
    title: text.slice(title.start, title.end), titleStyles: sliceStyles(styles, title.start, title.end),
    body: text.slice(title.bodyStart), bodyStyles: sliceStyles(styles, title.bodyStart, text.length),
  };
}

export function writeTemplateDocument(document: ReturnType<typeof templateDocument>, fallbackTitle: string) {
  const enteredTitle = document.title.trim();
  const title = enteredTitle || fallbackTitle;
  const bodyStart = title.length + 1;
  const titleStart = document.title.indexOf(enteredTitle);
  const titleStyles = sliceStyles(document.titleStyles, titleStart, titleStart + enteredTitle.length);
  return {
    text: document.body ? `${title}\n${document.body}` : title,
    textStyles: [...titleStyles, ...document.bodyStyles.map(span => ({
      ...span, start: span.start + bodyStart, end: span.end + bodyStart,
    }))],
  };
}

export function toMarkdownTemplate(content: TemplateContent): TemplateContent {
  if (content.bodyFormat === 'markdown') return content;
  const { title, titleStyles, body, bodyStyles } = templateDocument(content);
  const converted = coloredMarkdownCopy(body, bodyStyles);
  const {text, textStyles} = writeTemplateDocument({title, titleStyles, body: converted.text, bodyStyles: converted.textStyles}, '');
  if (text.length > 20_000) throw new Error('转换后的标题和正文超过模板草稿的 20000 字符上限。请分段复制正文，新建 Markdown 模板。');
  return { ...content, text, textStyles, bodyFormat: 'markdown' };
}

export function templateContent(entry?: Entry): TemplateContent {
  return toMarkdownTemplate({
    text: entry?.text ?? '',
    textStyles: entry?.textStyles,
    bodyFormat: entry ? entry.bodyFormat : 'markdown',
    kind: entry?.kind ?? 'note',
    categoryId: entry?.categoryId ?? null,
    tags: entry?.tags ?? [],
    priorityLevel: entryPriority(entry),
    checklist: (entry?.checklist ?? []).map(row => ({ ...row, done: false })),
  });
}

export function searchTemplates(templates: readonly EntryTemplate[], query: string) {
  const keyword = query.trim().toLocaleLowerCase();
  return templates.filter(item => !keyword || [item.name, item.text, ...item.tags]
    .some(value => value.toLocaleLowerCase().includes(keyword)))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'zh-CN'));
}

export function templateInsertsText(draft: Draft) {
  return Boolean(draft.editingId || draft.text.trim() || draft.tags?.length || draft.checklist?.length || draft.references?.length || entryPriority(draft) !== 'normal');
}

export function applyTemplate(template: EntryTemplate, draft: Draft, data: AppData, limit: number, cursor?: number, category?: string) {
  if (!draft.text.trim()) {
    const section = textareaDocument(template.text, template.textStyles ?? [], 0);
    if (section.text.length > limit) throw new Error(`当前入口最多允许 ${limit} 个字符。`);
    const filled = { ...draft, text: section.text, textStyles: section.styles, bodyFormat: template.bodyFormat };
    if (templateInsertsText(draft)) return { draft: filled, cursor: section.text.length };
    const categoryId = category ?? data.categories.find(value => value.id === template.categoryId)?.id
      ?? data.defaultCategories?.[template.kind] ?? null;
    return {
      draft: { ...filled, kind: template.kind, categoryId,
        priority: undefined, priorityLevel: template.priorityLevel, tags: [...template.tags],
        checklist: template.checklist.map(row => ({ ...row, id: crypto.randomUUID(), done: false })) },
      cursor: section.text.length,
    };
  }
  let { body, bodyStyles } = templateDocument(template);
  if (!body.trim()) throw new Error('这个模板只有标题，可在空白纸笺中套用。');
  const { text, styles } = textareaDocument(draft.text, draft.textStyles ?? [], 0);
  const offset = Math.max(0, Math.min(text.length, cursor ?? text.length));
  const selected = offset > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(offset)) ? offset + 1 : offset;
  const title = islandTextTitle(text);
  const endsWithNewline = text.endsWith('\n');
  const inTitle = selected < title.bodyStart || (title.bodyStart === text.length && !endsWithNewline);
  const position = inTitle ? text.length : selected;
  const markdown = draft.bodyFormat === 'markdown' || (template.bodyFormat === 'markdown' &&
    !text.slice(title.bodyStart).trim() && !styles.some(span => span.end > title.bodyStart));
  if (markdown && template.bodyFormat !== 'markdown') {
    const converted = coloredMarkdownCopy(body, bodyStyles);
    body = converted.text;
    bodyStyles = converted.textStyles;
  } else if (!markdown && template.bodyFormat === 'markdown') {
    body = readableMarkdown(body);
    if (!body.trim()) throw new Error('这个模板没有可插入的可见正文。');
    bodyStyles = [];
  }
  const beforeText = text.slice(0, position);
  const afterText = text.slice(position);
  const gap = markdown && beforeText.slice(title.bodyStart).trim()
    ? beforeText.endsWith('\n\n') ? '' : beforeText.endsWith('\n') ? '\n' : '\n\n'
    : inTitle && !endsWithNewline ? '\n' : '';
  const tail = markdown && afterText.trim() && !afterText.startsWith('\n\n')
    ? afterText.startsWith('\n') ? '\n' : '\n\n' : '';
  const insertedLength = gap.length + body.length + tail.length;
  const next = beforeText + gap + body + tail + afterText;
  if (next.length > limit) throw new Error(`插入后正文最多可保留 ${limit} 个字符。`);
  const before = styles.filter(span => span.start < position).map(span => ({ ...span, end: Math.min(span.end, position) }));
  const inside = bodyStyles.map(span => ({ ...span, start: span.start + position + gap.length, end: span.end + position + gap.length }));
  const after = styles.filter(span => span.end > position)
    .map(span => ({ ...span, start: Math.max(span.start, position) + insertedLength, end: span.end + insertedLength }));
  return { draft: { ...draft, text: next, bodyFormat: markdown ? 'markdown' : draft.bodyFormat,
    textStyles: [...before, ...inside, ...after] }, cursor: position + gap.length + body.length };
}
