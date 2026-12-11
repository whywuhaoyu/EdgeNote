import type { BallShellAction } from './ball-shell';
import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { version } from '../package.json';
import * as api from './api';
import { OrderGrip, useOrderDrag } from './OrderControls';
import { moveInOrder, prioritizeOrder } from './order-model';
import { calendarCreateFormId, dateKey, displayOccurrence, nextOccurrenceAfterCompletion, occurrenceFor, occurrencesOn, parseDay, scheduleForOccurrence, upcomingOccurrence, type Occurrence } from './calendar-utils';
import { scheduledReminderEnabled } from './reminder-display';
import { Icon as OutlineIcon, StitchIcon as Icon } from './icons';
import { resolveCategoryIcons } from './category-icons';
import CategoryDialog from './CategoryDialog';
import EmptyState from './EmptyState';
import type { WeeklyReviewPeriod } from './weekly-review';
import TemplateLibrary, { newTemplateEdit } from './TemplateLibrary';
import TemplatePicker from './TemplatePicker';
import { applyTemplate, templateInsertsText } from './templates';
import { templateEditIsDirty } from './template-edit';
import { defaultSavedViewFilters, earliestOpenOccurrence, missingSavedViewCategory, savedViewRows,
  type SavedView, type SavedViewFilters, type SavedViewSort } from './saved-views';
import { SavedViewConditions, SavedViewFilterButton, SavedViewFilterDialog, SavedViewsManager, SavedViewsRail } from './SavedViews';
import { matchesPaperQuery, paperMatchExcerpt, parsePaperQuery } from './quick-find-search';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { SettingsDraftContext, useSettingsDraftStore } from './settings-drafts';
import { useEntryEditOwners } from './entry-edit-ownership';
import IslandAppearanceSettings, { appearanceNames, WindowOpacitySettings } from './IslandAppearanceSettings';
import { paletteNameAvailable, sameNamedPalette } from './PaletteGenerator';
import type { BallDesignAction } from './ball-design';
import AiServiceSettings, { AiServicesProvider } from './AiServiceSettings';
import MonitorPicker from './MonitorPicker';
import PaperSelect from './PaperSelect';
import { activeNamedPalette, getSurfaceAppearance, islandSpeedTiming, islandThemes, islandThemeStyle, islandThemeTone, preserveOpacityOnMaterialChange, windowTheme } from './island-appearance';
import { WindowBackground } from './window-background';
import LibrarySettings from './LibrarySettings';
import FileReferenceRecovery from './FileReferenceRecovery';
import { SalesEntitlementSettings, useSalesEntitlement } from './SalesEntitlement';
import EntryHistory from './EntryHistory';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import DraftConflict from './DraftConflict';
import { PaperChecklist, PaperTags } from './PaperChecklist';
import { PaperReader, usePaperReaderCompletion } from './PaperReader';
import { StyledText } from './TextFormatting';
import { EntryImageStrip } from './EntryImageStrip';
import { countMarkdownImages, countPaperWords, extractMarkdownImages, markdownToPlainSummary } from './markdown-preview';
import { canSavePaperText, PaperBodyEditor, PaperTitleInput, paperTextParts, templateInsertOffset } from './PaperMarkdown';
import { resolveNewEntryKind } from './entry-kind';
import { collectBacklinks, entryTitleOf, resolveWikiTarget } from './wiki-links';
import { PaperDraftAssistant } from './PaperDraftAssistant';
import { sameTextStyles } from './text-styles';
import { captureReferenceLabels } from './capture-references';
import { appearancePageIds, categoryNameLengthRange, defaultPanelWidth, entryPriority, floatingIslandSizeRange, islandPanelHeightRange, islandPanelWidthRange, islandSideLengthRange, islandSpeedIds, islandThemeIds, islandWidthRange, priorityLabels, priorityLevels, settingsSectionIds, surfaceOpacityRange } from './types';
import type { AppearancePage, AppearanceSurface, BackupPreview, CaptureReference, Category, Dock, Draft, Entry, IslandSpeed, IslandTheme, Monitor, NamedPalette, OccurrenceEdit, Repeat, Schedule, Settings, SettingsSection, Snapshot, TemplateEditorDraft, V2Operation, WorkbenchRequest } from './types';
import './main-panel.css';
import './workbench-rail.css';
import './schedule-editor.css';

import AdvancedSchedule, { ScheduleSwitch } from './AdvancedSchedule';
import { DateField, TimeField } from './ScheduleFields';

const LazyCalendarView = lazy(() => import('./Calendar').then(m => ({ default: m.CalendarView })));
const LazyCanvas = lazy(() => import('./Canvas'));
const LazyWeeklyReview = lazy(() => import('./WeeklyReview'));
const LazyWorkbenchInfo = lazy(() => import('./WorkbenchInfo'));
const LazySalesContentPack = lazy(() => import('./SalesContentPack'));

function EntryReferences({ references, entryId, dragging, choosing, onChoose, onOpen, onRemove }: {
  references: CaptureReference[];
  entryId?: string;
  dragging?: boolean;
  choosing?: boolean;
  onChoose?: () => void;
  onOpen?: (reference: CaptureReference, index: number) => void;
  onRemove?: (index: number) => void;
}) {
  if (!references.length && !onChoose) return null;
  const labels = captureReferenceLabels(references);
  return <section className="editor-references" aria-label="引用与附件" data-reference-entry={entryId}
    data-dragging={dragging || undefined} data-editable={Boolean(onChoose) || undefined}>
    <div className="editor-references-heading">
      <span><OutlineIcon name="paperclip" size={13} />{onChoose ? '附件' : '引用与附件'}{references.length > 0 && ` (${references.length})`}</span>
      {onChoose ? <button type="button" className="plain-button editor-reference-add" onClick={onChoose}
        disabled={choosing || !api.isDesktop} aria-label="添加附件">
        <Icon name="plus" size={14} />{choosing ? '正在选择…' : '添加附件'}
      </button> : entryId && api.isDesktop && <small>支持拖拽加入</small>}
    </div>
    {onChoose && !references.length && <p className="editor-references-empty">选择文件后，纸笺会保留其本机位置。</p>}
    {references.map((reference, index) => {
      const { name, detail } = labels[index];
      return <div className="editor-references-row" data-reference-kind={reference.kind} key={JSON.stringify([reference.kind, reference.target, index])}>
        <OutlineIcon name={reference.kind === 'url' ? 'link' : 'note'} size={14} />
        <span title={reference.target}>{name}{detail && <> <span className="editor-reference-detail">{detail}</span></>}</span>
        {onOpen && <button type="button" className="editor-reference-open"
          aria-label={reference.kind === 'url' ? '打开链接' : '在资源管理器中显示'}
          title={reference.kind === 'url' ? '打开链接' : '在资源管理器中显示'}
          onClick={() => onOpen(reference, index)}>
          {reference.kind === 'url' ? <>打开<Icon name="launch" size={12} /></> : '定位'}
        </button>}
        {onRemove && <button type="button" className="editor-reference-remove" aria-label={`移除引用：${[name, detail].filter(Boolean).join(' ')}`} title="移除引用"
          onClick={() => onRemove(index)}><Icon name="close" size={14} /></button>}
      </div>;
    })}
  </section>;
}

const dockLabels: Record<Dock, string> = { top: '顶部中央', left: '屏幕左侧', right: '屏幕右侧', float: '桌面悬笺球' };
const islandSpeedLabels: Record<IslandSpeed, string> = { fast: '快', standard: '标准', slow: '慢' };
type WorkbenchFilter = 'all' | 'today' | 'agenda' | 'overdue' | 'done' | 'archive' | 'trash';
type WorkbenchPage = 'list' | 'canvas' | 'settings' | 'calendar' | 'review';
type WorkbenchSort = 'date' | 'new' | 'title';
type ViewCriteria = Pick<SavedView, 'filters' | 'sortMode'>;
type ViewScope = { generation: number; id?: string; edits?: ViewCriteria };
type ListReturn = {
  generation: number;
  filter: WorkbenchFilter;
  group: string;
  sort: WorkbenchSort;
  search: string;
  railSection: 'categories' | 'views';
  viewScope?: ViewScope;
  scrollTop: number;
};
const settingsSections = {
  general: ['通用', 'settings'],
  appearance: ['外观', 'layers'],
  dock: ['停靠与展开', 'pin'],
  ai: ['AI 助手', 'spark'],
  runtime: ['运行与系统', 'play'],
  templates: ['纸笺模板', 'note'],
  data: ['数据与备份', 'drive'],
} as const;
const settingsSearchEntries: ReadonlyArray<{
  label: string;
  group: string;
  keywords: string;
  section: SettingsSection;
  surface?: AppearancePage;
}> = [
  { label: '分类名称字数上限与网格吸附', group: '通用', keywords: '分类 字数 画布 网格 吸附 减少动效', section: 'general' },
  { label: '窗口不透明度', group: '通用', keywords: '透明 不透明度 玻璃 纸面', section: 'general' },
  { label: '全局主题与配色', group: '外观', keywords: '主题 配色 暖纸 石墨 深色 浅色 AI 配色', section: 'appearance', surface: 'theme' },
  { label: '界面字体与字号', group: '外观', keywords: '字体 字号 大小 排版', section: 'appearance', surface: 'typography' },
  { label: '背景图片', group: '外观', keywords: '背景 壁纸 图片', section: 'appearance', surface: 'wallpaper' },
  { label: '悬笺球形态、动效与 AI 生成', group: '外观', keywords: '悬笺球 球体动效 球内动效 球面 星轨 极光 涟漪 AI 生成 大小 圆球 圆角 圆角方 胶囊 纸灵', section: 'appearance', surface: 'ball' },
  { label: '纸灵伙伴、性格配饰、提醒间隔与区县天气', group: '外观', keywords: '纸灵 伙伴 灵动双眼 眼睛 24 表情 神态 性格 昵称 称呼 配饰 头饰 嫩芽 猫耳 耳机 墨镜 眼镜 小冠 皇冠 蝴蝶结 光环 贝雷帽 星发卡 成长 里程碑 印章 同步 历史 主动提醒 整点 报时 间隔 免打扰 久坐 专注 区县 城市 天气', section: 'appearance', surface: 'spirit' },
  { label: '纸笺岛外观、液态耳翼与毛玻璃', group: '外观', keywords: '纸笺岛 胶囊 宽度 动效 液态 内凹 耳翼 贴边 轮廓 毛玻璃 真实模糊 桌面透视', section: 'appearance', surface: 'island' },
  { label: '纸笺面板尺寸、分类栏与外观', group: '外观', keywords: '纸笺面板 面板 尺寸 宽高 大小 预设 分类 材质', section: 'appearance', surface: 'quickPanel' },
  { label: '纸笺中心材质外观', group: '外观', keywords: '纸笺中心 主窗口 材质', section: 'appearance', surface: 'workbench' },
  { label: '停靠位置与自由悬浮球', group: '停靠与展开', keywords: '停靠 顶部 左侧 右侧 悬浮球 边缘 自动隐藏 极简细边 细边 显示器 跨屏 全屏', section: 'dock' },
  { label: '展开方式与收起速度', group: '停靠与展开', keywords: '悬停 点击 展开 收起 速度 防误触 长关 暂停', section: 'dock' },
  { label: 'AI 模型服务与密钥', group: 'AI 助手', keywords: 'AI 模型 DeepSeek OpenAI Ollama API Key 密钥 服务', section: 'ai' },
  { label: '开机启动、录屏隐身与全局快捷键', group: '运行与系统', keywords: '开机 自启 录屏 投屏 共享 隐身 鼠标穿透 穿透 快捷键 Ctrl+Alt+N Ctrl+Alt+F Ctrl+Alt+I Ctrl+Alt+P F4 退出', section: 'runtime' },
  { label: '纸笺模板管理', group: '纸笺模板', keywords: '模板 新建 导入', section: 'templates' },
  { label: '资料库路径、ZIP 备份、Markdown 导出与清理', group: '数据与备份', keywords: '数据 备份 zip 完整备份 恢复 导入 导出 markdown md obsidian 附件 清理 孤立附件 资料库 迁移', section: 'data' },
];
const defaultAppearanceOrder = [...appearancePageIds];
const defaultSettingsOrder = [...settingsSectionIds];
const ENTRY_LIST_PAGE_SIZE = 15;
const draftId = 'main';
type EditorClaim = { id: string; generation: number };
const updatedDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function hasDraftContent(draft: Draft) {
  return Boolean(draft.text.trim() || draft.schedule || draft.references?.length || draft.tags?.length ||
    draft.checklist?.length || entryPriority(draft) !== 'normal');
}

function scheduleValues(schedule?: Schedule | null) {
  return schedule ? [schedule.date, schedule.time, schedule.repeat, schedule.remind,
    schedule.interval ?? 1, schedule.weekdays ?? [], schedule.shiftHolidays ?? false] : null;
}

function sameEditorContent(draft: Draft, saved: Draft | Entry) {
  return draft.text === saved.text && draft.bodyFormat === saved.bodyFormat && sameTextStyles(draft.textStyles, saved.textStyles) &&
    draft.categoryId === saved.categoryId && entryPriority(draft) === entryPriority(saved) &&
    JSON.stringify(draft.checklist ?? []) === JSON.stringify(saved.checklist ?? []) &&
    JSON.stringify(draft.tags ?? []) === JSON.stringify(saved.tags ?? []) &&
    JSON.stringify(draft.references ?? []) === JSON.stringify(saved.references ?? []) &&
    JSON.stringify(scheduleValues(draft.schedule)) === JSON.stringify(scheduleValues(saved.schedule));
}

function editorDraft(item: Entry): Draft {
  return {
    editingId: item.id, baseRevision: item.revision ?? 0, kind: item.kind, text: item.text, textStyles: item.textStyles, bodyFormat: item.bodyFormat,
    categoryId: item.categoryId, tags: item.tags ?? [], priorityLevel: entryPriority(item),
    checklist: item.checklist ?? [], references: item.references ?? [], schedule: item.schedule ?? null,
  };
}

function canAdjustOccurrence(item: Entry | undefined, date: string | null) {
  if (!item || !date || item.archived || item.trashed) return false;
  const rule = scheduleForOccurrence(item, date);
  return Boolean(item.overrides?.[date] || rule && rule.repeat !== 'none');
}

function pastDue(date: string, time: string | null, today: string, localTime: string) {
  return date < today || date === today && Boolean(time && time < localTime);
}

function isOverdueTask(occurrence: Occurrence | null, today: string, localTime: string) {
  return Boolean(occurrence && occurrence.item.kind === 'task' && !occurrence.item.trashed && !occurrence.item.archived &&
    !occurrence.done && pastDue(occurrence.date, occurrence.time, today, localTime));
}

