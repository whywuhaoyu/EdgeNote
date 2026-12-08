import type { Occurrence } from './calendar-utils';
import { occurrenceTime } from './reminder-display';
import { prioritizeOrder } from './order-model';
import { entryPriority, priorityLevels } from './types';
import type { Dock, Entry, FloatingBallEmptyMode, IslandContent } from './types';

export type DeadlineStatus = 'overdue' | 'soon' | 'today';

export type DesktopFeedRow = {
  item: Entry;
  occurrence: Occurrence | null;
  deadline?: DeadlineStatus;
};

export type DesktopFeedGroupId = 'pending' | 'today' | 'later' | 'completed';

export type DesktopFeedGroup = {
  id: DesktopFeedGroupId;
  label: string;
  rows: DesktopFeedRow[];
  sortable: boolean;
  defaultOpen: boolean;
};

export function deadlineStatus(occurrence: Occurrence | null, today: string, now: Date): DeadlineStatus | undefined {
  if (!occurrence || occurrence.done) return;
  if (occurrence.date < today) return 'overdue';
  const at = occurrenceTime(occurrence);
  if (at) {
    const remaining = at.getTime() - now.getTime();
    if (remaining < 0) return 'overdue';
    if (remaining <= 2 * 60 * 60_000) return 'soon';
  }
  return occurrence.date === today ? 'today' : undefined;
}

/**
 * 统一的未完成纸笺默认排序（用户未手动拖拽时的基准顺序）：
 * 1. 有排期的事项在前，按截止时间由近到远（逾期 -> 今日临近 -> 未来最近）
 * 2. 同排期按优先级由高到低（紧急 -> 重要 -> 普通）
 * 3. 无排期事项排在后，按优先级、最近更新时间由新到旧
 */
export function comparePendingRows(a: DesktopFeedRow, b: DesktopFeedRow): number {
  const aSched = a.occurrence ? `${a.occurrence.date}T${a.occurrence.time ?? '23:59'}` : null;
  const bSched = b.occurrence ? `${b.occurrence.date}T${b.occurrence.time ?? '23:59'}` : null;
  if (aSched && bSched) {
    const timeDiff = aSched.localeCompare(bSched);
    if (timeDiff !== 0) return timeDiff;
  } else if (aSched !== bSched) {
    return aSched ? -1 : 1;
  }
  const priorityDiff = priorityLevels.indexOf(entryPriority(b.item)) - priorityLevels.indexOf(entryPriority(a.item));
  if (priorityDiff !== 0) return priorityDiff;
  return b.item.updatedAt.localeCompare(a.item.updatedAt);
}

/** 已完成列表按最近完成/排期倒序展示，方便回顾刚完成的事项。 */
export function compareDoneRows(a: DesktopFeedRow, b: DesktopFeedRow): number {
  const aKey = a.occurrence ? `${a.occurrence.date}T${a.occurrence.time ?? '23:59'}` : '';
  const bKey = b.occurrence ? `${b.occurrence.date}T${b.occurrence.time ?? '23:59'}` : '';
  return bKey.localeCompare(aKey) || b.item.updatedAt.localeCompare(a.item.updatedAt);
}

export interface DesktopFeedInput {
  todayRows: DesktopFeedRow[];
  otherRows: DesktopFeedRow[];
  doneRows: DesktopFeedRow[];
  activeCategory: string | null;
  content: IslandContent;
  savedOrder: readonly string[];
  today: string;
  now: Date;
  dock: Dock;
  floatingBallEmptyMode?: FloatingBallEmptyMode;
  focusedRow?: DesktopFeedRow;
}

export interface DesktopFeedResult {
  /** 跨分类的统一未完成序列（已套用手动顺序），用于拖拽保存时回填全局顺序槽位 */
  pending: DesktopFeedRow[];
  /** 当前分类下的全部未完成项（已套用手动顺序） */
  visiblePending: DesktopFeedRow[];
  /** 当前分类下今日与逾期的未完成项（保持手动顺序） */
  todayOrOverduePending: DesktopFeedRow[];
  /** 当前分类下未来或无排期的未完成项（保持手动顺序） */
  laterPending: DesktopFeedRow[];
  /** 当前分类下已完成的事项 */
  visibleDone: DesktopFeedRow[];
  /** 纸笺面板分组（与紧凑态/悬浮球保持同一事实源） */
  feedGroups: DesktopFeedGroup[];
  /** 悬浮球/收起胶囊当前主队列 */
  compactPending: DesktopFeedRow[];
  /** 悬浮球/收起胶囊当前展示的首要纸笺 */
  compactRow?: DesktopFeedRow;
  /** 是否处于“今日已清空，回退预告后续首条”的状态 */
  isUpcomingFallback: boolean;
  /** 悬浮球与收起胶囊对应的未完成计数（与主队列口径一致） */
  compactCount: number;
  /** 今日（含当天排期）未完成数量，用于顶部滚轮速览等统计 */
  todayCount: number;
  /** 是否今日与逾期均为空且悬浮球配置为显示空闲球面 */
  floatIdleEmpty: boolean;
}

