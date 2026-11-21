import { entryPriority } from './types';
import type { AppData, Draft, Entry, EntryTemplate, TemplateContent } from './types';
import { textareaDocument } from './text-styles';

export function templateContent(entry?: Entry): TemplateContent {
  return {
    text: entry?.text ?? '',
    textStyles: entry?.textStyles,
    kind: entry?.kind ?? 'note',
    categoryId: entry?.categoryId ?? null,
    tags: entry?.tags ?? [],
    priorityLevel: entryPriority(entry),
    checklist: (entry?.checklist ?? []).map(row => ({ ...row, done: false })),
  };
}

export function searchTemplates(templates: readonly EntryTemplate[], query: string) {
  const keyword = query.trim().toLocaleLowerCase();
  return templates.filter(item => !keyword || [item.name, item.text, ...item.tags]
    .some(value => value.toLocaleLowerCase().includes(keyword)))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, 'zh-CN'));
}

export function templateInsertsText(draft: Draft) {
  return Boolean(draft.text || draft.tags?.length || draft.checklist?.length || draft.references?.length || entryPriority(draft) !== 'normal');
}

export function applyTemplate(template: EntryTemplate, draft: Draft, data: AppData, limit: number, cursor?: number, category?: string) {
  const section = textareaDocument(template.text, template.textStyles ?? [], 0);
  if (section.text.length > limit) throw new Error(`当前入口最多允许 ${limit} 个字符。`);
  if (!templateInsertsText(draft)) {
    const categoryId = category ?? data.categories.find(value => value.id === template.categoryId)?.id
      ?? data.defaultCategories?.[template.kind] ?? null;
    return {
      draft: { ...draft, text: section.text, textStyles: section.styles, kind: template.kind, categoryId,
        priority: undefined, priorityLevel: template.priorityLevel, tags: [...template.tags],
        checklist: template.checklist.map(row => ({ ...row, id: crypto.randomUUID(), done: false })) },
      cursor: section.text.length,
    };
  }
  const { text, styles } = textareaDocument(draft.text, draft.textStyles ?? [], 0);
  const offset = Math.max(0, Math.min(text.length, cursor ?? text.length));
  const position = offset > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(offset)) ? offset + 1 : offset;
  const next = text.slice(0, position) + section.text + text.slice(position);
  if (next.length > limit) throw new Error(`插入后正文最多可保留 ${limit} 个字符。`);
  const before = styles.filter(span => span.start < position).map(span => ({ ...span, end: Math.min(span.end, position) }));
  const inside = section.styles.map(span => ({ ...span, start: span.start + position, end: span.end + position }));
  const after = styles.filter(span => span.end > position)
    .map(span => ({ ...span, start: Math.max(span.start, position) + section.text.length, end: span.end + section.text.length }));
  return { draft: { ...draft, text: next, textStyles: [...before, ...inside, ...after] }, cursor: position + section.text.length };
}
