export type EntryKind = 'task' | 'note';
export type Dock = 'top' | 'left' | 'right';
export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'workday';

export interface Schedule {
  date: string;
  time: string | null;
  repeat: Repeat;
  remind: boolean;
  interval?: number;
  weekdays?: number[];
  shiftHolidays?: boolean;
}

export interface Category { id: string; name: string }
export interface OccurrenceOverride { date: string; time: string | null; skipped: boolean }
export interface SeriesSchedule { schedule: Schedule; from: string; until: string }

export interface ChecklistItem { id: string; text: string; done: boolean }
export interface OccurrenceEdit { scope: 'occurrence' | 'series'; date: string; time: string; effectiveFrom: string; baseRevision: number }
export interface ReminderReceipt { key: string; itemId: string; occurrence: string; occurrenceDate: string; status: string; snoozeUntil?: number | null }
export interface CaptureReference { kind: 'url' | 'file'; target: string }
export interface Entry {
  tags?: string[];
  checklist?: ChecklistItem[];
  references?: CaptureReference[];
  priority?: boolean;
  trashed?: boolean;
  occurrenceRevisions?: Record<string, number>;
  id: string;
  kind: EntryKind;
  text: string;
  done: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  categoryId: string | null;
  schedule?: Schedule | null;
  completedDates: string[];
  revision?: number;
  pinned?: boolean;
  overrides?: Record<string, OccurrenceOverride>;
  seriesFrom?: string | null;
  previousSchedules?: SeriesSchedule[];
}

export const islandThemeIds = ['warm', 'rice', 'mist', 'graphite', 'aurora', 'ice'] as const;
export type IslandTheme = typeof islandThemeIds[number];
export type IslandCompactContent = 'detail' | 'summary';
export const islandMotionIds = ['system', 'soft', 'swift', 'spring', 'off'] as const;
export type IslandMotion = typeof islandMotionIds[number];
export type IslandExpandTrigger = 'hover' | 'click';

export interface Settings {
  dock: Dock;
  monitor: string | null;
  hideFullscreen: boolean;
  reducedMotion?: boolean;
  solidIslandFallback?: boolean;
  paperPreset?: 'warm' | 'rice';
  snapGrid?: boolean;
  islandTheme?: IslandTheme;
  islandCompactContent?: IslandCompactContent;
  islandMotion?: IslandMotion;
  islandExpandTrigger?: IslandExpandTrigger;
}
export interface Draft { checklist?: ChecklistItem[]; tags?: string[]; references?: CaptureReference[]; priority?: boolean; occurrenceEdit?: OccurrenceEdit; text: string; kind: EntryKind; editingId?: string | null; categoryId: string | null; schedule?: Schedule | null; baseRevision?: number | null; occurrenceDate?: string | null }

export interface AppData {
  version: number;
  items: Entry[];
  categories: Category[];
  settings: Settings;
  draft: Draft;
  drafts?: Record<string, Draft>;
}

export type WeekStart = 'sunday' | 'monday';
export interface CalendarPreferences { ganZhi?: boolean; opacity: number; embedded: boolean; topmost: boolean; showLunar: boolean; weekStart: WeekStart }
export interface CanvasNode { x: number; y: number; width: number; height: number; groupId?: string | null }
export interface CanvasGroup { name: string }
export interface CanvasViewport { x: number; y: number; zoom: number }
export interface NoteLayout { x: number; y: number; width: number; height: number; topmost: boolean; visible: boolean; collapsed?: boolean }
export interface Workspace {
  currentEntryId: string | null;
  nodes: Record<string, CanvasNode>;
  groups: Record<string, CanvasGroup>;
  viewport: CanvasViewport;
  windows: Record<string, NoteLayout>;
}
export interface Focus { entryId: string; minutes: number; elapsedSeconds: number; status: 'running' | 'paused' | 'finished' }
export interface Snapshot {
  version: 3;
  generation: number;
  revision: number;
  savedRevision: number;
  saveError: string | null;
  data: AppData;
  workspace: Workspace;
  calendarPreferences: CalendarPreferences;
  reminders: { receipts: ReminderReceipt[] };
  focus: Focus | null;
}
export interface Mutation { snapshot: Snapshot; error?: string | null; applied: boolean }
export interface BackupPreview { path: string; version: number; itemCount: number; categoryCount: number; draftCount: number; noteWindowCount: number; hasFocus: boolean; generation: number; revision: number }
export interface LibraryInfo { activePath: string; previousPath: string | null; backupPath: string | null; error: string | null }
export interface LibraryPreview { token: number; currentPath: string; targetPath: string; noteCount: number; taskCount: number; categoryCount: number; rollback: boolean }
export interface EntryHistoryRecord {
  revision: number;
  savedAt: string;
  kind: 'created' | 'edited' | 'restored';
  changedFields: ('text' | 'tags' | 'checklist')[];
  text: string;
  tags: string[];
  checklist: ChecklistItem[];
}
export interface WorkbenchRequest { section?: 'today' | 'all' | 'archive' | 'settings' | null; entryId?: string | null; date?: string | null; occurrenceDate?: string | null }

