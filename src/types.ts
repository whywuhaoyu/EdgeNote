import { validTextStyles, type TextStyleSpan } from './text-styles';
import type { SavedView } from './saved-views';
import type { ActiveBallDesign, BallDesign, BallDesignAction, BallDesignPreset } from './ball-design';
import type { BallShellAction, BallShellMotion, BallShellPlugin } from './ball-shell';
export type { TextColor, TextStyleSpan } from './text-styles';

export type EntryKind = 'task' | 'note';
export type Dock = 'top' | 'left' | 'right' | 'float';
export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'workday';
export const priorityLevels = ['normal', 'important', 'urgent'] as const;
export type PriorityLevel = typeof priorityLevels[number];
export const priorityLabels: Record<PriorityLevel, string> = { normal: '普通', important: '重要', urgent: '紧急' };

export function entryPriority(value?: { priority?: boolean; priorityLevel?: PriorityLevel }): PriorityLevel {
  return value?.priorityLevel ?? (value?.priority ? 'urgent' : 'normal');
}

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
export interface DefaultCategories { note: string; task: string }
export interface OccurrenceOverride {
  date: string;
  time: string | null;
  skipped: boolean;
  remind?: boolean | null;
  originalRemind?: boolean | null;
}
export interface SeriesSchedule { schedule: Schedule; from: string; until: string }