function overdueAge(date: string, time: string | null, now: Date) {
  const due = new Date(`${date}T${time || '00:00'}:00`);
  if (!time) due.setDate(due.getDate() + 1);
  const minutes = Math.max(1, Math.floor((now.getTime() - due.getTime()) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时`;
  return `${Math.floor(minutes / 1440)} 天`;
}

export default function Workbench() {
  return <AiServicesProvider><WorkbenchContent /></AiServicesProvider>;
}

function WorkbenchContent() {
  const { snapshot, error, mutate, dispatch, reload, retryLoad, retrying, clearError } = useSnapshot(true);
  const entitlement = useSalesEntitlement();
  const settingsDrafts = useSettingsDraftStore(snapshot, dispatch);
  const { confirm, dismissConfirmation, showAlert, showToast } = useAppConfirmation();
  const initialRequest = api.isDesktop ? null : new URLSearchParams(location.search);
  const initialSection = initialRequest?.get('section');
  const [group, setGroup] = useState(() => initialRequest?.get('categoryId') || 'all');
  const [view, setView] = useState<WorkbenchPage>(() =>
    initialSection === 'settings' || initialSection === 'calendar' ? initialSection : 'list');
  const currentPage = useRef(view); currentPage.current = view;
  const [calendarMounted, setCalendarMounted] = useState(initialSection === 'calendar');
  const [calendarQuery, setCalendarQuery] = useState('');
  const [calendarEditorVisible, setCalendarEditorVisible] = useState(false);
  const calendarDraftFlush = useRef<(() => Promise<unknown>) | null>(null);
  const registerCalendarDraftFlush = useCallback((flush: (() => Promise<unknown>) | null) => {
    calendarDraftFlush.current = flush;
  }, []);
  const [reviewEditorVisible, setReviewEditorVisible] = useState(false);
  const [reviewPeriod, setReviewPeriod] = useState<WeeklyReviewPeriod>('this');
  const [reviewReturn, setReviewReturn] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState<WorkbenchFilter>(() =>
    initialSection === 'today' ? 'today' : 'all');
  const [sort, setSort] = useState<WorkbenchSort>('date');
  const [search, setSearch] = useState('');
  const [railSection, setRailSection] = useState<'categories' | 'views'>('categories');
  const [viewScope, setViewScope] = useState<ViewScope>();
  const [listReturn, setListReturn] = useState<ListReturn>();
  const listScrollRestore = useRef<{ generation: number; top: number }>();
  const [viewFilters, setViewFilters] = useState<{ trigger: HTMLButtonElement; generation: number; view?: SavedView; fromManager?: boolean }>();
  const [viewManager, setViewManager] = useState<{ trigger: HTMLButtonElement; generation: number }>();
  const [viewSaving, setViewSaving] = useState(false);
  const viewWrite = useRef(false);
  const [located, setLocated] = useState<{ id: string; generation: number }>();
  const [pendingLocation, setPendingLocation] = useState<{ request: WorkbenchRequest; generation: number; fromReview: boolean }>();
  const locationAttempt = useRef(0);
  const [runtimeState, setRuntimeState] = useState<api.RuntimeStatus>();
  const [topIslandAutoHideBlocked, setTopIslandAutoHideBlocked] = useState(false);
  const entryList = useRef<HTMLElement>(null);
  const [readerTarget, setReaderTarget] = useState<{ id: string; generation: number; originalDate?: string; trigger: HTMLButtonElement }>();
  const readerDialog = useRef<HTMLDialogElement>(null);
  const readerClose = useRef<HTMLButtonElement>(null);
  const categoryList = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [scheduleFocusTarget, setScheduleFocusTarget] = useState<Draft>();
  const [editorClaim, setEditorClaim] = useState<EditorClaim | null>(null);
  const editorClaimRef = useRef<EditorClaim | null>(null);
  const openingEditor = useRef(false);
  const [draggingReferenceEntry, setDraggingReferenceEntry] = useState<string | null>(null);
  const [focusMinutes, setFocusMinutes] = useState('25');
  const [categoryForm, setCategoryForm] = useState<{ id: string; name: string; trigger: HTMLButtonElement } | null>(null);
  const [info, setInfo] = useState<{ page: 'changes' | 'guide'; trigger: HTMLButtonElement }>();
  const [choosingAttachment, setChoosingAttachment] = useState(false);
  const attachmentPickerOpen = useRef(false);
  const [categoryOrderSaving, setCategoryOrderSaving] = useState(false);
  const [listPage, setListPage] = useState(0);
  const [operationFailure, setOperationFailure] = useState<{ message: string }>();
  const setNotice = useCallback((message: string) => {
    setOperationFailure(undefined);
    const trimmed = message.trim();
    if (!trimmed) return;
    showToast({
      message: trimmed,
      tone: /^(请先|未找到|无法|暂)/.test(trimmed) ? 'warning' : 'success',
    });
  }, [showToast]);
  const [busy, setBusy] = useState(false);
  const [editorSavePending, setEditorSavePending] = useState(false);
  const pendingOccurrenceFinish = useRef<(saved: Snapshot) => Promise<void>>();
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [history, setHistory] = useState<{ entry: Entry; generation: number }>();
  const [autostart, setAutostart] = useState<api.AutostartStatus>();
  const [autostartSaving, setAutostartSaving] = useState(false);
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [islandSettingsSection, setIslandSettingsSection] = useState<SettingsSection>('general');
  const [appearanceSurface, setAppearanceSurface] = useState<AppearancePage>('theme');
  const [settingsQuery, setSettingsQuery] = useState('');
  const settingsSearchRef = useRef<HTMLInputElement>(null);
  const settingsScroller = useRef<HTMLDivElement>(null);
  const settingsTabs = useRef<HTMLElement>(null);
  const [appearanceReturn, setAppearanceReturn] = useState<{
    from: { section: 'ai'; page: 'theme' | 'ball' } | { section: 'general'; page: AppearanceSurface };
    generation: number; trigger: HTMLElement | null; scrollTop: number;
  }>();
  const returnLink = appearanceReturn && appearanceReturn.generation === snapshot?.generation &&
    appearanceReturn.from.section === islandSettingsSection ? appearanceReturn : undefined;
  const opacityTarget = returnLink?.from.section === 'general' ? returnLink.from.page : undefined;
  useEffect(() => {
    if (view !== 'settings' || !returnLink) setAppearanceReturn(undefined);
  }, [view, returnLink]);
  useLayoutEffect(() => {
    if (view !== 'settings' || !opacityTarget) return;
    const slider = document.getElementById(`appearance-${opacityTarget}-opacity`);
    slider?.focus({ preventScroll: true });
    slider?.scrollIntoView({ block: 'center' });
  }, [view, opacityTarget]);
  useLayoutEffect(() => {
    const nav = settingsTabs.current;
    const selected = nav?.querySelector<HTMLElement>('[aria-selected=true]');
    if (view !== 'settings' || !nav || !selected) return;
    selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view, islandSettingsSection]);
  const openRelatedSetting = (from: NonNullable<typeof appearanceReturn>['from'], trigger: HTMLElement | null) => {
    if (!snapshot) return;
    setAppearanceReturn({ from, generation: snapshot.generation, trigger, scrollTop: settingsScroller.current?.scrollTop ?? 0 });
    setIslandSettingsSection(from.section);
  };
  const returnToAppearance = () => {
    if (!returnLink) return;
    setIslandSettingsSection('appearance');
    requestAnimationFrame(() => {
      if (!returnLink.trigger?.isConnected || !settingsScroller.current) return;
      settingsScroller.current.scrollTop = returnLink.scrollTop;
      returnLink.trigger.focus({ preventScroll: true });
    });
  };
  const selectSettingsSection = (section: typeof islandSettingsSection) => {
    if (section === islandSettingsSection) return;
    if (settingsScroller.current) settingsScroller.current.scrollTop = 0;
    setIslandSettingsSection(section);
  };
  const templateEdit = settingsDrafts.drafts.template;
  const hasTemplateChanges = () => templateEditIsDirty(templateEdit, snapshot?.data.templates ?? []);
  const setTemplateEdit = (edit: TemplateEditorDraft | undefined) => settingsDrafts.setDraft('template', edit);
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [settingsWrites, setSettingsWrites] = useState(0);
  const [appearanceResetKey, setAppearanceResetKey] = useState(0);
  const pendingAppearanceReset = useRef<{ generation: number; revision: number }>();
  useEffect(() => {
    const pending = pendingAppearanceReset.current;
    if (!pending || !snapshot) return;
    if (pending.generation !== snapshot.generation) pendingAppearanceReset.current = undefined;
    else if (!snapshot.saveError && snapshot.savedRevision >= pending.revision) {
      pendingAppearanceReset.current = undefined;
      setAppearanceResetKey(key => key + 1);
    }
  }, [snapshot]);
  const [settingsFailure, setSettingsFailure] = useState('');
  const [clock, setClock] = useState(() => new Date());
  const [maximized, setMaximized] = useState(false);
  const [topmost, setTopmost] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const lastTextField = useRef<'title' | 'body'>('title');
  const editorForm = useRef<HTMLFormElement>(null);
  const backupDialog = useRef<HTMLDialogElement>(null);
  const composing = useRef(false);
  const snapshotRef = useRef(snapshot); snapshotRef.current = snapshot;
  const readerItem = view === 'list' && readerTarget && snapshot?.generation === readerTarget.generation
    ? snapshot.data.items.find(item => item.id === readerTarget.id && !item.trashed) : undefined;
  const readerOccurrence = readerItem && readerTarget?.originalDate
    ? occurrenceFor(readerItem, readerTarget.originalDate) : null;
  const readerCompletion = usePaperReaderCompletion({ dispatch, snapshotRef, targetKey: readerItem && readerTarget
    ? JSON.stringify([readerTarget.generation, readerTarget.id, readerTarget.originalDate]) : null });
  const closeReader = useCallback((restoreFocus = true) => {
    readerDialog.current?.close();
    setReaderTarget(undefined);
    if (restoreFocus) requestAnimationFrame(() => {
      const trigger = readerTarget?.trigger;
      if (trigger?.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
      else (entryList.current ?? searchRef.current)?.focus({ preventScroll: true });
    });
  }, [readerTarget]);
  useLayoutEffect(() => {
    if (!readerTarget) return;
    if (!readerItem || (readerTarget.originalDate && !readerOccurrence && !readerItem.archived)) {
      closeReader();
      return;
    }
    const dialog = readerDialog.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      readerClose.current?.focus({ preventScroll: true });
    }
  }, [readerTarget, readerItem, readerOccurrence, closeReader]);
  const settingsQueue = useRef(Promise.resolve());
  const draftRef = useRef(draft); draftRef.current = draft;
  const draftBaseline = useRef<Draft | null>(null);
  const priorGeneration = useRef<number>();
  const { stage, flush } = useDraftPersistence(dispatch, draftId, snapshot?.generation);
  const entryEditOwners = useEntryEditOwners(snapshot?.generation);
  const checklistLocked = (id: string) => entryEditOwners[id] === 'workbench' || entryEditOwners[id] === 'note';
  const ownsDraft = !draft?.editingId || (editorClaim?.id === draft.editingId && editorClaim.generation === snapshot?.generation);
  const today = dateKey(clock);
  const localTime = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const items = snapshot?.data.items ?? [];
  const defaultCategories = snapshot?.data.defaultCategories;
  const categories = snapshot?.data.categories ?? [];
  const savedViews = snapshot?.data.savedViews ?? [];
  const currentScope = viewScope?.generation === snapshot?.generation ? viewScope : undefined;
  const returnViewId = listReturn?.viewScope?.id;
  const originalViewAvailable = !returnViewId || savedViews.some(value => value.id === returnViewId);
  const originalList = listReturn?.generation === snapshot?.generation && originalViewAvailable ? listReturn : undefined;
  const activeView = savedViews.find(value => value.id === currentScope?.id);
  const criteria = currentScope?.edits ?? activeView;
  const filtersMissingCategory = criteria && missingSavedViewCategory(criteria.filters, categories);
  const countSavedViews = useCallback(() => new Map(savedViews.slice(0, 4).map(saved => [
    saved.id, savedViewRows(items, categories, saved.filters, saved.sortMode, today, localTime).length,
  ])), [savedViews, items, categories, today, localTime]);
  useEffect(() => {
    setViewScope(current => current?.generation === snapshot?.generation ? current : undefined);
    setViewFilters(undefined);
    setViewManager(undefined);
    setReviewPeriod('this');
    setReviewEditorVisible(false);
    setReviewReturn(false);
    setListReturn(current => current?.generation === snapshot?.generation ? current : undefined);
    if (listScrollRestore.current?.generation !== snapshot?.generation) listScrollRestore.current = undefined;
    setPendingLocation(undefined);
  }, [snapshot?.generation]);
  useEffect(() => {
    if (!originalViewAvailable) setListReturn(undefined);
  }, [originalViewAvailable]);
  useEffect(() => {
    if (view !== 'list' && view !== 'review') setReviewReturn(false);
  }, [view]);
  useEffect(() => {
    const clearComposing = () => { composing.current = false; };
    window.addEventListener('blur', clearComposing);
    return () => window.removeEventListener('blur', clearComposing);
  }, []);
  useLayoutEffect(() => {
    const list = categoryList.current;
    if (list && !list.hidden) list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }, [group, filter, view, categories.length]);
  const categoryIcons = useMemo(() => resolveCategoryIcons(snapshot?.data.categories ?? [], defaultCategories),
    [snapshot?.data.categories, defaultCategories]);
  const categoryNameLimit = snapshot?.data.settings.categoryNameLimit ?? categoryNameLengthRange.default;
  const moveCategory = async (id: string, targetId: string, after: boolean) => {
    if (!snapshot || categoryOrderSaving) return;
    setCategoryOrderSaving(true);
    try {
      const result = await dispatch({ type: 'moveCategory', id, targetId, after }, snapshot.generation);
      if (!result.saveError) setNotice('分类顺序已保存');
    } catch (reason) { announce(reason); }
    finally { setCategoryOrderSaving(false); }
  };
  const categoryDrag = useOrderDrag(moveCategory, categoryOrderSaving, '.category-options');
  useEffect(() => {
    categoryDrag.end();
  }, [categoryDrag.end, snapshot?.generation, view, railSection]);
  const editing = draft?.editingId ? items.find(item => item.id === draft.editingId) : undefined;
  useEffect(() => {
    if (snapshot && group !== 'all' && group !== 'uncategorized' && !categories.some(category => category.id === group)) {
      setGroup('all');
    }
  }, [snapshot, group]);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystemReduced(preference.matches);
    preference.addEventListener('change', sync);
    sync();
    return () => preference.removeEventListener('change', sync);
  }, []);

  const announce = (reason: unknown) => {
    setOperationFailure({ message: reason instanceof Error ? reason.message : String(reason) });
  };
  const openBodyEditor = async (item: Entry, afterOpen?: () => void) => {
    const generation = snapshotRef.current?.generation;
    if (generation === undefined) return;
    const alert = (message: string) => showAlert({
      title: '暂时无法编辑正文', message, tone: 'warning', action: '知道了',
    });
    const claim = editorClaimRef.current;
    if (claim?.id === item.id && claim.generation === generation) {
      alert('此纸笺正在纸笺中心编辑。请先保存或取消。');
      return;
    }
    try {
      await api.openNoteWindow(item.id, generation);
      afterOpen?.();
    }
    catch (reason) { alert(reason instanceof Error ? reason.message : String(reason)); }
  };
  const setClaim = (claim: EditorClaim | null) => {
    editorClaimRef.current = claim;
    setEditorClaim(claim);
  };
  const releaseClaim = async (claim = editorClaimRef.current) => {
    if (!claim) return;
    if (editorClaimRef.current === claim) setClaim(null);
    await api.releaseEntryEdit(claim.id, claim.generation).catch(announce);
  };
  useNativeDraftFlush(async () => {
    if (composing.current) throw new Error('请先完成当前输入。');
    dismissConfirmation();
    await settingsQueue.current;
    await settingsDrafts.flush();
    await calendarDraftFlush.current?.();
    const result = await flush();
    const saveError = result ? result.saveError : snapshotRef.current?.saveError;
    if (saveError) throw new Error(saveError);
  }, reload, reason => setNotice(reason instanceof Error ? reason.message : String(reason)));
  const close = async () => {
    if (composing.current || busy || openingEditor.current) { setNotice('请先完成当前操作。'); return; }
    dismissConfirmation();
    const generation = snapshot?.generation;
    try {
      await settingsQueue.current;
      await settingsDrafts.flush();
      await calendarDraftFlush.current?.();
      const result = await flush();
      const saveError = result?.saveError || snapshotRef.current?.saveError;
      if (saveError) throw new Error(saveError);
      await api.closeAuxWindow(generation);
      setClaim(null);
    }
    catch (reason) { announce(reason); }
  };
  const closeRef = useRef(close); closeRef.current = close;

  const initialOccurrence = (item: Entry | undefined, original: string | null): OccurrenceEdit => {
    const rule = item && original ? scheduleForOccurrence(item, original) : null;
    const instance = item && original ? occurrenceFor(item, original) : null;
    const override = original ? item?.overrides?.[original] : undefined;
    const time = (override ? override.time : rule?.time) ?? '';
    const baseRemind = override?.remind ?? rule?.remind ?? override?.originalRemind ?? item?.schedule?.remind ?? false;
    return {
      scope: original && (override || rule && rule.repeat !== 'none') ? 'occurrence' : 'series',
      date: override?.date ?? instance?.date ?? original ?? today,
      time,
      remind: Boolean(time && baseRemind),
      effectiveFrom: original && original > today ? original : today,
      baseRevision: original ? item?.occurrenceRevisions?.[original] ?? 0 : 0
    };
  };
  const occurrenceEdit = draft?.occurrenceEdit ?? initialOccurrence(editing, draft?.occurrenceDate ?? null);
  const { scope, date: exceptionDate, time: exceptionTime, remind: exceptionRemind, effectiveFrom } = occurrenceEdit;
  const occurrenceConflict = Boolean(editing && draft?.occurrenceDate &&
    (editing.occurrenceRevisions?.[draft.occurrenceDate] ?? 0) !== occurrenceEdit.baseRevision);
  const adjustOccurrence = (patch: Partial<OccurrenceEdit>) => {
    if (!draft) return;
    const next = { ...occurrenceEdit, ...patch };
    if (patch.time !== undefined) {
      if (!patch.time) next.remind = false;
      else if (!occurrenceEdit.time && patch.remind === undefined) next.remind = true;
    }
    fillDraft({ ...draft, occurrenceEdit: next });
  };

  const draftIsDirty = (active: Draft) => {
    if (editorForm.current?.querySelector('.schedule-field input[aria-invalid="true"]')) return true;
    const saved = draftBaseline.current;
    if (!saved) return Boolean(active.editingId) || hasDraftContent(active);
    const rule = active.occurrenceEdit, originalRule = saved.occurrenceEdit;
    return !sameEditorContent(active, saved) || Boolean(rule && (rule.date !== originalRule?.date ||
      rule.time !== originalRule?.time || Boolean(rule.remind) !== Boolean(originalRule?.remind) ||
      rule.effectiveFrom !== originalRule?.effectiveFrom));
  };

  const openEditor = async (item?: Entry, options: { date?: string | null; occurrenceDate?: string | null;
    categoryId?: string | null; kind?: Entry['kind']; adjustOccurrence?: boolean; fromCalendar?: boolean;
    initialText?: string; exactOccurrence?: boolean; focusSchedule?: boolean; beforeOpen?: () => void; canOpen?: () => boolean } = {}) => {
    if (busy || composing.current || openingEditor.current) return;
    if (editorSavePending) { setNotice('请先重试保存当前纸笺。'); return; }
    const originalDate = options.occurrenceDate ?? (!options.exactOccurrence && item ? displayOccurrence(item, today)?.originalDate : null) ?? null;
    const rule = options.adjustOccurrence && canAdjustOccurrence(item, originalDate) ? initialOccurrence(item, originalDate) : undefined;
    const previous = draftRef.current;
    const sameView = previous?.editingId && previous.editingId === item?.id && Boolean(previous.occurrenceEdit) === Boolean(rule) &&
      previous.occurrenceDate === originalDate;
    if (!sameView && previous && draftIsDirty(previous)) {
      showAlert({ title: '请先处理当前编辑', message: '请保存或取消当前编辑后，再新建或打开其他纸笺。',
        tone: 'warning', action: '继续编辑', onDismiss: () => {
          if (draftRef.current !== previous) return;
          if (options.fromCalendar) setCalendarEditorVisible(true);
          else if (view === 'review') {
            setReviewEditorVisible(true);
            requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }));
          }
          else textarea.current?.focus({ preventScroll: true });
        } });
      return;
    }
    const generation = snapshotRef.current?.generation;
    if (generation === undefined) return;
    const previousClaim = editorClaimRef.current;
    const needed = item && (previousClaim?.id !== item.id || previousClaim.generation !== generation)
      ? { id: item.id, generation } : null;
    if (needed) {
      openingEditor.current = true;
      try {
        await api.claimEntryEdit(needed.id, needed.generation);
        if (draftRef.current !== previous || composing.current || snapshotRef.current?.generation !== generation || options.canOpen?.() === false) {
          await releaseClaim(needed);
          return;
        }
        setClaim(needed);
      } catch (reason) {
        showAlert({ title: '暂时无法编辑纸笺', message: String(reason), tone: 'warning', action: '知道了' });
        return;
      } finally { openingEditor.current = false; }
    }
    if (options.canOpen?.() === false) return;
    if (options.fromCalendar) setCalendarEditorVisible(true);
    if (options.beforeOpen) options.beforeOpen();
    else if (view === 'review') setReviewEditorVisible(true);
    if (sameView) {
      if (options.focusSchedule) setScheduleFocusTarget(previous);
      else requestAnimationFrame(() => textarea.current?.focus());
      return;
    }
    const next: Draft = item ? { ...editorDraft(item), occurrenceDate: originalDate, occurrenceEdit: rule } : {
      text: '', bodyFormat: 'markdown', kind: options.kind ?? 'note', editingId: null, categoryId: options.categoryId ?? null,
      schedule: options.date ? { date: options.date, time: null, repeat: 'none', remind: false } : null,
    };
    const previousFocus = document.activeElement;
    if (previous && (previous !== draftBaseline.current || snapshotRef.current?.data.drafts?.[draftId])) stage(null);
    draftBaseline.current = next;
    if (!item && options.initialText) fillDraft({ ...next, text: options.initialText });
    else { draftRef.current = next; setDraft(next); }
    if (options.focusSchedule) setScheduleFocusTarget(next);
    setNotice('');
    if (!options.focusSchedule) requestAnimationFrame(() => {
      if (document.activeElement === previousFocus || document.activeElement === document.body) {
        if (item || options.initialText) textarea.current?.focus();
        else titleInput.current?.focus();
      }
    });
    if (previousClaim && previousClaim.id !== item?.id) {
      openingEditor.current = true;
      try { await releaseClaim(previousClaim); }
      finally { openingEditor.current = false; }
    }
  };

  const openEntrySchedule = (item: Entry, occurrenceDate?: string | null, beforeOpen?: () => void, canOpen?: () => boolean) => {
    const current = snapshotRef.current?.data.items.find(value => value.id === item.id);
    if (!current || current.archived || current.trashed) {
      showAlert({ title: '无法调整排期', message: '纸笺已移动或删除，请重新打开。', tone: 'warning' });
      return;
    }
    if ((occurrenceDate && !occurrenceFor(current, occurrenceDate)) ||
      (!occurrenceDate && current.schedule && current.schedule.repeat !== 'none')) {
      showAlert({ title: '这次排期已变化', message: '请重新打开纸笺并核对日期。', tone: 'warning' });
      return;
    }
    return openEditor(current, { occurrenceDate, adjustOccurrence: true, exactOccurrence: true, focusSchedule: true, beforeOpen, canOpen });
  };

  const resumeEditorClaim = async (showBusyMessage = true) => {
    const active = draftRef.current;
    const generation = snapshotRef.current?.generation;
    const savedId = active?.editingId;
    if (openingEditor.current || busy || !savedId || generation === undefined ||
      (editorClaimRef.current?.id === savedId && editorClaimRef.current.generation === generation)) return;
    const claim = { id: savedId, generation };
    openingEditor.current = true;
    try {
      await api.claimEntryEdit(savedId, generation);
      if (draftRef.current === active && snapshotRef.current?.generation === generation) setClaim(claim);
      else await releaseClaim(claim);
    } catch (reason) {
      if (showBusyMessage) showAlert({ title: '暂时无法编辑纸笺', message: String(reason), tone: 'warning', action: '知道了' });
    } finally { openingEditor.current = false; }
  };

  const clearLocationReturn = useCallback(() => {
    setListReturn(undefined);
    listScrollRestore.current = undefined;
    setReviewReturn(false);
    setLocated(undefined);
  }, []);

  const navigatePage = useCallback((page: WorkbenchPage) => {
    clearLocationReturn();
    setView(page);
  }, [clearLocationReturn]);

  const resetListScope = (nextFilter: WorkbenchFilter, categoryId?: string | null) => {
    setViewScope(undefined);
    if (categoryId) setRailSection('categories');
    setGroup(categoryId || 'all');
    setSearch('');
    setFilter(nextFilter);
    setView('list');
  };

  const openListScope = (nextFilter: WorkbenchFilter, categoryId?: string | null) => {
    clearLocationReturn();
    resetListScope(nextFilter, categoryId);
  };

  const revealEntry = (reveal: NonNullable<WorkbenchRequest['reveal']>, fromReview: boolean, canReturnToList: boolean) => {
    const { id, generation, includeArchived } = reveal;
    const current = snapshotRef.current;
    if (current?.generation !== generation) return false;
    const item = current.data.items.find(value => value.id === id);
    if (!item || item.trashed || (item.archived && !includeArchived)) return false;
    if (fromReview && view === 'review') {
      setListReturn(undefined);
      setReviewReturn(true);
    } else if (canReturnToList && view === 'list' && !reviewReturn && !originalList) {
      setListReturn({ generation, filter, group, sort, search, railSection,
        viewScope: currentScope, scrollTop: entryList.current?.scrollTop ?? 0 });
    }
    resetListScope(item.archived ? 'archive' : 'all');
    setLocated({ id, generation });
    return true;
  };

  const returnToOriginalList = () => {
    if (!originalList) return;
    if (editorSavePending || (draftRef.current && draftIsDirty(draftRef.current))) {
      showAlert({ title: '请先处理当前编辑', message: '请保存或取消当前编辑后，再返回原列表。', tone: 'warning' });
      return;
    }
    clearLocationReturn();
    listScrollRestore.current = { generation: originalList.generation, top: originalList.scrollTop };
    setFilter(originalList.filter);
    setGroup(originalList.group);
    setSort(originalList.sort);
    setSearch(originalList.search);
    setRailSection(originalList.railSection);
    setViewScope(originalList.viewScope);
    setView('list');
  };

  const closeWeeklyReview = () => {
    navigatePage('list');
    requestAnimationFrame(() => reviewTrigger.current?.focus({ preventScroll: true }));
  };

  const openWeeklyReview = () => {
    // 日期控件的无效文本只留在编辑控件中，离开前让用户处理。
    const invalidDate = editorForm.current?.querySelector<HTMLInputElement>('.schedule-field input[aria-invalid="true"]');
    if (invalidDate) {
      invalidDate.focus();
      invalidDate.reportValidity();
      return;
    }
    setReviewEditorVisible(false);
    navigatePage('review');
  };

  const returnToWeeklyReview = () => {
    if (editorSavePending || (draftRef.current && draftIsDirty(draftRef.current))) {
      showAlert({ title: '请先处理当前编辑', message: '请保存或取消当前编辑后，再返回周回顾。', tone: 'warning' });
      return;
    }
    openListScope('today');
    setReviewEditorVisible(false);
    setView('review');
  };

  const openSavedView = (id: string, generation: number) => {
    if (snapshotRef.current?.generation !== generation ||
      !snapshotRef.current.data.savedViews.some(value => value.id === id)) return false;
    openListScope('all');
    setRailSection('views');
    setViewScope({ id, generation });
    entryList.current?.scrollTo({ top: 0 });
    return true;
  };

  const applyViewCriteria = (filters: SavedViewFilters, sortMode: SavedViewSort) => {
    const generation = snapshotRef.current?.generation;
    if (generation === undefined) return;
    const id = viewFilters?.fromManager ? viewFilters.view?.id : currentScope?.id;
    const saved = savedViews.find(value => value.id === id);
    const unchanged = saved && saved.sortMode === sortMode && JSON.stringify(saved.filters) === JSON.stringify(filters);
    openListScope('all');
    if (view === 'canvas' && !viewFilters?.fromManager) setView('canvas');
    if (saved) setRailSection('views');
    setViewScope({ generation, id: saved?.id, edits: unchanged ? undefined : { filters, sortMode } });
    if (viewFilters?.fromManager) setViewManager(undefined);
    entryList.current?.scrollTo({ top: 0 });
  };

  const writeView = async (operation: V2Operation, generation: number): Promise<boolean> => {
    if (viewWrite.current) return false;
    viewWrite.current = true;
    setViewSaving(true);
    try {
      const result = await dispatch(operation, generation);
      return !result.saveError;
    } catch { return false; }
    finally {
      viewWrite.current = false;
      setViewSaving(false);
    }
  };

  const moveView = async (id: string, targetId: string, after: boolean) => {
    if (!snapshot || !viewManager) return false;
    const expectedIds = savedViews.map(value => value.id);
    if (id === targetId || !expectedIds.includes(id) || !expectedIds.includes(targetId)) return false;
    const ids = expectedIds.filter(value => value !== id);
    ids.splice(ids.indexOf(targetId) + Number(after), 0, id);
    return writeView({ type: 'reorderViews', ids, expectedIds }, viewManager.generation);
  };

  const openCalendarView = () => {
    setCalendarEditorVisible(false);
    setCalendarMounted(true);
    navigatePage('calendar');
  };

  const showRequest = (request: WorkbenchRequest | null, fromReview = false) => {
    if (!request) { void resumeEditorClaim(false); return; }
    const attempt = ++locationAttempt.current;
    if (request.fromQuickFind || request.reveal || request.savedView || request.entryHandoff) {
      const generation = snapshotRef.current?.generation;
      const targetGeneration = request.reveal?.generation ?? request.savedView?.generation ?? request.entryHandoff?.generation;
      if (generation === undefined || (targetGeneration !== undefined && targetGeneration !== generation)) {
        setPendingLocation(undefined);
        showAlert({ title: '资料库已切换', message: request.entryHandoff ? '请在当前资料库重新打开纸笺。' : '请重新搜索当前资料库。', tone: 'warning' });
        return;
      }
      const active = draftRef.current;
      if (document.querySelector('dialog[open]') || busy || editorSavePending || composing.current ||
        openingEditor.current || attachmentPickerOpen.current || (active && draftIsDirty(active)) ||
        (active && view === 'calendar' && calendarEditorVisible) ||
        (view === 'settings' && islandSettingsSection === 'templates' && hasTemplateChanges())) {
        setPendingLocation({ request, generation, fromReview });
        return;
      }
      if (request.entryHandoff) {
        const item = snapshotRef.current?.data.items.find(value => value.id === request.entryId);
        if (!item || item.trashed || item.archived) {
          setPendingLocation(undefined);
          showAlert({ title: '无法打开纸笺', message: '纸笺已移动或删除，请重新打开。', tone: 'warning' });
          return;
        }
        const adjusting = request.entryHandoff.intent === 'schedule';
        if ((request.occurrenceDate && !occurrenceFor(item, request.occurrenceDate)) ||
          (adjusting && !request.occurrenceDate && item.schedule && item.schedule.repeat !== 'none')) {
          setPendingLocation(undefined);
          showAlert({ title: '这次排期已变化', message: '请重新打开纸笺并核对日期。', tone: 'warning' });
          return;
        }
        const isCurrent = () => locationAttempt.current === attempt && snapshotRef.current?.generation === generation;
        const validTarget = () => {
          if (!isCurrent()) return false;
          const current = snapshotRef.current?.data.items.find(value => value.id === item.id);
          return Boolean(current && !current.trashed && !current.archived &&
            (!request.occurrenceDate || occurrenceFor(current, request.occurrenceDate)));
        };
        const canOpen = () => currentPage.current === view && validTarget();
        let opened = false;
        const beforeOpen = () => {
          opened = true;
          setPendingLocation(undefined);
          if (view !== 'list' && view !== 'canvas') navigatePage('list');
        };
        const opening = adjusting ? openEntrySchedule(item, request.occurrenceDate, beforeOpen, canOpen) :
          openEditor(item, { occurrenceDate: request.occurrenceDate, exactOccurrence: true, beforeOpen, canOpen });
        void Promise.resolve(opening).then(() => {
          if (!opened && validTarget()) setPendingLocation({ request, generation, fromReview });
        }).catch(announce);
        return;
      }
      setPendingLocation(undefined);
      if (request.savedView) {
        if (!openSavedView(request.savedView.id, request.savedView.generation)) {
          showAlert({ title: '无法打开常用视图', message: '视图已删除或资料库已切换，请重新搜索。', tone: 'warning', action: '知道了' });
        }
        return;
      }
      const reveal = request.reveal;
      if (reveal) {
        if (!revealEntry(reveal, fromReview, Boolean(request.canReturnToList))) {
          showAlert({ title: '这条纸笺已变化', message: '请重新搜索，或勾选「含归档」后再试。', tone: 'warning' });
        }
        return;
      }
    }
    if (request.section === 'calendar') { openCalendarView(); return; }
    if (request.section === 'settings') {
      dismissConfirmation();
      navigatePage('settings');
      return;
    }
    if (request.section === 'tasks' || request.section === 'notes') {
      const defaults = snapshotRef.current?.data.defaultCategories;
      openListScope('all', request.section === 'tasks' ? defaults?.task : defaults?.note);
    } else if (request.section) {
      const requestedCategory = snapshotRef.current?.data.categories.find(category => category.id === request.categoryId);
      openListScope(request.section, requestedCategory?.id);
    } else {
      if (view !== 'list') navigatePage('list');
    }
    if (request.entryId) {
      const item = snapshotRef.current?.data.items.find(value => value.id === request.entryId);
      if (item) openEditor(item, { occurrenceDate: request.occurrenceDate, adjustOccurrence: Boolean(request.occurrenceDate) });
      else announce('纸笺已不存在。');
    } else if (request.date) openEditor(undefined, { date: request.date, categoryId: request.categoryId });
  };
  const requestRef = useRef(showRequest); requestRef.current = showRequest;

  useLayoutEffect(() => {
    const saved = listScrollRestore.current;
    const list = entryList.current;
    if (!saved || saved.generation !== snapshot?.generation || view !== 'list' || !list) return;
    listScrollRestore.current = undefined;
    list.scrollTo({ top: saved.top });
    list.focus({ preventScroll: true });
  }, [listReturn, snapshot?.generation, view]);

  useEffect(() => {
    if (!located) return;
    const timer = window.setTimeout(() => setLocated(undefined), 2200);
    return () => window.clearTimeout(timer);
  }, [located]);

  useEffect(() => {
    if (!api.isDesktop || view !== 'settings' || islandSettingsSection !== 'runtime') return;
    let active = true;
    const refresh = () => {
      void api.runtimeStatus().then(status => {
        if (active) setRuntimeState(status);
      }).catch(() => undefined);
    };
    const subscription = api.onNative('runtime-status-changed', refresh);
    void subscription.then(refresh, refresh);
    return () => { active = false; void subscription.then(stop => stop()).catch(() => undefined); };
  }, [view, islandSettingsSection]);

  useEffect(() => {
    if (!api.isDesktop || view !== 'settings' || islandSettingsSection !== 'dock' ||
      snapshot?.data.settings.dock !== 'top' || !snapshot.data.settings.topIslandAutoHide) return;
    let active = true;
    let latestRequest = 0;
    const refresh = () => {
      const request = ++latestRequest;
      void api.runtimeStatus().then(status => {
        if (active && request === latestRequest) setTopIslandAutoHideBlocked(status.topIslandAutoHideBlocked);
      }).catch(() => undefined);
    };
    const subscription = api.onNative('runtime-status-changed', refresh);
    void subscription.then(() => { if (active) refresh(); }).catch(() => { if (active) refresh(); });
    return () => { active = false; void subscription.then(stop => stop()).catch(() => undefined); };
  }, [view, islandSettingsSection, snapshot?.data.settings.dock, snapshot?.data.settings.monitor, snapshot?.data.settings.topIslandAutoHide]);

  useEffect(() => {
    const tick = setInterval(() => setClock(new Date()), 30000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!api.isDesktop) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const nativeWindow = getCurrentWindow();
    void nativeWindow.isAlwaysOnTop().then(value => { if (active) setTopmost(value); }).catch(announce);
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void nativeWindow.isMaximized().then(value => { if (active) setMaximized(value); }).catch(() => undefined);
      }, 90);
    };
    refresh();
    window.addEventListener('resize', refresh);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('resize', refresh); };
  }, []);

  useEffect(() => {
    if (snapshot?.generation === undefined) return;
    let alive = true;
    const cleanups: Array<() => void> = [];
    const value = snapshotRef.current;
    if (value && priorGeneration.current !== value.generation) {
      dismissConfirmation();
      priorGeneration.current = value.generation;
      setClaim(null);
      setEditorSavePending(false);
      pendingOccurrenceFinish.current = undefined;
      setCalendarEditorVisible(false);
      const persisted = value.data.drafts?.[draftId];
      const original = persisted && value.data.items.find(item => item.id === persisted.editingId);
      const stored = persisted ? { ...persisted,
        references: persisted.references ?? [],
        priorityLevel: persisted.priorityLevel ?? (persisted.priority ? 'urgent' as const : original?.priorityLevel) ?? 'normal',
        occurrenceEdit: canAdjustOccurrence(original, persisted.occurrenceDate ?? null) ? persisted.occurrenceEdit : undefined,
      } : null;
      draftBaseline.current = original ? {
        ...editorDraft(original), occurrenceEdit: stored?.occurrenceEdit ? initialOccurrence(original, stored.occurrenceDate ?? null) : undefined,
      } : null;
      draftRef.current = stored;
      setDraft(stored);
      setPreview(null);
      setHistory(undefined);
      setCategoryForm(null);
    }
    const accept = () => { void api.takeWorkbenchRequest().then(request => { if (alive) requestRef.current(request); }).catch(announce); };
    for (const [name, callback] of [['workbench-request', accept], ['request-aux-close', () => { void closeRef.current(); }]] as const) {
      void api.onNative(name, callback).then(off => alive ? cleanups.push(off) : off()).catch(announce);
    }
    accept();
    return () => { alive = false; cleanups.forEach(fn => fn()); };
  }, [snapshot?.generation, dismissConfirmation]);

  useEffect(() => {
    if (view !== 'settings') return;
    if (api.isDesktop) void api.getAutostart().then(setAutostart).catch(reason => setSettingsFailure(String(reason)));
    let active = true;
    let latestRequest = 0;
    const refreshMonitors = () => {
      const request = ++latestRequest;
      void api.monitors().then(list => {
        if (active && request === latestRequest) setMonitors(list);
      }).catch(reason => { if (active && request === latestRequest) announce(reason); });
    };
    const subscription = api.onNative('monitors-changed', refreshMonitors);
    void subscription.then(() => { if (active) refreshMonitors(); }).catch(reason => { if (active) announce(reason); });
    return () => { active = false; void subscription.then(stop => stop()).catch(() => undefined); };
  }, [view]);

  const changeAutostart = async (enabled: boolean) => {
    setAutostartSaving(true);
    setSettingsFailure('');
    try { setAutostart(await api.setAutostart(enabled)); }
    catch (reason) { setSettingsFailure(String(reason)); }
    finally { setAutostartSaving(false); }
  };

  useEffect(() => {
    if (preview && !backupDialog.current?.open) backupDialog.current?.showModal();
  }, [preview]);

  const fillDraft = (next: Draft) => {
    if (next.categoryId && snapshot && !categories.some(category => category.id === next.categoryId)) {
      next = { ...next, categoryId: null };
    }
    draftRef.current = next; setDraft(next); stage(next);
  };
  const chooseEditorAttachment = async () => {
    const initial = draftRef.current;
    const baseline = draftBaseline.current;
    const generation = snapshotRef.current?.generation;
    if (!api.isDesktop || busy || !ownsDraft || attachmentPickerOpen.current || !initial || generation === undefined) return;
    attachmentPickerOpen.current = true;
    setChoosingAttachment(true);
    try {
      const target = await api.chooseCaptureFile();
      const active = draftRef.current;
      const latest = snapshotRef.current;
      if (!target || !active || latest?.generation !== generation || draftBaseline.current !== baseline ||
        active.editingId !== initial.editingId || (active.editingId && editorClaimRef.current?.id !== active.editingId)) return;
      const references = active.references ?? latest.data.items.find(item => item.id === active.editingId)?.references ?? [];
      if (references.some(reference => reference.kind === 'file' &&
        reference.target.toLowerCase() === target.toLowerCase())) return;
      fillDraft({ ...active, references: [...references, { kind: 'file', target }] });
    } catch (reason) { announce(reason); }
    finally { attachmentPickerOpen.current = false; setChoosingAttachment(false); }
  };
  const editEntryReferences = (item: Entry, references: CaptureReference[], generation: number) => {
    const activeDraft = draftRef.current;
    if (activeDraft?.editingId === item.id) {
      if (editorSavePending || editorClaimRef.current?.id !== item.id || editorClaimRef.current.generation !== generation) {
        announce('请先完成当前纸笺的保存，或取得编辑权后再修改附件。');
        return;
      }
      fillDraft({ ...activeDraft, references });
      return;
    }
    void mutate({ type: 'saveEntry', id: item.id, expectedRevision: item.revision ?? 0, kind: item.kind,
      text: item.text, categoryId: item.categoryId, schedule: item.schedule ?? null, references }, generation);
  };
  const editEntryReferencesRef = useRef(editEntryReferences);
  editEntryReferencesRef.current = editEntryReferences;

  useEffect(() => {
    if (!api.isDesktop) return;
    let alive = true;
    const unlisten = getCurrentWindow().onDragDropEvent(({ payload }) => {
      if (!alive) return;
      if (payload.type === 'leave') { setDraggingReferenceEntry(null); return; }
      const { x, y } = payload.position;
      const region = document.elementFromPoint(x / window.devicePixelRatio, y / window.devicePixelRatio)
        ?.closest<HTMLElement>('[data-reference-entry]');
      const id = region?.dataset.referenceEntry ?? null;
      if (payload.type === 'enter' || payload.type === 'over') {
        setDraggingReferenceEntry(id);
        return;
      }
      setDraggingReferenceEntry(null);
      const current = snapshotRef.current;
      const item = current?.data.items.find(entry => entry.id === id && !entry.trashed);
      if (!current || !item) return;
      const activeDraft = draftRef.current;
      const references = [...(activeDraft?.editingId === item.id ? activeDraft.references ?? item.references ?? [] : item.references ?? [])];
      const known = new Set(references.filter(reference => reference.kind === 'file').map(reference => reference.target));
      const originalCount = references.length;
      for (const path of payload.paths) {
        if (known.has(path)) continue;
        references.push({ kind: 'file', target: path });
        known.add(path);
      }
      if (references.length > originalCount) editEntryReferencesRef.current(item, references, current.generation);
    }).catch(reason => { if (alive) announce(reason); });
    return () => { alive = false; void unlisten.then(cleanup => cleanup?.()); };
  }, []);

  const discardDraft = async () => {
    const active = draftRef.current;
    if (!active || busy || composing.current || openingEditor.current || editorSavePending) return;
    const generation = snapshot?.generation;
    if (draftIsDirty(active) &&
      !await confirm({ title: '放弃当前草稿', message: '本次修改会丢失，已保存的纸笺会保留。', action: '放弃草稿',
        appearance: 'discard-draft' })) return;
    if (draftRef.current !== active || snapshotRef.current?.generation !== generation) return;
    setBusy(true);
    try {
      stage(null);
      const result = await flush();
      const sameDraft = draftRef.current === active && snapshotRef.current?.generation === generation;
      if (result?.saveError) {
        // 写盘失败时，内存快照可能已清除草稿。
        if (sameDraft) stage(active);
        throw new Error(result.saveError);
      }
      if (sameDraft) {
        draftRef.current = null;
        setDraft(null);
        await releaseClaim();
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const updateSchedule = (patch: Partial<Schedule>) => {
    const active = draftRef.current;
    if (!active) return;
    const hadTime = Boolean(active.schedule?.time);
    const next = { date: patch.repeat && patch.repeat !== 'none' ? today : '', time: null, repeat: 'none' as Repeat,
      remind: false, ...active.schedule, ...patch };
    if (!next.time) next.remind = false;
    else if (!hadTime && patch.time && patch.remind === undefined) next.remind = true;
    const nextSchedule = next.date ? next : null;
    const nextKind = active.editingId ? active.kind : resolveNewEntryKind({
      currentKind: active.kind,
      categoryId: active.categoryId,
      schedule: nextSchedule,
      defaultCategories: snapshotRef.current?.data.defaultCategories,
    });
    fillDraft({ ...active, kind: nextKind, schedule: nextSchedule });
  };
  const finishEditorSave = async () => {
    draftRef.current = null;
    setDraft(null);
    setEditorSavePending(false);
    await releaseClaim();
    setNotice('已记下');
  };
  const retryEditorSave = async () => {
    if (busy || !snapshot) return;
    setBusy(true);
    try {
      const result = snapshot.saveError || snapshot.savedRevision < snapshot.revision
        ? await dispatch({ type: 'retrySave' }, snapshot.generation) : snapshot;
      if (!result.saveError) {
        const finishOccurrence = pendingOccurrenceFinish.current;
        if (finishOccurrence) await finishOccurrence(result);
        else await finishEditorSave();
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const saveEditor = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !ownsDraft || composing.current || !canSavePaperText(draft.text, draft.bodyFormat) || busy || openingEditor.current) return;
    setBusy(true); setNotice('');
    try {
      const flushed = await flush();
      if (flushed?.saveError) throw new Error(flushed.saveError);
      const resolvedKind = draft.editingId ? draft.kind : resolveNewEntryKind({
        currentKind: draft.kind,
        categoryId: draft.categoryId,
        schedule: draft.schedule,
        defaultCategories,
      });
      const result = await dispatch({ type: 'saveEntry', id: draft.editingId || crypto.randomUUID(), expectedRevision: draft.baseRevision ?? null,
        kind: resolvedKind, text: draft.text, textStyles: draft.textStyles ?? [], bodyFormat: draft.bodyFormat,
        categoryId: draft.categoryId ?? (!draft.editingId ? defaultCategories?.[resolvedKind] ?? null : null),
        schedule: draft.schedule ?? null,
        tags: draft.tags, priority: entryPriority(draft), checklist: draft.checklist, references: draft.references,
        effectiveFrom: editing?.schedule?.repeat && editing.schedule.repeat !== 'none' ? effectiveFrom || today : undefined, draftId }, snapshot?.generation);
      if (result.saveError) setEditorSavePending(true);
      else await finishEditorSave();
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const saveOccurrence = async (action: 'update' | 'skip' | 'reset') => {
    const originalDate = draft?.occurrenceDate;
    if (!editing || !draft || !originalDate || !snapshot || !ownsDraft || busy || occurrenceConflict || openingEditor.current) return;
    const { generation } = snapshot;
    const finish = async (saved: Snapshot) => {
      if (saved.generation !== generation || snapshotRef.current?.generation !== generation || draftRef.current !== draft) return;
      const updated = saved.data.items.find(item => item.id === editing.id);
      if (!updated || sameEditorContent(draft, editing)) {
        stage(null);
        const cleared = await flush();
        if (cleared?.saveError) throw new Error(cleared.saveError);
        draftRef.current = null;
        setDraft(null);
        await releaseClaim();
      } else {
        fillDraft({ ...draft, baseRevision: draft.baseRevision === editing.revision ? updated.revision : draft.baseRevision,
          occurrenceEdit: { ...occurrenceEdit, scope: 'series', baseRevision: updated.occurrenceRevisions?.[originalDate] ?? 0 } });
      }
      pendingOccurrenceFinish.current = undefined;
      setEditorSavePending(false);
      setNotice(action === 'skip' ? '已跳过本次' : '已更新本次');
    };
    setBusy(true); setNotice('');
    try {
      await flush();
      const next = await dispatch({ type: 'setOccurrence', id: editing.id, date: originalDate, expectedOccurrenceRevision: occurrenceEdit.baseRevision,
        override: action === 'reset' ? null : {
          date: exceptionDate || originalDate,
          time: exceptionTime || null,
          skipped: action === 'skip',
          remind: action === 'skip' || !exceptionTime ? undefined : Boolean(exceptionRemind),
        } }, generation);
      pendingOccurrenceFinish.current = finish;
      setEditorSavePending(true);
      if (!next.saveError) await finish(next);
    } catch (reason) { announce(reason); } finally { setBusy(false); }
  };
  const useLatestRevision = async () => {
    if (!editing || !draft || busy || composing.current) return;
    const generation = snapshot?.generation;
    const revision = editing.revision ?? 0;
    if (!await confirm({ title: '保留当前草稿', message: '下次保存时，草稿会覆盖当前已保存的内容。', action: '保留此稿' })) return;
    const latest = snapshotRef.current;
    if (draftRef.current !== draft || latest?.generation !== generation) return;
    const saved = latest?.data.items.find(item => item.id === editing.id);
    if (!saved || saved.trashed || (saved.revision ?? 0) !== revision) {
      announce('纸笺已再次更新，请查看已保存的内容后重新确认。');
      return;
    }
    draftBaseline.current = {
      ...editorDraft(saved),
      occurrenceEdit: draft.occurrenceEdit ? initialOccurrence(saved, draft.occurrenceDate ?? null) : undefined,
    };
    fillDraft({ ...draft, baseRevision: revision });
    setNotice('草稿已保留，确认内容后再保存。');
  };

  const openCategoryDialog = (trigger: HTMLButtonElement, existing?: Category) => {
    if (snapshot && !busy && !composing.current) setCategoryForm({ ...(existing ?? { id: crypto.randomUUID(), name: '' }), trigger });
  };
  const saveCategory = async (id: string, name: string) => {
    if (!snapshot) throw new Error('请等数据载入后再操作。');
    try {
      const result = await dispatch({ type: 'saveCategory', id, name }, snapshot.generation);
      if (result.saveError) throw new Error(result.saveError);
    } catch (reason) {
      clearError();
      throw reason;
    }
    setGroup(id); setCategoryForm(null);
  };
  const deleteCategory = async (category: Category) => {
    const generation = snapshot?.generation;
    if (generation === undefined || busy || composing.current) return;
    const archived = items.some(item => item.categoryId === category.id && item.archived);
    if (!await confirm({ title: `删除分类「${category.name}」`,
      message: archived ? '归档纸笺仍可在归档索引中查看。日后移出归档时会放入默认分类。' : '分类将从纸笺中心和纸笺面板移除。',
      action: '删除分类' })) return;
    try {
      const flushed = await flush();
      if (flushed?.saveError) throw new Error(flushed.saveError);
      const result = await dispatch({ type: 'deleteCategory', id: category.id }, generation);
      if (result.saveError) throw new Error(result.saveError);
      setGroup(value => value === category.id ? 'all' : value);
      setCategoryForm(value => value?.id === category.id ? null : value);
      setNotice('已删除分类。');
    } catch (reason) { announce(reason); }
  };

  const updateSettings = (change: Partial<Settings> | ((current: Settings) => Partial<Settings>), resetAppearance = false) => {
    if (!snapshot) return Promise.resolve();
    const generation = snapshot.generation;
    const trackSave = view === 'settings';
    if (trackSave) {
      setSettingsFailure('');
      setSettingsWrites(count => count + 1);
    }
    // 设置保存整个对象。连点不同选项时，后一次合并前一次已经保存的值。
    settingsQueue.current = settingsQueue.current.then(async () => {
      const latest = await api.loadSnapshot();
      if (latest.generation !== generation) throw new Error('数据已更换，请重新调整设置。');
      const patch = preserveOpacityOnMaterialChange(latest.data.settings, typeof change === 'function' ? change(latest.data.settings) : change);
      if (!resetAppearance && Object.entries(patch).every(([key, value]) => latest.data.settings[key as keyof Settings] === value)) {
        return;
      }
      const saved = await dispatch({ type: resetAppearance ? 'resetAppearance' : 'setSettings', settings: { ...latest.data.settings, ...patch } }, generation);
      if (resetAppearance) {
        if (saved.saveError || saved.savedRevision < saved.revision) {
          pendingAppearanceReset.current = { generation, revision: saved.revision };
        } else {
          setAppearanceResetKey(key => key + 1);
        }
      }
    }).catch(reason => {
      if (trackSave) setSettingsFailure(reason instanceof Error ? reason.message : String(reason));
      else announce(reason);
    }).finally(() => {
      if (trackSave) setSettingsWrites(count => count - 1);
    });
    return settingsQueue.current;
  };
  const settingsOrder = prioritizeOrder(defaultSettingsOrder, snapshot?.data.settings.settingsSectionOrder ?? [], section => section);
  const appearancePages = prioritizeOrder(defaultAppearanceOrder, snapshot?.data.settings.appearancePageOrder ?? [], page => page);
  const moveSettingsSection = (id: string, target: string, after: boolean) => updateSettings(current => {
    const order = prioritizeOrder(defaultSettingsOrder, current.settingsSectionOrder ?? [], section => section);
    const next = moveInOrder(order, id, target, after);
    return next ? { settingsSectionOrder: prioritizeOrder(defaultSettingsOrder, next, section => section) } : {};
  });
  const settingsOrderDrag = useOrderDrag(moveSettingsSection, !snapshot || settingsWrites > 0,
    '.island-settings-tabs', undefined, undefined, 'vertical');
  const moveAppearancePage = (id: string, target: string, after: boolean) => updateSettings(current => {
    const order = prioritizeOrder(defaultAppearanceOrder, current.appearancePageOrder ?? [], page => page);
    const next = moveInOrder(order, id, target, after);
    return next ? { appearancePageOrder: prioritizeOrder(defaultAppearanceOrder, next, page => page) } : {};
  });
  const appearanceOrderDrag = useOrderDrag(moveAppearancePage, !snapshot || settingsWrites > 0,
    '.island-settings-tabs', undefined, undefined, 'vertical');
  const saveAppearance = (write: (generation: number) => Promise<Snapshot>) => {
    const generation = snapshot?.generation;
    if (generation === undefined) return Promise.reject(new Error('请等资料载入后再操作。'));
    setSettingsFailure('');
    setSettingsWrites(count => count + 1);
    const operation = settingsQueue.current.then(async () => {
      const result = await write(generation);
      if (result.saveError) throw new Error(result.saveError);
      return result;
    }).finally(() => setSettingsWrites(count => count - 1));
    settingsQueue.current = operation.then(() => undefined, () => undefined);
    return operation;
  };
  const changeBallDesign = (action: BallDesignAction | BallShellAction) => saveAppearance(generation => dispatch(action, generation));
  const syncSpiritHistory = () => saveAppearance(generation => dispatch({ type: 'syncSpiritHistory' }, generation));
  const saveNamedPalette = (scheme: NamedPalette) => saveAppearance(async generation => {
    const latest = await api.loadSnapshot();
    if (latest.generation !== generation) throw new Error('资料库已切换，请重新打开外观。');
    const settings = latest.data.settings;
    const palettes = settings.namedPalettes ?? [];
    const saved = palettes.find(item => item.id === scheme.id);
    if (saved) {
      if (!sameNamedPalette(saved, scheme)) throw new Error('原配色已更改，请检查草稿后另存。');
      // 上次已加入内存；写盘重试只保存现有修订。
      return latest.saveError || latest.savedRevision < latest.revision
        ? dispatch({ type: 'retrySave' }, generation) : latest;
    }
    if (!paletteNameAvailable(scheme.name, palettes)) throw new Error('已有同名配色，请更换名称。');
    return dispatch({ type: 'setSettings', settings: { ...settings, namedPalettes: [...palettes, scheme],
      islandTheme: 'custom', activeNamedPalette: scheme.id } }, generation);
  });
  const resetAppearance = async () => {
    if (!await confirm({ title: '重置外观设置？', action: '重置外观',
      message: '主题颜色、外观页顺序、纸笺岛、面板和悬笺球的外观将恢复默认。已保存的配色和球面方案仍在库中。' })) return;
    await updateSettings(current => ({ islandTheme: 'warm', activeNamedPalette: undefined, islandPalette: {}, appearancePageOrder: undefined,
      islandCategoryPlacement: 'left', islandPanelCategoryMode: 'auto', islandPanelCategoryLimit: null,
      islandPanelCategoryIds: [], islandPanelCategoryDirectory: 'auto', solidIslandFallback: false,
      islandCompactContent: 'detail', islandContent: 'auto', islandCategoryId: null, islandWidth: islandWidthRange.default,
      islandSideLength: islandSideLengthRange.default, islandPanelWidth: undefined, islandPanelHeight: islandPanelHeightRange.default, islandMotion: 'system',
      islandSurface: 'paper', workbenchSurface: 'paper', floatingIslandSurface: 'paper', quickPanelSurface: undefined,
      surfaceOpacities: { ...current.surfaceOpacities, ball: surfaceOpacityRange.default },
      floatingIslandSize: floatingIslandSizeRange.default, floatingIslandStyle: 'paper', floatingBallAppearance: undefined,
      floatingIslandShape: 'circle', floatingIslandAutoShape: false, floatingIslandDisplay: undefined, floatingBallEmptyMode: 'next',
      floatingBallSpirit: false, islandLiquidEdge: false, realBackdropBlur: false }), true);
  };
  const stepCategoryNameLimit = (step: number) => updateSettings(current => ({
    categoryNameLimit: Math.max(categoryNameLengthRange.min, Math.min(categoryNameLengthRange.max,
      (current.categoryNameLimit ?? categoryNameLengthRange.default) + step)),
  }));
  const backup = async (rescue = false) => {
    if (busy) return;
    setBusy(true);
    try {
      await flush().catch(announce);
      const path = await api.exportBackupFile(rescue);
      if (path) setNotice(`已导出到 ${path}`);
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const importPreview = async () => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setOperationFailure(undefined);
    try { await flush().catch(announce); setPreview(await api.previewBackup()); }
    catch (reason) {
      if (!snapshot) showAlert({ title: '无法预览备份', message: reason instanceof Error ? reason.message : String(reason) });
      else announce(reason);
    }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await flush().catch(announce);
      const result = await api.restoreBackup(preview);
      if (!result.applied) throw new Error(result.error || '备份未恢复');
      setNotice('备份已恢复');
      setPreview(null);
      await reload();
    } catch (reason) {
      if (!snapshot) showAlert({ title: '无法恢复备份', message: reason instanceof Error ? reason.message : String(reason) });
      else announce(reason);
    }
    finally { setBusy(false); }
  };

  const { agenda, earliestById } = useMemo(() => {
    const scheduled = items.filter(item => !item.archived && !item.trashed &&
      (item.schedule || item.previousSchedules?.length || Object.keys(item.overrides ?? {}).length));
    const current = occurrencesOn(scheduled, parseDay(today)!).filter(event => event.item.kind === 'note' || !event.done);
    const earliestById = new Map<string, Occurrence>();
    const previous: Occurrence[] = [];
    for (const item of scheduled) {
      if (item.kind !== 'task') continue;
      const first = earliestOpenOccurrence(item, today);
      if (!first) continue;
      earliestById.set(item.id, first);
      // 今日的原期和改到今日的期次已在 current 中，历史只带入最早漏办的一期。
      if (first.date < today) previous.push(first);
    }
    return { agenda: [...previous, ...current], earliestById };
  }, [items, today]);
  const isToday = filter === 'today';
  const createsToday = view === 'list' && isToday;
  const hasAgendaOverdue = agenda.some(event => isOverdueTask(event, today, localTime));
  const listCriteria: ViewCriteria = {
    filters: {
      ...defaultSavedViewFilters,
      keyword: search,
      categoryId: group === 'all' ? null : group,
      status: filter === 'done' ? 'completed' : filter === 'overdue' ? 'open' : 'all',
      kind: filter === 'overdue' ? 'task' : 'all',
      deadline: isToday ? 'today' : filter === 'overdue' ? 'overdue' : 'all',
    },
    sortMode: sort,
  };
  const openViewFilters = (trigger: HTMLButtonElement, saved?: SavedView, fromManager = false) => {
    if (snapshot) setViewFilters({ trigger, generation: snapshot.generation, view: fromManager ? saved : activeView, fromManager });
  };
  const changeViewCriteria = (next: ViewCriteria) => {
    if (!currentScope) return;
    const same = activeView && activeView.sortMode === next.sortMode &&
      JSON.stringify(activeView.filters) === JSON.stringify(next.filters);
    setViewScope({ ...currentScope, edits: same ? undefined : next });
  };
  const changeSearch = (keyword: string) => {
    if (criteria) changeViewCriteria({ filters: { ...criteria.filters, keyword }, sortMode: criteria.sortMode });
    else setSearch(keyword);
  };
  const clearSearch = () => {
    changeSearch('');
    searchRef.current?.focus({ preventScroll: true });
  };
  const changeSort = (sortMode: SavedViewSort) => {
    if (criteria) changeViewCriteria({ filters: criteria.filters, sortMode });
    else setSort(sortMode);
  };
  const countByScope = isToday || filter === 'done' || filter === 'overdue';
  const { visible, scopedTotal, scopedCategoryCounts } = useMemo(() => {
    if (criteria) return { visible: savedViewRows(items, categories, criteria.filters, criteria.sortMode, today, localTime),
      scopedTotal: 0, scopedCategoryCounts: new Map<string, number>() };
    const query = parsePaperQuery(search);
    const matchesGroup = (item: Entry) => filter === 'archive' || (group === 'uncategorized' ? !item.categoryId : group === 'all' || group === item.categoryId);
    const filtered = items.filter(item => {
        if (Boolean(item.trashed) !== (filter === 'trash') || (!item.trashed && item.archived !== (filter === 'archive'))) return false;
        if (!countByScope && !matchesGroup(item)) return false;
        return matchesPaperQuery(item, query);
    });
    const ids = new Set(filtered.map(item => item.id));
    const rows = filter === 'today' || filter === 'agenda'
      ? agenda.filter(value => ids.has(value.item.id) && (filter === 'agenda' || value.date === today))
        .map(occurrence => ({ item: occurrence.item, occurrence, upcoming: occurrence }))
      : filtered.map(item => ({
        item, occurrence: filter === 'overdue' ? earliestById.get(item.id) ?? null : displayOccurrence(item, today),
        upcoming: filter === 'overdue' ? null : upcomingOccurrence(item, today),
      }));
    const scopedRows = rows.filter(({ item, occurrence }) => {
      if (filter === 'done') return occurrence?.done ?? item.done;
      if (filter === 'overdue') return isOverdueTask(occurrence, today, localTime);
      return true;
    });
    const scopedCategoryCounts = new Map<string, number>();
    if (countByScope) {
      // 先按范围和搜索计数，再按所选分类显示；同日多期仍按实际期次计数。
      for (const { item } of scopedRows) {
        const category = item.categoryId ?? 'uncategorized';
        scopedCategoryCounts.set(category, (scopedCategoryCounts.get(category) ?? 0) + 1);
      }
    }
    const visible = (countByScope ? scopedRows.filter(({ item }) => matchesGroup(item)) : scopedRows)
      .sort((a, b) => {
        const pinned = Number(Boolean(b.item.pinned)) - Number(Boolean(a.item.pinned));
        if (pinned) return pinned;
        if (sort === 'title') return a.item.text.localeCompare(b.item.text, 'zh-CN');
        if (sort === 'new') return b.item.updatedAt.localeCompare(a.item.updatedAt);
        const left = a.occurrence && !a.occurrence.done ? a.occurrence : a.upcoming;
        const right = b.occurrence && !b.occurrence.done ? b.occurrence : b.upcoming;
        return `${left?.date ?? '9999-99-99'}${left?.time ?? '99:99'}`.localeCompare(`${right?.date ?? '9999-99-99'}${right?.time ?? '99:99'}`)
          || b.item.updatedAt.localeCompare(a.item.updatedAt);
      });
    return { visible, scopedTotal: scopedRows.length, scopedCategoryCounts };
  }, [items, agenda, earliestById, group, filter, search, sort, today, localTime, countByScope, criteria, categories]);

  const availableViewTags = useMemo(() => viewFilters
    ? [...new Set(items.flatMap(item => item.trashed || item.archived ? [] : item.tags ?? []))]
    : [], [items, viewFilters]);

  const { activeCount, archiveCount, trashCount, uncategorizedCount, categoryCounts } = useMemo(() => {
    const categoryCounts = new Map<string, number>();
    let activeCount = 0, archiveCount = 0, trashCount = 0, uncategorizedCount = 0;
    for (const item of items) {
      if (!item.categoryId) uncategorizedCount += 1;
      if (item.trashed) { trashCount += 1; continue; }
      if (item.archived) { archiveCount += 1; continue; }
      activeCount += 1;
      const key = item.categoryId ?? 'uncategorized';
      categoryCounts.set(key, (categoryCounts.get(key) ?? 0) + 1);
    }
    return { activeCount, archiveCount, trashCount, uncategorizedCount, categoryCounts };
  }, [items]);
  const overdue = visible.filter(({ occurrence }) => isOverdueTask(occurrence, today, localTime));
  const overdueEntryIds = new Set<string>();
  for (const { item } of visible) {
    if (isOverdueTask(earliestById.get(item.id) ?? null, today, localTime)) overdueEntryIds.add(item.id);
  }
  const overdueCount = overdueEntryIds.size;
  const urgent = overdue.reduce<(typeof visible)[number] | undefined>((best, row) => {
    if (!best) return row;
    const priorityDifference = priorityLevels.indexOf(entryPriority(row.item)) - priorityLevels.indexOf(entryPriority(best.item));
    if (priorityDifference) return priorityDifference > 0 ? row : best;
    const time = (record: typeof row) => (record.occurrence?.date ?? '') + (record.occurrence?.time || '23:59');
    return time(row) < time(best) ? row : best;
  }, undefined);
  const completedRows = !criteria && filter === 'all' && view === 'list' ? visible.filter(({ item, occurrence }) => occurrence?.done ?? item.done) : [];
  const completedSet = new Set(completedRows);
  const list = completedRows.length ? [...visible.filter(record => !completedSet.has(record)), ...completedRows] : visible;
  const listPageCount = Math.max(1, Math.ceil(list.length / ENTRY_LIST_PAGE_SIZE));
  const safeListPage = Math.min(listPage, listPageCount - 1);
  const pagedList = list.slice(safeListPage * ENTRY_LIST_PAGE_SIZE, (safeListPage + 1) * ENTRY_LIST_PAGE_SIZE);
  const firstCompletedOnPage = completedRows.length ? pagedList.find(record => completedSet.has(record)) : undefined;
  useEffect(() => {
    setListPage(0);
  }, [filter, group, sort, search, viewScope?.id, viewScope?.edits, snapshot?.generation]);
  useLayoutEffect(() => {
    if (!located || located.generation !== snapshot?.generation || view !== 'list') return;
    const targetIndex = list.findIndex(record => record.item.id === located.id);
    if (targetIndex >= 0) {
      const targetPage = Math.floor(targetIndex / ENTRY_LIST_PAGE_SIZE);
      if (targetPage !== safeListPage) {
        setListPage(targetPage);
        return;
      }
    }
    const row = entryList.current?.querySelector<HTMLElement>('[data-quick-located]');
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    row.focus({ preventScroll: true });
  }, [located, snapshot?.generation, view, list, safeListPage]);
  const draftTextReady = Boolean(draft && canSavePaperText(draft.text, draft.bodyFormat));
  const categoryNames = useMemo(() => new Map(categories.map(category => [category.id, category.name])), [categories]);

  const selectedCategory = categories.find(category => category.id === group);
  const draftCategories = new Set([draft, snapshot?.data.draft, ...Object.values(snapshot?.data.drafts ?? {})]
    .flatMap(value => value?.categoryId && (value.editingId || hasDraftContent(value)) ? [value.categoryId] : []));
  const occupiedCategories = useMemo(() => new Set(items.flatMap(item =>
    item.categoryId && !item.archived ? [item.categoryId] : [])), [items]);
  const getCategoryDeleteReason = (id: string) => {
    if (id === defaultCategories?.note || id === defaultCategories?.task) return '系统分类不可删除。';
    if (occupiedCategories.has(id)) return '请先移动或归档未归档纸笺，并检查废纸篓。';
    if (draftCategories.has(id)) return '请先移动或清除该分类的草稿。';
  };
  const categoryTitle = selectedCategory?.name ?? (group === 'uncategorized' ? '未分类' : '全部纸笺');
  const selectedTitle = activeView?.name ?? (criteria ? '筛选结果' : filter === 'agenda' ? '今日与逾期' : filter === 'today' ? '今日纸笺' : filter === 'trash' ? '废纸篓' : filter === 'archive' ? '归档' : categoryTitle);
  const statusScope = filter === 'done' ? '已完成' : filter === 'overdue' ? '逾期' : null;
  const currentKeyword = criteria?.filters.keyword ?? search;
  const hasSearch = Boolean(currentKeyword.trim());
  const displayQuery = parsePaperQuery(currentKeyword);
  const emptyList: { icon: Parameters<typeof OutlineIcon>[0]['name']; title: string; hint: string } =
    filtersMissingCategory ? { icon: 'folder', title: '分类已删除', hint: '编辑筛选条件，重新选择这个视图使用的分类。' }
    : hasSearch ? { icon: 'search', title: '没有匹配的纸笺', hint: '试试更短的关键词，或清除搜索查看当前范围。' }
    : criteria ? { icon: 'filter', title: '没有符合条件的纸笺', hint: '调整分类、状态或截止时间后，再查看当前范围。' }
    : isToday ? { icon: 'calendar', title: group === 'all' ? '今天没有安排' : '这个分类今天没有安排', hint: '今天的纸笺和尚未完成的待办会显示在这里。' }
    : filter === 'agenda' ? { icon: 'clock', title: '没有今日安排或逾期待办', hint: '今天的安排和尚未完成的逾期待办会显示在这里。' }
    : filter === 'done' ? { icon: 'check', title: '当前范围没有已完成纸笺', hint: '勾选待办后，已完成的纸笺会显示在这里。' }
    : filter === 'overdue' ? { icon: 'clock', title: '当前范围没有逾期待办', hint: '超过截止时间且未完成的待办会显示在这里。' }
    : filter === 'trash' ? { icon: 'trash', title: '废纸篓为空', hint: '删除的纸笺会暂存在这里，可以在这里恢复或彻底删除。' }
    : filter === 'archive' ? { icon: 'archive', title: '暂无归档', hint: '暂时用不到的纸笺可以归档，归档后可在这里查看。' }
    : { icon: 'note', title: group === 'all' ? '还没有纸笺' : '这个分类还没有纸笺', hint: '在这里记录待办或随手记，方便之后找到。' };
  const createEntry = () => openEditor(undefined, {
    categoryId: selectedCategory?.id,
    ...(createsToday ? { date: today, kind: 'task' } : {}),
  });
  const emptyState = !visible.length && <EmptyState className={isToday && view === 'list' ? 'workbench-today-empty' : undefined}
    icon={<OutlineIcon name={emptyList.icon} size={24} />} title={emptyList.title} hint={emptyList.hint}>
    {hasSearch && !filtersMissingCategory ? <button type="button" className="plain-button" onClick={clearSearch}>清除搜索</button>
      : criteria ? <button type="button" className="plain-button" onClick={event => openViewFilters(event.currentTarget)}>编辑筛选条件</button>
      : isToday ? <button type="button" className="plain-button" onClick={() => openListScope('all')}><Icon name="board" size={14} />查看纸笺看板</button>
      : filter === 'all' && group !== 'uncategorized' &&
        <button type="button" className="primary-button" onClick={createEntry}><Icon name="plus" size={14} />新建纸笺</button>}
  </EmptyState>;
  const settings = snapshot?.data.settings;
  const islandExpandTrigger = settings?.islandExpandTrigger ?? 'hover';
  const floatingDock = settings?.dock === 'float';
  const expandOnHover = !floatingDock && islandExpandTrigger === 'hover';
  const islandMotionEnabled = !systemReduced && !settings?.reducedMotion && settings?.islandMotion !== 'off';
  const expandDelay = islandSpeedTiming[settings?.islandExpandSpeed ?? 'standard'].expandDelay;
  const collapseDelay = islandSpeedTiming[settings?.islandCollapseSpeed ?? 'standard'].collapseDelay;
  const expandSpeedHint = expandOnHover ? `悬停 ${expandDelay / 1000} 秒后展开`
    : islandMotionEnabled ? '点击立即响应，此项调整展开动画' : '点击立即展开，动效已关闭';
  const collapseSpeedHint = `移开 ${collapseDelay / 1000} 秒后收起`;
  const conflict = editing && draft && draft.baseRevision !== (editing.revision ?? 0);
  const originalSchedule = editing && draft?.occurrenceDate ? scheduleForOccurrence(editing, draft.occurrenceDate) : null;
  const canEditOccurrence = canAdjustOccurrence(editing, draft?.occurrenceDate ?? null);
  const showOccurrenceEditor = Boolean(draft?.occurrenceEdit && canEditOccurrence);
  const editorVisible = view !== 'settings' && (view !== 'calendar' || calendarEditorVisible) &&
    (view !== 'review' || reviewEditorVisible);
  useLayoutEffect(() => {
    if (!scheduleFocusTarget) return;
    if (draft === scheduleFocusTarget && ownsDraft && editorVisible) {
      const field = editorForm.current?.querySelector<HTMLInputElement>(
        '.rule-date-pair .schedule-field[data-kind="date"] input, .entry-schedule-fields .schedule-field[data-kind="date"] input');
      const disclosure = field?.closest('details');
      if (disclosure) disclosure.open = true;
      field?.focus();
    }
    setScheduleFocusTarget(undefined);
  }, [draft, scheduleFocusTarget, ownsDraft, editorVisible]);
  const editorModal = !editorVisible || !draft ? null : showOccurrenceEditor ? 'rule' :
    !draft.editingId ? 'create' : view === 'calendar' ? 'calendar-edit' : 'edit';
  const now = new Date();
  const exceptionPresets = showOccurrenceEditor ? [
    ['推迟 15 分钟', new Date(Date.now() + 15 * 60000)],
    ['今天下午', new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14)],
    ['明天上午', new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9)],
    ['下周一', new Date(now.getFullYear(), now.getMonth(), now.getDate() + (8 - now.getDay()) % 7 + (now.getDay() === 1 ? 7 : 0), 9, 30)],
  ] as const : [];
  const activeFocus = snapshot?.focus && snapshot.focus.status !== 'finished';
  const sharedFailure = snapshot?.saveError || settingsDrafts.error || error || (view === 'settings' && settingsFailure);
  const failure = sharedFailure || operationFailure?.message || '';
  const failureTitle = settingsDrafts.error ? '设置草稿尚未保存' : snapshot?.saveError ? '内容尚未写入磁盘' : !snapshot ? '无法读取纸笺中心' : '操作未完成';
  const failureAttempt = sharedFailure ? undefined : operationFailure;
  const saveFailed = Boolean(snapshot?.saveError || settingsDrafts.error);
  useEffect(() => {
    if (sharedFailure && operationFailure?.message === sharedFailure) {
      setOperationFailure(current => current === operationFailure ? undefined : current);
    }
  }, [sharedFailure, operationFailure]);
  useEffect(() => {
    if (!failure || readerItem || document.getElementById('root')?.inert) return;
    showAlert({ title: failureTitle, message: settingsDrafts.error ? `${settingsDrafts.error}\n\n当前编辑内容仍在，关闭提示后可重试保存。`
      : saveFailed ? `${failure}\n\n关闭提示后，可重试保存或救出内容。` : failure });
  }, [failure, failureTitle, failureAttempt, saveFailed, settingsDrafts.error, showAlert, readerItem]);
  const storageRecoveryActions = saveFailed && <>
    {(!editorSavePending || view === 'settings') && <button type="button" className="plain-button" onClick={() => {
      if (settingsDrafts.error) void settingsDrafts.flush().catch(announce);
      else if (editorSavePending) void retryEditorSave();
      else void mutate({ type: 'retrySave' });
    }}>重试保存</button>}
    {snapshot?.saveError && <button type="button" className="plain-button" onClick={() => { void backup(true); }}>救出内容</button>}
  </>;
  const editorStorageFeedback = editorModal && snapshot?.saveError && <div className="editor-storage-feedback">
    <span>内容尚未写入磁盘</span>{storageRecoveryActions}
    <button type="button" className="plain-button" onClick={() => {
      setIslandSettingsSection('data');
      navigatePage('settings');
    }}>数据与备份</button>
  </div>;
  const checklist = draft?.checklist ?? editing?.checklist ?? [];
  const draftRepeats = Boolean(draft?.schedule && draft.schedule.repeat !== 'none');
  const scheduleDateLabel = draftRepeats ? '起始日期' : '截止日期';
  const emptySchedule: Schedule = { date: today, time: null, repeat: 'none', remind: false };
  const deadlineReminder = draft && <ScheduleSwitch label="截止时提醒" checked={Boolean(draft.schedule?.remind)}
    disabled={busy || !draft.schedule?.time} onChange={remind => updateSchedule({ remind })}
    description={draft.schedule?.time ? '开启后，达到截止时间时弹出提醒。' :
      draft.schedule ? '全天纸笺。设置具体时间后可开启提醒。' : '选择截止日期和具体时间后可开启。'} />;

  const editorKey = draft?.editingId ?? 'new';
  const editorTags = draft?.tags ?? editing?.tags ?? [];
  const editorReferences = draft?.references ?? editing?.references ?? [];
  const editorDetailsStatus = [editorTags.length ? `${editorTags.length} 个标签` : '',
    checklist.length ? `${checklist.filter(row => row.done).length}/${checklist.length} 已完成` : '',
    editorReferences.length ? `${editorReferences.length} 项引用` : ''].filter(Boolean).join(' · ');
  const editorScheduleStatus = draft?.schedule
    ? `${draft.schedule.date} ${draft.schedule.time ?? '全天'}${draftRepeats ? ' · 重复' : ''}` : '未设置';
  const entryFields = draft && snapshot && <>
    <PaperTitleInput ref={titleInput} text={draft.text} textStyles={draft.textStyles} bodyFormat={draft.bodyFormat} disabled={busy}
      onFocus={() => { lastTextField.current = 'title'; }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
      onEdit={(text, textStyles) => fillDraft({ ...draft, text, textStyles })}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || composing.current) return;
        event.preventDefault();
        textarea.current?.focus();
      }} />
    <PaperBodyEditor key={snapshot.generation + ':' + editorKey}
      ref={textarea} text={draft.text} textStyles={draft.textStyles} bodyFormat={draft.bodyFormat}
      wikiTargets={items.filter(item => !item.trashed && item.id !== draft.editingId).map(item => ({ id: item.id, title: entryTitleOf(item) }))}
      onOpenWikiLink={targetTitle => {
        const hit = resolveWikiTarget(targetTitle, items, draft.editingId ?? undefined);
        if (hit && snapshot) {
          void showRequest({ reveal: { id: hit.id, generation: snapshot.generation, includeArchived: true } });
        } else {
          setNotice(`未找到名为「${targetTitle}」的纸笺，可新建同名纸笺完成关联。`);
        }
      }}
      onFocus={() => { lastTextField.current = 'body'; }}
      placeholder="记下这一刻…" maxLength={20000} disabled={busy}
      onEnableMarkdown={() => fillDraft({ ...draft, bodyFormat: 'markdown' })}
      toolbarActions={<TemplatePicker templates={snapshot.data.templates} categories={categories}
        defaultCategories={defaultCategories} disabled={busy}
        textOnly={templateInsertsText(draft)} onApply={template => {
          const active = draftRef.current;
          if (!active || busy || composing.current) throw new Error('请先结束当前输入。');
          const offset = templateInsertOffset(active.text, lastTextField.current, textarea.current);
          const applied = applyTemplate(template, active, snapshot.data, 20000, offset,
            active.categoryId ?? undefined);
          fillDraft(applied.draft);
          requestAnimationFrame(() => {
            textarea.current?.focus();
            const caret = Math.max(0, applied.cursor - paperTextParts(applied.draft.text).bodyStart);
            textarea.current?.setSelectionRange(caret, caret);
          });
        }} />}
      onEdit={(text, textStyles) => fillDraft({ ...draft, text, textStyles })}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
    {draft.editingId && (() => {
      const backlinks = collectBacklinks(draft.editingId, items);
      if (!backlinks.length) return null;
      return <section className="paper-backlinks" aria-label="反向链接">
        <h3 className="paper-backlinks-heading"><OutlineIcon name="link" size={13} />反向链接（{backlinks.length}）</h3>
        <ul className="paper-backlinks-list">
          {backlinks.map(item => <li key={item.entry.id} className="paper-backlinks-item">
            <button type="button" onClick={() => {
              if (snapshot) void showRequest({ reveal: { id: item.entry.id, generation: snapshot.generation, includeArchived: true } });
            }}>
              <strong>{item.title}</strong>
              <small>{item.snippet}</small>
            </button>
          </li>)}
        </ul>
      </section>;
    })()}
    <PaperDraftAssistant target="entry" sourceText={draft.text} disabled={busy || draft.bodyFormat !== 'markdown'}
      onOpenServices={() => { setIslandSettingsSection('ai'); navigatePage('settings'); }}
      onApply={(result, mode = 'append') => {
        const active = draftRef.current;
        if (!active || composing.current) throw new Error('请结束当前输入后再使用草稿。');
        const { title, body } = paperTextParts(active.text);
        const newTitle = mode === 'replace' ? (result.title.trim() || title) : (title.trim() ? title : result.title);
        const next = mode === 'replace' ? `${newTitle}\n${result.body}`
          : body.trim() ? `${newTitle}\n${body}\n\n${result.body}` : `${newTitle}\n${result.body}`;
        if (next.length > 20000) throw new Error('草稿超出纸笺长度，请先缩短正文。');
        fillDraft({ ...active, text: next, ...(mode === 'replace' ? { textStyles: [] } : {}) });
      }} />
    <div className="workbench-entry-properties">
      <label><span>归属分类</span>
        {editing?.archived ? <output className="entry-archive-category">归档</output> : <PaperSelect disabled={busy} value={draft.categoryId ?? ''}
          onChange={event => {
            const categoryId = event.target.value || null;
            const kind = draft.editingId ? draft.kind : resolveNewEntryKind({
              currentKind: draft.kind,
              categoryId,
              schedule: draft.schedule,
              defaultCategories,
            });
            fillDraft({ ...draft, kind, categoryId });
          }}>
          {(!draft.categoryId || !draft.editingId) && <option value="">{draft.editingId ? '未分类' : '使用默认分类'}</option>}
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </PaperSelect>}
      </label>
      <label className="editor-priority-field" data-priority={entryPriority(draft)}><span>优先级</span>
        <PaperSelect value={entryPriority(draft)} disabled={busy} onChange={event => {
          const level = priorityLevels[event.target.selectedIndex];
          fillDraft({ ...draft, priorityLevel: level, priority: level === 'urgent' });
        }}>
          {priorityLevels.map(level => <option key={level} value={level}>{priorityLabels[level]}</option>)}
        </PaperSelect>
      </label>
    </div>
  </>;
  const entryExtras = draft && snapshot && <EditorDisclosure key={'extras-' + editorKey} icon="tag"
    title="标签、清单与附件" status={editorDetailsStatus || '未设置'}>
    <fieldset className="entry-editor-extra-fields" disabled={busy}>
      <PaperTags tags={editorTags} disabled={busy} onChange={tags => fillDraft({ ...draft, tags })} />
      <PaperChecklist edit rows={checklist} disabled={busy} onChange={rows => fillDraft({ ...draft, checklist: rows })}
        hint={draftRepeats ? '各期共用清单，完成某一期仍需勾选纸笺。' : undefined} />
      <EntryReferences references={editorReferences} choosing={choosingAttachment} onChoose={() => { void chooseEditorAttachment(); }}
        onOpen={editing ? reference => {
          const index = editing.references?.findIndex(saved => saved.kind === reference.kind && saved.target === reference.target) ?? -1;
          if (index === -1) { announce('请先保存后再打开引用。'); return; }
          void api.openEntryReference(editing.id, index, reference.target, snapshot.generation).catch(announce);
        } : undefined}
        onRemove={index => fillDraft({ ...draft, references: editorReferences.filter((_reference, at) => at !== index) })} />
    </fieldset>
  </EditorDisclosure>;
  const focusDuration = Number(focusMinutes);
  const focusDurationValid = /^\d+$/.test(focusMinutes.trim()) && focusDuration >= 1 && focusDuration <= 180;
  const focusTools = editing && snapshot && !editing.archived && !editing.trashed && <EditorDisclosure key={'focus-' + editorKey} icon="focus"
    title="专注" status={activeFocus ? snapshot.focus?.status === 'paused' ? '已暂停' : '进行中' : undefined}>
    <div className="editor-focus">
      <label>专注分钟<input type="text" inputMode="numeric" value={focusMinutes} disabled={busy} aria-invalid={!focusDurationValid || undefined}
        aria-describedby={!focusDurationValid ? 'focus-duration-hint' : undefined} onChange={event => setFocusMinutes(event.target.value)} /></label>
      <button type="button" className="plain-button" disabled={busy || Boolean(activeFocus) || !focusDurationValid}
        onClick={() => { void api.focusControl('start', editing.id, focusDuration * 60, snapshot.generation).catch(announce); }}>开始专注</button>
      {activeFocus && <button type="button" className="plain-button" disabled={busy}
        onClick={() => { void api.focusControl('finish', undefined, undefined, snapshot.generation).catch(announce); }}>结束当前专注</button>}
      {!focusDurationValid && <small id="focus-duration-hint" className="editor-field-hint">请输入 1 至 180 的整数。</small>}
    </div>
  </EditorDisclosure>;
  const modalRule = scope === 'occurrence' ? originalSchedule || draft?.schedule : draft?.schedule;
  const settingsOpen = view === 'settings';
  const calendarOpen = view === 'calendar';
  const reviewOpen = view === 'review';
  useEffect(() => {
    // 切换视图时原按钮可能卸载，焦点会临时落在 body 上。
    const selectSearch = () => {
      searchRef.current?.focus({ preventScroll: true });
      searchRef.current?.select();
    };
    const focusSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
          event.defaultPrevented || event.isComposing || editorModal || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key === 'k') {
        const target = event.target as HTMLElement | null;
        if (target?.closest('.cm-editor, textarea, input[type="text"], [contenteditable="true"]')) return;
        event.preventDefault();
        void api.openQuickFind();
        return;
      }
      if (key !== 'f') return;
      event.preventDefault();
      if (settingsOpen || reviewOpen) {
        navigatePage('list');
        requestAnimationFrame(selectSearch);
      } else selectSearch();
    };
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [editorModal, navigatePage, reviewOpen, settingsOpen]);
  const workbenchBackground = settingsOpen ? undefined : settings?.backgroundImage;
  const { theme: workbenchTheme, palette: workbenchPalette } = windowTheme(settings);
  const workbenchNamedPalette = activeNamedPalette(settings);
  const workbenchThemeLabel = workbenchNamedPalette?.name ?? islandThemes[workbenchTheme].label;
  const workbenchTone = islandThemeTone(workbenchTheme, workbenchPalette);
  const { material: workbenchMaterial, opacity: preferredOpacity } = getSurfaceAppearance(settings, 'workbench');
  // 最大化时压低其他应用的文字干扰，用户保存的不透明度在还原窗口后继续生效。
  const workbenchOpacity = settingsOpen ? 100 : maximized ? Math.max(94, preferredOpacity) : preferredOpacity;
  useLayoutEffect(() => {
    const root = document.documentElement;
    const colors = Object.entries(islandThemeStyle(workbenchTheme, workbenchPalette, workbenchOpacity));
    root.dataset.workbenchTone = workbenchTone;
    for (const [name, value] of colors) root.style.setProperty(name, String(value));
    return () => {
      delete root.dataset.workbenchTone;
      for (const [name] of colors) root.style.removeProperty(name);
    };
  }, [workbenchTheme, workbenchPalette, workbenchTone, workbenchOpacity]);
  const settingsSaving = settingsWrites > 0 || Boolean(snapshot && snapshot.savedRevision < snapshot.revision);
  const settingsSaveState = sharedFailure ? 'error' : settingsSaving ? 'pending' : 'ready';

  return <SettingsDraftContext.Provider value={settingsDrafts}><main className={`workbench ${settings?.reducedMotion ? 'motion-reduced' : ''}`} data-view={view} data-theme={workbenchTheme} data-tone={workbenchTone}
    data-settings-section={settingsOpen ? islandSettingsSection : undefined} aria-label="悬笺纸笺中心"
    data-maximized={maximized || undefined} data-surface={workbenchMaterial}
    data-surface-translucent={workbenchOpacity < 100 || undefined} style={{ '--material-alpha': `${workbenchOpacity}%` } as CSSProperties}
    onKeyDown={event => {
      if (event.key === 'Escape' && categoryDrag.active) { event.preventDefault(); categoryDrag.end(); return; }
      if (reviewOpen && !editorModal && event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        closeWeeklyReview();
        return;
      }
    }}>
    <header className="workbench-titlebar">
      <div className="workbench-brand" data-tauri-drag-region>
        {settingsOpen ? <><i className="paper-mark" aria-hidden="true" /><span data-tauri-drag-region>悬笺 / 偏好设置</span></>
          : <span className="workbench-emblem" role="img" aria-label="纸笺中心" title="纸笺中心" data-tauri-drag-region>
            <OutlineIcon name="board" size={19} />
          </span>}
      </div>
      <nav className="workbench-tabs" aria-label="纸笺中心导航">
        <button aria-pressed={reviewOpen || (view === 'list' && isToday)} onClick={() => openListScope('today')}>今日纸笺</button>
        <button aria-pressed={(view === 'list' || view === 'canvas') && !isToday && !['archive', 'trash'].includes(filter)} onClick={() => openListScope('all')}>纸笺看板</button>
        <button aria-pressed={calendarOpen} onClick={openCalendarView}><Icon name="calendar" />月历</button>
      </nav>
      <div className="workbench-drag" data-tauri-drag-region />
      <label className="workbench-search"><OutlineIcon name="search" size={15} /><input type="search"
        aria-label={calendarOpen ? '搜索日历纸笺' : '搜索纸笺和标签'} aria-keyshortcuts="Control+F"
        title={calendarOpen ? '搜索日历纸笺（Ctrl+F）' : '搜索当前范围（Ctrl+F）'}
        placeholder={calendarOpen ? '搜索日历纸笺…' : '搜索当前范围…'}
        ref={searchRef} value={calendarOpen ? calendarQuery : currentKeyword} onChange={event => {
          if (calendarOpen) setCalendarQuery(event.target.value);
          else { changeSearch(event.target.value); if (settingsOpen || reviewOpen) navigatePage('list'); }
        }} />
        {(calendarOpen ? calendarQuery : currentKeyword) && <button type="button" className="workbench-search-clear"
          aria-label={calendarOpen ? '清除日历搜索' : '清除当前搜索'}
          onClick={event => {
            event.preventDefault();
            if (calendarOpen) { setCalendarQuery(''); searchRef.current?.focus({ preventScroll: true }); }
            else clearSearch();
          }}><OutlineIcon name="close" size={12} /></button>}
      </label>
      {api.isDesktop && <button type="button" className="icon-button workbench-quick-find" aria-label="全局快速定位"
        title="全局快速定位（Ctrl+Alt+F）" aria-keyshortcuts="Control+Alt+F"
        onClick={() => { void api.openQuickFind().catch(announce); }}><OutlineIcon name="focus" size={17} /></button>}
      <button type={calendarOpen ? 'submit' : 'button'} form={calendarOpen ? calendarCreateFormId : undefined}
        className="primary-button workbench-create" aria-haspopup="dialog" disabled={!snapshot} onClick={calendarOpen ? undefined : () => {
        if (view === 'settings') navigatePage('list');
        if (filter === 'archive' || filter === 'trash') { clearLocationReturn(); setFilter('all'); }
        createEntry();
      }}><Icon name="plus" size={14} /><span>新建纸笺</span></button>
      <button className="plain-button workbench-pin" disabled={!api.isDesktop} aria-label="纸笺中心置顶" title={topmost ? '取消置顶' : '置顶纸笺中心'} aria-pressed={topmost}
        onClick={() => { void api.auxWindowControl('toggleTopmost').then(setTopmost).catch(announce); }}><Icon name="pin" size={14} /><span>{topmost ? '已置顶' : '置顶'}</span></button>
      {settingsOpen && islandSettingsSection !== 'templates' && <span className="settings-save-state" data-state={settingsSaveState} role="status">
        {settingsSaveState === 'error' ? '保存未完成' : settingsSaveState === 'pending' ? '正在保存…' : '自动保存'}
      </span>}
      {settingsOpen && <button type="button" className="text-button island-settings-return" aria-label="返回纸笺中心"
        onClick={() => navigatePage('list')}>返回纸笺中心<Icon name="arrow" size={14} /></button>}
      <div className="workbench-window-controls" role="group" aria-label="窗口操作">
        <button className="icon-button" type="button" aria-label="最小化纸笺中心" title="最小化纸笺中心"
          onClick={() => { void api.auxWindowControl('minimize').catch(announce); }}><Icon name="collapse" size={15} /></button>
        <button className="icon-button" type="button" aria-label={maximized ? '还原纸笺中心' : '最大化纸笺中心'} title={maximized ? '还原纸笺中心' : '最大化纸笺中心'}
          onClick={() => { void api.auxWindowControl('toggleMaximize').then(setMaximized).catch(announce); }}>
          <span className={`window-maximize-glyph${maximized ? ' restored' : ''}`} aria-hidden="true" /></button>
        <button className="icon-button workbench-close-button" type="button" aria-label="隐藏纸笺中心" title="隐藏纸笺中心" onClick={() => { void close(); }}><Icon name="close" size={15} /></button>
      </div>
    </header>
    {pendingLocation && pendingLocation.generation === snapshot?.generation && <div className="workbench-location-banner" role="region"
      aria-label={pendingLocation.request.entryHandoff ? '待打开的纸笺' : '待继续的定位'}>
      <p role="status"><Icon name="focus" size={16} />{pendingLocation.request.entryHandoff
        ? '请先处理当前编辑或操作，再继续打开纸笺。' : '请先保存或取消当前编辑，再继续定位。'}</p>
      <div className="workbench-location-actions">
        <button type="button" className="plain-button" aria-label={pendingLocation.request.entryHandoff ? '取消打开纸笺' : '取消定位'}
          onClick={() => { locationAttempt.current++; setPendingLocation(undefined); }}>取消</button>
        <button type="button" className="primary-button"
          onClick={() => showRequest(pendingLocation.request, pendingLocation.fromReview)}>{pendingLocation.request.entryHandoff ? '继续打开' : '继续定位'}</button>
      </div>
    </div>}
    <div className="workbench-body" data-background-image={Boolean(workbenchBackground?.opacity) || undefined}>
      <WindowBackground image={workbenchBackground} />
      {calendarMounted && <Suspense fallback={null}><LazyCalendarView model={{ snapshot, dispatch, mutate }} inline={{
        active: calendarOpen, query: calendarQuery, setQuery: setCalendarQuery,
        registerDraftFlush: registerCalendarDraftFlush,
        onEdit: (item, occurrenceDate, adjustOccurrence) => openEditor(item, { occurrenceDate, adjustOccurrence, fromCalendar: true }),
        onCreate: (date, categoryId) => openEditor(undefined, { date, categoryId, fromCalendar: true }),
        status: saveFailed ? <>
          <span className="calendar-inline-status" role="status" data-error
            aria-live="off" title={failure}>{failure}</span>
          {storageRecoveryActions}
        </> : undefined,
      }} /></Suspense>}
      {snapshot && (reviewOpen || reviewReturn) && <Suspense fallback={null}><LazyWeeklyReview key={snapshot.generation} active={reviewOpen}
        data={snapshot.data} clock={clock} period={reviewPeriod} onPeriodChange={setReviewPeriod}
        onBack={closeWeeklyReview}
        onLocate={id => showRequest({ reveal: { id, generation: snapshot.generation, includeArchived: true } }, true)}
        onWrite={text => { void openEditor(undefined, { initialText: text }); }} /></Suspense>}
      {!settingsOpen && !calendarOpen && !reviewOpen && <aside className="category-rail" aria-label="分类与视图">
        <header className="category-rail-header">
          <div className="category-rail-switch" role="group" aria-label="侧栏内容">
            <button type="button" aria-pressed={railSection === 'categories'} aria-controls="workbench-category-options"
              onClick={() => setRailSection('categories')}>分类</button>
            <button type="button" aria-pressed={railSection === 'views'} aria-controls="workbench-view-options"
              onClick={() => setRailSection('views')}>常用视图</button>
          </div>
          <div className="category-caption">
            {railSection === 'categories' ? <>
              <small className="category-overview">{categories.length} 个分类</small>
              <button type="button" className="category-create" aria-label="新建分类"
                aria-haspopup="dialog" disabled={!snapshot || busy}
                onClick={event => openCategoryDialog(event.currentTarget)}><Icon name="plus" size={14} />新建</button>
            </> : <small>{savedViews.length} 个视图</small>}
          </div>
        </header>
        <div className="category-options" id="workbench-category-options" ref={categoryList} hidden={railSection !== 'categories'}>
          <div role="group" aria-label="分类列表">
           {[{ id: 'all', name: '全部纸笺' }, ...categories, ...(uncategorizedCount ? [{ id: 'uncategorized', name: '未分类' }] : [])].map((category, index) => {
            const total = countByScope ? scopedTotal : activeCount;
            const counts = countByScope ? scopedCategoryCounts : categoryCounts;
            const count = category.id === 'all' ? total : counts.get(category.id) ?? 0;
            const choice = <button key={category.id} className="category-choice" title={category.name} aria-label={category.name}
              aria-describedby={`category-count-${index}`} aria-pressed={!criteria && category.id === group && filter !== 'trash' && filter !== 'agenda' && filter !== 'archive'}
              onClick={() => {
                if (criteria) { openListScope('all', category.id); return; }
                clearLocationReturn();
                setGroup(category.id);
                if (filter === 'trash' || filter === 'agenda' || filter === 'archive') setFilter('all');
              }}>
              <OutlineIcon name={category.id === 'all' ? 'board' : categoryIcons.get(category.id) ?? 'folder'} size={17} />
              <span className="category-label">{category.id === 'all' ? '全部' : category.name}</span>
              <span className="category-count" id={`category-count-${index}`}>{count}<span className="sr-only">{isToday ? ' 条今日纸笺' : statusScope ? ` 项${statusScope}纸笺` : ' 条纸笺'}</span></span>
            </button>;
            if (index < 1 || index > categories.length) return choice;
            const sortable = api.isDesktop && categories.length > 1;
            return <div key={category.id} className="category-order-row" {...(sortable ? categoryDrag.row(category.id) : {})}>
              {choice}
              {sortable && <OrderGrip id={category.id} name={category.name} before={categories[index - 2]?.id}
                after={categories[index]?.id} saving={categoryOrderSaving} drag={categoryDrag} move={moveCategory} />}
              <CategoryRowActions category={category} disabled={busy} deleteReason={getCategoryDeleteReason(category.id)}
                onRename={trigger => openCategoryDialog(trigger, category)} onDelete={() => { void deleteCategory(category); }} />
            </div>;
          })}
          </div>
        </div>
        <div className="category-view-options" id="workbench-view-options" hidden={railSection !== 'views'}>
          {railSection === 'views' && snapshot && <SavedViewsRail views={savedViews} activeId={activeView?.id}
            getCounts={countSavedViews}
            onOpen={id => { openSavedView(id, snapshot.generation); }}
            onManage={trigger => setViewManager({ trigger, generation: snapshot.generation })} />}
        </div>
        <div className="category-rail-actions">
          <button className="category-choice agenda-choice" aria-label="今日与逾期" aria-pressed={filter === 'agenda'} data-has-overdue={hasAgendaOverdue || undefined} onClick={() => openListScope('agenda')}>
            <Icon name="clock" size={17} /><span className="category-label">今日与逾期</span><span className="category-count">{agenda.length}</span></button>
          <button className="category-choice trash-choice" aria-pressed={filter === 'trash'} onClick={() => openListScope('trash')}>
            <Icon name="trash" size={17} /><span className="category-label">废纸篓</span><span className="category-count">{trashCount}</span></button>
          <button className="category-choice" aria-label="归档" aria-describedby="category-archive-count" aria-pressed={filter === 'archive'}
            onClick={() => openListScope(filter === 'archive' ? 'all' : 'archive')}>
            <Icon name="archive" size={17} /><span className="category-label">归档</span>
            <span className="category-count" id="category-archive-count">{archiveCount}<span className="sr-only"> 条纸笺</span></span>
          </button>
        </div>
        <div className="rail-bottom">
          <div className="rail-primary-actions">
            <label className="rail-action rail-theme-select" title={'纸墨预设 · ' + workbenchThemeLabel}>
              <OutlineIcon name="layers" size={16} /><span>主题</span><small>{workbenchThemeLabel}</small>
              <select aria-label="纸墨预设" value={workbenchNamedPalette ? 'saved:' + workbenchNamedPalette.id : workbenchTheme} onChange={event => {
                const value = event.currentTarget.value;
                const named = settings?.namedPalettes?.find(item => 'saved:' + item.id === value);
                if (named) {
                  updateSettings({ islandTheme: 'custom', activeNamedPalette: named.id });
                } else {
                  const next = value as IslandTheme;
                  updateSettings({ islandTheme: next, activeNamedPalette: undefined,
                    ...(next === 'warm' || next === 'rice' ? { paperPreset: next } : {}) });
                }
              }}>
                {islandThemeIds.map(theme => <option key={theme} value={theme}>{islandThemes[theme].label}</option>)}
                {Boolean(settings?.namedPalettes?.length) && <optgroup label="我的配色">
                  {settings?.namedPalettes?.map(item => <option key={item.id} value={'saved:' + item.id}>{item.name}</option>)}
                </optgroup>}
              </select>
            </label>
            <button className="rail-action" type="button" aria-label="设置"
              onClick={() => navigatePage('settings')}><Icon name="settings" size={16} /><span>设置</span></button>
          </div>
          <div className="rail-info-links">
            <button className="rail-action" type="button" aria-haspopup="dialog" aria-label="版本更新记录"
              onClick={event => setInfo({ page: 'changes', trigger: event.currentTarget })}>
              <OutlineIcon name="clock" size={16} /><span>版本记录</span>
            </button>
            <button className="rail-action" type="button" aria-haspopup="dialog"
              onClick={event => setInfo({ page: 'guide', trigger: event.currentTarget })}>
              <OutlineIcon name="book" size={16} /><span>使用说明</span>
            </button>
          </div>
        </div>
      </aside>}
      {!calendarOpen && (!snapshot && !settingsOpen ? <section className="workbench-empty" aria-live="polite">
        <EmptyState icon={<OutlineIcon name={error ? 'alert' : 'note'} size={24} />}
          title={error ? '无法读取纸笺中心' : '正在读取纸笺…'} hint={error || '正在载入本机纸笺与分类。'}>
          {error && <>
            <button className="plain-button" disabled={retrying} onClick={() => { setOperationFailure(undefined); void retryLoad(); }}>{retrying ? '正在读取…' : '重试'}</button>
            <button className="plain-button" disabled={busy} onClick={() => { void importPreview(); }}>从备份恢复</button>
            <button className="plain-button" onClick={() => { setIslandSettingsSection('data'); navigatePage('settings'); }}>数据与备份</button>
          </>}
        </EmptyState>
      </section> : view === 'settings' ? <section className="workbench-settings" aria-labelledby="settings-title"><div className="settings-panel settings-shell" data-section={islandSettingsSection}>
        <aside className="settings-sidebar" aria-label="偏好设置导航">
          <h1 id="settings-title" className="sr-only">全局设置</h1>
          <div className="settings-search-wrap">
            <label className="settings-search-box">
              <OutlineIcon name="search" size={15} />
              <input ref={settingsSearchRef} type="search" aria-label="搜索设置项" placeholder="搜索设置项…"
                value={settingsQuery} onChange={event => setSettingsQuery(event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && settingsQuery) { event.preventDefault(); setSettingsQuery(''); }
                }} />
              {settingsQuery && <button type="button" className="settings-search-clear" aria-label="清空设置搜索"
                onClick={event => {
                  event.preventDefault();
                  setSettingsQuery('');
                  settingsSearchRef.current?.focus({ preventScroll: true });
                }}><OutlineIcon name="close" size={13} /></button>}
            </label>
            {settingsQuery.trim() && (() => {
              const q = settingsQuery.trim().toLowerCase();
              const hits = settingsSearchEntries.filter(item =>
                item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q)
              );
              return <div className="settings-search-results" role="listbox" aria-label="设置搜索结果">
                {hits.length ? hits.map(hit => <button key={`${hit.section}-${hit.surface ?? ''}-${hit.label}`} type="button" role="option"
                  onClick={() => {
                    selectSettingsSection(hit.section);
                    if (hit.surface) setAppearanceSurface(hit.surface);
                    setSettingsQuery('');
                  }}>
                  <strong>{hit.label}</strong>
                  <small>{hit.group}</small>
                </button>) : <p className="settings-search-empty">未找到匹配设置项</p>}
              </div>;
            })()}
          </div>
          <nav ref={settingsTabs} className="island-settings-tabs" role="tablist" aria-orientation="vertical" aria-label="偏好设置分类"
            onKeyDown={event => {
              const targetEl = event.target as HTMLElement;
              if (!snapshot || event.altKey || !targetEl.closest('[role=tab]') ||
                !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const focused = targetEl.closest<HTMLElement>('[data-order-id]')?.dataset.orderId;
              const current = settingsOrder.findIndex(section => section === (focused ?? islandSettingsSection));
              const last = settingsOrder.length - 1;
              const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? last
                : (current + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : last)) % settingsOrder.length;
              const next = settingsOrder[nextIndex];
              selectSettingsSection(next);
              event.currentTarget.querySelector<HTMLButtonElement>(`#island-tab-${next}`)?.focus({ preventScroll: true });
            }}>
            {settingsOrder.map((section, index) => {
              const [title, icon] = settingsSections[section];
              const isSelected = islandSettingsSection === section;
              const hasSubnav = section === 'appearance' && isSelected && Boolean(snapshot);
              return <div key={section} className="settings-nav-group" data-has-subnav={hasSubnav || undefined}
                {...settingsOrderDrag.row(section)}>
                <button type="button" id={`island-tab-${section}`}
                  role="tab" aria-selected={isSelected} aria-controls="island-settings-content"
                  aria-keyshortcuts={snapshot ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                  title={snapshot ? '按住拖动，或按 Alt 加方向键调整顺序' : undefined}
                  disabled={!snapshot && section !== 'data'} tabIndex={isSelected ? 0 : -1}
                  {...settingsOrderDrag.handle(section)}
                  onClick={() => selectSettingsSection(section)}
                  onKeyDown={event => {
                    const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1
                      : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : 0;
                    if (!event.altKey || !step || !snapshot) return;
                    event.preventDefault();
                    const target = settingsOrder[index + step];
                    if (settingsWrites > 0 || !target) return;
                    const tab = event.currentTarget;
                    void moveSettingsSection(section, target, step > 0).then(() => {
                      requestAnimationFrame(() => {
                        if (tab.isConnected && (document.activeElement === tab || document.activeElement === document.body)) {
                          tab.focus({ preventScroll: true });
                          tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                        }
                      });
                    });
                  }}>
                  <span className="settings-tab-label"><OutlineIcon name={icon} size={15} /><span>{title}</span></span>
                  {section === 'appearance' && <OutlineIcon name="down" size={13} />}
                </button>
                {hasSubnav && <div className="settings-subnav" role="group" aria-label="外观对象">
                  {appearancePages.map((page, subIndex) => <button key={page} type="button" data-object={page}
                    aria-pressed={appearanceSurface === page}
                    aria-keyshortcuts={snapshot ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                    title={snapshot ? '按住拖动，或按 Alt 加方向键调整顺序' : undefined}
                    {...appearanceOrderDrag.row(page)} {...appearanceOrderDrag.handle(page)}
                    onClick={() => {
                      setAppearanceSurface(page);
                      if (settingsScroller.current) settingsScroller.current.scrollTop = 0;
                    }}
                    onKeyDown={event => {
                      const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
                      if (!step || !snapshot) return;
                      if (event.altKey) {
                        event.preventDefault();
                        const target = appearancePages[subIndex + step];
                        if (settingsWrites > 0 || !target) return;
                        const btn = event.currentTarget;
                        void moveAppearancePage(page, target, step > 0).then(() => {
                          requestAnimationFrame(() => {
                            if (btn.isConnected && (document.activeElement === btn || document.activeElement === document.body)) {
                              btn.focus({ preventScroll: true });
                              btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                            }
                          });
                        });
                        return;
                      }
                      event.preventDefault();
                      const nextPage = appearancePages[(subIndex + step + appearancePages.length) % appearancePages.length];
                      setAppearanceSurface(nextPage);
                      event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`button[data-object="${nextPage}"]`)?.focus({ preventScroll: true });
                    }}>
                    {appearanceNames[page]}
                  </button>)}
                </div>}
              </div>;
            })}
          </nav>
          <footer className="settings-sidebar-footer">
            {islandSettingsSection === 'appearance' && appearanceSurface !== 'wallpaper' && appearanceSurface !== 'typography' && snapshot
              ? <button type="button" className="text-button island-appearance-reset"
                disabled={settingsSaving} onClick={() => { void resetAppearance(); }}>重置外观设置</button>
              : <span className="settings-sidebar-brand">悬笺 EdgeNote</span>}
            <small className="settings-sidebar-version">v{version}</small>
          </footer>
        </aside>
        <div ref={settingsScroller} className="settings-workspace" data-section={islandSettingsSection}>
        {saveFailed && <div className="settings-feedback" data-error>
          <span role="status" aria-live="off">{failure}</span>
          {storageRecoveryActions}
        </div>}
        <div id="island-settings-content" role="tabpanel" aria-labelledby={`island-tab-${islandSettingsSection}`}>
         {islandSettingsSection === 'general' && snapshot && <section className="settings-section settings-readable-page settings-general-page" aria-label="通用设置">
           <header className="settings-page-header">
             <h2>通用</h2>
             <p>管理分类命名上限、看板交互与各窗口不透明度</p>
           </header>
           <section className="island-appearance-options settings-category-names" aria-labelledby="settings-category-heading">
             <h2 id="settings-category-heading">纸笺与画布</h2>
             <div className="island-category-limit-setting">
               <span><label htmlFor="category-name-limit">分类名称字数上限</label>
                 <small id="category-name-limit-tip">{categoryNameLengthRange.min}–{categoryNameLengthRange.max} 字，应用于所有入口的新建和重命名</small>
               </span>
               <div className="island-category-stepper">
                 <button type="button" aria-label="减少分类名称字数上限" disabled={categoryNameLimit <= categoryNameLengthRange.min}
                   onClick={() => stepCategoryNameLimit(-1)}><Icon name="collapse" size={14} /></button>
                 <span className="island-size-input">
                   <input key={categoryNameLimit} id="category-name-limit" type="number" aria-describedby="category-name-limit-tip"
                     min={categoryNameLengthRange.min} max={categoryNameLengthRange.max} step={1} defaultValue={categoryNameLimit}
                     onBlur={event => {
                       const target = event.currentTarget;
                       if (!target.validity.valid || !Number.isInteger(target.valueAsNumber)) { target.value = String(categoryNameLimit); return; }
                       if (target.valueAsNumber !== categoryNameLimit) updateSettings({ categoryNameLimit: target.valueAsNumber });
                     }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
                   <span aria-hidden="true">字</span>
                 </span>
                 <button type="button" aria-label="增加分类名称字数上限" disabled={categoryNameLimit >= categoryNameLengthRange.max}
                   onClick={() => stepCategoryNameLimit(1)}><Icon name="plus" size={14} /></button>
               </div>
             </div>
             <label className="settings-row settings-general-row">
               <span>画布网格吸附<small>拖动看板上的纸笺时对齐网格</small></span>
               <input type="checkbox" role="switch" aria-label="画布网格吸附"
                 checked={settings?.snapGrid ?? true} onChange={event => updateSettings({ snapGrid: event.target.checked })} />
             </label>
           </section>
           <section className="island-appearance-options" aria-labelledby="settings-interaction-heading">
             <h2 id="settings-interaction-heading">显示与操作</h2>
             <label className="settings-row settings-general-row">
               <span>减少动效<small>关闭纸笺岛展开和悬笺球变形动画</small></span>
               <input type="checkbox" role="switch" aria-label="减少动效"
                 checked={settings?.reducedMotion ?? false} onChange={event => updateSettings({ reducedMotion: event.target.checked })} />
             </label>
           </section>
           <WindowOpacitySettings settings={snapshot.data.settings} update={updateSettings} returnAction={opacityTarget &&
             <button type="button" className="text-button opacity-return" onClick={returnToAppearance}>返回{appearanceNames[opacityTarget]}外观</button>} />
         </section>}
        {snapshot && (islandSettingsSection === 'appearance' || returnLink) &&
          <div key={snapshot.generation} hidden={islandSettingsSection !== 'appearance'}>
          <IslandAppearanceSettings settings={snapshot.data.settings} categories={categories} defaultCategories={defaultCategories}
             surface={appearanceSurface} onSurfaceChange={setAppearanceSurface} hideTopNav
             systemReduced={systemReduced} update={updateSettings} generation={snapshot.generation} onChangeBallDesign={changeBallDesign}
             onSaveNamedPalette={saveNamedPalette}
             onSyncSpiritHistory={syncSpiritHistory}
             onOpenAiSettings={page => openRelatedSetting({ section: 'ai', page }, document.activeElement instanceof HTMLElement ? document.activeElement : null)}
             onOpenOpacity={(page, trigger) => openRelatedSetting({ section: 'general', page }, trigger)}
             saving={settingsWrites > 0} settingsOnDisk={!snapshot.saveError && snapshot.savedRevision >= snapshot.revision}
             appearanceResetKey={appearanceResetKey} /></div>}
        {islandSettingsSection === 'ai' && <div className="settings-readable-page">
          <header className="settings-page-header">
            <h2>AI 助手</h2>
            <p>配置大模型接入服务、连接检测与界面及动效生成偏好</p>
          </header>
          <AiServiceSettings
            returnLabel={returnLink?.from.section === 'ai' ? `返回${appearanceNames[returnLink.from.page]}外观` : undefined}
            onReturn={returnToAppearance} />
        </div>}
        {islandSettingsSection === 'dock' && <section className="settings-section settings-readable-page settings-dock-page" aria-label="停靠">
          <header className="settings-page-header">
            <h2>停靠与展开</h2>
            <p>控制桌面入口形态、防误触展开节奏与纸笺面板默认尺寸</p>
          </header>
          <fieldset className="settings-dock settings-card">
            <legend>桌面停靠形态</legend>
            <div className="settings-dock-options">
              {(Object.keys(dockLabels) as Dock[]).map(value => <label className="settings-dock-option" key={value}>
                <input className="sr-only" type="radio" name="workbench-dock" aria-label={dockLabels[value]} value={value} checked={settings?.dock === value}
                  onChange={() => updateSettings({ dock: value })} />
                <span className="settings-screen-position" data-dock={value} aria-hidden="true" />
                <span className="settings-dock-label">{dockLabels[value]}</span>
              </label>)}
            </div>
            {floatingDock && <p className="settings-floating-island-hint">按住悬笺球或纸笺面板标题旁的圆点即可拖动落点；滚轮可直接调节球径。</p>}
            {settings && !floatingDock && <label className="settings-row settings-top-auto-hide">
              <span className="settings-top-auto-hide-mark" aria-hidden="true"><Icon name="pin" size={16} /></span>
              <span>收起时显示极简细边
                <small id="edge-strip-hint">在停靠边缘只留 6 像素细条，保留位置锚点且几乎不遮挡标签栏与滚动条。</small>
              </span>
              <input type="checkbox" role="switch" aria-label="收起时显示极简细边" aria-describedby="edge-strip-hint"
                checked={settings.edgeStrip ?? false}
                onChange={event => updateSettings(event.target.checked ? { edgeStrip: true, topIslandAutoHide: false } : { edgeStrip: false })} />
            </label>}
            {settings?.dock === 'top' && <label className="settings-row settings-top-auto-hide">
              <span className="settings-top-auto-hide-mark" aria-hidden="true"><Icon name="arrow" size={16} /></span>
              <span>收起时藏到顶边
                <small id="top-island-auto-hide-hint" aria-live="polite">{settings.topIslandAutoHide && topIslandAutoHideBlocked
                  ? '此显示器的顶边由自动隐藏的系统栏占用，暂时保留可见胶囊。'
                  : '鼠标在所选显示器顶部中央停留约 250 毫秒，先露出纸笺岛。'}</small>
              </span>
              <input type="checkbox" role="switch" aria-label="收起时藏到顶边" aria-describedby="top-island-auto-hide-hint"
                checked={settings.topIslandAutoHide ?? false}
                onChange={event => updateSettings(event.target.checked ? { topIslandAutoHide: true, edgeStrip: false } : { topIslandAutoHide: false })} />
            </label>}
          </fieldset>
          <fieldset className="settings-expand-trigger settings-card">
            <legend>展开与收起节奏</legend>
            {floatingDock ? <p className="settings-floating-island-hint">单击悬笺球打开纸笺面板，输入记录期间自动锁定面板防止误收起。</p> : <div className="settings-trigger-options">
              {([['hover', '悬停展开', '鼠标移入停靠边缘后缓冲打开，减少路过误触'], ['click', '仅点击展开', '需要主动单击时才打开纸笺面板']] as const).map(([value, label, hint]) => <label key={value}>
                <input type="radio" className="sr-only" name="island-expand-trigger" value={value} checked={islandExpandTrigger === value}
                  aria-label={label} aria-describedby={`trigger-hint-${value}`}
                  onChange={() => updateSettings({ islandExpandTrigger: value })} />
                <span className="settings-trigger-copy"><strong>{label}</strong><small id={`trigger-hint-${value}`}>{hint}</small></span>
              </label>)}
            </div>}
            <div className="settings-speed-options">
              {([
                ['islandExpandSpeed', '展开速度', expandSpeedHint, !expandOnHover && !islandMotionEnabled],
                ['islandCollapseSpeed', '收起速度', collapseSpeedHint, false],
              ] as const).map(([key, label, hint, disabled]) => <label className="settings-row" key={key}>
                <span>{label}<small id={`${key}-hint`}>{hint}</small></span>
                <PaperSelect containerClassName="settings-speed-select" aria-label={label} aria-describedby={`${key}-hint`}
                  value={settings?.[key] ?? 'standard'} disabled={disabled} onChange={event => updateSettings({ [key]: event.target.value as IslandSpeed })}>
                  {islandSpeedIds.map(speed => <option key={speed} value={speed}>{islandSpeedLabels[speed]}</option>)}
                </PaperSelect>
              </label>)}
            </div>
            <p className="settings-quick-guide">在纸笺面板点「＋」快记。按 <kbd>Ctrl+Alt+N</kbd> 或从托盘选「快速记录」，可直接打开快记。</p>
          </fieldset>
          <div className="settings-dock-details settings-card">
            <MonitorPicker available={monitors ?? undefined} preferredId={settings?.monitor ?? ''} disabled={!settings}
              onChange={monitor => updateSettings({ monitor: monitor || null })} />
            <label className="settings-row">
              <span>允许跨屏拖动<small id="floating-cross-monitor-hint">悬笺球和纸笺面板各自记住落点。关闭后使用上方选定的显示器。</small></span>
              <input type="checkbox" role="switch" aria-label="允许跨屏拖动" aria-describedby="floating-cross-monitor-hint"
                disabled={!floatingDock} checked={settings?.floatingIslandCrossMonitor ?? false}
                onChange={event => updateSettings({ floatingIslandCrossMonitor: event.target.checked })} />
            </label>
            <label className="settings-row"><span>全屏时避让<small>观看视频或运行全屏应用时自动隐藏桌面入口</small></span><input type="checkbox" role="switch" aria-label="全屏时避让" checked={settings?.hideFullscreen ?? true} onChange={event => updateSettings({ hideFullscreen: event.target.checked })} /></label>
            <div className="settings-row">
              <span>纸笺面板尺寸<small>当前 {settings?.islandPanelWidth ?? defaultPanelWidth(settings?.dock ?? 'top')} × {settings?.islandPanelHeight ?? islandPanelHeightRange.default} px，在外观设置中按预设或滑杆统一调整</small></span>
              <button type="button" className="plain-button" disabled={!settings}
                onClick={() => { setAppearanceSurface('quickPanel'); selectSettingsSection('appearance'); }}>
                前往外观调整
              </button>
            </div>
          </div>
        </section>}
        {islandSettingsSection === 'runtime' && <section className="settings-section settings-readable-page settings-runtime-page" aria-label="运行设置">
          <header className="settings-page-header">
            <h2>运行与系统</h2>
            <p>管理开机自启、录屏隐身、鼠标穿透、全局快捷键与应用退出</p>
          </header>
          <div className="settings-runtime-options">
            <div className="settings-row settings-runtime-option">
              <span><strong><Icon name="launch" size={16} />开机启动</strong>
                <small id="settings-autostart-hint">{autostart?.stale ? '原启动项无法使用' : autostart?.otherInstallation ? '启动项指向另一程序位置或数据目录' : '登录 Windows 后自动启动悬笺'}</small></span>
              {autostart?.stale || autostart?.otherInstallation
                ? <button type="button" className="plain-button" aria-describedby="settings-autostart-hint" disabled={autostartSaving} onClick={() => { void changeAutostart(true); }}>
                  {autostart.stale ? '修复启动路径' : '改用当前安装'}</button>
                : <input type="checkbox" role="switch" aria-label="开机启动" aria-describedby="settings-autostart-hint" checked={autostart?.enabled ?? false}
                  disabled={!autostart || autostartSaving || !api.isDesktop} onChange={event => { void changeAutostart(event.target.checked); }} />}
            </div>
            <label className="settings-row settings-runtime-option">
              <span><strong><Icon name="pin" size={16} />录屏 / 投屏时隐身</strong>
                <small id="settings-exclude-capture-hint" aria-live="polite">{settings?.excludeFromCapture && runtimeState?.excludeFromCaptureSupported === false
                  ? '需 Windows 10 2004 及以上系统支持。'
                  : '共享屏幕或录屏时自动隐藏窗口。'}</small></span>
              <input type="checkbox" role="switch" aria-label="录屏或投屏时隐身" aria-describedby="settings-exclude-capture-hint"
                disabled={!settings || !api.isDesktop} checked={settings?.excludeFromCapture ?? false}
                onChange={event => updateSettings({ excludeFromCapture: event.target.checked })} />
            </label>
            <label className="settings-row settings-runtime-option">
              <span><strong><Icon name="arrow" size={16} />鼠标穿透</strong>
                <small id="settings-click-through-hint">桌面入口只看不误点，按 Ctrl+Alt+P 随时恢复。</small></span>
              <input type="checkbox" role="switch" aria-label="鼠标穿透" aria-describedby="settings-click-through-hint"
                disabled={!api.isDesktop} checked={runtimeState?.clickThrough ?? false}
                onChange={event => {
                  const next = event.target.checked;
                  void api.setClickThrough(next)
                    .then(enabled => setRuntimeState(prev => prev ? { ...prev, clickThrough: enabled } : prev))
                    .catch(announce);
                }} />
            </label>
            <label className="settings-row settings-runtime-option">
              <span><strong><Icon name="pause" size={16} />暂停悬停展开</strong>
                <small id="settings-hover-paused-hint">贴边停靠时改由单击展开，可在托盘恢复。</small></span>
              <input type="checkbox" role="switch" aria-label="暂停悬停展开" aria-describedby="settings-hover-paused-hint"
                disabled={!api.isDesktop} checked={runtimeState?.hoverPaused ?? false}
                onChange={event => {
                  const next = event.target.checked;
                  void api.setHoverPaused(next)
                    .then(paused => setRuntimeState(prev => prev ? { ...prev, hoverPaused: paused } : prev))
                    .catch(announce);
                }} />
            </label>
          </div>
          <section className="settings-runtime-shortcuts settings-card" aria-labelledby="runtime-shortcut-heading">
            <h2 id="runtime-shortcut-heading">快捷键</h2>
            <dl>
              <div><dt>快速记录</dt><dd><kbd>Ctrl</kbd><span aria-hidden="true">+</span><kbd>Alt</kbd><span aria-hidden="true">+</span><kbd>N</kbd></dd>
                {api.isDesktop && <dd className="settings-shortcut-status" data-unavailable={runtimeState?.shortcutRegistered === false || undefined} aria-live="polite">
                  {runtimeState?.shortcutRegistered === false ? '快速记录快捷键不可用，可从托盘打开。' : runtimeState ? '可用' : '正在检查'}
                </dd>}
              </div>
              <div><dt>全局快速定位</dt><dd><kbd>Ctrl</kbd><span aria-hidden="true">+</span><kbd>Alt</kbd><span aria-hidden="true">+</span><kbd>F</kbd></dd>
                {api.isDesktop && <dd className="settings-shortcut-status" data-unavailable={runtimeState?.quickFindShortcutRegistered === false || undefined} aria-live="polite">
                  {runtimeState?.quickFindShortcutRegistered === false ? '定位快捷键不可用，可从托盘或纸笺中心打开。' : runtimeState ? '可用' : '正在检查'}
                </dd>}
              </div>
              <div><dt>展开 / 收起面板</dt><dd><kbd>Ctrl</kbd><span aria-hidden="true">+</span><kbd>Alt</kbd><span aria-hidden="true">+</span><kbd>I</kbd></dd>
                {api.isDesktop && <dd className="settings-shortcut-status" data-unavailable={runtimeState?.toggleIslandShortcutRegistered === false || undefined} aria-live="polite">
                  {runtimeState?.toggleIslandShortcutRegistered === false ? '快捷键已被占用，可从边缘或托盘展开。' : runtimeState ? '可用' : '正在检查'}
                </dd>}
              </div>
              <div><dt>切换鼠标穿透</dt><dd><kbd>Ctrl</kbd><span aria-hidden="true">+</span><kbd>Alt</kbd><span aria-hidden="true">+</span><kbd>P</kbd></dd>
                {api.isDesktop && <dd className="settings-shortcut-status" data-unavailable={runtimeState?.clickThroughShortcutRegistered === false || undefined} aria-live="polite">
                  {runtimeState?.clickThroughShortcutRegistered === false ? '快捷键已被占用，可从托盘切换穿透。' : runtimeState ? '可用' : '正在检查'}
                </dd>}
              </div>
              <div><dt>编辑选中纸笺的正文</dt><dd><kbd>F4</kbd></dd>
                {api.isDesktop && <dd className="settings-shortcut-status">窗内可用</dd>}
              </div>
            </dl>
          </section>
          <div className="settings-row settings-runtime-exit settings-card">
            <span><strong>结束运行</strong><small id="settings-exit-hint">退出前会保存草稿</small></span>
            <button type="button" className="plain-button settings-exit" aria-describedby="settings-exit-hint"
              onClick={() => { void flush().then(() => api.exit()).catch(announce); }}><Icon name="close" size={15} />退出应用</button>
          </div>
        </section>}
        {islandSettingsSection === 'templates' && snapshot && <div className="settings-templates-page">
          <header className="settings-page-header">
            <h2>纸笺模板</h2>
            <p>管理可复用的纸笺标题、Markdown 正文与预设分类清单属性</p>
          </header>
          <TemplateLibrary key={snapshot.generation}
            snapshot={snapshot} dispatch={dispatch} clearError={clearError} edit={templateEdit} onEdit={setTemplateEdit} />
        </div>}
        {islandSettingsSection === 'data' && <div className="settings-readable-page library-settings">
          <header className="settings-page-header">
            <h2>数据与备份</h2>
            <p>资料库存储位置、完整备份迁移与授权状态</p>
          </header>
          <SalesEntitlementSettings entitlement={entitlement} />
          <LibrarySettings busy={busy} onChanged={async () => {
            setGroup('all');
            setSearch('');
            setNotice('');
            setSettingsFailure('');
            clearError();
            await reload();
          }}>
            <div className="library-row"><span>导出资料库备份<small>含纸笺、分类、模板与设置{snapshot ? `（外部文件引用 ${[...snapshot.data.items, ...Object.values(snapshot.data.drafts ?? {})].reduce((count, entry) => count + (entry.references?.filter(reference => reference.kind === 'file').length ?? 0), 0)} 条）` : ''}</small></span>
              <button type="button" className="primary-button" aria-label="导出资料库备份" disabled={busy || !snapshot} onClick={() => { void backup(); }}><Icon name="archive" size={15} />导出备份</button>
            </div>
            <div className="library-row"><span>从备份恢复<small>预览备份后恢复到当前库</small></span>
              <button type="button" className="plain-button" aria-label="恢复备份" disabled={busy} onClick={() => { void importPreview(); }}><Icon name="folderOpen" size={15} />选择备份文件…</button>
            </div>
            <div className="library-row"><span>救出当前内容<small>保存异常时导出当前数据</small></span>
              <button type="button" className="plain-button" aria-label="救出当前内容" disabled={busy || !snapshot} onClick={() => { void backup(true); }}><OutlineIcon name="rescue" size={15} />导出救援文件</button>
            </div>
            {snapshot && <FileReferenceRecovery key={snapshot.generation} snapshot={snapshot} onApply={dispatch} />}
          </LibrarySettings>
          {snapshot && <Suspense fallback={null}><LazySalesContentPack key={snapshot.generation} snapshot={snapshot}
            onApply={async operation => {
              const next = await dispatch(operation, snapshot.generation);
              if (next.saveError) throw new Error(next.saveError);
              return next;
            }} /></Suspense>}
        </div>}
        </div>
        </div>
      </div></section> : !reviewOpen && snapshot && <section className="workbench-main" aria-label={selectedTitle}>
        {(reviewReturn || originalList) && <div className="workbench-review-return">
          <button type="button" className="text-button" onClick={reviewReturn ? returnToWeeklyReview : returnToOriginalList}>
            <Icon name="back" size={16} />{reviewReturn ? '返回周回顾' : '返回原列表'}
          </button>
        </div>}
        <div className="workbench-list-header">
        <div className="workbench-heading">
          <div className="workbench-heading-title"><h1 title={selectedTitle}>{selectedTitle}</h1>
            {statusScope && <span className="workbench-scope-label">{statusScope}</span>}
            <small>共 {visible.length} 项{filter === 'all' && completedRows.length > 0 && ` · ${visible.length - completedRows.length} 项未完成`}{!criteria && !isToday && !statusScope && overdueCount > 0 && <button type="button" className="workbench-overdue-count" aria-label="筛选逾期待办" onClick={() => { setFilter('overdue'); navigatePage('list'); }}> · {overdueCount} 项逾期</button>}</small>
          </div>
          {isToday ? <div className="workbench-view-tools workbench-today-sort">
            <Icon name="clock" size={15} />
            <PaperSelect aria-label="排序" value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
              <option value="date">按时间排序</option><option value="new">按更新</option><option value="title">按标题</option>
            </PaperSelect>
            <SavedViewFilterButton active={false} onClick={openViewFilters} />
            <button type="button" ref={reviewTrigger} className="plain-button weekly-review-entry"
              onClick={openWeeklyReview}>
              <Icon name="calendar" size={15} />周回顾
            </button>
          </div> : <div className="workbench-view-tools">
            {filter === 'all' && !criteria && <div className="workbench-view-switch" role="group" aria-label="显示方式">
              <button className="plain-button" aria-pressed={view === 'list'} onClick={() => { if (view !== 'list') navigatePage('list'); }}><Icon name="list" size={15} />列表</button>
              <button className="plain-button" aria-pressed={view === 'canvas'} onClick={() => { if (view !== 'canvas') navigatePage('canvas'); }}><Icon name="board" size={15} />画布</button>
            </div>}
            {view === 'list' && filter === 'trash' && trashCount > 0 && <button type="button" className="plain-button"
              onClick={async () => {
                if (!await confirm({
                  title: `清空废纸篓（共 ${trashCount} 项）？`,
                  message: '清空后这些纸笺及其修改历史将被永久删除，无法撤销。',
                  action: '彻底清空',
                })) return;
                const ok = await mutate({ type: 'emptyTrash' }, snapshot.generation);
                if (ok) showToast({ message: `已彻底清空废纸篓（${trashCount} 项）`, tone: 'info' });
              }}><Icon name="trash" size={15} />清空废纸篓</button>}
            {view === 'list' && <PaperSelect aria-label="排序" value={criteria?.sortMode ?? sort}
              onChange={event => changeSort(event.target.value as SavedViewSort)}><option value="date">截止时间</option><option value="new">按更新</option><option value="title">按标题</option></PaperSelect>}
            {view === 'list' && filter !== 'trash' && filter !== 'archive' && filter !== 'agenda' &&
              <SavedViewFilterButton active={Boolean(criteria) || filter === 'done' || filter === 'overdue'} onClick={openViewFilters} />}
          </div>}
        </div>
        {criteria && <SavedViewConditions filters={criteria.filters} sortMode={criteria.sortMode} categories={categories}
          dirty={Boolean(activeView && currentScope?.edits)} onEdit={openViewFilters} onClear={() => {
            openListScope('all'); if (view === 'canvas') setView('canvas');
          }} />}
        </div>
        {view === 'canvas' ? <Suspense fallback={null}><LazyCanvas generation={snapshot.generation} items={items} visible={visible.map(record => record.item)} workspace={snapshot.workspace}
          categories={categories} completedIds={visible.filter(record => record.occurrence?.done ?? record.item.done).map(record => record.item.id)}
          toolbarActions={<>
            <SavedViewFilterButton active={Boolean(criteria) || filter === 'done' || filter === 'overdue'} onClick={openViewFilters} />
            <button type="button" className="plain-button" onClick={() => navigatePage('list')}><Icon name="list" size={15} />列表</button>
          </>}
          emptyState={emptyState}
          snapGrid={settings?.snapGrid ?? true} onSnapGrid={snapGrid => updateSettings({ snapGrid })}
          checklistLocked={checklistLocked}
          onChecklist={(item, checklist) => { void mutate({ type: 'setChecklist', id: item.id, checklist, expectedRevision: item.revision ?? 0 }, snapshot.generation); }}
          editingId={draft?.editingId} onEdit={item => openEditor(item)}
          onOpenDesktop={openBodyEditor}
          onNodes={async nodes => {
            const result = await dispatch({ type: 'setNodes', nodes }, snapshot.generation);
            if (result.saveError) throw new Error(result.saveError);
          }}
          onSaveLink={async (link, expectedLink) => {
            const result = await dispatch({ type: 'saveCanvasLink', link, expectedLink }, snapshot.generation);
            if (result.saveError) throw new Error(result.saveError);
          }}
          onDeleteLink={async link => {
            const result = await dispatch({ type: 'deleteCanvasLink', link }, snapshot.generation);
            if (result.saveError) throw new Error(result.saveError);
          }}
          onGroups={(groups, nodes) => { void mutate({ type: 'setGroups', groups, nodes }, snapshot.generation); }}
          onViewport={viewport => { void dispatch({ type: 'setViewport', viewport }, snapshot.generation).catch(() => null); }} /></Suspense> :
          <section ref={entryList} tabIndex={-1} className="entry-list" aria-label="纸笺列表" data-empty={!visible.length || undefined}>
            {emptyState}
            {pagedList.map(record => {
              const { item, occurrence, upcoming } = record;
              const featured = record === urgent;
              const done = occurrence?.done ?? item.done;
              const priority = entryPriority(item);
              const due = occurrence && !occurrence.done ? occurrence : upcoming;
              const overdue = !done && isOverdueTask(due, today, localTime);
              const firstBreak = item.text.indexOf('\n');
              const title = firstBreak < 0 ? item.text : item.text.slice(0, firstBreak);
              const match = hasSearch ? paperMatchExcerpt(item, title, displayQuery) : undefined;
              const summary = firstBreak < 0 ? '' : item.text.slice(firstBreak + 1).trim();
              const summaryStart = summary ? item.text.indexOf(summary, firstBreak + 1) : 0;
              const isMarkdown = item.bodyFormat === 'markdown';
              const summaryLine = isMarkdown ? markdownToPlainSummary(summary) : summary;
              const cardImages = isMarkdown ? extractMarkdownImages(summary, 3) : [];
              const cardImageCount = isMarkdown ? countMarkdownImages(summary) : 0;
              const wordCount = countPaperWords(item.text, item.bodyFormat);
              const countLabel = wordCount > 0
                ? (cardImageCount > 0 ? `${wordCount} 字 · ${cardImageCount} 图` : `${wordCount} 字`)
                : (cardImageCount > 0 ? `${cardImageCount} 张图片` : '0 字');
              const category = item.archived ? '归档' : item.categoryId && (categoryNames.get(item.categoryId) ?? '未分类');
              const modified = new Date(item.updatedAt);
              const canOperate = !item.archived && !item.trashed;
              const canComplete = canOperate && (!item.schedule || item.schedule.repeat === 'none' || Boolean(occurrence));
              const setCompletion = () => { void mutate({ type: 'setDone', id: item.id, date: occurrence?.originalDate, done: !done }, snapshot.generation); };
              const deadline = done ? occurrence : due;
              const nextOccurrence = canOperate ? nextOccurrenceAfterCompletion(occurrence, today) : null;
              const beingEdited = draft?.editingId === item.id &&
                (draft.occurrenceDate ?? null) === (occurrence?.originalDate ?? null);
              const quickLocated = located?.id === item.id && located.generation === snapshot.generation;
              const metadata = <div className="entry-metadata">
                {beingEdited && <span className="entry-editing-mark" id="workbench-entry-editing"><Icon name="edit" size={12} />编辑中</span>}
                {entryEditOwners[item.id] === 'note' && <span className="entry-editing-mark"><Icon name="edit" size={12} />正文编辑中</span>}
                {overdue && due && <span className={featured ? 'entry-overdue-tag' : 'entry-overdue-text'}>逾期 {overdueAge(due.date, due.time, clock)}</span>}
                {done && deadline && <time className="entry-due" title="原截止时间" dateTime={`${deadline.date}${deadline.time ? `T${deadline.time}` : ''}`}>
                  原截止 {deadline.date}{deadline.time ? ` ${deadline.time}` : ''}
                </time>}
                {nextOccurrence && <time className="entry-next-occurrence" dateTime={`${nextOccurrence.date}${nextOccurrence.time ? `T${nextOccurrence.time}` : ''}`}>
                  下次 {nextOccurrence.date}{nextOccurrence.time ? ` ${nextOccurrence.time}` : ' 全天'}
                </time>}
                {category && <span className="entry-category" title={category}>{category}</span>}
                {item.tags?.map(tag => <button className="entry-tag" key={tag} onClick={() => changeSearch('#' + tag)}>#{tag}</button>)}
                {priority !== 'normal' && <span className="entry-priority" data-priority={priority}>{priorityLabels[priority]}</span>}
                {filter === 'today' && occurrence && occurrence.originalDate !== occurrence.date && <small className="entry-kind">原 {occurrence.originalDate}</small>}
              </div>;
              return <Fragment key={JSON.stringify([item.id, occurrence?.originalDate])}>
                {record === firstCompletedOnPage && <div className="entry-completed-divider">已完成（{completedRows.length}）</div>}
                <article className={`workbench-entry ${done ? 'done' : ''} ${featured ? 'entry-overdue' : ''}`}
                data-entry-id={item.id} data-occurrence={occurrence?.originalDate} data-editing={beingEdited || undefined}
                data-quick-located={quickLocated || undefined}
                tabIndex={canOperate ? 0 : quickLocated ? -1 : undefined} onKeyDown={event => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
                  if ((event.target as Element).closest('input, textarea, select, [contenteditable=true]')) return;
                  if (event.key === 'F4' && canOperate) {
                    event.preventDefault(); if (!event.repeat) void openBodyEditor(item);
                    return;
                  }
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' && !item.trashed) {
                    event.preventDefault();
                    if (!event.repeat) void openEditor(item, { occurrenceDate: occurrence?.originalDate });
                    return;
                  }
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    const cards = [...(entryList.current?.querySelectorAll<HTMLElement>('.workbench-entry[tabindex="0"]') ?? [])];
                    const index = cards.indexOf(event.currentTarget);
                    const nextCard = cards[index + (event.key === 'ArrowDown' ? 1 : -1)];
                    if (nextCard) {
                      event.preventDefault();
                      nextCard.focus();
                    }
                  }
                }}>
                <div className="entry-topline">
                  {canOperate && <button type="button" className="entry-check" role="checkbox" aria-checked={done}
                    disabled={!canComplete} aria-label={`${done ? '撤销完成' : '完成本次'}：${title}`}
                    title={done ? '点击可撤销完成' : '标记完成此项'} onClick={setCompletion}>
                    {done && <Icon name="check" size={12} />}
                  </button>}
                  <div className="entry-topline-content">
                    <button className="entry-open" disabled={item.trashed} title={title} aria-current={beingEdited || undefined}
                      aria-describedby={beingEdited ? 'workbench-entry-editing' : undefined} onClick={() => openEditor(item, { occurrenceDate: occurrence?.originalDate })}>
                      <strong><StyledText text={item.text} textStyles={item.textStyles} end={title.length} /></strong></button>
                    {featured && metadata}
                  </div>
                  <div className="entry-tools">
                    {done ? <>
                      <span className="entry-completed-status">已完成</span>
                      {canComplete && <button type="button" className="entry-undo" aria-label={`撤销此项完成：${title}`} onClick={setCompletion}>撤销</button>}
                    </> : deadline ? (() => {
                      const reminded = Boolean(deadline.time && (occurrence ? scheduledReminderEnabled(item, occurrence) : item.schedule?.remind));
                      const tip = !deadline.time ? (item.kind === 'task' ? '截止日期（全天）' : '日期')
                        : reminded ? '已开启到点弹窗提醒' : '仅设截止时间，未开启弹窗提醒';
                      return <time className="entry-due entry-deadline" data-today={deadline.date === today || undefined}
                        data-remind={deadline.time ? (reminded ? 'on' : 'off') : undefined}
                        title={tip} dateTime={`${deadline.date}${deadline.time ? `T${deadline.time}` : ''}`}>
                          {deadline.time && <OutlineIcon name={reminded ? 'bell' : 'bellOff'} size={12} />}
                          {deadline.date === today ? '今日' : deadline.date}{deadline.time ? ` ${deadline.time}` : ''}
                      </time>;
                    })() : <span className="entry-no-deadline">无截止期</span>}
                    {item.pinned && !item.archived && !item.trashed && <span className="entry-pin-mark" aria-label="已置顶" title="已置顶"><Icon name="pin" size={15} /></span>}
                    {!item.trashed && <button type="button" className="entry-reader-trigger" aria-haspopup="dialog"
                      aria-label={`查看正文：${title}`} title="查看正文" onClick={event => setReaderTarget({
                        id: item.id, originalDate: occurrence?.originalDate, generation: snapshot.generation, trigger: event.currentTarget,
                      })}><OutlineIcon name="book" size={15} /><span>查看正文</span></button>}
                    {item.trashed ? <>
                      <button type="button" className="plain-button entry-restore" aria-label={`还原：${title}`}
                        onClick={() => { void mutate({ type: 'setTrashed', id: item.id, trashed: false }, snapshot.generation); }}>
                        <OutlineIcon name="restore" size={16} />还原
                      </button>
                      <button type="button" className="plain-button" aria-label={`彻底删除：${title}`}
                        onClick={async () => {
                          if (!await confirm({
                            title: `彻底删除「${title}」？`,
                            message: '删除后该纸笺及其修改历史将无法恢复。',
                            action: '彻底删除',
                          })) return;
                          await mutate({ type: 'deleteEntry', id: item.id }, snapshot.generation);
                        }}>
                        <Icon name="trash" size={15} />彻底删除
                      </button>
                    </> :
                      <EntryMore title={title}>
                          {canAdjustOccurrence(item, occurrence?.originalDate ?? null) && <button type="button"
                            onClick={() => openEditor(item, { occurrenceDate: occurrence?.originalDate, adjustOccurrence: true })}>调整本次排期</button>}
                          {api.isDesktop && <button type="button" onClick={() => setHistory({ entry: item, generation: snapshot.generation })}>修改历史</button>}
                          <button type="button" onClick={async () => {
                            let next: TemplateEditorDraft;
                            try { next = newTemplateEdit(item); }
                            catch (reason) { setNotice(reason instanceof Error ? reason.message : String(reason)); return; }
                            if (hasTemplateChanges() && !await confirm({ title: '替换尚未保存的模板草稿？',
                              message: '继续后，这条纸笺会填入新的模板草稿。', action: '替换草稿' })) return;
                            setTemplateEdit(next);
                            setNotice('');
                            setIslandSettingsSection('templates');
                            navigatePage('settings');
                          }}>另存为模板</button>
                          {!item.archived && <><button type="button" aria-label={`${item.pinned ? '取消列表置顶' : '列表置顶'}：${title}`} onClick={() => { void mutate({ type: 'setPinned', id: item.id, pinned: !item.pinned }, snapshot.generation); }}>{item.pinned ? '取消列表置顶' : '列表置顶'}</button>
                            <button type="button" onClick={() => { void mutate({ type: 'setCurrent', id: snapshot.workspace.currentEntryId === item.id ? null : item.id }, snapshot.generation); }}>{snapshot.workspace.currentEntryId === item.id ? '取消面板当前纸笺' : '设为面板当前纸笺'}</button></>}
                          <button type="button" aria-label={`${item.archived ? '恢复' : '归档'}：${title}`} onClick={() => {
                            const nextArchived = !item.archived;
                            const gen = snapshot.generation;
                            void mutate({ type: 'setArchived', id: item.id, archived: nextArchived }, gen).then(ok => {
                              if (ok) showToast({
                                message: nextArchived ? '已归档此纸笺' : '已从归档恢复',
                                tone: 'info',
                                actionLabel: '撤销',
                                onAction: () => { void mutate({ type: 'setArchived', id: item.id, archived: !nextArchived }, snapshotRef.current?.generation ?? gen); },
                              });
                            });
                          }}>{item.archived ? '移出归档' : '归档'}</button>
                          <button type="button" aria-label={`移入废纸篓：${title}`} onClick={() => {
                            const gen = snapshot.generation;
                            void mutate({ type: 'setTrashed', id: item.id, trashed: true }, gen).then(ok => {
                              if (ok) showToast({
                                message: '已移入废纸篓',
                                tone: 'info',
                                actionLabel: '撤销',
                                onAction: () => { void mutate({ type: 'setTrashed', id: item.id, trashed: false }, snapshotRef.current?.generation ?? gen); },
                              });
                            });
                          }}>移入废纸篓</button>
                      </EntryMore>}
                  </div>
                </div>
                <div className="entry-card-content" data-indented={canOperate || undefined}>
                {match ? <p className="entry-summary">{match.before}<mark>{match.hit}</mark>{match.after}</p>
                  : summaryLine && <p className="entry-summary">{isMarkdown ? summaryLine : <StyledText text={item.text} textStyles={item.textStyles}
                    start={summaryStart} end={summaryStart + summaryLine.length} />}</p>}
                {cardImages.length > 0 && <EntryImageStrip images={cardImages} totalCount={cardImageCount} />}
                <EntryReferences references={item.references ?? []}
                  entryId={item.trashed ? undefined : item.id} dragging={draggingReferenceEntry === item.id}
                  onOpen={item.trashed ? undefined : (reference, index) => { void api.openEntryReference(item.id, index, reference.target, snapshot.generation).catch(announce); }}
                  onRemove={item.trashed || draft?.editingId === item.id ? undefined : index =>
                    editEntryReferences(item, (item.references ?? []).filter((_reference, at) => at !== index), snapshot.generation)} />
                <PaperChecklist rows={item.checklist ?? []} disabled={!canOperate || checklistLocked(item.id)}
                  onChange={checklist => { void mutate({ type: 'setChecklist', id: item.id, expectedRevision: item.revision ?? 0, checklist }, snapshot.generation); }} />
                {!featured && <footer className="entry-footer">
                  {metadata}
                  <span className="entry-updated"><Icon name="clock" size={15} />更新 <time dateTime={item.updatedAt}>{Number.isNaN(modified.getTime()) ? item.updatedAt : updatedDate.format(modified)}</time><span className="entry-word-count">{countLabel}</span></span>
                  {canOperate && <button className="plain-button entry-desktop" aria-keyshortcuts="F4" aria-label={`编辑正文：${title}`} title="编辑正文（F4）" onClick={() => void openBodyEditor(item)}>
                    <OutlineIcon name="pencil" size={14} />编辑正文
                  </button>}
                </footer>}
                </div>
              </article></Fragment>;
            })}
            <Pagination
              className="entry-list-pagination"
              page={safeListPage}
              pageSize={ENTRY_LIST_PAGE_SIZE}
              totalItems={list.length}
              itemLabel="条纸笺"
              ariaLabel="纸笺列表分页"
              onPageChange={next => {
                setListPage(next);
                entryList.current?.scrollTo({ top: 0 });
              }}
            />
          </section>}
      </section>)}

      {draft && snapshot && editorModal && <EditorSurface modal={editorModal}
        initialFocus={editorModal === 'create' ? titleInput : textarea} onClose={discardDraft}>
      {editorSavePending ? <section className="workbench-editor" aria-labelledby="workbench-editor-title">
        <header><h2 id="workbench-editor-title">{pendingOccurrenceFinish.current ? '排期待保存' : '纸笺待保存'}</h2></header>
        <div className="editor-scroll">
          <p role="status">{snapshot.saveError || '纸笺正在等待确认保存。'}</p>
        </div>
        <div className="editor-buttons entry-editor-actions">
          <button type="button" className="primary-button" disabled={busy} onClick={() => { void retryEditorSave(); }}>重试保存</button>
        </div>
      </section> : ownsDraft ? (
      <form ref={editorForm} className="workbench-editor" data-entry-editor={editorModal} aria-labelledby="workbench-editor-title"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || busy || conflict) return;
          if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 's' || event.key === 'Enter')) {
            if (!showOccurrenceEditor && !draftTextReady) return;
            event.preventDefault();
            editorForm.current?.requestSubmit();
          }
        }}
        onInvalidCapture={event => {
          event.preventDefault();
          const field = event.target;
          if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) ||
            field !== event.currentTarget.querySelector('input:invalid, select:invalid, textarea:invalid')) return;
          for (let group = field.closest('details:not([open])'); group instanceof HTMLDetailsElement;
            group = field.closest('details:not([open])')) group.open = true;
          const label = field.getAttribute('aria-label') || field.labels?.[0]?.querySelector('span')?.textContent;
          showAlert({ title: label ? `请检查${label}` : '请检查输入', message: field.validationMessage,
            tone: 'warning', onDismiss: () => { if (field.isConnected) field.focus(); } });
        }}
        onSubmit={event => {
        if (showOccurrenceEditor && scope === 'occurrence') {
          event.preventDefault();
          if (exceptionDate) void saveOccurrence('update');
        } else void saveEditor(event);
      }}>
        <header><h2 id="workbench-editor-title"><i className="schedule-bookmark" aria-hidden="true" />
          {showOccurrenceEditor ? <>设置提醒与周期规则 <small className="editor-stamp">周期纸笺</small></> : draft.editingId ? '编辑纸笺' : '新建纸笺'}</h2>
          <button className="icon-button" type="button" aria-label="关闭编辑" title="关闭编辑" onClick={() => { void discardDraft(); }}><Icon name="close" size={16} /></button></header>
        {pendingLocation?.generation === snapshot.generation && <p className="workbench-editor-location" role="status">
          {pendingLocation.request.entryHandoff ? '打开纸笺的请求已保留。处理完当前编辑后可以继续。' : '定位请求已保留。处理完当前编辑后可以继续。'}
        </p>}
        {showOccurrenceEditor ? <>
          <div className="editor-scroll rule-dialog-content">
            <div className="editor-repeat-context">
              <section><small><Icon name="note" size={14} />关联纸笺条目</small><strong className="editor-subject">{editing?.text.split('\n')[0]}</strong>
                <small className="context-date"><Icon name="calendar" size={13} />原定 {draft.occurrenceDate} {originalSchedule?.time || ''}</small></section>
              <span className="editor-scope-label">修改应用范围</span>
              <div className="editor-scope" role="group" aria-label="编辑范围">
                <button type="button" className="plain-button" aria-pressed={scope === 'occurrence'} onClick={() => adjustOccurrence({ scope: 'occurrence' })}>
                  <strong><i />仅修改本次排期<Icon name="calendar" size={14} /></strong><small>其余期次沿用原排期。</small><em>本次调整</em></button>
                <button type="button" className="plain-button" aria-pressed={scope === 'series'} onClick={() => adjustOccurrence({ scope: 'series' })}>
                  <strong><i />修改整个重复系列<Icon name="clock" size={14} /></strong><small>从指定日期起，按新规则安排。</small><em>系列规则</em></button>
              </div>
            </div>
            {scope === 'occurrence' && occurrenceConflict && <div role="alert" className="editor-conflict">本次排期已在另一窗口更改。
              <button type="button" className="text-button" onClick={() => adjustOccurrence(initialOccurrence(editing, draft.occurrenceDate ?? null))}>载入最新排期</button>
              <button type="button" className="text-button" onClick={() => adjustOccurrence({ baseRevision: editing?.occurrenceRevisions?.[draft.occurrenceDate!] ?? 0 })}>保留我的调整</button></div>}
            <div className="rule-presets-panel">
              <span className="editor-scope-label"><Icon name="clock" size={14} />延期快捷预设</span>
              <div className="editor-presets">{exceptionPresets.map(([label, date]) => {
                const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
                const value = dateKey(date);
                return <button className="plain-button" type="button" key={label} aria-pressed={scope === 'occurrence' && value === exceptionDate && time === exceptionTime}
                  disabled={date <= now} onClick={() => adjustOccurrence({ scope: 'occurrence', date: value, time })}><span>{label}</span><time>{time}</time></button>;
              })}</div>
            </div>
            {scope === 'occurrence' && <>
              <div className="rule-date-pair">
                <div className="schedule-editor-field"><span>本次截止日期</span><DateField label="日期" value={exceptionDate} allowClear={false} onChange={date => adjustOccurrence({ date })} /></div>
                <div className="schedule-editor-field"><span>本次截止时间</span><TimeField label="时间" value={exceptionTime} onChange={time => adjustOccurrence({ time })} /></div>
              </div>
              <div className="schedule-editor-series-alert">
                <ScheduleSwitch label="本次截止时提醒" checked={Boolean(exceptionTime && exceptionRemind)}
                  disabled={busy || !exceptionTime} onChange={remind => adjustOccurrence({ remind })}
                  description={exceptionTime
                    ? (originalSchedule?.remind
                      ? '仅对本次生效，关闭后本次不弹窗；其余期次沿用系列设置。'
                      : '仅对本次生效（当前重复系列未开提醒；若需每次都弹，请切换到「修改整个重复系列」）。')
                    : '全天纸笺。设置具体时间后可为本次开启弹窗提醒。'} />
              </div>
            </>}
            {scope === 'occurrence' && modalRule && <AdvancedSchedule schedule={modalRule} onChange={updateSchedule} readOnly />}
            {scope === 'series' && <>
              <div className="rule-date-pair">
                <div className="schedule-editor-field"><span>起始日期</span><DateField label="起始日期" value={draft.schedule?.date ?? ''} allowClear={false} onChange={date => updateSchedule({ date })} /></div>
                <div className="schedule-editor-field"><span>变更生效日期</span><DateField label="生效日期" min={today} value={effectiveFrom} allowClear={false} onChange={date => adjustOccurrence({ effectiveFrom: date })} /></div>
                <div className="schedule-editor-field"><span>每次截止时间</span><TimeField label="每次截止时间" disabled={!draft.schedule} value={draft.schedule?.time ?? ''} onChange={time => updateSchedule({ time: time || null })} /></div>
                <div className="schedule-editor-series-alert">{deadlineReminder}</div>
              </div>
              <AdvancedSchedule schedule={draft.schedule ?? emptySchedule} onChange={updateSchedule} readOnly={busy} />
              <details className="rule-entry-fields"><summary className="paper-disclosure">编辑关联纸笺</summary>
                <div className="entry-rule-fields">{entryFields}{entryExtras}{focusTools}</div>
              </details>
              {conflict && editing && <DraftConflict saved={editing} disabled={busy} onKeep={() => { void useLatestRevision(); }} />}
            </>}
          </div>
          {editorStorageFeedback}
          <div className="editor-buttons rule-dialog-actions">
            {scope === 'occurrence' && <details className="rule-more-actions"><summary className="paper-disclosure">更多</summary><div>
              <button type="button" disabled={busy || occurrenceConflict} onClick={() => void saveOccurrence('skip')}>跳过本次</button>
              <button type="button" disabled={busy || occurrenceConflict || !editing?.overrides?.[draft.occurrenceDate ?? '']} onClick={() => void saveOccurrence('reset')}>还原本次</button></div></details>}
            <span className="rule-actions-spacer" />
            <button type="button" className="plain-button" onClick={() => { void discardDraft(); }}>取消</button>
            <button type="submit" className="primary-button" aria-label={scope === 'series' ? '保存' : '确认应用'}
              disabled={busy || (scope === 'occurrence' ? occurrenceConflict || !exceptionDate : Boolean(conflict) || !draftTextReady)}><Icon name="check" size={14} />
              {scope === 'series' ? '保存规则' : '确认应用'}</button>
          </div>
        </> : <>
          <div className="editor-scroll" key={editorKey}>
            {entryFields}
            {conflict && editing && <DraftConflict saved={editing} disabled={busy} onKeep={() => { void useLatestRevision(); }} />}
            <div className="entry-editor-sections">
              <EditorDisclosure key={'schedule-' + editorKey} icon="clock" title="截止与提醒" status={editorScheduleStatus} initiallyOpen={Boolean(editing?.schedule)}>
                {canEditOccurrence ? <div className="workbench-entry-schedule entry-occurrence-link" aria-label="截止与提醒">
                  <small className="editor-field-hint">调整日期或提醒时，可以选择只改本次或修改重复系列。</small>
                  <button type="button" className="plain-button" disabled={busy}
                    onClick={() => openEditor(editing, { occurrenceDate: draft.occurrenceDate, adjustOccurrence: true })}>
                    <Icon name="calendar" size={15} />调整本次排期
                  </button>
                </div> : <div className="workbench-entry-schedule" aria-label="截止与提醒">
                  <div className="entry-schedule-fields">
                    <div className="schedule-editor-field"><span>{scheduleDateLabel}</span>
                      <DateField label={scheduleDateLabel} value={draft.schedule?.date ?? ''} allowClear={!draftRepeats} onChange={date => updateSchedule({ date })} disabled={busy} /></div>
                    <div className="schedule-editor-field"><span>截止时间</span><TimeField label="截止时间" value={draft.schedule?.time ?? ''}
                      disabled={busy || !draft.schedule?.date} onChange={time => updateSchedule({ time: time || null })} /></div>
                  </div>
                  {deadlineReminder}
                  <AdvancedSchedule schedule={draft.schedule ?? emptySchedule} onChange={updateSchedule} readOnly={busy} />
                </div>}
              </EditorDisclosure>
              {entryExtras}
              {focusTools}
            </div>
          </div>
          {editorStorageFeedback}
          <div className="editor-buttons entry-editor-actions">
            <small className="editor-key-hint"><kbd>Ctrl+S</kbd> 保存 · <kbd>Esc</kbd> 取消</small>
            <button type="button" className="plain-button" onClick={() => { void discardDraft(); }}>取消</button>
            <button type="submit" className="primary-button" title="保存（Ctrl+S 或 Ctrl+Enter）" disabled={busy || !draftTextReady || Boolean(conflict)}>{editorModal === 'create' ? '创建纸笺' : '保存'}</button></div>
        </>}
      </form>) : <section className="workbench-editor" aria-labelledby="workbench-editor-title">
        <header><h2 id="workbench-editor-title">待续草稿</h2></header>
        <div className="editor-scroll">
          <p role="status">{draft.editingId && entryEditOwners[draft.editingId] === 'note'
            ? '此纸笺正在编辑正文。纸笺中心草稿已保留。' : '草稿已保留，可以继续编辑。'}</p>
        </div>
        <div className="editor-buttons entry-editor-actions">
          <button type="button" className="plain-button" onClick={() => { void discardDraft(); }}>取消</button>
          <button type="button" className="primary-button" onClick={() => { void resumeEditorClaim(); }}>继续草稿</button>
        </div>
      </section>}</EditorSurface>}
    </div>
    {saveFailed && !calendarOpen && (!settingsOpen || !snapshot) && <footer className="workbench-status">
      <span role="status" data-error aria-live="off" title={failure}>{failure}</span>
      {storageRecoveryActions}
    </footer>}
    {info && <Suspense fallback={null}><LazyWorkbenchInfo page={info.page} trigger={info.trigger} onClose={() => setInfo(undefined)}
      onOpenDataSettings={() => { setInfo(undefined); setIslandSettingsSection('data'); navigatePage('settings'); }} /></Suspense>}
    {categoryForm && <CategoryDialog key={categoryForm.id} category={categoryForm} categories={categories} defaults={defaultCategories}
      nameLimit={categoryNameLimit} onClose={() => setCategoryForm(null)} onSave={saveCategory} />}
    {viewManager && snapshot?.generation === viewManager.generation && <SavedViewsManager
      trigger={viewManager.trigger} views={savedViews} categories={categories} activeId={activeView?.id} busy={viewSaving}
      onOpen={id => { openSavedView(id, viewManager.generation); }}
      onRename={(saved, name) => writeView({
        type: 'saveView', view: { id: saved.id, name, filters: saved.filters, sortMode: saved.sortMode }, expectedRevision: saved.revision,
      }, viewManager.generation)}
      onMove={moveView}
      onDelete={async saved => {
        const deleted = await writeView({ type: 'deleteView', id: saved.id, expectedRevision: saved.revision }, viewManager.generation);
        if (deleted && activeView?.id === saved.id) openListScope('all');
        return deleted;
      }}
      onCreate={trigger => openViewFilters(trigger, undefined, true)}
      onEdit={(saved, trigger) => openViewFilters(trigger, saved, true)} onClose={() => setViewManager(undefined)} />}
    {viewFilters && snapshot?.generation === viewFilters.generation && <SavedViewFilterDialog
      trigger={viewFilters.trigger} categories={categories} tags={availableViewTags} views={savedViews} busy={viewSaving}
      filters={(viewFilters.fromManager ? viewFilters.view : criteria ?? listCriteria)?.filters ?? defaultSavedViewFilters}
      sortMode={(viewFilters.fromManager ? viewFilters.view : criteria ?? listCriteria)?.sortMode ?? 'date'}
      activeView={viewFilters.view}
      onApply={applyViewCriteria}
      onSave={async (name, filters, sortMode, saved) => {
        const id = saved?.id ?? crypto.randomUUID();
        const written = await writeView({
          type: 'saveView', view: { id, name, filters, sortMode }, expectedRevision: saved?.revision ?? null,
        }, viewFilters.generation);
        if (!written) return false;
        if (snapshotRef.current?.generation === viewFilters.generation) {
          openListScope('all');
          if (view === 'canvas' && !viewFilters.fromManager) setView('canvas');
          setRailSection('views');
          setViewScope({ id, generation: viewFilters.generation });
          entryList.current?.scrollTo({ top: 0 });
        }
        if (viewFilters.fromManager) setViewManager(undefined);
        return true;
      }}
      onClose={() => setViewFilters(undefined)} />}
    {history && snapshot?.generation === history.generation && <EntryHistory entry={history.entry} generation={history.generation}
      onClose={() => setHistory(undefined)} onRestore={async revision => {
        const result = await dispatch({ type: 'restoreEntryHistory', id: history.entry.id, revision,
          expectedRevision: history.entry.revision ?? 0 }, history.generation);
        if (result.saveError) throw new Error(result.saveError);
        setHistory(undefined);
        setNotice('已恢复此版本。');
      }} />}
    {readerItem && readerTarget && <dialog ref={readerDialog} className="workbench-paper-reader"
      aria-labelledby="workbench-reader-title" onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); closeReader(); }}>
      <PaperReader entry={readerItem} occurrence={readerOccurrence} titleId="workbench-reader-title" closeButtonRef={readerClose}
        categoryLabel={readerItem.categoryId ? categoryNames.get(readerItem.categoryId) : undefined}
        allItems={items}
        onOpenWikiLink={targetTitle => {
          const hit = resolveWikiTarget(targetTitle, items, readerItem.id);
          if (hit && snapshot) {
            closeReader(false);
            void showRequest({ reveal: { id: hit.id, generation: snapshot.generation, includeArchived: true } });
          } else {
            closeReader(false);
            void openEditor(undefined, { initialText: `${targetTitle}\n` });
          }
        }}
        busy={readerCompletion.busy} feedback={readerCompletion.feedback} onClose={() => closeReader()}
        onToggleTask={!readerItem.archived && !readerItem.trashed ? (nextFullText, nextStyles) => {
          void mutate({
            type: 'saveEntry',
            id: readerItem.id,
            expectedRevision: readerItem.revision ?? 0,
            kind: readerItem.kind,
            text: nextFullText,
            textStyles: nextStyles,
            bodyFormat: readerItem.bodyFormat,
            categoryId: readerItem.categoryId,
            checklist: readerItem.checklist ?? [],
            schedule: readerItem.schedule ?? null,
          }, readerTarget.generation);
        } : undefined}
        onChangeChecklist={!readerItem.archived && !readerItem.trashed && !checklistLocked(readerItem.id) ? checklist => {
          void mutate({ type: 'setChecklist', id: readerItem.id, expectedRevision: readerItem.revision ?? 0, checklist }, readerTarget.generation);
        } : undefined}
         onEdit={!readerItem.archived ? () => { void openBodyEditor(readerItem, () => closeReader(false)); } : undefined}
        onAdjustSchedule={!readerItem.archived && (!readerItem.schedule || readerItem.schedule.repeat === 'none' || readerOccurrence)
          ? () => { void openEntrySchedule(readerItem, readerTarget.originalDate, () => closeReader(false)); } : undefined}
        onCompletion={!readerItem.archived && readerItem.kind === 'task' &&
          (!readerItem.schedule || readerItem.schedule.repeat === 'none' || readerOccurrence)
          ? () => { void readerCompletion.complete({ type: 'setDone', id: readerItem.id, date: readerTarget.originalDate,
            done: !(readerOccurrence?.done ?? readerItem.done) }, readerTarget.generation); } : undefined} />
    </dialog>}
    {preview && <dialog className="restore-dialog" ref={backupDialog} aria-labelledby="restore-heading" onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (!busy) setPreview(null); }}>
      <h2 id="restore-heading">恢复备份</h2>
        <p>{preview.itemCount} 条纸笺 · {preview.categoryCount} 个分类 · {preview.draftCount} 份草稿</p>
        <p>{preview.fileReferenceCount} 条外部文件引用。请单独复制原文件，恢复后可检查失效引用。模型密钥需重新配置。</p>
        <p>当前内容将先保存为恢复前备份。</p>
        <div className="editor-buttons"><button type="button" autoFocus className="plain-button" disabled={busy} onClick={() => setPreview(null)}>取消</button>
          <button type="button" className="primary-button" disabled={busy} onClick={() => { void restore(); }}>确认恢复</button></div>
    </dialog>}
  </main></SettingsDraftContext.Provider>;
}