export type V2Operation =
  | { type: 'saveEntry'; checklist?: ChecklistItem[]; tags?: string[]; references?: CaptureReference[]; priority?: boolean; id: string; expectedRevision: number | null; kind: EntryKind; text: string; categoryId: string | null; schedule: Schedule | null; effectiveFrom?: string | null; draftId?: string | null }
  | { type: 'setDone'; id: string; date?: string | null; done: boolean }
  | { type: 'setArchived'; id: string; archived: boolean }
  | { type: 'setChecklist'; id: string; expectedRevision: number; checklist: ChecklistItem[] }
  | { type: 'restoreEntryHistory'; id: string; revision: number; expectedRevision: number }
  | { type: 'setTrashed'; id: string; trashed: boolean }
  | { type: 'setPriority'; id: string; priority: boolean }
  | { type: 'setPinned'; id: string; pinned: boolean }
  | { type: 'saveDraft'; id: string; draft: Draft | null }
  | { type: 'saveCategory'; id: string; name: string }
  | { type: 'setSettings'; settings: Settings }
  | { type: 'setOccurrence'; expectedOccurrenceRevision?: number; id: string; date: string; override: OccurrenceOverride | null }
  | { type: 'setCurrent'; id: string | null }
  | { type: 'setNodes'; nodes: Record<string, CanvasNode> }
  | { type: 'setGroups'; groups: Record<string, CanvasGroup>; nodes: Record<string, CanvasNode> }
  | { type: 'setViewport'; viewport: CanvasViewport }
  | { type: 'setNoteWindow'; id: string; layout: NoteLayout }
  | { type: 'setCalendarPreferences'; preferences: CalendarPreferences }
  | { type: 'setFocus'; action: 'start' | 'pause' | 'resume' | 'end'; entryId?: string | null; minutes?: number | null }
  | { type: 'reminderAction'; key: string; action: 'dismiss' | 'snooze' | 'complete'; minutes?: number | null }
  | { type: 'retrySave' };

export interface Monitor { id: string; name: string; primary: boolean }

export function emptyData(): AppData {
  return {
    version: 1,
    items: [],
    categories: [],
    settings: { dock: 'top', monitor: null, hideFullscreen: true, islandTheme: 'warm', islandCompactContent: 'detail', islandMotion: 'system', islandExpandTrigger: 'hover' },
    draft: { text: '', kind: 'task', editingId: null, categoryId: null, schedule: null }
  };
}

export function validateData(value: unknown): AppData {
  const data = value as AppData;
  if (data && Array.isArray(data.items) && data.draft) {
    data.categories ??= [];
    data.items = data.items.map(item => ({ ...item, categoryId: item.categoryId ?? null, completedDates: item.completedDates ?? [] }));
    data.draft.categoryId ??= null;
  }
  if (!data || data.version !== 1 || !Array.isArray(data.items) ||
    !data.settings || !['top', 'left', 'right'].includes(data.settings.dock) ||
    typeof data.settings.hideFullscreen !== 'boolean' ||
    (data.settings.monitor !== null && typeof data.settings.monitor !== 'string') ||
    (data.settings.islandTheme !== undefined && !islandThemeIds.includes(data.settings.islandTheme)) ||
    (data.settings.islandCompactContent !== undefined && !['detail', 'summary'].includes(data.settings.islandCompactContent)) ||
    (data.settings.islandMotion != null && !islandMotionIds.includes(data.settings.islandMotion)) ||
    (data.settings.islandExpandTrigger !== undefined && !['hover', 'click'].includes(data.settings.islandExpandTrigger)) ||
    !data.draft || typeof data.draft.text !== 'string' ||
    !['task', 'note'].includes(data.draft.kind) ||
    (data.draft.editingId != null && typeof data.draft.editingId !== 'string') ||
    data.items.some(item => !item || typeof item.id !== 'string' || !item.id || typeof item.text !== 'string' ||
      !['task', 'note'].includes(item.kind) || typeof item.done !== 'boolean' ||
      typeof item.archived !== 'boolean' || typeof item.createdAt !== 'string' ||
      typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
      !Number.isFinite(Date.parse(item.updatedAt))) ||
    new Set(data.items.map(item => item.id)).size !== data.items.length) {
    throw new Error('数据格式无法识别，原文件已保留。请先检查数据或恢复备份。');
  }
  if (!Array.isArray(data.categories) ||
    data.categories.some(category => !category || typeof category.id !== 'string' || !category.id ||
      typeof category.name !== 'string' || !category.name.trim()) ||
    new Set(data.categories.map(category => category.id)).size !== data.categories.length ||
    data.items.some(item => item.categoryId !== null && typeof item.categoryId !== 'string') ||
    (data.draft.categoryId !== null && typeof data.draft.categoryId !== 'string') ||
    data.items.some(item => !Array.isArray(item.completedDates) || item.completedDates.some(date => !validDate(date))) ||
    data.items.some(item => item.schedule && !validSchedule(item.schedule)) ||
    (data.draft.schedule && !validSchedule(data.draft.schedule))) {
    throw new Error('分类或日期数据格式无法识别，原文件已保留。');
  }
  data.settings.islandTheme ??= 'warm';
  data.settings.islandCompactContent ??= 'detail';
  data.settings.islandMotion ??= data.settings.reducedMotion ? 'off' : 'system';
  data.settings.islandExpandTrigger ??= 'hover';
  return data;
}

export function validSchedule(schedule: Schedule): boolean {
  if (!schedule || !validDate(schedule.date)) return false;
  const interval = schedule.interval ?? 1;
  const weekdays = schedule.weekdays ?? [];
  if (!Number.isInteger(interval) || interval < 1 || interval > 365 ||
    (['none', 'workday'].includes(schedule.repeat) && interval !== 1) ||
    !Array.isArray(weekdays) || weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7) ||
    new Set(weekdays).size !== weekdays.length || (weekdays.length && schedule.repeat !== 'weekly')) return false;
  return (schedule.time === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) &&
    ['none', 'daily', 'weekly', 'monthly', 'yearly', 'workday'].includes(schedule.repeat) && typeof schedule.remind === 'boolean' &&
    (!schedule.remind || Boolean(schedule.time));
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isFinite(parsed.getTime()) && `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}` === value;
}
