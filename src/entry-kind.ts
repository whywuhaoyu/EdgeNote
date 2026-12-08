import type { DefaultCategories, Entry, Schedule } from './types';

/**
 * 统一新建纸笺的 kind 判定规则（纸笺中心新建弹窗与快记共用）：
 * - 归属默认「待办」分类，或设置了截止日期/提醒/重复，均归为 task（支持逾期统计、完成勾选与阅读态完成按钮）；
 * - 显式选回默认「便签」分类且无排期时归为 note；
 * - 其他自定义分类保留当前类型。
 */
export function resolveNewEntryKind({
  currentKind,
  categoryId,
  schedule,
  defaultCategories,
}: {
  currentKind: Entry['kind'];
  categoryId: string | null | undefined;
  schedule: Schedule | null | undefined;
  defaultCategories?: DefaultCategories;
}): Entry['kind'] {
  if (defaultCategories?.task && categoryId === defaultCategories.task) {
    return 'task';
  }
  if (schedule && Boolean(schedule.date?.trim() || schedule.time || schedule.remind || schedule.repeat !== 'none')) {
    return 'task';
  }
  if (defaultCategories?.note && categoryId === defaultCategories.note) {
    return 'note';
  }
  return currentKind;
}