function useRowPopover(open: boolean, setOpen: (open: boolean) => void, trigger: React.RefObject<HTMLElement>,
  popup: React.RefObject<HTMLDivElement>, scrollParent: string) {
  useLayoutEffect(() => {
    const anchor = trigger.current;
    const menu = popup.current;
    if (!open || !anchor || !menu) return;

    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const viewport = anchor.closest(scrollParent)?.getBoundingClientRect();
      if (viewport && (rect.bottom <= viewport.top || rect.top >= viewport.bottom)) {
        setOpen(false);
        return;
      }
      const gap = 6;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const above = rect.top - height - gap;
      menu.style.left = `${Math.max(gap, Math.min(rect.right - width, innerWidth - width - gap))}px`;
      menu.style.top = `${rect.bottom + gap + height <= innerHeight - gap ? rect.bottom + gap : Math.max(gap, above)}px`;
    };
    menu.setAttribute('popover', 'manual');
    menu.showPopover();
    place();
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const dismissOutside = (event: PointerEvent | FocusEvent) => {
      const target = event.target as Node;
      if (!anchor.contains(target) && !menu.contains(target)) setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [open, setOpen, trigger, popup, scrollParent]);
}

function moveRowMenuFocus(event: React.KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const actions = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const current = actions.indexOf(event.target as HTMLButtonElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1
    : (current + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length;
  actions[next]?.focus();
}

function handleRowTriggerKey(event: React.KeyboardEvent, open: boolean, popup: HTMLDivElement | null,
  setOpen: (open: boolean) => void) {
  if (event.key === 'Escape' && open) {
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (open) popup?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    else setOpen(true);
  }
}

function EntryMore({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useRowPopover(open, setOpen, trigger, popup, '.entry-list');
  const close = () => {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  return <details className="entry-more" open={open}>
    <summary ref={trigger} className="icon-button small" aria-label={`更多：${title}`} aria-expanded={open} title="更多"
      onClick={event => { event.preventDefault(); setOpen(!open); }}
      onKeyDown={event => handleRowTriggerKey(event, open, popup.current, setOpen)}>···</summary>
    {open && <div ref={popup} className="entry-menu" role="group" aria-label="纸笺操作"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        else moveRowMenuFocus(event);
      }} onClick={event => { if ((event.target as Element).closest('button')) close(); }}>{children}</div>}
  </details>;
}

function CategoryRowActions({ category, disabled, deleteReason, onRename, onDelete }: {
  category: Category;
  disabled: boolean;
  deleteReason?: string;
  onRename: (trigger: HTMLButtonElement) => void;
  onDelete: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useRowPopover(open, setOpen, trigger, popup, '.category-options');

  const selectAction = (action?: (element: HTMLButtonElement) => void) => {
    const anchor = trigger.current;
    setOpen(false);
    if (!anchor) return;
    anchor.focus({ preventScroll: true });
    action?.(anchor);
  };
  return <>
    <button ref={trigger} type="button" className="category-row-menu-trigger" aria-label={`分类操作：${category.name}`}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled}
      onClick={() => setOpen(!open)}
      onKeyDown={event => handleRowTriggerKey(event, open, popup.current, setOpen)}><Icon name="more" size={16} /></button>
    {open && <div ref={popup} id={id} className="category-row-menu" role="menu" aria-label={`${category.name}的分类操作`}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          selectAction();
        } else moveRowMenuFocus(event);
      }}>
      <button type="button" role="menuitem" tabIndex={-1} aria-haspopup="dialog" aria-disabled={disabled || undefined}
        onClick={() => { if (!disabled) selectAction(onRename); }}><OutlineIcon name="pencil" size={15} />重命名</button>
      <button type="button" role="menuitem" tabIndex={-1} className="category-delete" aria-label="删除分类"
        aria-disabled={Boolean(deleteReason) || disabled || undefined} aria-describedby={deleteReason ? `${id}-delete` : undefined}
        onClick={() => { if (!deleteReason && !disabled) selectAction(onDelete); }}>
        <OutlineIcon name="trash" size={15} />
        <span>删除分类{deleteReason && <small id={`${id}-delete`}>{deleteReason}</small>}</span>
      </button>
    </div>}
  </>;
}

