import { builtInTemplates, templateContent, templateDocument, writeTemplateDocument } from './templates';
import { sameTextStyles } from './text-styles';
import type { EntryTemplate, TemplateEditorDraft } from './types';

const emptyTemplate = { ...templateContent(), name: '', favorite: false };

export function templateEditIsDirty(edit: TemplateEditorDraft | undefined, templates: readonly EntryTemplate[]) {
  if (!edit) return false;
  if (edit.pendingTag?.trim() || edit.pendingStep?.trim()) return true;

  const { template, revision } = edit;
  const original = templates.find(item => item.id === template.id);
  // 原件在别处修改或删除后，继续保护草稿，由编辑器处理冲突。
  if (revision !== (original?.revision ?? null)) return true;
  const base = original ?? builtInTemplates.find(item => item.id === template.id) ?? emptyTemplate;
  const draftText = writeTemplateDocument(edit.content ?? templateDocument(template), template.name.trim());
  const baseText = writeTemplateDocument(templateDocument(base), base.name.trim());
  return template.name.trim() !== base.name.trim() || template.favorite !== base.favorite
    || template.bodyFormat !== base.bodyFormat || template.kind !== base.kind
    || template.categoryId !== base.categoryId || template.priorityLevel !== base.priorityLevel
    || template.tags.length !== base.tags.length || template.tags.some((tag, i) => tag !== base.tags[i])
    || template.checklist.length !== base.checklist.length || template.checklist.some((row, i) => row.text !== base.checklist[i].text)
    || draftText.text !== baseText.text || !sameTextStyles(draftText.textStyles, baseText.textStyles);
}