export function resolveDesktopFeed(input: DesktopFeedInput): DesktopFeedResult {
  const {
    todayRows,
    otherRows,
    doneRows,
    activeCategory,
    content,
    savedOrder,
    today,
    now,
    dock,
    floatingBallEmptyMode = 'next',
    focusedRow,
  } = input;

  const inFeed = (row: DesktopFeedRow) => !activeCategory || row.item.categoryId === activeCategory;
  const pending = prioritizeOrder(
    [...todayRows, ...otherRows].sort(comparePendingRows),
    savedOrder,
    row => row.item.id,
  );
  const visiblePending = pending
    .filter(inFeed)
    .map(row => ({ ...row, deadline: deadlineStatus(row.occurrence, today, now) }));

  const todayOrOverduePending = visiblePending.filter(
    row => Boolean(row.occurrence && row.occurrence.date <= today),
  );
  const laterPending = visiblePending.filter(
    row => !(row.occurrence && row.occurrence.date <= today),
  );
  const todayCount = visiblePending.filter(row => row.occurrence?.date === today).length;
  const visibleDone = doneRows.filter(inFeed).sort(compareDoneRows);

  const isTodayScope = content === 'today';
  const hasTodayOrOverdue = todayOrOverduePending.length > 0;
  const floatIdleEmpty = dock === 'float'
    && !focusedRow
    && !hasTodayOrOverdue
    && floatingBallEmptyMode === 'idle';

  const feedGroups: DesktopFeedGroup[] = isTodayScope
    ? [
        {
          id: 'today',
          label: '今日待办',
          rows: todayOrOverduePending,
          sortable: true,
          defaultOpen: true,
        },
        {
          id: 'later',
          label: '后续未完成',
          rows: laterPending,
          sortable: true,
          defaultOpen: !hasTodayOrOverdue,
        },
        {
          id: 'completed',
          label: '已完成',
          rows: visibleDone,
          sortable: false,
          defaultOpen: visiblePending.length === 0 || visibleDone.length < 4,
        },
      ]
    : [
        {
          id: 'pending',
          label: '未完成',
          rows: visiblePending,
          sortable: true,
          defaultOpen: true,
        },
        {
          id: 'completed',
          label: '已完成',
          rows: visibleDone,
          sortable: false,
          defaultOpen: visiblePending.length === 0 || visibleDone.length < 4,
        },
      ];

  let compactPending: DesktopFeedRow[];
  let isUpcomingFallback = false;

  if (isTodayScope) {
    if (hasTodayOrOverdue) {
      compactPending = todayOrOverduePending;
    } else if (floatIdleEmpty) {
      compactPending = [];
    } else {
      compactPending = laterPending;
      isUpcomingFallback = laterPending.length > 0;
    }
  } else {
    if (floatIdleEmpty) {
      compactPending = [];
    } else {
      compactPending = visiblePending;
      // 仅在全部未完成都在未来且今日为空、同时未手动指定顺序时，才视作“预告下一项”样式；
      // 无论是否预告，compactPending[0] 始终严格遵循 visiblePending[0]（即面板第 1 条）。
      isUpcomingFallback = dock === 'float' && !hasTodayOrOverdue && visiblePending.length > 0 && savedOrder.length === 0;
    }
  }

  const compactRow = focusedRow ?? compactPending[0];
  const compactCount = floatIdleEmpty
    ? 0
    : isTodayScope
      ? (hasTodayOrOverdue ? todayOrOverduePending.length : 0)
      : visiblePending.length;

  return {
    pending,
    visiblePending,
    todayOrOverduePending,
    laterPending,
    visibleDone,
    feedGroups,
    compactPending,
    compactRow,
    isUpcomingFallback,
    compactCount,
    todayCount,
    floatIdleEmpty,
  };
}