function EditorDisclosure({ icon, title, status, initiallyOpen, children }: {
  icon: 'clock' | 'tag' | 'focus'; title: string; status?: string; initiallyOpen?: boolean; children: React.ReactNode;
}) {
  return <details className="entry-editor-disclosure" open={initiallyOpen || undefined}>
    <summary className="paper-disclosure">
      {icon === 'tag' ? <OutlineIcon name="tag" size={15} /> : <Icon name={icon} size={15} />}
      <span>{title}</span>{status && <small>{status}</small>}
    </summary>
    <div className="entry-editor-disclosure-body">{children}</div>
  </details>;
}

function EditorSurface({ children, modal, initialFocus, onClose }: { children: React.ReactNode; modal: 'create' | 'rule' | 'calendar-edit' | 'edit';
  initialFocus: React.RefObject<HTMLElement>; onClose: () => Promise<void> }) {
  const { raiseConfirmation } = useAppConfirmation();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (!node.open) node.showModal();
    if (modal !== 'rule') initialFocus.current?.focus({ preventScroll: true });
    raiseConfirmation();
    return () => { if (node.open) node.close(); };
  }, [modal, initialFocus, raiseConfirmation]);

  const className = modal === 'rule' ? 'schedule-editor-dialog' :
    modal === 'create' ? 'entry-editor-dialog create-entry-dialog' : 'entry-editor-dialog';
  return <dialog className={className} ref={dialog} aria-labelledby="workbench-editor-title"
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      void onClose();
    }}>{children}</dialog>;
}
