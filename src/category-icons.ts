import type { ComponentProps } from 'react';
import type { Icon } from './icons';
import type { Category, DefaultCategories } from './types';

type CategoryIcon = ComponentProps<typeof Icon>['name'];

const semanticIcons: ReadonlyArray<readonly [RegExp, CategoryIcon]> = [
  [/重复|周期|例行|每[天日周月年]|星期|recurr|repeat|routine/i, 'repeat'],
  [/灵感|创意|点子|脑暴|构思|idea|inspir/i, 'spark'],
  [/会议|约会|日程|排期|提醒|meeting|calendar|event/i, 'calendar'],
  [/财务|预算|报销|账单|记账|收支|finance|budget|expense/i, 'wallet'],
  [/采购|购物|购买|买菜|shopping|grocer/i, 'basket'],
  [/学习|知识|阅读|课程|书籍|study|learn|reading/i, 'book'],
  [/家庭|生活|家务|亲子|home|family/i, 'home'],
  [/工作|项目|开发|客户|交付|work|project|client/i, 'briefcase'],
  [/资料|参考|文档|文件|resource|reference|document/i, 'folderOpen'],
  [/目标|计划|规划|goal|plan/i, 'flag'],
  [/写作|草稿|编辑|文案|writ|draft/i, 'pencil'],
  [/便签|笔记|随记|记录|note|memo/i, 'note'],
  [/待办|任务|清单|todo|task|checklist/i, 'list'],
];
const alternateIcons = [
  'bookmark', 'layers', 'tag', 'link', 'focus', 'clock', 'drive', 'pin', 'shield', 'copy', 'archive',
] satisfies readonly CategoryIcon[];

export function resolveCategoryIcons(categories: readonly Category[], defaults?: DefaultCategories) {
  const icons = new Map<string, CategoryIcon>();
  const usedIcons = new Set<CategoryIcon>();
  for (const [id, icon] of [[defaults?.note, 'note'], [defaults?.task, 'list']] as const) {
    if (id) {
      icons.set(id, icon);
      usedIcons.add(icon);
    }
  }

  // Sorting the list by name keeps icons independent of the user's drag order.
  const byName = [...categories].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
  for (const { id, name } of byName) {
    if (icons.has(id)) continue;
    const icon = semanticIcons.find(([pattern]) => pattern.test(name))?.[1];
    if (icon && !usedIcons.has(icon)) {
      icons.set(id, icon);
      usedIcons.add(icon);
    }
  }
  for (const { id, name } of byName) {
    if (icons.has(id)) continue;
    const hash = [...name].reduce((value, char) => (Math.imul(31, value) + char.codePointAt(0)!) >>> 0, 0);
    const start = hash % alternateIcons.length;
    const neutralIcons = [...alternateIcons.slice(start), ...alternateIcons.slice(0, start)];
    const icon = neutralIcons.find(candidate => !usedIcons.has(candidate))
      ?? semanticIcons.find(([, candidate]) => !usedIcons.has(candidate))?.[1]
      ?? neutralIcons[0];
    icons.set(id, icon);
    usedIcons.add(icon);
  }
  return icons;
}

export function previewCategoryIcon(categories: readonly Category[], defaults: DefaultCategories | undefined, input: string, id?: string): CategoryIcon {
  const name = input.trim();
  if (!name) return 'folder';
  const existing = categories.find(category => category.name === name);
  // An empty ID is reserved for a new, unsaved category here.
  const categoryId = id ?? existing?.id ?? '';
  const otherCategories = categories.filter(category => category.id !== categoryId);
  return resolveCategoryIcons([...otherCategories, { id: categoryId, name }], defaults).get(categoryId) ?? 'folder';
}