export interface ChecklistItem { id: string; text: string; done: boolean }
export interface OccurrenceEdit { scope: 'occurrence' | 'series'; date: string; time: string; remind?: boolean; effectiveFrom: string; baseRevision: number }
export interface ReminderReceipt { key: string; itemId: string; occurrence: string; occurrenceDate: string; status: string; snoozeUntil?: number | null }
export interface CaptureReference { kind: 'url' | 'file'; target: string }
export interface Entry {
  tags?: string[];
  checklist?: ChecklistItem[];
  references?: CaptureReference[];
  priority?: boolean;
  priorityLevel?: PriorityLevel;
  trashed?: boolean;
  occurrenceRevisions?: Record<string, number>;
  id: string;
  kind: EntryKind;
  text: string;
  textStyles?: TextStyleSpan[];
  bodyFormat?: BodyFormat;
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

export const islandThemeIds = [
  'warm', 'rice', 'mist', 'ice', 'sandstone', 'rosePaper',
  'graphite', 'aurora', 'amber', 'berry', 'blueprint', 'pineNight', 'slateNight', 'custom',
] as const;
export type IslandTheme = typeof islandThemeIds[number];
export const islandCategoryPlacements = ['left', 'top', 'right'] as const;
export type IslandCategoryPlacement = typeof islandCategoryPlacements[number];
export const islandPanelCategoryModes = ['auto', 'all', 'selected'] as const;
export type IslandPanelCategoryMode = typeof islandPanelCategoryModes[number];
export const islandPanelCategoryDirectories = ['auto', 'show', 'hide'] as const;
export type IslandPanelCategoryDirectory = typeof islandPanelCategoryDirectories[number];
export const islandPanelCategoryLimitRange = { min: 1, max: 99, default: 5 } as const;
const corePaletteFields = ['paper', 'ink', 'button', 'buttonText'] as const;
const paletteFields = [...corePaletteFields, 'surface', 'muted', 'accent', 'border', 'control', 'controlBorder', 'hover', 'selected',
  'focus', 'checked', 'checkedText', 'success', 'warning', 'danger', 'spiritEye'] as const;
type PaletteField = typeof paletteFields[number];
export type IslandPalette = Partial<Record<PaletteField, string>>;
export type PaletteColors = IslandPalette & Record<typeof corePaletteFields[number], string>;
export interface NamedPalette { id: string; name: string; colors: PaletteColors }
export const paletteNameLimit = 24;
export type IslandCompactContent = 'detail' | 'summary';
export const islandContentIds = ['auto', 'today', 'tasks', 'notes', 'category'] as const;
export type IslandContent = typeof islandContentIds[number];
export const islandWidthRange = { min: 320, max: 1000, default: 576 } as const;
export const islandSideLengthRange = { min: 88, max: 360, default: 112 } as const;
export const islandPanelHeightRange = { min: 320, max: 900, default: 510 } as const;
export const islandPanelWidthRange = { min: 360, max: 960, default: 576 } as const;
export function defaultPanelWidth(dock: Dock) {
  return dock === 'left' || dock === 'right' ? islandPanelWidthRange.min : islandPanelWidthRange.default;
}
export const islandOpacityRange = { min: 80, max: 100, default: 100 } as const;
export const floatingIslandSizeRange = { min: 48, max: 96, default: 56 } as const;
export const floatingIslandStyles = [['paper', '纸签'], ['glow', '微光'], ['outline', '轮廓']] as const;
export type FloatingIslandStyle = typeof floatingIslandStyles[number][0];
export const ballStandbyMotions = [
  ['none', '静止'], ['breathe', '呼吸'], ['ripple', '涟漪'], ['orbit', '环流'], ['shimmer', '微闪'],
] as const;
export const ballOrnaments = [
  ['plain', '无饰边'], ['double-ring', '双环'], ['dotted-ring', '点环'], ['halo', '柔光'],
] as const;
export const ballPresetLimit = 24;
export interface FloatingBallAppearance {
  motion: typeof ballStandbyMotions[number][0];
  ornament: typeof ballOrnaments[number][0];
  accent?: string;
  intensity: number;
}
export interface FloatingBallDesign {
  name: string;
  style: FloatingIslandStyle;
  appearance: FloatingBallAppearance;
}
export interface FloatingBallPreset extends FloatingBallDesign { id: string }
export const floatingIslandShapes = [['circle', '圆球'], ['rounded', '圆角纸签'], ['capsule', '短胶囊']] as const;
export type FloatingIslandShape = typeof floatingIslandShapes[number][0];
export const floatingIslandDisplays = [['smart', '智能摘要'], ['title', '当前纸笺'], ['count', '待办数量']] as const;
export type FloatingIslandDisplay = typeof floatingIslandDisplays[number][0];
export const floatingBallEmptyModes = [['next', '显示下一件'], ['idle', '显示空闲球面']] as const;
export type FloatingBallEmptyMode = typeof floatingBallEmptyModes[number][0];
export const chineseFonts = [['notoSans', '思源黑体'], ['yahei', '微软雅黑'], ['notoSerif', '思源宋体']] as const;
export const englishFonts = [['inter', 'Inter'], ['workSans', 'Work Sans'], ['segoe', 'Segoe UI']] as const;
export const uiFontScaleRange = { min: 90, max: 120, step: 5, default: 100 } as const;
export const surfaceMaterialIds = ['paper', 'frosted', 'clear', 'acrylic', 'gradient'] as const;
export type SurfaceMaterial = typeof surfaceMaterialIds[number];
export type AppearanceSurface = 'island' | 'ball' | 'quickPanel' | 'workbench';
export const appearancePageIds = ['theme', 'wallpaper', 'island', 'ball', 'spirit', 'quickPanel', 'workbench', 'typography'] as const;
export type AppearancePage = typeof appearancePageIds[number];
export const spiritPersonaIds = ['scholar', 'cheerful', 'concise', 'strict'] as const;
export type SpiritPersona = typeof spiritPersonaIds[number];
export const spiritAccessoryIds = [
  'none', 'sprout', 'catEars', 'headphones', 'glasses',
  'crown', 'ribbon', 'halo', 'beret', 'starClip',
] as const;
export type SpiritAccessory = typeof spiritAccessoryIds[number];
export interface SpiritWeatherLocation {
  name: string;
  latitude: number;
  longitude: number;
}
export interface SpiritProactiveConfig {
  dueSoon: boolean;
  overdue: boolean;
  focus: boolean;
  complete: boolean;
  greeting: boolean;
  weather: boolean;
  rest: boolean;
  hourlyChime: boolean;
  dueSoonMinutes: number;
  overdueIntervalMinutes: number;
  minGapMinutes: number;
  bubbleDurationSeconds: number;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  restIntervalMinutes: number;
  weatherIntervalMinutes: number;
}
export interface SpiritStats {
  totalCompleted: number;
  totalFocusMinutes: number;
  totalPets: number;
  firstActiveDate?: string | null;
}
export const defaultSpiritProactiveConfig: SpiritProactiveConfig = {
  dueSoon: true,
  overdue: true,
  focus: true,
  complete: true,
  greeting: true,
  weather: true,
  rest: false,
  hourlyChime: false,
  dueSoonMinutes: 15,
  overdueIntervalMinutes: 30,
  minGapMinutes: 2,
  bubbleDurationSeconds: 5,
  quietHoursEnabled: false,
  quietStart: '22:30',
  quietEnd: '08:00',
  restIntervalMinutes: 60,
  weatherIntervalMinutes: 45,
};
export const settingsSectionIds = ['general', 'templates', 'dock', 'appearance', 'ai', 'runtime', 'data'] as const;
export type SettingsSection = typeof settingsSectionIds[number];
export type BodyFormat = 'markdown';
export const surfaceOpacityRange = { min: 60, max: 100, default: 100 } as const;
export const categoryNameLengthRange = { min: 1, max: 32, default: 16 } as const;
export const islandMotionIds = ['system', 'soft', 'swift', 'spring', 'reveal', 'cascade', 'halo', 'off'] as const;
export type IslandMotion = typeof islandMotionIds[number];
export type IslandExpandTrigger = 'hover' | 'click';
export const islandSpeedIds = ['fast', 'standard', 'slow'] as const;
export type IslandSpeed = typeof islandSpeedIds[number];

export interface BackgroundImage { dataUrl: string; opacity: number }

export interface Settings {
  appearancePageOrder?: AppearancePage[];
  settingsSectionOrder?: SettingsSection[];
  dock: Dock;
  monitor: string | null;
  floatingIslandCrossMonitor?: boolean;
  hideFullscreen: boolean;
  reducedMotion?: boolean;
  solidIslandFallback?: boolean;
  paperPreset?: 'warm' | 'rice';
  snapGrid?: boolean;
  islandTheme?: IslandTheme;
  islandPalette?: Partial<Record<IslandTheme, IslandPalette>>;
  namedPalettes?: NamedPalette[];
  activeNamedPalette?: string;
  islandCategoryPlacement?: IslandCategoryPlacement;
  islandPanelCategoryMode?: IslandPanelCategoryMode;
  islandPanelCategoryLimit?: number | null;
  islandPanelCategoryIds?: string[];
  islandPanelCategoryDirectory?: IslandPanelCategoryDirectory;
  islandCompactContent?: IslandCompactContent;
  islandContent?: IslandContent;
  islandWidth?: number;
  islandSideLength?: number;
  islandPanelHeight?: number;
  islandPanelWidth?: number;
  islandCompactOpacity?: number;
  islandPanelOpacity?: number;
  islandSurface?: SurfaceMaterial;
  floatingIslandSurface?: SurfaceMaterial;
  quickPanelSurface?: SurfaceMaterial;
  workbenchSurface?: SurfaceMaterial;
  surfaceOpacities?: Partial<Record<AppearanceSurface, number>>;
  backgroundImage?: BackgroundImage;
  floatingIslandSize?: number;
  floatingIslandStyle?: FloatingIslandStyle;
  floatingBallAppearance?: FloatingBallAppearance;
  floatingBallPresets?: FloatingBallPreset[];
  ballDesigns?: BallDesignPreset[];
  activeBallDesign?: ActiveBallDesign;
  activeBallShell?: string;
  ballShellPlugins?: BallShellPlugin[];
  hiddenBallShells?: string[];
  floatingIslandShape?: FloatingIslandShape;
  floatingIslandAutoShape?: boolean;
  topIslandAutoHide?: boolean;
  edgeStrip?: boolean;
  excludeFromCapture?: boolean;
  floatingBallSpirit?: boolean;
  spiritProactiveMuted?: boolean;
  spiritWeatherCity?: string | null;
  spiritWeatherLocation?: SpiritWeatherLocation | null;
  spiritName?: string | null;
  spiritPersona?: SpiritPersona;
  spiritAccessory?: SpiritAccessory;
  spiritProactiveConfig?: Partial<SpiritProactiveConfig> | null;
  spiritStats?: Partial<SpiritStats> | null;
  focusDurationMinutes?: number;
  islandLiquidEdge?: boolean;
  realBackdropBlur?: boolean;
  floatingIslandDisplay?: FloatingIslandDisplay;
  floatingBallEmptyMode?: FloatingBallEmptyMode;
  chineseFont?: typeof chineseFonts[number][0];
  englishFont?: typeof englishFonts[number][0];
  uiFontScale?: number;
  islandCategoryId?: string | null;
  islandMotion?: IslandMotion;
  islandExpandTrigger?: IslandExpandTrigger;
  islandExpandSpeed?: IslandSpeed;
  islandCollapseSpeed?: IslandSpeed;
  categoryNameLimit?: number;
}
export interface Draft { checklist?: ChecklistItem[]; tags?: string[]; references?: CaptureReference[]; priority?: boolean; priorityLevel?: PriorityLevel; occurrenceEdit?: OccurrenceEdit; text: string; textStyles?: TextStyleSpan[]; bodyFormat?: BodyFormat; kind: EntryKind; editingId?: string | null; categoryId: string | null; schedule?: Schedule | null; captureDateCleared?: boolean; baseRevision?: number | null; occurrenceDate?: string | null }

export const templateNameLimit = 32;
export const templateTextLimit = 10_000;

export interface TemplateContent {
  bodyFormat?: BodyFormat;
  kind: EntryKind;
  categoryId: string | null;
  text: string;
  textStyles?: TextStyleSpan[];
  tags: string[];
  priorityLevel: PriorityLevel;
  checklist: ChecklistItem[];
}

export interface EntryTemplate extends TemplateContent {
  id: string;
  name: string;
  favorite: boolean;
  revision: number;
}

export interface TemplateEditorDraft {
  template: Omit<EntryTemplate, 'revision'>;
  revision: number | null;
  content?: { title: string; body: string; titleStyles: TextStyleSpan[]; bodyStyles: TextStyleSpan[] };
  pendingTag?: string;
  pendingStep?: string;
}
export interface AiComposerDraft {
  description?: string;
  authoredDirection?: string;
  direction?: string;
  suggestion?: string;
}
export interface PaletteEditorDraft {
  composer?: AiComposerDraft;
  candidate?: NamedPalette;
}
export interface BallEditorDraft {
  composer?: AiComposerDraft;
  source?: 'ai' | 'json';
  candidate?: BallDesign;
  rawJson?: string;
  name?: string;
  fromAi?: boolean;
  selected?: { id: string; legacy?: boolean; baseDesign?: BallDesign };
  preview?: boolean;
}
export interface SettingsDrafts {
  shell?: { composer?: AiComposerDraft; fromAi?: boolean; candidate?: BallShellMotion };
  template?: TemplateEditorDraft;
  palette?: PaletteEditorDraft;
  ball?: BallEditorDraft;
}

export interface AppData {
  version: number;
  items: Entry[];
  templates: EntryTemplate[];
  savedViews: SavedView[];
  completionTrackingStartedOn?: string;
  completionRecords: { entryId: string; occurrenceDate: string | null; completedOn: string }[];
  categories: Category[];
  defaultCategories?: DefaultCategories;
  settings: Settings;
  draft: Draft;
  drafts?: Record<string, Draft>;
}

export type WeekStart = 'sunday' | 'monday';
export interface CalendarPreferences { ganZhi?: boolean; opacity: number; embedded: boolean; topmost: boolean; showLunar: boolean; weekStart: WeekStart }
export interface CanvasNode { x: number; y: number; width: number; height: number; groupId?: string | null }
export interface CanvasGroup { name: string }
export interface CanvasLink { id: string; sourceId: string; targetId: string; label: string }
export interface CanvasViewport { x: number; y: number; zoom: number }
export type NoteDockSide = 'left' | 'right';
export interface NoteLayout { x: number; y: number; width: number; height: number; topmost: boolean; visible: boolean; collapsed?: boolean; dockSide?: NoteDockSide; pinnedExpanded?: boolean }
export interface Workspace {
  firstRun?: { step: 'welcome' } | { step: 'ball'; previousDock: Settings['dock'] };
  settingsDrafts?: SettingsDrafts;
  currentEntryId: string | null;
  nodes: Record<string, CanvasNode>;
  groups: Record<string, CanvasGroup>;
  links?: CanvasLink[];
  viewport: CanvasViewport;
  windows: Record<string, NoteLayout>;
  islandOrder?: string[];
  floatingIslandPosition?: { x: number; y: number };
  paperPanelPosition?: { x: number; y: number };
  floatingIslandMonitor?: string;
  paperPanelMonitor?: string;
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
export interface BackupPreview { path: string; version: number; itemCount: number; categoryCount: number; draftCount: number; noteWindowCount: number; fileReferenceCount: number; hasFocus: boolean; generation: number; revision: number }
export interface LibraryInfo { activePath: string; previousPath: string | null; backupPath: string | null; error: string | null }
export interface LibraryPreview { token: number; currentPath: string; targetPath: string; itemCount: number; categoryCount: number; rollback: boolean }
export interface EntryHistoryRecord {
  bodyFormat?: BodyFormat;
  revision: number;
  savedAt: string;
  kind: 'created' | 'edited' | 'restored';
  changedFields: ('text' | 'tags' | 'checklist')[];
  text: string;
  textStyles?: TextStyleSpan[];
  tags: string[];
  checklist: ChecklistItem[];
}
export type QuickFindTarget = { kind: 'entry'; id: string; generation: number; includeArchived: boolean }
  | { kind: 'savedView'; id: string; generation: number }
  | { kind: 'section'; section: 'today' | 'all' | 'calendar' | 'settings' };
export interface WorkbenchEntryHandoff {
  generation: number;
  intent: 'edit' | 'schedule';
}
export interface WorkbenchRequest {
  section?: 'today' | 'all' | 'tasks' | 'notes' | 'archive' | 'settings' | 'calendar' | null;
  entryId?: string | null;
  date?: string | null;
  occurrenceDate?: string | null;
  categoryId?: string | null;
  entryHandoff?: WorkbenchEntryHandoff | null;
  fromQuickFind?: boolean;
  canReturnToList?: boolean;
  reveal?: { id: string; generation: number; includeArchived: boolean } | null;
  savedView?: { id: string; generation: number } | null;
}

export type V2Operation = BallDesignAction | BallShellAction
  | { type: 'saveEntry'; checklist?: ChecklistItem[]; tags?: string[]; references?: CaptureReference[]; priority?: PriorityLevel; id: string; expectedRevision: number | null; kind: EntryKind; text: string; textStyles?: TextStyleSpan[]; bodyFormat?: BodyFormat; categoryId: string | null; schedule: Schedule | null; effectiveFrom?: string | null; draftId?: string | null }
  | { type: 'setDone'; id: string; date?: string | null; done: boolean }
  | { type: 'setArchived'; id: string; archived: boolean }
  | { type: 'setChecklist'; id: string; expectedRevision: number; checklist: ChecklistItem[] }
  | { type: 'restoreEntryHistory'; id: string; revision: number; expectedRevision: number }
  | { type: 'setTrashed'; id: string; trashed: boolean }
  | { type: 'deleteEntry'; id: string }
  | { type: 'emptyTrash' }
  | { type: 'setPriority'; id: string; priority: PriorityLevel | boolean }
  | { type: 'setPinned'; id: string; pinned: boolean }
  | { type: 'saveDraft'; id: string; draft: Draft | null }
  | { type: 'setSettingsDraft'; slot: keyof SettingsDrafts; draft: SettingsDrafts[keyof SettingsDrafts] | null }
  | { type: 'saveTemplate'; template: Omit<EntryTemplate, 'revision'>; expectedRevision: number | null; finishDraft?: boolean }
  | { type: 'deleteTemplate'; id: string; expectedRevision: number; finishDraft?: boolean }
  | { type: 'setTemplateFavorite'; id: string; favorite: boolean; expectedRevision: number }
  | { type: 'saveView'; view: Omit<SavedView, 'revision'>; expectedRevision: number | null }
  | { type: 'deleteView'; id: string; expectedRevision: number }
  | { type: 'reorderViews'; ids: string[]; expectedIds: string[] }
  | { type: 'saveCategory'; id: string; name: string }
  | { type: 'deleteCategory'; id: string }
  | { type: 'moveCategory'; id: string; targetId: string; after: boolean }
  | { type: 'setIslandOrder'; ids: string[]; expectedIds: string[] }
  | { type: 'setSettings'; settings: Settings }
  | { type: 'recordSpiritActivity'; pets?: number; focusMinutes?: number }
  | { type: 'syncSpiritHistory' }
  | { type: 'finishFirstRun'; tryBall: boolean }
  | { type: 'restoreFirstRunDock' }
  | { type: 'resetAppearance'; settings: Settings }
  | { type: 'resizeFloatingIsland'; steps: number }
  | { type: 'resizePaperPanel'; width: number; height: number }
  | { type: 'setOccurrence'; expectedOccurrenceRevision?: number; id: string; date: string; override: OccurrenceOverride | null }
  | { type: 'setCurrent'; id: string | null }
  | { type: 'setNodes'; nodes: Record<string, CanvasNode> }
  | { type: 'setGroups'; groups: Record<string, CanvasGroup>; nodes: Record<string, CanvasNode> }
  | { type: 'saveCanvasLink'; link: CanvasLink; expectedLink?: CanvasLink | null }
  | { type: 'deleteCanvasLink'; link: CanvasLink }
  | { type: 'setViewport'; viewport: CanvasViewport }
  | { type: 'setNoteWindow'; id: string; layout: NoteLayout }
  | { type: 'setCalendarPreferences'; preferences: CalendarPreferences }
  | { type: 'setFocus'; action: 'start' | 'pause' | 'resume' | 'end'; entryId?: string | null; minutes?: number | null }
  | { type: 'reminderAction'; key: string; action: 'dismiss' | 'snooze' | 'complete'; minutes?: number | null }
  | { type: 'retrySave' };

export interface Monitor {
  id: string;
  name: string;
  primary: boolean;
  width: number;
  height: number;
  scaleFactor: number;
}

export function emptyData(): AppData {
  const data: AppData = {
    version: 1,
    items: [],
    templates: [],
    savedViews: [],
    completionRecords: [],
    categories: [],
    settings: { dock: 'top', monitor: null, hideFullscreen: true, islandTheme: 'warm', islandCompactContent: 'detail', islandContent: 'auto',
      islandWidth: islandWidthRange.default, islandSideLength: islandSideLengthRange.default, islandPanelHeight: islandPanelHeightRange.default,
      islandCompactOpacity: islandOpacityRange.default, islandPanelOpacity: islandOpacityRange.default,
      floatingIslandSize: floatingIslandSizeRange.default, floatingIslandStyle: 'paper',
      islandMotion: 'system', islandExpandTrigger: 'hover', islandExpandSpeed: 'standard', islandCollapseSpeed: 'standard',
      categoryNameLimit: categoryNameLengthRange.default },
    draft: { text: '', kind: 'note', editingId: null, categoryId: null, schedule: null }
  };
  initializeDefaultCategories(data);
  return data;
}
function initializeDefaultCategories(data: AppData) {
  if (data.defaultCategories) return;
  const ensureCategory = (name: string, preferredId: string): Category => {
    const existing = data.categories.find(category => category.name.trim() === name);
    if (existing) return existing;
    let id = preferredId;
    for (let suffix = 2; data.categories.some(category => category.id === id); suffix++) {
      id = `${preferredId}-${suffix}`;
    }
    const category = {id, name};
    data.categories.push(category);
    return category;
  };
  const note = ensureCategory('便签', 'default-note');
  const task = ensureCategory('待办', 'default-task');
  data.categories = [note, task, ...data.categories.filter(category => category.id !== note.id && category.id !== task.id)];
  data.defaultCategories = {note: note.id, task: task.id};
  for (const item of data.items) item.categoryId ??= data.defaultCategories[item.kind];
  for (const draft of [data.draft, ...Object.values(data.drafts ?? {})]) {
    if (draft.categoryId != null) continue;
    const entry = data.items.find(item => item.id === draft.editingId);
    if (entry) draft.categoryId = entry.categoryId;
    else if (draft.text || draft.schedule || draft.tags?.length || draft.checklist?.length || draft.references?.length) {
      draft.categoryId = data.defaultCategories[draft.kind];
    }
  }
}

export function validateData(value: unknown): AppData {
  const data = value as AppData;
  if (data && Array.isArray(data.items) && data.draft) {
    data.categories ??= [];
    data.templates ??= [];
    data.savedViews ??= [];
    data.completionRecords ??= [];
    data.items = data.items.map(item => ({ ...item, categoryId: item.categoryId ?? null, completedDates: item.completedDates ?? [] }));
    data.draft.categoryId ??= null;
  }
  if (!data || data.version !== 1 || !Array.isArray(data.items) ||
    !data.settings || !['top', 'left', 'right', 'float'].includes(data.settings.dock) ||
    typeof data.settings.hideFullscreen !== 'boolean' ||
    (data.settings.monitor !== null && typeof data.settings.monitor !== 'string') ||
    (data.settings.floatingIslandCrossMonitor !== undefined && typeof data.settings.floatingIslandCrossMonitor !== 'boolean') ||
    (data.settings.islandTheme !== undefined && !islandThemeIds.includes(data.settings.islandTheme)) ||
    (data.settings.islandCategoryPlacement !== undefined && !islandCategoryPlacements.includes(data.settings.islandCategoryPlacement)) ||
    (data.settings.islandPanelCategoryMode !== undefined && !islandPanelCategoryModes.includes(data.settings.islandPanelCategoryMode)) ||
    (data.settings.islandPanelCategoryDirectory !== undefined && !islandPanelCategoryDirectories.includes(data.settings.islandPanelCategoryDirectory)) ||
    (data.settings.islandPanelCategoryLimit != null && (!Number.isInteger(data.settings.islandPanelCategoryLimit) ||
      data.settings.islandPanelCategoryLimit < islandPanelCategoryLimitRange.min || data.settings.islandPanelCategoryLimit > islandPanelCategoryLimitRange.max)) ||
    !validIslandPalette(data.settings.islandPalette) || !validNamedPalettes(data.settings) ||
    (data.settings.islandCompactContent !== undefined && !['detail', 'summary'].includes(data.settings.islandCompactContent)) ||
    (data.settings.islandContent !== undefined && !islandContentIds.includes(data.settings.islandContent)) ||
    (data.settings.islandWidth !== undefined && (!Number.isInteger(data.settings.islandWidth) ||
      data.settings.islandWidth < islandWidthRange.min || data.settings.islandWidth > islandWidthRange.max)) ||
    (data.settings.islandSideLength !== undefined && (!Number.isInteger(data.settings.islandSideLength) ||
      data.settings.islandSideLength < islandSideLengthRange.min || data.settings.islandSideLength > islandSideLengthRange.max)) ||
    (data.settings.islandPanelWidth !== undefined && (!Number.isInteger(data.settings.islandPanelWidth) ||
      data.settings.islandPanelWidth < islandPanelWidthRange.min || data.settings.islandPanelWidth > islandPanelWidthRange.max)) ||
    (data.settings.islandPanelHeight !== undefined && (!Number.isInteger(data.settings.islandPanelHeight) ||
      data.settings.islandPanelHeight < islandPanelHeightRange.min || data.settings.islandPanelHeight > islandPanelHeightRange.max)) ||
    [data.settings.islandCompactOpacity, data.settings.islandPanelOpacity].some(value => value !== undefined &&
      (!Number.isInteger(value) || value < islandOpacityRange.min || value > islandOpacityRange.max)) ||
    [data.settings.islandSurface, data.settings.floatingIslandSurface, data.settings.quickPanelSurface, data.settings.workbenchSurface]
      .some(value => value !== undefined && !surfaceMaterialIds.includes(value)) ||
    (data.settings.surfaceOpacities !== undefined && (!data.settings.surfaceOpacities ||
      typeof data.settings.surfaceOpacities !== 'object' || Array.isArray(data.settings.surfaceOpacities) ||
      Object.values(data.settings.surfaceOpacities).some(value => !Number.isInteger(value) ||
        value < surfaceOpacityRange.min || value > surfaceOpacityRange.max))) ||
    !validBackgroundImage(data.settings.backgroundImage) ||
    (data.settings.floatingIslandSize !== undefined && (!Number.isInteger(data.settings.floatingIslandSize) ||
      data.settings.floatingIslandSize < floatingIslandSizeRange.min || data.settings.floatingIslandSize > floatingIslandSizeRange.max)) ||
    (data.settings.floatingIslandStyle !== undefined && !floatingIslandStyles.some(([style]) => style === data.settings.floatingIslandStyle)) ||
    (data.settings.floatingBallAppearance !== undefined && !validBallAppearance(data.settings.floatingBallAppearance)) ||
    !validBallPresets(data.settings.floatingBallPresets) ||
    (data.settings.floatingIslandShape !== undefined && !floatingIslandShapes.some(([shape]) => shape === data.settings.floatingIslandShape)) ||
    [data.settings.floatingIslandAutoShape, data.settings.topIslandAutoHide, data.settings.edgeStrip, data.settings.excludeFromCapture, data.settings.floatingBallSpirit, data.settings.spiritProactiveMuted, data.settings.islandLiquidEdge, data.settings.realBackdropBlur].some(value => value !== undefined && typeof value !== 'boolean') ||
    (data.settings.spiritWeatherCity !== undefined && data.settings.spiritWeatherCity !== null && (typeof data.settings.spiritWeatherCity !== 'string' || data.settings.spiritWeatherCity.trim().length === 0 || [...data.settings.spiritWeatherCity.trim()].length > 40)) ||
    (data.settings.spiritWeatherLocation !== undefined && data.settings.spiritWeatherLocation !== null && (typeof data.settings.spiritWeatherLocation !== 'object' || typeof data.settings.spiritWeatherLocation.name !== 'string' || !data.settings.spiritWeatherLocation.name.trim() || !Number.isFinite(data.settings.spiritWeatherLocation.latitude) || !Number.isFinite(data.settings.spiritWeatherLocation.longitude))) ||
    (data.settings.spiritPersona !== undefined && !spiritPersonaIds.includes(data.settings.spiritPersona)) ||
    (data.settings.spiritAccessory !== undefined && !spiritAccessoryIds.includes(data.settings.spiritAccessory)) ||
    (data.settings.focusDurationMinutes !== undefined && (!Number.isInteger(data.settings.focusDurationMinutes) || data.settings.focusDurationMinutes < 5 || data.settings.focusDurationMinutes > 120)) ||
    (data.settings.floatingIslandDisplay !== undefined && !floatingIslandDisplays.some(([display]) => display === data.settings.floatingIslandDisplay)) ||
    (data.settings.floatingBallEmptyMode !== undefined && !floatingBallEmptyModes.some(([mode]) => mode === data.settings.floatingBallEmptyMode)) ||
    (data.settings.chineseFont !== undefined && !chineseFonts.some(([font]) => font === data.settings.chineseFont)) ||
    (data.settings.englishFont !== undefined && !englishFonts.some(([font]) => font === data.settings.englishFont)) ||
    (data.settings.uiFontScale !== undefined && (!Number.isInteger(data.settings.uiFontScale) ||
      data.settings.uiFontScale < uiFontScaleRange.min || data.settings.uiFontScale > uiFontScaleRange.max ||
      data.settings.uiFontScale % uiFontScaleRange.step !== 0)) ||
    (data.settings.categoryNameLimit !== undefined && (!Number.isInteger(data.settings.categoryNameLimit) ||
      data.settings.categoryNameLimit < categoryNameLengthRange.min || data.settings.categoryNameLimit > categoryNameLengthRange.max)) ||
    (data.settings.islandMotion != null && !islandMotionIds.includes(data.settings.islandMotion)) ||
    (data.settings.islandExpandTrigger !== undefined && !['hover', 'click'].includes(data.settings.islandExpandTrigger)) ||
    (data.settings.islandExpandSpeed !== undefined && !islandSpeedIds.includes(data.settings.islandExpandSpeed)) ||
    (data.settings.islandCollapseSpeed !== undefined && !islandSpeedIds.includes(data.settings.islandCollapseSpeed)) ||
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
    (data.defaultCategories != null && (data.defaultCategories.note === data.defaultCategories.task ||
      !data.categories.some(category => category.id === data.defaultCategories?.note) ||
      !data.categories.some(category => category.id === data.defaultCategories?.task))) ||
    (data.settings.islandCategoryId != null && !data.categories.some(category => category.id === data.settings.islandCategoryId)) ||
    (data.settings.islandPanelCategoryIds !== undefined && (!Array.isArray(data.settings.islandPanelCategoryIds) ||
      new Set(data.settings.islandPanelCategoryIds).size !== data.settings.islandPanelCategoryIds.length ||
      data.settings.islandPanelCategoryIds.some(id => !data.categories.some(category => category.id === id)))) ||
    data.items.some(item => item.categoryId !== null && typeof item.categoryId !== 'string') ||
    (data.draft.categoryId !== null && typeof data.draft.categoryId !== 'string') ||
    data.items.some(item => !Array.isArray(item.completedDates) || item.completedDates.some(date => !validDate(date))) ||
    data.items.some(item => item.schedule && !validSchedule(item.schedule)) ||
    (data.draft.schedule && !validSchedule(data.draft.schedule))) {
    throw new Error('分类或日期数据格式无法识别，原文件已保留。');
  }
  if (!validTextStyles(data.draft.text, data.draft.textStyles) ||
      data.items.some(item => !validTextStyles(item.text, item.textStyles)) ||
      Object.values(data.drafts ?? {}).some(draft => typeof draft?.text !== 'string' || !validTextStyles(draft.text, draft.textStyles))) {
    throw new Error('正文格式的范围无效，原文件已保留。');
  }
  if (data.settings.appearancePageOrder !== undefined && (!Array.isArray(data.settings.appearancePageOrder) ||
      data.settings.appearancePageOrder.some(page => !appearancePageIds.includes(page)) ||
      new Set(data.settings.appearancePageOrder).size !== data.settings.appearancePageOrder.length)) {
    throw new Error('外观页面顺序无效，原文件已保留。');
  }
  if (data.settings.settingsSectionOrder !== undefined && (!Array.isArray(data.settings.settingsSectionOrder) ||
      data.settings.settingsSectionOrder.some(section => !settingsSectionIds.includes(section)) ||
      new Set(data.settings.settingsSectionOrder).size !== data.settings.settingsSectionOrder.length)) {
    throw new Error('偏好设置分类顺序无效，原文件已保留。');
  }
  data.settings.islandTheme ??= 'warm';
  data.settings.islandCategoryPlacement ??= 'left';
  data.settings.islandCompactContent ??= 'detail';
  data.settings.islandContent ??= 'auto';
  data.settings.islandWidth ??= islandWidthRange.default;
  data.settings.islandSideLength ??= islandSideLengthRange.default;
  data.settings.islandPanelHeight ??= islandPanelHeightRange.default;
  data.settings.islandCompactOpacity ??= islandOpacityRange.default;
  data.settings.islandPanelOpacity ??= islandOpacityRange.default;
  data.settings.floatingIslandSize ??= floatingIslandSizeRange.default;
  data.settings.floatingIslandStyle ??= 'paper';
  data.settings.islandMotion ??= data.settings.reducedMotion ? 'off' : 'system';
  data.settings.islandExpandTrigger ??= 'hover';
  data.settings.islandExpandSpeed ??= 'standard';
  data.settings.islandCollapseSpeed ??= 'standard';
  data.settings.categoryNameLimit ??= categoryNameLengthRange.default;
  initializeDefaultCategories(data);
  return data;
}

function validBallAppearance(value: unknown): value is FloatingBallAppearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { motion, ornament, accent, intensity } = value as Partial<FloatingBallAppearance>;
  return ballStandbyMotions.some(([id]) => id === motion) && ballOrnaments.some(([id]) => id === ornament) &&
    (accent == null || (typeof accent === 'string' && /^#[a-fA-F0-9]{6}$/.test(accent))) &&
    typeof intensity === 'number' && Number.isInteger(intensity) && intensity >= 20 && intensity <= 80;
}

function validBallPresets(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > ballPresetLimit) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.every(preset => {
    if (!preset || typeof preset !== 'object' || typeof preset.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(preset.id) || ids.has(preset.id) ||
      typeof preset.name !== 'string' || preset.name !== preset.name.trim() || !preset.name ||
      Array.from(preset.name).length > 32 || /[\u0000-\u001F\u007F-\u009F]/.test(preset.name) ||
      names.has(preset.name.toLowerCase()) || !floatingIslandStyles.some(([id]) => id === preset.style) ||
      !validBallAppearance(preset.appearance)) return false;
    ids.add(preset.id);
    names.add(preset.name.toLowerCase());
    return true;
  });
}

function validNamedPalettes(settings: Settings): boolean {
  const { namedPalettes = [], activeNamedPalette } = settings;
  if (!Array.isArray(namedPalettes)) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const palette of namedPalettes) {
    if (!palette || typeof palette.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(palette.id) ||
        typeof palette.name !== 'string' || !palette.name || palette.name !== palette.name.trim() ||
        [...palette.name].length > paletteNameLimit || /[\x00-\x1f\x7f-\x9f]/.test(palette.name) ||
        ids.has(palette.id) || names.has(palette.name.toLowerCase()) ||
        !palette.colors || corePaletteFields.some(field => !Object.hasOwn(palette.colors, field)) ||
        !validIslandPalette({ custom: palette.colors })) return false;
    ids.add(palette.id);
    names.add(palette.name.toLowerCase());
  }
  return activeNamedPalette === undefined || (settings.islandTheme === 'custom' && ids.has(activeNamedPalette));
}

function validIslandPalette(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([theme, palette]) => islandThemeIds.some(id => id === theme) &&
    palette && typeof palette === 'object' && !Array.isArray(palette) && Object.entries(palette).every(([part, color]) =>
      paletteFields.some(key => key === part) && typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)));
}

function validBackgroundImage(value?: BackgroundImage): boolean {
  if (value === undefined) return true;
  return Boolean(value) && Number.isInteger(value.opacity) && value.opacity >= 0 && value.opacity <= 100 &&
    typeof value.dataUrl === 'string' && value.dataUrl.length <= 'data:image/jpeg;base64,'.length + 349_528 &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.dataUrl);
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
