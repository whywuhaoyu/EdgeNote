import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { entryPriority, floatingIslandDisplays, floatingIslandShapes, floatingIslandSizeRange, islandPanelHeightRange, islandSideLengthRange, islandWidthRange, priorityLabels, categoryNameLengthRange, defaultPanelWidth } from './types';
import type { CaptureReference, Draft, Entry, Schedule } from './types';
import { ballDeadlineScenario, ballDueFeedbackMs, ballTimerLabel, sameBallDesign } from './ball-design';
import type { BallDesignAction } from './ball-design';
import { buildBallTipCard, resolveBallSummary } from './ball-summary';
import { resolveDesktopFeed } from './desktop-feed';
import type { DesktopFeedRow } from './desktop-feed';
import { resolveNewEntryKind } from './entry-kind';
import { calendarWorkStatus, dateKey, displayOccurrence, nextOccurrenceAfterCompletion, occurrenceFor, occurrencesOn, parseDay, upcomingOccurrence } from './calendar-utils';
import { useAppConfirmation } from './AppConfirmation';
import {
  SPIRIT_SYSTEM_IDLE_DROWSY_MS,
  SPIRIT_WAKE_COOLDOWN_MS,
  buildFocusFinishedSpeech,
  buildIdleSpiritHoverSummary,
  buildLevelUpSpeech,
  buildPetSpeech,
  buildSpiritTaskHoverSpeech,
  buildTaskCompleteSpeech,
  buildWakeSpeech,
  createSpiritMemory,
  evaluateProactiveSpiritSpeech,
  resolveSpiritLevel,
  resolveSpiritName,
  resolveSpiritProactiveConfig,
  type SpiritCompanionContext,
  type SpiritSpeech,
} from './spirit-companion';
import { cycleCompactGlance, formatCompactClock, formatCompactProgress, type CompactGlanceMode } from './island-glance';
import { buildLiquidEdgePath, liquidEdgeMetrics } from './island-liquid';
import type { Occurrence } from './calendar-utils';
import { effectiveReminderAt, nextReminderAfter, occurrenceTime, scheduledReminderEnabled } from './reminder-display';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { Icon, StitchIcon } from './icons';
import { resolveCategoryIcons } from './category-icons';
import { matchesPaperQuery, paperMatchExcerpt, parsePaperQuery } from './quick-find-search';
import { countMarkdownImages, markdownToPlainSummary } from './markdown-preview';
import CategoryDialog from './CategoryDialog';
import IslandCategoryNav, { panelCategoryShortcuts, showPanelCategoryDirectory } from './IslandCategoryNav';
import EmptyState from './EmptyState';
import TemplatePicker from './TemplatePicker';
import { applyTemplate, templateInsertsText } from './templates';
import { activeIslandPalette, getSurfaceAppearance, islandSpeedTiming, islandThemes, islandThemeStyle, islandThemeTone, playIslandMotion } from './island-appearance';
import { islandTextExcerpt, islandTextTitle } from './island-text';
import { parseQuickReminder } from './quick-reminder';
import { captureReferenceLabels } from './capture-references';
import { FormattedTextarea, StyledText } from './TextFormatting';
import { remapTextStyles } from './text-styles';
import { OrderGrip, useOrderDrag } from './OrderControls';
import { fillOrderSlots, moveInOrder } from './order-model';
import { DateField, TimeField } from './ScheduleFields';
import AdvancedSchedule from './AdvancedSchedule';
import FloatingIslandButton, { FloatingBallFace } from './FloatingIslandButton';
import { activeBallShell } from './ball-shell';
import { useFloatingEntryMotion } from './floating-entry-motion';
import { useIslandWindowDrag } from './island-window-drag';
import { PanelResizeEdges } from './PanelResizeGrip';
import type { NativeDragPointer } from './island-window-drag';
import PaperSelect from './PaperSelect';
import { usePaperReaderCompletion } from './paper-reader-state';
import { WindowBackground } from './window-background';
import { resolveWikiTarget } from './wiki-links';
import './island.css';
import './island-activity.css';

const LazyPaperReader = lazy(() => import('./PaperReader').then(m => ({ default: m.PaperReader })));

type IslandMode = 'compact' | 'peek' | 'capture' | 'floatMenu';
const deadlineLabels = { overdue: '已逾期', soon: '即将到期', today: '今日' } as const;
type DeadlineStatus = keyof typeof deadlineLabels;
type FeedRow = DesktopFeedRow;
const draftId = 'island-capture';
const emptyCaptureSchedule: Schedule = { date: '', time: null, repeat: 'none', remind: false };
const tagSeparator = /[,，、;；\s]+/u;
type DueReminder = { key: string; item: Entry; occurrence: string; occurrenceDate: string };
type ReminderReview = NonNullable<ReturnType<typeof parseQuickReminder>>;
type ReminderTime = ReminderReview['choices'][number];
type PreviewRow = {
  id: string; generation: number; originalDate?: string; top: number; maxHeight: number; above: boolean;
  trigger?: HTMLButtonElement;
};

function readerAnchorKey(id: string, originalDate?: string) { return `${id}:${originalDate ?? ''}`; }

const feedPageSize = 100;

function FeedGroup({ id, label, count, defaultOpen, query, renderRows }: {
  id: string; label: string; count: number; defaultOpen: boolean; query: string; renderRows: (visible: number) => ReactNode;
}) {
  const [userChoice, setOpen] = useState<boolean>();
  const [page, setPage] = useState({ query: '', visible: feedPageSize });
  const visible = page.query === query ? page.visible : feedPageSize;
  const filtering = Boolean(query);
  const open = filtering || (userChoice ?? defaultOpen);
  const listId = `island-feed-${id}-rows`;
  if (!count) return null;
  const heading = <><span>{label}</span><small>{count} 项</small></>;
  return <section className="island-feed-group" data-feed-group={id} aria-label={label}>
    <h2>{filtering ? <span className="island-group-results">{heading}</span> :
      <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        {heading}<Icon name="down" size={14} />
      </button>}</h2>
    <div className="island-events" id={listId} hidden={!open}>{open && renderRows(visible)}</div>
    {open && visible < count && <button type="button" className="plain-button island-feed-more" aria-controls={listId}
      onClick={event => {
        const group = event.currentTarget.closest('.island-feed-group');
        setPage({ query, visible: visible + feedPageSize });
        if (event.detail === 0) requestAnimationFrame(() =>
          group?.querySelectorAll<HTMLButtonElement>('[data-island-reader-target]')[visible]?.focus());
      }}>
      显示更多（还有 {count - visible} 项）
    </button>}
  </section>;
}

function hasCaptureContent(draft: Draft) {
  return Boolean(draft.text.trim() || draft.schedule || draft.tags?.length || draft.references?.length ||
    draft.checklist?.length || entryPriority(draft) !== 'normal');
}

function reminderTitleStyles(draft: Draft, title: string) {
  const start = draft.text.trimEnd().endsWith(title) ? draft.text.lastIndexOf(title) : draft.text.indexOf(title);
  if (start < 0) return remapTextStyles(draft.text, title, draft.textStyles);
  const suffix = draft.text.slice(start);
  const styles = remapTextStyles(draft.text, suffix, draft.textStyles, { start: 0, end: start });
  return remapTextStyles(suffix, title, styles, { start: title.length, end: suffix.length });
}

function referenceName(reference: CaptureReference) {
  if (reference.kind === 'file') return reference.target.split(/[\\/]/).filter(Boolean).at(-1) ?? reference.target;
  try { return new URL(reference.target).host; } catch { return reference.target; }
}

function pastedReference(value: string): CaptureReference | null {
  const target = value.trim();
  if (!/^https?:\/\/[^\s]+$/iu.test(target) || target.length > 8192) return null;
  try {
    const url = new URL(target);
    return url.host && !url.username && !url.password ? { kind: 'url', target } : null;
  } catch { return null; }
}

function timeCaption({ date, time }: ReminderTime) {
  const [year, month, day] = date.split('-');
  return `${Number(year) === new Date().getFullYear() ? '' : `${year}年`}${Number(month)}月${Number(day)}日${time ? ` ${time}` : ''}`;
}

export const clockLabel = ballTimerLabel;

function countdownLabel(at: Date, now: number) {
  const milliseconds = Math.max(0, at.getTime() - now);
  if (milliseconds < 3600_000) {
    const remaining = Math.ceil(milliseconds / 1000);
    const value = clockLabel(remaining);
    return { value, compactValue: value, progress: milliseconds / 3600_000, urgent: remaining <= 300 };
  }
  const hours = Math.floor(milliseconds / 3600_000);
  if (hours < 24) {
    const value = hourMinuteLabel(Math.floor(milliseconds / 60000));
    return { value, compactValue: value };
  }
  const days = Math.floor(hours / 24);
  return { value: `${days}天${hours % 24}时`, compactValue: days > 999 ? '999+天' : `${days}天` };
}

function hourMinuteLabel(minutes: number) {
  return `${Math.floor(minutes / 60)} 时 ${String(minutes % 60).padStart(2, '0')} 分`;
}

function bodyPreviewPlacement(anchor: HTMLButtonElement, explicit: boolean) {
  const { top, bottom } = anchor.getBoundingClientRect();
  const inset = 8;
  const aboveEdge = Math.min(innerHeight - inset, top - 4);
  const belowEdge = Math.max(inset, bottom + 4);
  const aboveSpace = aboveEdge - inset;
  const belowSpace = innerHeight - inset - belowEdge;
  const preferredHeight = explicit ? 360 : 250;
  const above = belowSpace < preferredHeight && aboveSpace > belowSpace;
  // 锚点两侧空间有限时，阅读层可在面板内覆盖部分列表，保留正文和操作区。
  const minimumHeight = Math.min(explicit ? 290 : 160, innerHeight - 2 * inset);
  const maxHeight = Math.min(preferredHeight, Math.max(minimumHeight, above ? aboveSpace : belowSpace));
  const edge = above ? Math.max(aboveEdge, inset + maxHeight) : Math.min(belowEdge, innerHeight - inset - maxHeight);
  return { top: edge, maxHeight, above };
}

export default function Island() {
  // 桌面主入口（悬笺球/贴边胶囊）始终常驻可见，不能因短暂遮挡而暂停接收数据更新。
  const { snapshot, error, mutate, dispatch, reload, retryLoad, retrying, clearError } = useSnapshot(true, true, false);
  const { showToast, showAlert } = useAppConfirmation();
  const [status, setStatus] = useState('');
  const [mode, setMode] = useState<IslandMode>(api.isDesktop ? 'compact' : 'peek');
  const [floatDesignPicker, setFloatDesignPicker] = useState(false);
  const [switchedFloatDesignKey, setSwitchedFloatDesignKey] = useState<string | null>(null);
  const [celebrateKey, setCelebrateKey] = useState(0);
  const [celebrateAt, setCelebrateAt] = useState(0);
  const [spiritWeather, setSpiritWeather] = useState<api.WeatherSnapshot | null>(null);
  const [systemDrowsy, setSystemDrowsy] = useState(false);
  const [activeSpiritSpeech, setActiveSpiritSpeech] = useState<SpiritSpeech | null>(null);
  const pendingSpiritSpeechRef = useRef<SpiritSpeech | null>(null);
  const spiritMemoryRef = useRef(createSpiritMemory());
  const spiritSpeechTimerRef = useRef<number>();
  const spiritPetCountRef = useRef(0);
  const spiritPetComboRef = useRef({ count: 0, lastAt: 0 });
  const pendingPetPersistRef = useRef(0);
  const activeWorkMsRef = useRef(0);
  const prevSystemDrowsyRef = useRef(false);
  const triggerSpiritPet = (queue = false) => {
    const nowMs = Date.now();
    spiritPetCountRef.current += 1;
    pendingPetPersistRef.current += 1;
    const combo = spiritPetComboRef.current;
    combo.count = nowMs - combo.lastAt <= 6_500 ? combo.count + 1 : 1;
    combo.lastAt = nowMs;
    let leveledUp = false;
    if (pendingPetPersistRef.current >= 3 || combo.count === 1) {
      const batch = pendingPetPersistRef.current;
      pendingPetPersistRef.current = 0;
      leveledUp = recordSpiritStats({ pets: batch });
    }
    if (!leveledUp && spiritContextRef.current) {
      const speech = buildPetSpeech(spiritContextRef.current, nowMs, spiritPetCountRef.current, combo.count);
      if (queue) queueOrPresentSpiritSpeech(speech);
      else presentSpiritSpeech(speech);
    }
  };
  const recordSpiritStats = (delta: { completed?: number; focusMinutes?: number; pets?: number }): boolean => {
    const snap = currentState.current;
    if (!snap || !snap.data.settings.floatingBallSpirit) return false;
    const prev = snap.data.settings.spiritStats ?? {};
    const prevLevel = resolveSpiritLevel(prev);
    const nextStats = {
      totalCompleted: Math.max(0, (prev.totalCompleted ?? 0) + (delta.completed ?? 0)),
      totalFocusMinutes: Math.max(0, (prev.totalFocusMinutes ?? 0) + (delta.focusMinutes ?? 0)),
      totalPets: Math.max(0, (prev.totalPets ?? 0) + (delta.pets ?? 0)),
      firstActiveDate: prev.firstActiveDate ?? dateKey(new Date()),
    };
    const nextLevel = resolveSpiritLevel(nextStats);
    // 通过原子操作累加摸头/专注统计，避免整份 setSettings 回写与设置页并发修改产生覆盖竞态。
    if ((delta.pets ?? 0) > 0 || (delta.focusMinutes ?? 0) > 0) {
      void dispatch({
        type: 'recordSpiritActivity',
        pets: delta.pets,
        focusMinutes: delta.focusMinutes,
      }, snap.generation).catch(() => {});
    }
    if (nextLevel.level > prevLevel.level && !snap.data.settings.spiritProactiveMuted) {
      const cfg = resolveSpiritProactiveConfig(snap.data.settings.spiritProactiveConfig);
      triggerCelebrate();
      queueOrPresentSpiritSpeech(buildLevelUpSpeech(
        nextLevel,
        Date.now(),
        snap.data.settings.spiritPersona,
        cfg.bubbleDurationSeconds,
        snap.data.settings.spiritName,
      ));
      return true;
    }
    return false;
  };
  const presentSpiritSpeech = (speech: SpiritSpeech) => {
    window.clearTimeout(spiritSpeechTimerRef.current);
    setActiveSpiritSpeech(speech);
    spiritSpeechTimerRef.current = window.setTimeout(() => {
      spiritSpeechTimerRef.current = undefined;
      setActiveSpiritSpeech(current => current?.id === speech.id ? null : current);
    }, speech.durationMs);
  };
  const queueOrPresentSpiritSpeech = (speech: SpiritSpeech) => {
    if (modeRef.current === 'compact' && currentState.current?.data.settings.dock === 'float') {
      presentSpiritSpeech(speech);
    } else {
      pendingSpiritSpeechRef.current = speech;
    }
  };
  const triggerCelebrate = () => {
    setCelebrateKey(value => value + 1);
    setCelebrateAt(Date.now());
  };
  const [applyingFloatDesign, setApplyingFloatDesign] = useState(false);
  const floatDesignPending = useRef(false);
  const [feedCategory, setFeedCategory] = useState<string | null>();
  const [feedSearch, setFeedSearch] = useState<string | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const [orderSaving, setOrderSaving] = useState(false);
  const [captureInPanel, setCaptureInPanel] = useState(false);
  const [bodyPreview, setBodyPreview] = useState<PreviewRow | null>(null);
  const [draft, setDraft] = useState<Draft>({ text: '', kind: 'note', categoryId: null });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [categoryPanel, setCategoryPanel] = useState(false);
  const [categoryDirectoryOpen, setCategoryDirectoryOpen] = useState(false);
  const [categoryForm, setCategoryForm] = useState<{ id: string; name: string; trigger: HTMLButtonElement; fromCapture: boolean } | null>(null);
  const [savingCategory, setSavingCategory] = useState(false);
  const [review, setReview] = useState<ReminderReview | null>(null);
  const [candidate, setCandidate] = useState<ReminderTime | null>(null);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [tagText, setTagText] = useState('');
  const pendingTag = useRef('');
  const tagField = useRef<HTMLInputElement>(null);
  const [pinned, setPinned] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [countdownNow, setCountdownNow] = useState(Date.now);
  const [saving, setSaving] = useState(false);
  const [captureSavePending, setCaptureSavePending] = useState(false);
  const captureLocked = saving || captureSavePending;
  const retryCaptureButton = useRef<HTMLButtonElement>(null);
  const [reminders, setReminders] = useState<DueReminder[]>([]);
  const editor = useRef<HTMLTextAreaElement>(null);
  const firstFloatAction = useRef<HTMLButtonElement>(null);
  const restoreBallFocus = useRef(false);
  const composing = useRef(false);
  const modeRef = useRef(mode);
  const requestedMode = useRef(mode);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const transition = useRef(Promise.resolve());
  const guideAttempted = useRef<number>();
  const guideCollapse = useRef(false);
  const guidePending = useRef(false);
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideCapture, setGuideCapture] = useState(false);
  const hover = useRef<ReturnType<typeof setTimeout>>();
  const leave = useRef<ReturnType<typeof setTimeout>>();
  const topEdge = useRef<{ epoch: number; waitingForMotion: boolean; pointerAck: 'idle' | 'pending' | 'ready' }>();
  const checkTopPeekPointer = useRef(false);
  const waitingForPanelPointer = useRef(false);
  const cancelLeave = () => {
    clearTimeout(leave.current);
    leave.current = undefined;
  };
  const floatingOverride = useRef(false);
  const requestedFloatingOverride = useRef(false);
  const [floatingPreview, setFloatingPreview] = useState(false);
  const [systemReducedMotion, setSystemReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>();
  const previewSurface = useRef<HTMLElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewCloseButton = useRef<HTMLButtonElement>(null);
  const openingWindow = useRef(false);
  const settings = snapshot?.data.settings;
  const dock = settings?.dock ?? 'top';
  const firstRun = snapshot?.workspace.firstRun;
  const guideGeneration = firstRun?.step === 'welcome' ? snapshot?.generation : undefined;
  const guideFocus = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (mode === 'floatMenu') firstFloatAction.current?.focus({ preventScroll: true });
  }, [mode, floatDesignPicker]);
  const islandTheme = settings?.islandTheme ?? 'warm';
  const islandPalette = activeIslandPalette(settings, islandTheme);
  const categoryPlacement = settings?.islandCategoryPlacement ?? 'left';
  const compactContent = settings?.islandCompactContent ?? 'detail';
  const content = settings?.islandContent ?? 'auto';
  const expandTrigger = dock === 'float' ? 'click' : settings?.islandExpandTrigger ?? 'hover';
  const expandSpeed = settings?.islandExpandSpeed ?? 'standard';
  const collapseSpeed = settings?.islandCollapseSpeed ?? 'standard';
  const expandDelay = islandSpeedTiming[expandSpeed].expandDelay;
  const collapseDelay = islandSpeedTiming[collapseSpeed].collapseDelay;
  const islandMotion = settings?.reducedMotion ? 'off' : settings?.islandMotion ?? 'system';
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setSystemReducedMotion(preference.matches);
    const resetComposing = () => { composing.current = false; };
    preference.addEventListener('change', changed);
    window.addEventListener('blur', resetComposing);
    return () => {
      preference.removeEventListener('change', changed);
      window.removeEventListener('blur', resetComposing);
    };
  }, []);
  const islandSurface = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (mode !== 'compact' || !restoreBallFocus.current) return;
    restoreBallFocus.current = false;
    if (dock === 'float') islandSurface.current?.querySelector<HTMLButtonElement>('.island-floating-ball')?.focus({ preventScroll: true });
  }, [mode, dock]);
  const appearance = useRef({ dock, motion: islandMotion, expandSpeed, collapseSpeed });
  appearance.current = { dock, motion: islandMotion, expandSpeed, collapseSpeed };
  const animatedMode = useRef(mode);
  const stopMotion = useRef<() => void>();
  const previousDock = useRef(dock);
  const currentState = useRef(snapshot);
  currentState.current = snapshot;
  const [hoverPaused, setHoverPaused] = useState(false);
  const hoverPausedRef = useRef(false);
  hoverPausedRef.current = hoverPaused;
  const [clickThrough, setClickThrough] = useState(false);
  const [compactGlance, setCompactGlance] = useState<CompactGlanceMode>('auto');
  const [backdropFrame, setBackdropFrame] = useState<api.BackdropFrame | null>(null);
  const liquidClipId = 'island-liquid-clip-' + useId().replace(/:/g, '');
  const edgeStrip = Boolean(dock !== 'float' && settings?.edgeStrip);
  const liquidEdge = Boolean(dock !== 'float' && settings?.islandLiquidEdge);
  const liquidGeometry = useMemo(() => {
    if (!liquidEdge || dock === 'float') return null;
    const metrics = liquidEdgeMetrics(
      dock,
      edgeStrip,
      settings?.islandWidth ?? islandWidthRange.default,
      settings?.islandSideLength ?? islandSideLengthRange.default,
    );
    return {
      ...metrics,
      clipPath: buildLiquidEdgePath(dock, metrics.width, metrics.height, metrics.fillet, metrics.radius, { normalized: true }),
      strokePath: buildLiquidEdgePath(dock, metrics.width, metrics.height, metrics.fillet, metrics.radius, { openFlushEdge: true }),
    };
  }, [liquidEdge, dock, edgeStrip, settings?.islandWidth, settings?.islandSideLength]);
  useEffect(() => {
    if (dock === 'top' && settings?.topIslandAutoHide && !settings?.edgeStrip) return;
    if (!topEdge.current) return;
    clearTimeout(hover.current);
    cancelLeave();
    topEdge.current = undefined;
  }, [dock, settings?.topIslandAutoHide, settings?.edgeStrip]);
  useEffect(() => {
    if (dock !== 'top' || edgeStrip) setCompactGlance('auto');
  }, [dock, edgeStrip]);
  const { stage, flush } = useDraftPersistence(dispatch, draftId, snapshot?.generation);
  const sidePeek = mode === 'peek' && (dock === 'left' || dock === 'right');
  const summaryCompact = compactContent === 'summary';
  const technologyStyle = islandThemes[islandTheme].solid;
  const compactSurface = dock === 'float' ? 'ball' : 'island';
  const surface = mode === 'compact' ? compactSurface : 'quickPanel';
  const { material, opacity } = getSurfaceAppearance(settings, surface);
  const paintMaterial = mode === 'floatMenu' ? 'paper' : material;
  const paintOpacity = mode === 'floatMenu' ? 100 : opacity;
  const realBackdropEnabled = Boolean(
    settings?.realBackdropBlur
    && !settings.solidIslandFallback
    && mode !== 'floatMenu'
    && (paintMaterial !== 'paper' || paintOpacity < 100),
  );
  useEffect(() => {
    if (!api.isDesktop || !realBackdropEnabled) {
      setBackdropFrame(null);
      return;
    }
    let alive = true;
    void api.getBackdropFrame().then(frame => {
      if (alive && frame) setBackdropFrame(frame);
    }).catch(() => {});
    const unlisten = api.onNative<api.BackdropFrame>('backdrop-frame', frame => {
      if (alive && frame?.dataUrl) setBackdropFrame(frame);
    });
    return () => {
      alive = false;
      void unlisten.then(stop => stop()).catch(() => {});
    };
  }, [realBackdropEnabled]);
  const realBackdropLayer = realBackdropEnabled && backdropFrame ? (
    <span className="island-real-backdrop" data-backdrop-luminance={backdropFrame.luminance} aria-hidden="true">
      <span className="island-real-backdrop-img" style={{ backgroundImage: `url(${backdropFrame.dataUrl})` }} />
      <span className="island-real-backdrop-tint" />
    </span>
  ) : undefined;
  const references = draft.references ?? [];
  const categories = snapshot?.data.categories ?? [];
  const defaults = snapshot?.data.defaultCategories;
  const categoryIcons = useMemo(() => resolveCategoryIcons(snapshot?.data.categories ?? [], defaults),
    [snapshot?.data.categories, defaults]);
  const categoryNameLimit = settings?.categoryNameLimit ?? categoryNameLengthRange.default;
  const draftCategory = categories.some(category => category.id === draft.categoryId) ? draft.categoryId : defaults?.[draft.kind] ?? null;
  const selectedCategory = categories.find(category => category.id === draftCategory);
  const selectedCategoryIcon = selectedCategory ? categoryIcons.get(selectedCategory.id) ?? 'folder' : 'folder';
  const preferredCategory = content === 'notes' ? defaults?.note : content === 'tasks' ? defaults?.task :
    content === 'category' ? settings?.islandCategoryId : null;
  // 收起态（悬浮球 / 贴边胶囊）始终以持久化配置为准，避免面板里临时点过的空分类锁死悬浮球展示。
  const requestedCategory = mode === 'compact' || feedCategory === undefined ? preferredCategory : feedCategory;
  const activeCategory = categories.find(category => category.id === requestedCategory)?.id ?? null;
  const feedTabs = [{ id: null, name: '全部' }, ...categories];
  const activeCategoryIndex = feedTabs.findIndex(tab => tab.id === activeCategory);
  useEffect(() => { setFeedSearch(null); }, [activeCategory, snapshot?.generation]);
  useLayoutEffect(() => {
    if (mode === 'peek' && captureInPanel) editor.current?.focus({ preventScroll: true });
  }, [mode, captureInPanel]);
  const referenceLabels = captureReferenceLabels(references);
  const candidateTime = candidate?.date && candidate.time ? candidate : null;
  const customTime = candidateTime && !review?.choices.some(choice => choice.date === candidateTime.date && choice.time === candidateTime.time);
  const unresolvedTime = review?.choices.length === 0 && !candidateTime;
  const today = dateKey(now);
  const scheduleSuggestion = useMemo(() => draft.schedule || draft.captureDateCleared || !draft.text
    ? null : parseQuickReminder(draft.text, now), [draft.schedule, draft.captureDateCleared, draft.text, now]);
  const detectedTime = scheduleSuggestion?.choices.length === 1 ? scheduleSuggestion.choices[0] : null;
  const captureSchedule = draft.schedule ?? (draft.captureDateCleared ? null : {
    ...emptyCaptureSchedule, date: today, ...detectedTime,
  });
  const scheduleCaption = captureSchedule && timeCaption({ date: captureSchedule.date, time: captureSchedule.time ?? '' });
  const repeats = Boolean(captureSchedule && captureSchedule.repeat !== 'none');
  const captureLayout = categoryForm || schedulePickerOpen || scheduleOpen && repeats || tagsOpen && Boolean(review || references.length)
    ? 'capturePicker' : scheduleOpen || tagsOpen || formatOpen ? 'captureDetails' : review
      ? (references.length || reviewEditing || categoryPanel ? 'captureDetails' : 'captureReview')
      : categoryPanel ? (references.length ? 'captureDetails' : 'captureSchedule') : references.length ? 'captureReferences' : 'capture';
  const captureLayoutRef = useRef<api.IslandMode>(captureLayout);
  captureLayoutRef.current = captureLayout;
  const appliedCaptureLayout = useRef<api.IslandMode>('capture');
  const floatMenuLayout: api.IslandMode = floatDesignPicker ? 'floatMenuPicker' : 'floatMenu';
  const floatMenuLayoutRef = useRef<api.IslandMode>(floatMenuLayout);
  floatMenuLayoutRef.current = floatMenuLayout;
  const appliedFloatMenuLayout = useRef<api.IslandMode>('floatMenu');

  useLayoutEffect(() => {
    if (animatedMode.current === mode || !islandSurface.current) return;
    const fromMenu = animatedMode.current === 'floatMenu';
    animatedMode.current = mode;
    if (mode === 'floatMenu' || (mode === 'compact' && fromMenu)) return;
    const { dock, motion, expandSpeed, collapseSpeed } = appearance.current;
    const compact = mode === 'compact';
    const cancel = playIslandMotion(islandSurface.current, motion, dock, compact ? collapseSpeed : expandSpeed, compact);
    stopMotion.current = cancel;
    return cancel;
  }, [mode]);

  useLayoutEffect(() => {
    if (islandMotion === 'off') stopMotion.current?.();
  }, [islandMotion]);

  useLayoutEffect(() => {
    if (captureSavePending && !saving) retryCaptureButton.current?.focus({ preventScroll: true });
  }, [captureSavePending, saving]);

  const report = (reason: unknown) => setStatus(String(reason));
  const pendingCaptureMessage = '快记尚未写盘，请先重试保存。';
  useNativeDraftFlush(async () => {
    if (captureSavePending) throw new Error(pendingCaptureMessage);
    if (composing.current || saving || savingCategory) throw new Error('请先结束快记输入。');
    const result = await flushCapture();
    const saveError = result ? result.saveError : currentState.current?.saveError;
    if (saveError) throw new Error(saveError);
  }, reload, report);
  const switchMode = (next: IslandMode, activate = false, pointerClick = false) => {
    if (savingCategory && next !== modeRef.current) return;
    if (captureLocked && (next === 'compact' || (captureInPanel && next === 'capture'))) {
      report(captureSavePending ? pendingCaptureMessage : '快记正在保存。');
      return;
    }
    clearTimeout(hover.current);
    cancelLeave();
    requestedMode.current = next;
    transition.current = transition.current.then(async () => {
      if (next === 'compact' && (modeRef.current === 'capture' || captureInPanel)) {
        if (saving || savingCategory || composing.current) throw new Error('请先结束快记输入。');
        const result = await flushCapture();
        const failure = result?.saveError || currentState.current?.saveError;
        if (failure) throw new Error(failure);
      }
      const nativeMode = next === 'capture' ? captureLayoutRef.current : next === 'floatMenu' ? floatMenuLayoutRef.current : next;
      const restoresPanelPosition = dock === 'float' && next === 'peek' && Boolean(currentState.current?.workspace.paperPanelPosition);
      if (next !== modeRef.current) waitingForPanelPointer.current = restoresPanelPosition;
      const enteredFromTopEdge = next === 'peek' && (!activate || (pointerClick && !restoresPanelPosition)) &&
        modeRef.current === 'compact' && Boolean(topEdge.current);
      await api.setIslandMode(nativeMode, dock, activate);
      checkTopPeekPointer.current = enteredFromTopEdge;
      floatingOverride.current = false;
      setFloatingPreview(false);
      topEdge.current = undefined;
      if (next === 'capture') {
        appliedCaptureLayout.current = nativeMode;
        if (modeRef.current !== 'capture') setStatus('');
      }
      if (next === 'floatMenu') {
        appliedFloatMenuLayout.current = nativeMode;
      }
      if (next === 'compact') {
        setPinned(false);
        setFeedCategory(undefined);
      }
      if (next !== modeRef.current) setCategoryForm(null);
      if (next !== 'peek') {
        setGuideCapture(false);
        setCaptureInPanel(false);
        setCategoryDirectoryOpen(false);
        setFeedSearch(null);
      }
      clearTimeout(previewTimer.current);
      setBodyPreview(null);
      setToolsOpen(false);
      modeRef.current = next;
      setMode(next);
      if (next === 'capture' && activate) requestAnimationFrame(() => editor.current?.focus());
    }).catch(reason => {
      if (requestedMode.current === next) requestedMode.current = modeRef.current;
      waitingForPanelPointer.current = false;
      report(reason);
    });
  };
  const switchRef = useRef(switchMode);
  switchRef.current = switchMode;
  useEffect(() => {
    if (!api.isDesktop || guideGeneration === undefined || guideAttempted.current === guideGeneration) return;
    guideAttempted.current = guideGeneration;
    if (requestedMode.current === 'compact') switchRef.current('peek', true);
  }, [guideGeneration]);
  useLayoutEffect(() => {
    if (mode === 'peek' && guideGeneration !== undefined && !captureInPanel)
      guideFocus.current?.focus({ preventScroll: true });
  }, [mode, guideGeneration, captureInPanel]);
  const captureRequestBlock = useRef<() => string>();
  captureRequestBlock.current = () => {
    if (captureSavePending) return pendingCaptureMessage;
    if (saving || savingCategory) return '正在保存，请稍候。';
    if (composing.current || categoryForm || categoryDirectoryOpen || openingWindow.current) return '请先结束当前操作，再打开快记。';
    return '';
  };
  const openRequestedCapture = useRef<() => void>();
  openRequestedCapture.current = () => {
    const blocked = captureRequestBlock.current?.();
    if (blocked) { report(blocked); return; }
    const expected = requestedMode.current;
    if (expected !== 'capture' && !(expected === 'peek' && captureInPanel)) {
      switchMode('capture', true);
      return;
    }
    clearTimeout(hover.current);
    cancelLeave();
    transition.current = transition.current.then(async () => {
      if (requestedMode.current !== expected || modeRef.current !== expected) return;
      const blocked = captureRequestBlock.current?.();
      if (blocked) { report(blocked); return; }
      await api.setIslandMode(expected === 'capture' ? appliedCaptureLayout.current : 'peek', appearance.current.dock, true);
      editor.current?.focus({ preventScroll: true });
    }).catch(report);
  };
  const captureReady = Boolean(snapshot || error);
  useEffect(() => {
    if (!api.isDesktop || !captureReady) return;
    let active = true;
    const consume = () => {
      if (!active) return;
      void api.takeCaptureRequest().then(requested => {
        if (active && requested) openRequestedCapture.current?.();
      }).catch(report);
    };
    const subscription = api.onNative('capture-requested', consume);
    void subscription.then(consume).catch(report);
    return () => { active = false; void subscription.then(stop => stop()).catch(() => undefined); };
  }, [captureReady]);
  const scheduleTopEdgeCollapse = (epoch: number) => {
    if (topEdge.current?.epoch !== epoch || requestedMode.current !== 'compact') return;
    clearTimeout(hover.current);
    cancelLeave();
    leave.current = setTimeout(() => {
      if (topEdge.current?.epoch === epoch && requestedMode.current === 'compact') switchRef.current('compact');
    }, islandSpeedTiming[appearance.current.collapseSpeed].collapseDelay);
  };
  useEffect(() => {
    if (!api.isDesktop) return;
    let alive = true;
    const syncRuntime = () => {
      void api.runtimeStatus().then(status => {
        if (!alive) return;
        hoverPausedRef.current = status.hoverPaused;
        setHoverPaused(status.hoverPaused);
        setClickThrough(status.clickThrough);
        if (status.hoverPaused) clearTimeout(hover.current);
      }).catch(() => undefined);
    };
    const runtimeSub = api.onNative('runtime-status-changed', syncRuntime);
    const toggleSub = api.onNative('toggle-island-requested', () => {
      if (!alive || openingWindow.current) return;
      if (requestedMode.current === 'compact') {
        switchRef.current('peek', true);
      } else if (!captureLocked && !composing.current) {
        switchRef.current('compact');
      }
    });
    void runtimeSub.then(syncRuntime, syncRuntime);
    return () => {
      alive = false;
      void runtimeSub.then(stop => stop()).catch(() => undefined);
      void toggleSub.then(stop => stop()).catch(() => undefined);
    };
  }, [captureLocked]);
  const topEdgeSnapshotReady = Boolean(snapshot);
  useEffect(() => {
    if (!api.isDesktop || !topEdgeSnapshotReady) return;
    let alive = true;
    const reveal = api.onNative<number>('top-island-revealed', epoch => {
      const settings = currentState.current?.data.settings;
      if (!alive || !settings?.topIslandAutoHide || settings.edgeStrip || settings.dock !== 'top' || requestedMode.current !== 'compact') return;
      clearTimeout(hover.current);
      cancelLeave();
      topEdge.current = { epoch, waitingForMotion: true, pointerAck: 'idle' };
    });
    const departure = api.onNative<number>('top-island-pointer-left', epoch => {
      if (alive) scheduleTopEdgeCollapse(epoch);
    });
    // 原生启动回执可能先于 WebView；顶边启用前先保证唤出和离开都有接收方。
    void Promise.all([reveal, departure]).then(() => {
      if (alive) return api.markTopEdgeListenerReady();
    }).catch(report);
    return () => {
      alive = false;
      void reveal.then(stop => stop()).catch(() => undefined);
      void departure.then(stop => stop()).catch(() => undefined);
    };
  }, [topEdgeSnapshotReady]);
  useEffect(() => {
    if (mode !== 'floatMenu') return;
    const dismiss = () => {
      if (requestedMode.current === 'floatMenu' && !openingWindow.current) switchRef.current('compact');
    };
    window.addEventListener('blur', dismiss);
    return () => window.removeEventListener('blur', dismiss);
  }, [mode]);

  useLayoutEffect(() => {
    if (mode === 'capture' && requestedMode.current === 'capture' && captureLayout !== appliedCaptureLayout.current) {
      switchRef.current('capture');
    }
  }, [mode, captureLayout]);
  useLayoutEffect(() => {
    if (mode === 'floatMenu' && requestedMode.current === 'floatMenu' && floatMenuLayout !== appliedFloatMenuLayout.current) {
      switchRef.current('floatMenu', true);
    }
  }, [mode, floatMenuLayout]);
  useEffect(() => { setFeedCategory(undefined); }, [content, settings?.islandCategoryId, snapshot?.generation]);
  useEffect(() => {
    if (status !== '已记下' && !status.startsWith('已暂停悬停展开') && status !== '已恢复悬停展开') return;
    const timeout = setTimeout(() => setStatus(value => (value === status ? '' : value)), status === '已记下' ? 1600 : 2200);
    return () => clearTimeout(timeout);
  }, [status]);

  useLayoutEffect(() => () => clearTimeout(hover.current), [dock, expandTrigger, expandDelay]);
  useLayoutEffect(() => cancelLeave, [dock, collapseDelay]);

  const closeBodyPreview = () => {
    clearTimeout(previewTimer.current);
    previewDialog.current?.close();
    setBodyPreview(null);
  };
  const dismissBodyPreview = () => {
    if (!bodyPreview) return;
    closeBodyPreview();
    if (!bodyPreview.trigger) return;
    const anchorKey = readerAnchorKey(bodyPreview.id, bodyPreview.originalDate);
    requestAnimationFrame(() => {
      const trigger = bodyPreview.trigger?.isConnected ? bodyPreview.trigger :
        [...(islandSurface.current?.querySelectorAll<HTMLButtonElement>('[data-island-reader-target]') ?? [])]
          .find(button => button.dataset.islandReaderTarget === anchorKey);
      (trigger ?? islandSurface.current?.querySelector<HTMLButtonElement>('.island-feed-link'))?.focus({ preventScroll: true });
    });
  };
  const previewTrigger = bodyPreview?.trigger;
  useLayoutEffect(() => {
    if (!previewTrigger) return;
    cancelLeave();
    const dialog = previewDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    previewCloseButton.current?.focus({ preventScroll: true });
  }, [previewTrigger]);
  useEffect(() => {
    let alive = true;
    const cleanups: Array<() => void> = [];
    const repositionPreview = () => {
      clearTimeout(previewTimer.current);
      setBodyPreview(value => {
        if (!value?.trigger) return null;
        if (!value.trigger.isConnected) return null;
        return { ...value, ...bodyPreviewPlacement(value.trigger, true) };
      });
    };
    window.addEventListener('resize', repositionPreview);
    cleanups.push(() => window.removeEventListener('resize', repositionPreview));
    for (const [name, action] of [
      ['request-open', () => openRequestedCapture.current?.()],
      ['request-collapse', () => switchRef.current('compact')],
    ] as const) {
      void api.onNative(name, action).then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    }
    void api.onNative<{ message: string }>('native-error', ({ message }) => { if (alive) report(message); })
      .then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    void api.onNative('focus-finished', () => {
      if (!alive) return;
      setStatus('专注时间结束');
      setCelebrateKey(value => value + 1);
      setCelebrateAt(Date.now());
      const curSettings = currentState.current?.data.settings;
      if (curSettings?.floatingBallSpirit) {
        const mins = currentState.current?.focus?.minutes ?? curSettings.focusDurationMinutes ?? 25;
        const leveledUp = recordSpiritStats({ focusMinutes: mins });
        const cfg = resolveSpiritProactiveConfig(curSettings.spiritProactiveConfig);
        if (!leveledUp && !curSettings.spiritProactiveMuted && cfg.focus) {
          queueOrPresentSpiritSpeech(buildFocusFinishedSpeech(
            mins,
            Date.now(),
            curSettings.spiritPersona,
            cfg.bubbleDurationSeconds,
            curSettings.spiritName,
          ));
        }
      }
    })
      .then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    if (api.isDesktop) {
      const loadDue = () => { void invoke<DueReminder[]>('get_due_reminders').then(next => { if (alive) setReminders(next); }).catch(report); };
      void api.onNative('reminders-changed', loadDue).then(cleanup => { if (alive) cleanups.push(cleanup); else cleanup(); }).catch(report);
      loadDue();
    }
    return () => { alive = false; clearTimeout(hover.current); cancelLeave(); clearTimeout(previewTimer.current); cleanups.forEach(fn => fn()); };
  }, []);

  useEffect(() => {
    if (!currentState.current) return;
    const stored = currentState.current.data.drafts?.[draftId];
    setDraft(stored || { text: '', kind: 'note', categoryId: null });
    updatePendingTag('');
    setTagsOpen(false);
    setScheduleOpen(false);
    setFormatOpen(false);
    setReview(null);
    setCandidate(null);
    setReviewEditing(false);
    setCategoryPanel(false);
    setCategoryForm(null);
    setCaptureInPanel(false);
    setGuideCapture(false);
    setCaptureSavePending(false);
    clearTimeout(previewTimer.current);
    setBodyPreview(null);
  }, [snapshot?.generation]);

  useEffect(() => {
    if (dock === previousDock.current) return;
    previousDock.current = dock;
    const collapse = guideCollapse.current || modeRef.current === 'floatMenu';
    guideCollapse.current = false;
    switchRef.current(collapse ? 'compact' : modeRef.current);
  }, [dock]);

  const changeDraft = (next: Draft) => {
    if (next.categoryId && next.categoryId === draftRef.current.categoryId && snapshot &&
        !categories.some(category => category.id === next.categoryId)) {
      next = { ...next, categoryId: null };
    }
    draftRef.current = next; setDraft(next); stage(next);
  };
  const updatePendingTag = (value: string) => {
    pendingTag.current = value;
    setTagText(value);
  };
  const appendTags = (parts: readonly string[]) => {
    const current = draftRef.current;
    const previous = current.tags ?? [];
    const next = [...new Set([...previous, ...parts.map(tag => tag.replace(/^#+/u, '')).filter(Boolean)])];
    if (next.length !== previous.length) changeDraft({ ...current, tags: next });
  };
  const commitPendingTags = () => {
    if (!pendingTag.current) return;
    appendTags(pendingTag.current.split(tagSeparator));
    updatePendingTag('');
  };
  const flushCapture = () => {
    commitPendingTags();
    return flush();
  };
  const editPendingTag = (value: string) => {
    if (composing.current) { updatePendingTag(value); return; }
    const parts = value.split(tagSeparator);
    updatePendingTag(parts.pop() ?? '');
    appendTags(parts);
  };
  const clearReview = () => { setReview(null); setCandidate(null); setReviewEditing(false); };
  const selectFeed = (id: string | null) => {
    if (captureInPanel && (captureLocked || savingCategory || composing.current)) return;
    closeBodyPreview();
    setFeedCategory(id);
    if (captureInPanel && id && draftRef.current.categoryId !== id) {
      changeDraft({ ...draftRef.current, categoryId: id });
    }
  };
  const openInlineCapture = () => {
    if (captureLocked || savingCategory || composing.current) return;
    setFeedSearch(null);
    closeBodyPreview();
    cancelLeave();
    setStatus('');
    if (hasCaptureContent(draftRef.current)) {
      if (activeCategory && activeCategory !== draftCategory) setFeedCategory(draftCategory);
    } else if (activeCategory !== draftRef.current.categoryId) {
      changeDraft({ ...draftRef.current, categoryId: activeCategory });
    }
    setCaptureInPanel(true);
    switchMode('peek', true);
  };
  const closeInlineCapture = async () => {
    if (captureLocked || savingCategory || composing.current) return;
    try {
      const result = await flushCapture();
      const failure = result?.saveError || currentState.current?.saveError;
      if (failure) throw new Error(failure);
      setCaptureInPanel(false);
      setGuideCapture(false);
      clearReview();
      setScheduleOpen(false);
      setTagsOpen(false);
      setFormatOpen(false);
      setCategoryPanel(false);
      islandSurface.current?.querySelector<HTMLButtonElement>('[data-capture-toggle]')?.focus();
    } catch (reason) { report(reason); }
  };
  const followFirstRun = async (action: 'write' | 'ball' | 'skip' | 'restore') => {
    const generation = currentState.current?.generation;
    if (generation === undefined || guidePending.current) return;
    guidePending.current = true;
    setGuideBusy(true);
    setStatus('');
    guideCollapse.current = action === 'ball' || action === 'restore';
    try {
      const next = await dispatch(action === 'restore' ? { type: 'restoreFirstRunDock' }
        : { type: 'finishFirstRun', tryBall: action === 'ball' }, generation);
      if (next.saveError) throw new Error(next.saveError);
      if (action === 'write') {
        openInlineCapture();
        if (!hasCaptureContent(draftRef.current)) changeDraft({ ...draftRef.current, kind: 'task' });
        setGuideCapture(true);
        setScheduleOpen(true);
      } else if (next.data.settings.dock === dock) {
        guideCollapse.current = false;
      }
    } catch (reason) {
      guideCollapse.current = false;
      report(reason);
    } finally {
      guidePending.current = false;
      setGuideBusy(false);
    }
  };
  const appendReferences = (added: CaptureReference[]) => {
    const current = draftRef.current;
    const refs = [...(current.references ?? [])];
    for (const reference of added) {
      if (refs.length === 12) { setStatus('每项最多收录 12 个引用'); break; }
      if (!refs.some(existing => existing.kind === reference.kind &&
          (reference.kind === 'file' ? existing.target.toLowerCase() === reference.target.toLowerCase() : existing.target === reference.target))) {
        refs.push(reference);
      }
    }
    if (!refs.length || refs.length === current.references?.length) return;
    changeDraft({ ...current, references: refs, text: current.text.trim() ? current.text : referenceName(refs[0]),
      textStyles: current.text.trim() ? current.textStyles : undefined,
      kind: current.text.trim() ? current.kind : 'task' });
  };
  const drag = useRef({ appendReferences, captureLocked, captureInPanel });
  drag.current = { appendReferences, captureLocked, captureInPanel };
  useEffect(() => {
    if (!api.isDesktop) return;
    let alive = true;
    const stop = getCurrentWindow().onDragDropEvent(({ payload }) => {
      if (!alive) return;
      setDropActive(payload.type === 'enter' || payload.type === 'over');
      if (payload.type !== 'drop' || drag.current.captureLocked || !currentState.current) return;
      drag.current.appendReferences(payload.paths.map(target => ({ kind: 'file', target })));
      if (!drag.current.captureInPanel) switchRef.current('capture', true);
    });
    void stop.catch(reason => { if (alive) report(reason); });
    return () => { alive = false; void stop.then(off => off()).catch(() => {}); };
  }, []);
  const chooseFile = async () => {
    const generation = currentState.current?.generation;
    try {
      const target = await api.chooseCaptureFile();
      if (target && generation !== undefined && generation === currentState.current?.generation && !drag.current.captureLocked) {
        appendReferences([{ kind: 'file', target }]);
      }
    } catch (reason) { report(reason); }
  };

  const closeCategory = () => {
    setCategoryPanel(false);
    editor.current?.focus();
  };
  const openCategoryDialog = (trigger: HTMLButtonElement, fromCapture: boolean) => {
    if (!snapshot || captureLocked || savingCategory || composing.current) return;
    closeBodyPreview();
    cancelLeave();
    if (mode === 'peek') switchMode('peek', true);
    setCategoryForm({ id: crypto.randomUUID(), name: '', trigger, fromCapture });
  };
  const openCategory = (trigger: HTMLButtonElement) => {
    if (categoryPanel) { closeCategory(); return; }
    commitPendingTags();
    setScheduleOpen(false);
    setTagsOpen(false);
    setFormatOpen(false);
    setReviewEditing(false);
    if (categories.length) setCategoryPanel(true);
    else openCategoryDialog(trigger, true);
  };
  const saveCategory = async (id: string, name: string) => {
    const generation = snapshot?.generation;
    if (generation === undefined) throw new Error('请等数据载入后再操作。');
    setSavingCategory(true);
    setStatus('');
    try {
      const result = await dispatch({ type: 'saveCategory', id, name }, generation);
      if (result.saveError) throw new Error(result.saveError);
      if (currentState.current?.generation !== generation) return;
      if (categoryForm?.fromCapture) changeDraft({ ...draftRef.current, categoryId: id });
      if (mode === 'peek') setFeedCategory(id);
      setCategoryForm(null);
    } catch (reason) {
      clearError();
      throw reason;
    } finally { setSavingCategory(false); }
  };

  const closeCaptureOptions = () => {
    clearReview();
    setScheduleOpen(false);
    setTagsOpen(false);
    setFormatOpen(false);
    setCategoryPanel(false);
  };
  const finishCaptureSave = () => {
    const next = { text: '', kind: 'note' as const, categoryId: null };
    draftRef.current = next;
    setDraft(next);
    if (captureInPanel && activeCategory && draftCategory !== activeCategory) setFeedCategory(draftCategory);
    setCaptureInPanel(false);
    setCaptureSavePending(false);
    setGuideCapture(false);
    closeCaptureOptions();
    updatePendingTag('');
    setStatus('已记下');
    switchMode('peek');
  };
  const retryCaptureSave = async () => {
    if (saving || !captureSavePending || !snapshot) return;
    setSaving(true);
    try {
      const result = await dispatch({ type: 'retrySave' }, snapshot.generation);
      if (!result.saveError) finishCaptureSave();
    } catch (reason) { report(reason); }
    finally { setSaving(false); }
  };
  const save = async (confirmed?: 'reminder' | 'entry') => {
    if (!draftRef.current.text.trim() || captureLocked || savingCategory || composing.current || !snapshot) return;
    commitPendingTags();
    const current = draftRef.current;
    if (!confirmed && review) return;
    const invalidSchedule = islandSurface.current?.querySelector<HTMLInputElement>('.schedule-field input[aria-invalid=true]');
    if (confirmed !== 'entry' && invalidSchedule) {
      setStatus(invalidSchedule.validationMessage);
      invalidSchedule.focus();
      return;
    }
    let title = current.text;
    let textStyles = current.textStyles;
    let schedule = current.schedule ?? null;
    if (confirmed === 'reminder') {
      const when = candidate && parseDay(candidate.date);
      if (!review || !candidate || !when || !/^([01]\d|2[0-3]):[0-5]\d$/.test(candidate.time)) return;
      const [hours, minutes] = candidate.time.split(':').map(Number);
      when.setHours(hours, minutes, 0, 0);
      if (when.getTime() <= Date.now() || when.getHours() !== hours || when.getMinutes() !== minutes) {
        setStatus('请选择仍未到达的有效提醒时间');
        setReviewEditing(true);
        return;
      }
      title = review.title;
      textStyles = reminderTitleStyles(current, title);
      schedule = { ...candidate, repeat: 'none', remind: true };
    } else if (!confirmed && !schedule && !current.captureDateCleared) {
      const savedAt = new Date();
      const proposal = parseQuickReminder(title, savedAt);
      if (proposal) {
        setStatus('');
        setReview(proposal);
        setCandidate(proposal.choices.length === 1 ? proposal.choices[0] : null);
        setReviewEditing(false);
        setScheduleOpen(false);
        setTagsOpen(false);
        setFormatOpen(false);
        setCategoryPanel(false);
        return;
      }
      schedule = { ...emptyCaptureSchedule, date: dateKey(savedAt) };
    }
    setSaving(true);
    try {
      const flushed = await flushCapture();
      if (flushed?.saveError) throw new Error(flushed.saveError);
      const resolvedKind = resolveNewEntryKind({
        currentKind: current.kind,
        categoryId: draftCategory,
        schedule,
        defaultCategories: defaults,
      });
      const result = await dispatch({ type: 'saveEntry', id: crypto.randomUUID(), expectedRevision: null,
        kind: resolvedKind,
        text: title, textStyles, bodyFormat: current.bodyFormat ?? 'markdown', categoryId: draftCategory, tags: current.tags, references: current.references,
        checklist: current.checklist, priority: entryPriority(current),
        schedule, draftId }, snapshot.generation);
      if (result.saveError) {
        // 事项已经进入内存，重试只补写同一份数据。
        closeCaptureOptions();
        setCaptureSavePending(true);
      } else finishCaptureSave();
    } catch (reason) { report(reason); }
    finally { setSaving(false); }
  };

  const items = snapshot?.data.items;
  const activeItems = useMemo(() => (items ?? []).filter(item => !item.archived && !item.trashed), [items]);
  const { todayRows, otherRows, doneRows } = useMemo(() => {
    const occasions = occurrencesOn(activeItems, parseDay(today)!);
    const todayRows: FeedRow[] = [];
    const otherRows: FeedRow[] = [];
    const doneRows: FeedRow[] = [];
    for (const occurrence of occasions) {
      (occurrence.done ? doneRows : todayRows).push({ item: occurrence.item, occurrence });
    }
    const todayIds = new Set(occasions.map(event => event.item.id));
    for (const item of [...activeItems].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      if (todayIds.has(item.id)) continue;
      const current = displayOccurrence(item, today);
      const occurrence = current?.done ? upcomingOccurrence(item, today) ?? current : current;
      (occurrence?.done ?? item.done ? doneRows : otherRows).push({ item, occurrence });
    }
    return { todayRows, otherRows, doneRows };
  }, [activeItems, today]);
  const compactCategory = categories.find(category => category.id === activeCategory);
  const spiritActive = Boolean(dock === 'float' && settings?.floatingBallSpirit);
  const spiritNextReminder = useMemo(() => spiritActive
    ? nextReminderAfter(activeItems, snapshot?.reminders.receipts ?? [], now)
    : undefined, [spiritActive, activeItems, snapshot?.reminders.receipts, now]);
  const peekReminder = useMemo(() => mode === 'peek' && !captureInPanel
    ? nextReminderAfter(activeCategory ? activeItems.filter(item => item.categoryId === activeCategory) : activeItems,
      snapshot?.reminders.receipts ?? [], now) : undefined, [mode, captureInPanel, activeItems, activeCategory, snapshot?.reminders.receipts, now]);
  const focus = snapshot?.focus;
  const focusActive = Boolean(focus && focus.status !== 'finished');
  const currentSubject = activeItems.find(item => item.id === (focusActive ? focus?.entryId : snapshot?.workspace.currentEntryId));
  const subjectOccurrence = currentSubject ? todayRows.find(row => row.item.id === currentSubject.id)?.occurrence
    ?? displayOccurrence(currentSubject, today) : null;
  const subject = (subjectOccurrence?.done ?? currentSubject?.done) ? undefined : currentSubject;
  const total = (focus?.minutes ?? 25) * 60;
  const remaining = Math.max(0, Math.floor(total - (focus?.elapsedSeconds ?? 0)));
  const isFocused = Boolean(subject && focusActive);
  const totalRows = todayRows.length + otherRows.length + doneRows.length;
  const categoryCounts = new Map<string, number>();
  for (const row of [...todayRows, ...otherRows, ...doneRows]) {
    const id = row.item.categoryId;
    if (id) categoryCounts.set(id, (categoryCounts.get(id) ?? 0) + 1);
  }
  const categoryShortcuts = panelCategoryShortcuts(categories, activeCategory, categories.filter(category => categoryCounts.has(category.id)), settings);
  const useCategoryDirectory = showPanelCategoryDirectory(categoryShortcuts.length, categories.length, settings);
  const unlistedCategory = activeCategory !== null && !categoryShortcuts.some(category => category.id === activeCategory)
    ? compactCategory : undefined;
  useEffect(() => { if (!useCategoryDirectory) setCategoryDirectoryOpen(false); }, [useCategoryDirectory]);
  const savedOrder = snapshot?.workspace.islandOrder ?? [];
  const focusedFeedRow: FeedRow | undefined = isFocused && subject && (!activeCategory || subject.categoryId === activeCategory)
    ? { item: subject, occurrence: subjectOccurrence } : undefined;
  const desktopFeed = useMemo(() => resolveDesktopFeed({
    todayRows,
    otherRows,
    doneRows,
    activeCategory,
    content,
    savedOrder,
    today,
    now,
    dock,
    floatingBallEmptyMode: settings?.floatingBallEmptyMode,
    focusedRow: focusedFeedRow,
  }), [todayRows, otherRows, doneRows, activeCategory, content, savedOrder, today, now, dock, settings?.floatingBallEmptyMode, focusedFeedRow]);
  const {
    pending,
    visiblePending,
    feedGroups,
    compactPending,
    compactRow,
    isUpcomingFallback,
    compactCount,
    todayCount,
    floatIdleEmpty,
  } = desktopFeed;
  const compactToday = useMemo(() => visiblePending.filter(row => row.occurrence?.date === today), [visiblePending, today]);
  const todayHasPending = compactToday.length > 0;
  const compactUpcoming = isUpcomingFallback ? compactRow?.occurrence ?? null : null;
  const compactOccurrence = compactRow?.occurrence;
  const compactSubject = compactRow?.item;
  const compactDueAt = compactOccurrence && !summaryCompact ? occurrenceTime(compactOccurrence) : null;
  const countdownAt = (mode === 'peek' ? peekReminder?.at : mode === 'compact' ? compactDueAt : null)?.getTime();
  useEffect(() => {
    if (countdownAt === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = Date.now();
      setCountdownNow(current);
      const remaining = countdownAt - current;
      if (remaining <= 0) {
        if (dock === 'float' && mode === 'compact' && remaining > -ballDueFeedbackMs) {
          timer = setTimeout(tick, ballDueFeedbackMs + remaining + 15);
        }
        return;
      }
      const unit = remaining <= 3600_000 ? 1000 : 60_000;
      timer = setTimeout(tick, (remaining % unit || unit) + 15);
    };
    tick();
    return () => clearTimeout(timer);
  }, [countdownAt, dock, mode]);
  useEffect(() => {
    const current = Date.now();
    const untilNextMinute = 60_000 - current % 60_000;
    const untilReminder = peekReminder ? Math.max(0, peekReminder.at.getTime() - current) : untilNextMinute;
    const timer = setTimeout(() => setNow(new Date()), Math.min(untilNextMinute, untilReminder) + 25);
    return () => clearTimeout(timer);
  }, [now, peekReminder]);
  // 节假日顺延可将同一事项的多个期次排在同一天，手动位置随事项保留。
  const firstRowById = new Map<string, FeedRow>();
  for (const row of visiblePending) {
    if (!firstRowById.has(row.item.id)) firstRowById.set(row.item.id, row);
  }
  const visiblePendingIds = [...firstRowById.keys()];
  const saveIslandOrder = async (ids: string[]) => {
    if (!snapshot || orderSaving) return;
    setOrderSaving(true);
    try {
      const result = await dispatch({ type: 'setIslandOrder', ids, expectedIds: savedOrder }, snapshot.generation);
      if (!result.saveError) setStatus(ids.length ? '纸笺顺序已保存' : '已恢复智能排序');
    } catch (reason) { report(reason); }
    finally { setOrderSaving(false); }
  };
  const moveEvent = (id: string, targetId: string, after: boolean) => {
    const ordered = moveInOrder(visiblePendingIds, id, targetId, after);
    if (!ordered) return;
    const allPending = fillOrderSlots([...new Set(pending.map(row => row.item.id))], ordered);
    return saveIslandOrder(fillOrderSlots(savedOrder, allPending));
  };
  const movePanel = (x: number, y: number, commit: boolean, nativePointer?: NativeDragPointer) => api.dragPaperPanel(x, y, commit, dock, snapshot?.generation, nativePointer);
  const floatingPanel = api.isDesktop && dock === 'float';
  const resizingPanel = useRef(false);
  const panelDraggable = floatingPanel && snapshot?.generation !== undefined && !captureLocked && !categoryForm;
  const panelDrag = useIslandWindowDrag(mode === 'peek' && panelDraggable, movePanel, report, active => {
    if (active) {
      setToolsOpen(false);
      closeBodyPreview();
      cancelLeave();
    } else if (islandSurface.current && !islandSurface.current.matches(':hover')) {
      schedulePeekCollapse();
    }
  });
  const canCollapsePeek = useRef<() => boolean>(() => false);
  canCollapsePeek.current = () => requestedMode.current === 'peek' && !pinned && !toolsOpen && guideGeneration === undefined && !captureInPanel && !captureLocked && !panelDrag.isActive() && !resizingPanel.current &&
    !waitingForPanelPointer.current && !categoryForm && !categoryDirectoryOpen && feedSearch === null && !openingWindow.current && !previewTrigger;
  const schedulePeekCollapse = (checkPointer = false) => {
    if (!canCollapsePeek.current()) return;
    cancelLeave();
    const timer = setTimeout(() => {
      const collapse = () => {
        if (leave.current === timer && canCollapsePeek.current()) switchRef.current('compact');
      };
      if (checkPointer) {
        void api.isTopPeekPointerOutside().then(outside => { if (outside) collapse(); }).catch(report);
      } else {
        collapse();
      }
    }, collapseDelay);
    leave.current = timer;
  };
  useEffect(() => {
    if (floatingPanel && mode === 'peek') return;
    waitingForPanelPointer.current = false;
    panelDrag.release();
  }, [floatingPanel, mode]);
  useEffect(() => {
    if (mode !== 'peek' || !checkTopPeekPointer.current) return;
    checkTopPeekPointer.current = false;
    // 窗口变高到面板渲染完成之间，WebView 可能漏掉移出事件。
    schedulePeekCollapse(true);
  }, [mode]);
  const eventDrag = useOrderDrag(moveEvent, orderSaving, '.island-feed-scroll', () => {
    closeBodyPreview();
    cancelLeave();
  }, () => {
    const surface = islandSurface.current;
    if (surface && !surface.matches(':hover')) schedulePeekCollapse();
  });
  useEffect(() => { eventDrag.end(); }, [activeCategory, captureInPanel, mode, snapshot?.generation, eventDrag.end]);
  const canDragOrder = api.isDesktop && !captureInPanel && feedSearch === null && visiblePendingIds.length > 1;
  const peekSubject = subject && (!activeCategory || subject.categoryId === activeCategory) ? subject : undefined;
  const focusVisible = isFocused && Boolean(peekSubject);
  const feedCount = feedGroups.reduce((count, group) => count + group.rows.length, 0);
  const filteringFeed = Boolean(feedSearch?.trim());
  const paperQuery = parsePaperQuery(feedSearch ?? '');
  const displayGroups = filteringFeed
    ? feedGroups.map(group => ({ ...group, rows: group.rows.filter(row => matchesPaperQuery(row.item, paperQuery)) }))
    : feedGroups;
  const matchCount = displayGroups.reduce((count, group) => count + group.rows.length, 0);
  const openFeedSearch = () => {
    closeBodyPreview();
    eventDrag.end();
    const selectSearch = () => {
      searchField.current?.focus();
      searchField.current?.select();
    };
    if (searchField.current) { selectSearch(); return; }
    switchMode('peek', true);
    setFeedSearch('');
    requestAnimationFrame(selectSearch);
  };
  const closeFeedSearch = () => {
    setFeedSearch(null);
    requestAnimationFrame(() => searchTrigger.current?.focus());
  };
  const navigateFeedMatches = (event: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) => {
    if (!filteringFeed || previewTrigger || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const fromSearch = event.currentTarget === searchField.current;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && !(fromSearch && event.key === 'Enter')) return;
    const readers = [...(islandSurface.current?.querySelectorAll<HTMLButtonElement>('#island-feed-results [data-island-reader-target]') ?? [])];
    if (!readers.length) return;
    event.preventDefault();
    if (event.key === 'Enter') {
      readers[0].focus();
      readers[0].click();
      return;
    }
    if (!fromSearch && event.key === 'ArrowDown') {
      const group = event.currentTarget.closest('.island-feed-group');
      const last = group?.querySelectorAll('[data-island-reader-target]');
      const more = group?.querySelector<HTMLButtonElement>('.island-feed-more');
      if (more && last?.[last.length - 1] === event.currentTarget) { more.focus(); return; }
    }
    const index = readers.findIndex(button => button === event.currentTarget);
    const next = event.key === 'ArrowDown' ? Math.min(index + 1, readers.length - 1) : index - 1;
    (readers[next] ?? searchField.current)?.focus();
  };
  const peekLayout = feedCount > 3 ? 'current' : peekSubject || feedCount ? 'list' : 'empty';
  const focusStatus = focus?.status === 'paused' ? '已暂停' : '专注中';
  const summary = summaryCompact && isFocused ? focusStatus : !snapshot ? error ? '读取失败' : '正在读取' :
    compactUpcoming ? '下一项' :
    content === 'today' && dock !== 'float' && !todayHasPending ? '今日暂无纸笺' :
    compactCategory ? `${compactCategory.name} · ${compactPending.length} 项` :
      compactToday.length || content === 'today' ? `今天 ${compactToday.length} 件` : `${compactPending.length} 项未完成`;
  const compactText = summaryCompact || !compactSubject ? summary : islandTextTitle(compactSubject.text).text;
  const formatReminderTime = (at: Date) => `${dateKey(at) === today ? '' : `${at.getMonth() + 1}/${at.getDate()} `}${at.toTimeString().slice(0, 5)}`;
  const timerNow = Math.max(now.getTime(), countdownNow);
  const compactOverdue = !summaryCompact && compactOccurrence &&
    (compactDueAt ? compactDueAt.getTime() < timerNow : compactOccurrence.date < today);
  const compactCountdown = compactDueAt && !compactOverdue ? countdownLabel(compactDueAt, timerNow) : undefined;
  const peekCountdown = peekReminder ? countdownLabel(peekReminder.at, timerNow) : undefined;
  const upcomingDate = compactUpcoming
    ? compactUpcoming.date.slice(compactUpcoming.date.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll('-', '/') : undefined;
  const compactDateStatus = upcomingDate && (!summaryCompact || !isFocused) ? `${upcomingDate} ${compactUpcoming?.time ?? '全天'}` :
    !summaryCompact && compactOccurrence && !compactCountdown
    ? compactOverdue ? '已逾期' : `${compactOccurrence.date === today ? '今日' : compactOccurrence.date.slice(5).replace('-', '/')} 全天`
    : undefined;
  const focusRemaining = remaining >= 3600 ? hourMinuteLabel(Math.floor(remaining / 60)) : clockLabel(remaining);
  const focusGlance = isFocused && focus && (summaryCompact || compactSubject?.id === focus.entryId) ?
    { kind: 'focus' as const, label: focusStatus, value: focusRemaining, compactValue: focusRemaining,
    title: `${focusStatus}，剩余 ${focusRemaining}`, progress: total > 0 ? remaining / total : 0 } : undefined;
  const deadlineGlance = compactCountdown ? { kind: 'deadline' as const, label: '距截止',
    title: `距截止还有 ${compactCountdown.value}`, ...compactCountdown }
    : compactDateStatus ? { kind: 'deadline' as const, label: '截止', title: compactDateStatus, value: compactDateStatus,
      compactValue: upcomingDate ?? (compactOverdue ? '逾期' : '全天'), urgent: Boolean(compactOverdue) } : undefined;
  const glanceActivity: { kind: 'focus' | 'deadline'; label: string; title: string; value: string; compactValue: string; progress?: number; urgent?: boolean } | undefined =
    focusedFeedRow ? focusGlance : deadlineGlance ?? focusGlance;
  const glanceProgress = glanceActivity?.progress ?? 0;
  const capsuleLabel = [compactText, glanceActivity?.title].filter(Boolean).join('，');
  const compactDone = compactOccurrence?.done ?? compactSubject?.done ?? false;
  const canComplete = compactSubject && (compactOccurrence || !compactSubject.schedule || compactSubject.schedule.repeat === 'none');
  const floatingShape = settings?.floatingIslandShape ?? 'circle';
  const effectiveFloatingShape = floatingPreview ? 'capsule' : floatingShape;
  const floatingDisplay = settings?.floatingIslandDisplay ?? 'smart';
  const deadlinePhase = glanceActivity?.kind === 'deadline'
    ? ballDeadlineScenario(compactDueAt?.getTime(), timerNow, Boolean(compactOverdue)) : undefined;
  const ballSummary = resolveBallSummary({
    display: floatingDisplay,
    shape: effectiveFloatingShape,
    pendingCount: compactCount,
    hasSubject: Boolean(compactSubject),
    isUpcomingFallback,
    floatIdleEmpty,
    focusGlance,
    deadlineGlance,
    deadlinePhase,
    dueAtMs: compactDueAt?.getTime(),
    nowMs: timerNow,
    overdue: Boolean(compactOverdue),
    hasCountdown: Boolean(compactCountdown),
  });
  const floatingActivity = ballSummary.activity;
  const ballScenario = ballSummary.scenario;
  const tomorrow = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const compactBallCaptionLabel = (() => {
    if (focusGlance) return focusStatus;
    if (deadlinePhase === 'due') return '已到期';
    if (compactOverdue) return '已逾期';
    if (compactOccurrence) {
      const dayText = compactOccurrence.date === today ? '今日'
        : compactOccurrence.date === tomorrow ? '明天' : compactOccurrence.date.slice(5).replace('-', '/');
      return `${dayText} ${compactOccurrence.time ?? '全天'}`;
    }
    return compactCategory?.name ?? (compactSubject ? '纸笺' : undefined);
  })();
  const compactScheduleMeta = (() => {
    if (focusGlance) return `${focusStatus} · 剩余 ${focusRemaining}`;
    if (deadlinePhase === 'due') return '已到期';
    if (compactOverdue && compactOccurrence) {
      const dayText = compactOccurrence.date === today ? '今日' : compactOccurrence.date.slice(5).replace('-', '/');
      return `已逾期 · ${dayText}${compactOccurrence.time ? ` ${compactOccurrence.time}` : ''}`;
    }
    if (compactOccurrence) {
      const dayText = compactOccurrence.date === today ? '今日'
        : compactOccurrence.date === tomorrow ? '明天' : compactOccurrence.date.slice(5).replace('-', '/');
      const clock = compactOccurrence.time ?? '全天';
      if (compactCountdown) return `${dayText} ${clock} · 还有 ${compactCountdown.value}`;
      return `${dayText} ${clock}`;
    }
    return compactCategory?.name ?? (compactSubject ? '未排期' : undefined);
  })();
  const floatingUpcoming = floatingDisplay === 'smart' && ballScenario === 'upcoming' && compactSubject ? {
    title: summaryCompact ? '下一项' : islandTextTitle(compactSubject.text).text,
    label: compactUpcoming
      ? `${compactUpcoming.date === tomorrow ? '明天' : upcomingDate} ${compactUpcoming.time ?? '全天'}`
      : '未排期',
    calendar: compactUpcoming && compactUpcoming.date !== tomorrow
      ? { day: compactUpcoming.date.slice(5).replace('-', '/'), time: compactUpcoming.time ?? '全天' } : undefined,
  } : undefined;
  const floatingTitle = !snapshot && error
    ? '读取失败'
    : summaryCompact
      ? (floatingDisplay === 'title' && isUpcomingFallback && compactSubject ? '下一项' : undefined)
      : compactSubject && compactText;
  const floatingTipCard = useMemo(() => {
    if (!snapshot && error) {
      return buildBallTipCard({ title: '读取失败', meta: error, theme: islandTheme, palette: islandPalette, urgent: true });
    }
    const cardTitle = summaryCompact
      ? summary
      : compactSubject
        ? islandTextTitle(compactSubject.text).text
        : undefined;
    if (!cardTitle) return undefined;
    const countText = compactCount > 0
      ? (content === 'today' ? `今日 ${compactCount} 项` : `未完成 ${compactCount} 项`)
      : visiblePending.length > 0 ? `后续 ${visiblePending.length} 项` : undefined;
    return buildBallTipCard({
      title: cardTitle,
      meta: summaryCompact ? undefined : compactScheduleMeta,
      countText,
      theme: islandTheme,
      palette: islandPalette,
      priority: compactSubject ? entryPriority(compactSubject) : undefined,
      urgent: Boolean(compactOverdue || deadlinePhase === 'due' || deadlinePhase === 'deadline'),
      focused: Boolean(focusGlance),
    });
  }, [snapshot, error, summaryCompact, summary, compactSubject, compactScheduleMeta, compactCount, content, visiblePending.length, islandTheme, islandPalette, compactOverdue, deadlinePhase, focusGlance]);
  const ballDesign = settings?.activeBallDesign?.design;
  const savedBallDesigns = settings?.ballDesigns ?? [];
  const applyFloatDesign = async (
    action: Extract<BallDesignAction, { type: 'applyBallDesign' | 'applyBuiltinBallDesign' | 'restoreDefaultBallDesign' }>,
    itemKey: string,
  ) => {
    if (!snapshot || floatDesignPending.current || requestedMode.current !== 'floatMenu') return;
    floatDesignPending.current = true;
    setApplyingFloatDesign(true);
    setSwitchedFloatDesignKey(itemKey);
    setStatus('');
    try {
      const updated = await dispatch(action, snapshot.generation);
      if (updated.saveError) throw new Error(updated.saveError);
      triggerCelebrate();
      if (ballMotionEnabled) {
        await new Promise<void>(resolve => setTimeout(resolve, 140));
      }
      if (requestedMode.current === 'floatMenu') {
        restoreBallFocus.current = true;
        switchMode('compact');
      }
    } catch (reason) {
      setSwitchedFloatDesignKey(null);
      report(reason);
      requestAnimationFrame(() => {
        if (requestedMode.current === 'floatMenu') firstFloatAction.current?.focus();
      });
    } finally {
      floatDesignPending.current = false;
      setApplyingFloatDesign(false);
    }
  };
  const floatingCompact = mode === 'compact' && dock === 'float';
  const floatingPendingCount = floatingCompact ? compactCount : 0;
  const reducedMotion = Boolean(settings?.reducedMotion) || systemReducedMotion;
  const ballMotionEnabled = !reducedMotion;
  const floatingMotion = useFloatingEntryMotion({
    generation: snapshot?.generation, enabled: dock === 'float', visible: floatingCompact, motion: ballMotionEnabled,
    autoShape: Boolean(settings?.floatingIslandAutoShape) && floatingShape !== 'capsule' && floatingDisplay !== 'count',
    baseShape: floatingShape,
    occurrenceKey: floatingCompact && compactSubject && compactOccurrence && !compactDone
      ? JSON.stringify([compactSubject.id, compactOccurrence.originalDate]) : undefined,
    dueAt: compactDueAt?.getTime(), now: timerNow, focus,
  });
  requestedFloatingOverride.current = floatingMotion.preview;
  useEffect(() => {
    if (!floatingCompact || floatingOverride.current === floatingMotion.preview) return;
    const desired = floatingMotion.preview;
    const generation = snapshot?.generation;
    transition.current = transition.current.then(async () => {
      if (requestedMode.current !== 'compact' || modeRef.current !== 'compact' ||
          currentState.current?.generation !== generation || currentState.current?.data.settings.dock !== 'float' ||
          requestedFloatingOverride.current !== desired || floatingOverride.current === desired) return;
      await api.setIslandMode('compact', 'float', false, desired ? 'capsule' : undefined);
      floatingOverride.current = desired;
      setFloatingPreview(desired);
    }).catch(report);
  }, [floatingCompact, floatingMotion.preview, snapshot?.generation]);
  const armCompactHover = () => {
    if (requestedMode.current !== 'compact' || openingWindow.current || expandTrigger !== 'hover' || hoverPausedRef.current) return;
    clearTimeout(hover.current);
    hover.current = setTimeout(() => {
      if (modeRef.current === 'compact' && requestedMode.current === 'compact' && !openingWindow.current && !hoverPausedRef.current &&
          currentState.current?.data.settings.islandExpandTrigger !== 'click') switchRef.current('peek');
    }, expandDelay);
  };
  const toggleHoverPaused = (next?: boolean, collapseIfEnabling = false) => {
    const target = next ?? !hoverPausedRef.current;
    hoverPausedRef.current = target;
    setHoverPaused(target);
    clearTimeout(hover.current);
    if (api.isDesktop) {
      void api.setHoverPaused(target).catch(report);
    }
    if (target && collapseIfEnabling && modeRef.current === 'peek' && !captureLocked && !composing.current) {
      switchMode('compact');
    }
    setStatus(target ? '已暂停悬停展开（右键胶囊或托盘可恢复）' : '已恢复悬停展开');
  };
  const compactTodayDoneCount = useMemo(
    () => doneRows.filter(row => row.occurrence?.date === today && (!activeCategory || row.item.categoryId === activeCategory)).length,
    [doneRows, today, activeCategory],
  );
  const compactOverdueCount = useMemo(
    () => visiblePending.filter(row => row.deadline === 'overdue').length,
    [visiblePending],
  );
  const [clockLunar, setClockLunar] = useState<{ lunarDate: string; solarTerm?: string; festivals?: string[] } | undefined>();
  const spiritProactiveEnabled = Boolean(spiritActive && !settings?.spiritProactiveMuted);
  useEffect(() => {
    const needLunar = (dock === 'top' && !edgeStrip && compactGlance === 'clock') || spiritActive;
    if (!needLunar) return;
    let alive = true;
    void import('./lunar').then(({ calendarLunarDay }) => {
      if (alive) setClockLunar(calendarLunarDay(now));
    }).catch(() => {});
    return () => { alive = false; };
  }, [dock, edgeStrip, compactGlance, spiritActive, today]);

  const spiritProactiveCfg = useMemo(
    () => resolveSpiritProactiveConfig(settings?.spiritProactiveConfig),
    [settings?.spiritProactiveConfig],
  );
  const weatherLocation = settings?.spiritWeatherLocation ?? null;
  const weatherCity = weatherLocation?.name?.trim() || settings?.spiritWeatherCity?.trim() || '';
  const weatherLat = weatherLocation?.latitude;
  const weatherLon = weatherLocation?.longitude;
  const weatherIntervalMins = spiritProactiveCfg.weatherIntervalMinutes;
  useEffect(() => {
    if (!spiritActive || !weatherCity) {
      setSpiritWeather(null);
      return;
    }
    let alive = true;
    const pull = () => {
      void api.getSpiritWeather(weatherCity, {
        latitude: weatherLat,
        longitude: weatherLon,
        cacheTtlMinutes: weatherIntervalMins,
      }).then(next => {
        if (alive) setSpiritWeather(next);
      }).catch(() => {});
    };
    pull();
    const timer = window.setInterval(pull, Math.max(15, weatherIntervalMins) * 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [spiritActive, weatherCity, weatherLat, weatherLon, weatherIntervalMins]);

  const spiritContextRef = useRef<SpiritCompanionContext | null>(null);
  const firstOverdue = visiblePending.find(row => row.deadline === 'overdue');
  const spiritContext: SpiritCompanionContext = {
    now,
    todayKey: today,
    pendingCount: visiblePending.length,
    todayCount,
    doneTodayCount: compactTodayDoneCount,
    overdueCount: compactOverdueCount,
    firstOverdueTitle: firstOverdue ? islandTextTitle(firstOverdue.item.text).text : undefined,
    nextReminder: spiritNextReminder ? {
      key: `${spiritNextReminder.item.id}/${spiritNextReminder.originalDate}`,
      title: islandTextTitle(spiritNextReminder.item.text).text,
      atMs: spiritNextReminder.at.getTime(),
    } : undefined,
    focusRunning: focus?.status === 'running',
    focusRemaining,
    weather: spiritWeather,
    lunar: clockLunar,
    workStatus: calendarWorkStatus(now),
    spiritName: settings?.spiritName,
    persona: settings?.spiritPersona,
    proactiveConfig: spiritProactiveCfg,
    activeWorkMs: activeWorkMsRef.current,
  };
  spiritContextRef.current = spiritContext;

  // 真实系统键鼠空闲检测：3 分钟无输入才自然犯困并重置连续办公计时，回来操作时轻声唤醒。
  useEffect(() => {
    if (!spiritActive || !api.isDesktop) {
      setSystemDrowsy(false);
      prevSystemDrowsyRef.current = false;
      activeWorkMsRef.current = 0;
      return;
    }
    let alive = true;
    const pollIdle = () => {
      void api.getSystemIdleMs().then(idleMs => {
        if (!alive) return;
        const nextDrowsy = idleMs >= SPIRIT_SYSTEM_IDLE_DROWSY_MS;
        if (nextDrowsy) {
          activeWorkMsRef.current = 0;
        } else {
          activeWorkMsRef.current += 10_000;
        }
        if (prevSystemDrowsyRef.current && !nextDrowsy && idleMs < 15_000) {
          const nowMs = Date.now();
          if (spiritProactiveEnabled && modeRef.current === 'compact' &&
            nowMs - spiritMemoryRef.current.lastWakeAt >= SPIRIT_WAKE_COOLDOWN_MS && spiritContextRef.current) {
            spiritMemoryRef.current = { ...spiritMemoryRef.current, lastWakeAt: nowMs, lastBubbleAt: nowMs };
            presentSpiritSpeech(buildWakeSpeech(spiritContextRef.current, nowMs));
          }
        }
        prevSystemDrowsyRef.current = nextDrowsy;
        setSystemDrowsy(nextDrowsy);
      }).catch(() => {});
    };
    pollIdle();
    const timer = window.setInterval(pollIdle, 10_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [spiritActive, spiritProactiveEnabled]);

  // 回到收起悬笺球时，立即播放排队中的完成/专注庆祝气泡；切离紧凑态时清除正在展示的气泡。
  useEffect(() => {
    if (!spiritActive || mode !== 'compact') {
      window.clearTimeout(spiritSpeechTimerRef.current);
      setActiveSpiritSpeech(null);
      return;
    }
    const queued = pendingSpiritSpeechRef.current;
    if (queued) {
      pendingSpiritSpeechRef.current = null;
      presentSpiritSpeech(queued);
    }
  }, [spiritActive, mode]);

  // 定期巡检主动提醒气泡（临期、逾期、久坐关怀、区县天气、节气与调休问候）。
  useEffect(() => {
    if (!spiritProactiveEnabled || mode !== 'compact') return;
    const check = () => {
      const ctx = spiritContextRef.current;
      if (!ctx) return;
      const result = evaluateProactiveSpiritSpeech({ ...ctx, now: new Date(), activeWorkMs: activeWorkMsRef.current }, spiritMemoryRef.current);
      if (result) {
        spiritMemoryRef.current = result.nextMemory;
        presentSpiritSpeech(result.speech);
      }
    };
    const startTimer = window.setTimeout(check, 2_500);
    const interval = window.setInterval(check, 30_000);
    return () => {
      window.clearTimeout(startTimer);
      window.clearInterval(interval);
    };
  }, [spiritProactiveEnabled, mode, spiritWeather, spiritNextReminder?.at.getTime(), compactOverdueCount, settings?.spiritName, settings?.spiritPersona, settings?.spiritProactiveConfig]);

  useEffect(() => () => window.clearTimeout(spiritSpeechTimerRef.current), []);

  const proactiveSpiritTipCard = useMemo(() => {
    if (!spiritActive || !activeSpiritSpeech) return undefined;
    return buildBallTipCard({
      speaker: activeSpiritSpeech.meta,
      title: activeSpiritSpeech.title,
      meta: activeSpiritSpeech.countText,
      theme: islandTheme,
      palette: islandPalette,
      urgent: activeSpiritSpeech.urgent,
      focused: activeSpiritSpeech.focused,
      speech: true,
      thought: activeSpiritSpeech.mood === 'sleepy' || activeSpiritSpeech.mood === 'yawn',
    });
  }, [spiritActive, activeSpiritSpeech, islandTheme, islandPalette]);

  const nowMinuteKey = Math.floor(now.getTime() / 60_000);
  const spiritTaskHoverTipCard = useMemo(() => {
    if (!spiritActive) return undefined;
    if (!snapshot && error) return floatingTipCard;
    const cardTitle = summaryCompact
      ? summary
      : compactSubject
        ? islandTextTitle(compactSubject.text).text
        : undefined;
    if (!cardTitle) return undefined;
    const countText = compactCount > 0
      ? (content === 'today' ? `今日 ${compactCount} 项` : `未完成 ${compactCount} 项`)
      : visiblePending.length > 0 ? `后续 ${visiblePending.length} 项` : undefined;
    const urgent = Boolean(compactOverdue || deadlinePhase === 'due' || deadlinePhase === 'deadline');
    const focused = Boolean(focusGlance);
    const spoken = buildSpiritTaskHoverSpeech(spiritContext, {
      subjectTitle: cardTitle,
      scheduleMeta: summaryCompact ? undefined : compactScheduleMeta,
      countText,
      urgent,
      focused,
    });
    return buildBallTipCard({
      speaker: spoken.speaker,
      title: spoken.title,
      meta: spoken.meta,
      countText: spoken.countText,
      theme: islandTheme,
      palette: islandPalette,
      priority: compactSubject ? entryPriority(compactSubject) : undefined,
      urgent,
      focused,
      speech: true,
      thought: spoken.thought,
    });
  }, [spiritActive, snapshot, error, floatingTipCard, summaryCompact, summary, compactSubject, compactScheduleMeta, compactCount, content, visiblePending.length, islandTheme, islandPalette, compactOverdue, deadlinePhase, focusGlance, settings?.spiritName, settings?.spiritPersona, nowMinuteKey]);

  const idleSpiritTipCard = useMemo(() => {
    if (!spiritActive || floatingTipCard) return undefined;
    const idleSummary = buildIdleSpiritHoverSummary(spiritContext);
    return buildBallTipCard({
      speaker: idleSummary.speaker,
      title: idleSummary.title,
      meta: idleSummary.meta,
      countText: idleSummary.countText,
      theme: islandTheme,
      palette: islandPalette,
      speech: true,
      thought: idleSummary.thought,
    });
  }, [spiritActive, floatingTipCard, compactTodayDoneCount, spiritWeather, clockLunar, islandTheme, islandPalette, settings?.spiritName, settings?.spiritPersona, nowMinuteKey]);
  const compactGlanceText = useMemo(() => {
    if (dock !== 'top' || edgeStrip || compactGlance === 'auto') return null;
    if (compactGlance === 'progress') {
      return {
        tag: '今日进度',
        text: formatCompactProgress(compactTodayDoneCount, todayCount, compactOverdueCount, visiblePending.length),
      };
    }
    return {
      tag: '公农历',
      text: formatCompactClock(now, clockLunar),
    };
  }, [dock, edgeStrip, compactGlance, compactTodayDoneCount, todayCount, compactOverdueCount, visiblePending.length, now, clockLunar]);
  const resizeBall = (steps: number) => {
    const generation = currentState.current?.generation;
    if (!api.isDesktop || generation === undefined || currentState.current?.data.settings.dock !== 'float' ||
      requestedMode.current !== 'compact') return;
    // 缩放和展开共用队列，避免较晚到达的缩放把面板重新裁成球。
    transition.current = transition.current.then(async () => {
      const result = await api.applyOperation(generation, { type: 'resizeFloatingIsland', steps });
      if (result.error || result.snapshot.saveError) report(result.error || result.snapshot.saveError);
    }).catch(report);
  };
  const toggleRowDone = async (item: Entry, occurrence: Occurrence | null | undefined) => {
    const date = occurrence?.originalDate;
    const done = occurrence?.done ?? item.done;
    const reminder = !done && reminders.find(candidate => candidate.item.id === item.id && candidate.occurrenceDate === date);
    const prevSpiritStats = settings?.spiritStats;
    const ok = await mutate(reminder ? { type: 'reminderAction', key: reminder.key, action: 'complete' }
      : { type: 'setDone', id: item.id, date, done: !done }, snapshot?.generation);
    if (ok && !done) {
      triggerCelebrate();
      if (settings?.floatingBallSpirit) {
        // 后端 SetDone / ReminderAction::Complete 已原子累加 totalCompleted，前端仅检测升级并播报祝贺。
        const prevLv = resolveSpiritLevel(prevSpiritStats);
        const nextStats = {
          ...(prevSpiritStats ?? {}),
          totalCompleted: (prevSpiritStats?.totalCompleted ?? 0) + 1,
        };
        const nextLv = resolveSpiritLevel(nextStats);
        const leveledUp = nextLv.level > prevLv.level;
        if (leveledUp && !settings.spiritProactiveMuted) {
          queueOrPresentSpiritSpeech(buildLevelUpSpeech(
            nextLv,
            Date.now(),
            settings.spiritPersona,
            spiritProactiveCfg.bubbleDurationSeconds,
            settings.spiritName,
          ));
        } else if (!leveledUp && !settings.spiritProactiveMuted && spiritProactiveCfg.complete) {
          const nextRemaining = Math.max(0, todayCount - (occurrence?.date === today || !occurrence ? 1 : 0));
          queueOrPresentSpiritSpeech(buildTaskCompleteSpeech(
            compactTodayDoneCount + 1,
            nextRemaining,
            Date.now(),
            settings.spiritPersona,
            spiritProactiveCfg.bubbleDurationSeconds,
            settings.spiritName,
          ));
        }
      }
    }
    return ok;
  };
  const handoffToWindow = async (open: () => Promise<void>) => {
    if (openingWindow.current || captureLocked || savingCategory || composing.current) return;
    openingWindow.current = true;
    clearTimeout(hover.current);
    cancelLeave();
    try {
      if (captureInPanel) {
        const result = await flushCapture();
        const failure = result?.saveError || currentState.current?.saveError;
        if (failure) throw new Error(failure);
      }
      await open();
      closeBodyPreview();
      switchMode('compact');
    } catch (reason) { report(reason); }
    finally { openingWindow.current = false; }
  };
  const validateEntryHandoff = (id: string, originalDate: string | undefined, generation: number | undefined) => {
    const latest = currentState.current;
    if (generation === undefined || latest?.generation !== generation) throw new Error('资料库已切换，请重新打开纸笺。');
    const item = latest.data.items.find(value => value.id === id && !value.archived && !value.trashed);
    if (!item || (originalDate && !occurrenceFor(item, originalDate))) throw new Error('这张纸笺或本期排期已发生变化。');
    return generation;
  };
  const openWorkbench = (id: string, originalDate: string | undefined, intent: 'edit' | 'schedule' = 'edit', generation = snapshot?.generation) => {
    void handoffToWindow(async () => {
      const verifiedGeneration = validateEntryHandoff(id, originalDate, generation);
      await api.openWorkbench(id, undefined, originalDate, { generation: verifiedGeneration, intent });
    });
  };
  const showFeedback = captureSavePending ? pendingCaptureMessage : snapshot?.saveError || error || status;
  const feedbackRole = captureSavePending || error || snapshot?.saveError ? 'alert' : 'status';
  useEffect(() => {
    if (!status || feedbackRole === 'alert' || mode === 'compact') return;
    showToast({ message: status, tone: 'success' });
    setStatus('');
  }, [status, feedbackRole, mode, showToast]);
  useEffect(() => {
    if (!error || mode === 'compact') return;
    showAlert({ title: '操作未完成', message: error });
    clearError();
  }, [error, mode, showAlert, clearError]);
  const peekOccurrence = peekSubject ? subjectOccurrence : null;
  const peekDate = peekOccurrence?.originalDate;
  const peekDone = peekOccurrence?.done ?? peekSubject?.done ?? false;
  const canCompletePeek = peekSubject && (peekOccurrence || !peekSubject.schedule || peekSubject.schedule.repeat === 'none');
  const focusTarget = peekSubject ?? visiblePending[0]?.item;
  const activeReminder = reminders.find(reminder => reminder.item.id === peekSubject?.id && reminder.occurrenceDate === peekDate);
  const snoozedReceipt = snapshot?.reminders.receipts.find(value => value.itemId === peekSubject?.id && value.occurrenceDate === peekDate && value.status === 'snoozed');
  const actualReminder = snoozedReceipt && peekOccurrence ? effectiveReminderAt(peekOccurrence.item, peekOccurrence, [snoozedReceipt]) : null;
  const postponed = actualReminder && actualReminder.getTime() / 1000 === snoozedReceipt?.snoozeUntil ? actualReminder : null;
  const snooze = async () => {
    if (!activeReminder || !peekOccurrence) return;
    try {
      await dispatch({ type: 'reminderAction', key: activeReminder.key, action: 'snooze', minutes: 15 }, snapshot?.generation);
      setStatus('');
    } catch (reason) { report(reason); }
  };
  const draftTags = draft.tags ?? [];
  const focusAction = (action: 'start' | 'pause' | 'resume' | 'finish') => {
    if (action === 'start' && !focusTarget) return;
    const focusSeconds = (settings?.focusDurationMinutes ?? 25) * 60;
    void api.focusControl(action, action === 'start' ? focusTarget?.id : peekSubject?.id,
      action === 'start' ? focusSeconds : undefined, snapshot?.generation).catch(report);
  };
  const quickSchedule = (patch: Partial<Schedule>) => {
    const current = draftRef.current;
    const previous = current.schedule ?? captureSchedule;
    const hadTime = Boolean(previous?.time);
    const next = { ...emptyCaptureSchedule, date: today, ...previous, ...patch };
    if (!next.time) next.remind = false;
    else if (!hadTime && patch.time && patch.remind === undefined) next.remind = true;
    else next.remind = Boolean(next.remind);
    changeDraft({ ...current, schedule: next.date ? next : null, captureDateCleared: next.date ? undefined : true });
  };
  const openSchedule = (open: boolean) => {
    clearReview();
    commitPendingTags();
    setScheduleOpen(open);
    setTagsOpen(false);
    setFormatOpen(false);
    setCategoryPanel(false);
  };
  const openTags = () => {
    commitPendingTags();
    setTagsOpen(!tagsOpen); setScheduleOpen(false); setFormatOpen(false);
    setReviewEditing(false);
    setCategoryPanel(false);
  };
  const toggleFormat = () => {
    commitPendingTags();
    setFormatOpen(!formatOpen);
    setScheduleOpen(false);
    setTagsOpen(false);
    setCategoryPanel(false);
  };

  const focusTools = <div className="island-tools" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false); }}>
    {floatingPanel && <button type="button" className="island-status-handle" disabled={!panelDraggable}
      title="拖动圆点移动纸笺面板，也可按方向键" aria-label="移动纸笺面板"
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" {...panelDrag.handle}
      onKeyDown={event => {
        const offsets = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] } as const;
        const offset = offsets[event.key as keyof typeof offsets];
        if (!offset) return;
        event.preventDefault();
        if (!panelDrag.isActive() && !event.repeat) {
          closeBodyPreview();
          cancelLeave();
          void movePanel(offset[0], offset[1], true).catch(report);
        }
      }}><i className="island-status-dot" aria-hidden="true" /></button>}
    <button type="button" className="island-focus-status" aria-label="纸笺面板工具" aria-expanded={toolsOpen} title="纸笺面板工具" disabled={captureLocked} onClick={() => setToolsOpen(!toolsOpen)}>
      {!floatingPanel && <i className="island-status-dot" aria-hidden="true" />}
      纸笺面板 <small>{filteringFeed ? `匹配 ${matchCount} 项` : `${feedCount} 项`}</small></button>
    {toolsOpen && <div className="island-tool-menu">{focusActive ? <>
      <button type="button" onClick={() => { focusAction(focus?.status === 'running' ? 'pause' : 'resume'); setToolsOpen(false); }}><Icon name={focus?.status === 'running' ? 'pause' : 'play'} size={15} />{focus?.status === 'running' ? '暂停专注' : '继续专注'}</button>
      <button type="button" onClick={() => { focusAction('finish'); setToolsOpen(false); }}><Icon name="stop" size={15} />结束专注</button>
    </> : focusTarget && <button type="button" onClick={() => { focusAction('start'); setToolsOpen(false); }}><Icon name="focus" size={15} />开始专注</button>}
    <button type="button" onClick={() => openInlineCapture()}><Icon name="edit" size={16} />快记</button>
    {snapshot && settings && dock !== 'float' && <button type="button" onClick={() => {
      setToolsOpen(false);
      void mutate({ type: 'setSettings', settings: { ...settings, islandExpandTrigger: expandTrigger === 'click' ? 'hover' : 'click' } });
    }}><Icon name="pin" size={15} />{expandTrigger === 'click' ? '切换为悬停展开' : '切换为仅点击展开'}</button>}
    {snapshot && settings && dock !== 'float' && expandTrigger === 'hover' && <button type="button" onClick={() => {
      setToolsOpen(false);
      toggleHoverPaused(undefined, true);
    }}><Icon name={hoverPaused ? 'play' : 'pause'} size={15} />{hoverPaused ? '恢复悬停展开' : '暂停悬停展开（长关）'}</button>}
    {snapshot && settings && dock !== 'float' && <button type="button" onClick={() => {
      setToolsOpen(false);
      const nextStrip = !settings.edgeStrip;
      void mutate({ type: 'setSettings', settings: { ...settings, edgeStrip: nextStrip, ...(nextStrip ? { topIslandAutoHide: false } : {}) } });
    }}><Icon name="arrow" size={15} />{settings.edgeStrip ? '恢复常规边缘胶囊' : '收起时显示极简细边'}</button>}
    {snapshot && settings && dock === 'top' && <button type="button" onClick={() => {
      setToolsOpen(false);
      const nextHide = !settings.topIslandAutoHide;
      void mutate({ type: 'setSettings', settings: { ...settings, topIslandAutoHide: nextHide, ...(nextHide ? { edgeStrip: false } : {}) } });
    }}><Icon name="arrow" size={15} />{settings.topIslandAutoHide ? '常驻显示顶部胶囊' : '收起时藏到顶边'}</button>}
    {api.isDesktop && <button type="button" onClick={() => {
      setToolsOpen(false);
      void api.setClickThrough(!clickThrough).then(setClickThrough).catch(report);
    }}><Icon name="pin" size={15} />{clickThrough ? '关闭鼠标穿透' : '开启鼠标穿透（只看不误点）'}</button>}
    {api.isDesktop && !captureInPanel && feedSearch === null && savedOrder.length > 0 && <button type="button" disabled={orderSaving}
      title="清除所有手动纸笺位置，按截止时间排序"
      onClick={event => {
        event.currentTarget.closest('.island-tools')?.querySelector<HTMLButtonElement>('.island-focus-status')?.focus({ preventScroll: true });
        setToolsOpen(false);
        void saveIslandOrder([]);
      }}><Icon name="sort" size={15} />恢复默认排序</button>}
    </div>}
  </div>;
  const pinAction = <button type="button" className="icon-button small island-pin" aria-pressed={pinned} title={pinned ? '恢复自动收起' : '固定展开'} aria-label={pinned ? '恢复自动收起' : '固定展开'} onClick={() => { cancelLeave(); setPinned(!pinned); }}>
    <Icon name="pin" size={15} />
  </button>;
  const foldAction = <button className="icon-button island-fold" type="button" aria-label="收起纸笺面板" title="收起纸笺面板" data-direction={sidePeek ? dock : undefined} disabled={captureLocked} onClick={() => switchMode('compact')}>
    <Icon name="down" size={15} />
  </button>;
  const showBodyPreview = (anchor: HTMLButtonElement, item: Entry, occurrence: Occurrence | null, explicit = false) => {
    const generation = snapshot?.generation;
    if (generation === undefined || eventDrag.active || (!explicit && previewTrigger)) return;
    clearTimeout(previewTimer.current);
    const show = () => {
      if (!anchor.isConnected || modeRef.current !== 'peek' || openingWindow.current ||
          currentState.current?.generation !== generation) return;
      setBodyPreview({ id: item.id, generation, originalDate: occurrence?.originalDate,
        ...bodyPreviewPlacement(anchor, explicit), trigger: explicit ? anchor : undefined });
    };
    if (explicit) show();
    else previewTimer.current = setTimeout(show, 360);
  };
  const hideBodyPreview = () => {
    if (previewTrigger) return;
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      if (!previewSurface.current?.matches(':hover, :focus-within')) setBodyPreview(value => value?.trigger ? value : null);
    }, 160);
  };
  const previewItem = bodyPreview?.generation === snapshot?.generation && activeItems.find(item => item.id === bodyPreview?.id);
  const previewOccurrence = previewItem && bodyPreview?.originalDate ? occurrenceFor(previewItem, bodyPreview.originalDate) : null;
  const previewValid = Boolean(previewItem && (!bodyPreview?.originalDate || previewOccurrence));
  useEffect(() => {
    if (!bodyPreview || previewValid) return;
    if (bodyPreview.trigger) dismissBodyPreview();
    else closeBodyPreview();
    if (bodyPreview.trigger) setStatus(bodyPreview.generation === snapshot?.generation ? '这张纸笺或本期排期已发生变化。' : '资料库已切换。');
  }, [bodyPreview, previewValid, snapshot?.generation]);
  const readerWrite = usePaperReaderCompletion({ dispatch, snapshotRef: currentState,
    targetKey: bodyPreview && previewTrigger ? `${bodyPreview.generation}:${readerAnchorKey(bodyPreview.id, bodyPreview.originalDate)}` : null });
  const completePreview = () => {
    const latest = currentState.current;
    if (!bodyPreview || bodyPreview.generation !== latest?.generation) return;
    const item = latest.data.items.find(value => value.id === bodyPreview.id && !value.archived && !value.trashed);
    const occurrence = item && bodyPreview.originalDate ? occurrenceFor(item, bodyPreview.originalDate) : null;
    if (item?.kind !== 'task' || (bodyPreview.originalDate && !occurrence) || (!occurrence && item.schedule)) return;
    const done = previewOccurrence?.done ?? (previewItem ? previewItem.done : false);
    if (done !== (occurrence?.done ?? item.done)) return;
    void readerWrite.complete({ type: 'setDone', id: item.id, date: occurrence?.originalDate, done: !done }, latest.generation);
  };
  const paperPreview = bodyPreview && previewItem ? <Suspense fallback={<div className="paper-reader-loading" style={{ padding: '14px', color: 'var(--muted)' }}>正在载入正文…</div>}><LazyPaperReader entry={previewItem} occurrence={previewOccurrence}
    categoryLabel={categories.find(category => category.id === previewItem.categoryId)?.name}
    titleId="island-paper-reader-title" closeButtonRef={previewCloseButton} onClose={dismissBodyPreview}
    readOnlyPreview={!previewTrigger} busy={readerWrite.busy} feedback={readerWrite.feedback}
    allItems={activeItems}
    onOpenWikiLink={targetTitle => {
      const latest = currentState.current;
      if (!latest) return;
      const hit = resolveWikiTarget(targetTitle, latest.data.items, previewItem.id);
      if (hit) {
        void openWorkbench(hit.id, undefined, undefined, latest.generation);
      } else {
        setStatus(`未找到名为「${targetTitle}」的纸笺`);
      }
    }}
    onEdit={() => { void handoffToWindow(async () => {
      const generation = validateEntryHandoff(previewItem.id, bodyPreview.originalDate, bodyPreview.generation);
      await api.openNoteWindow(previewItem.id, generation);
    }); }}
    onAdjustSchedule={(previewOccurrence || !previewItem.schedule) ?
      () => openWorkbench(previewItem.id, bodyPreview.originalDate, 'schedule', bodyPreview.generation) : undefined}
    onCompletion={previewItem.kind === 'task' && (previewOccurrence || !previewItem.schedule) ? completePreview : undefined} /></Suspense> : null;
  const currentBody = peekSubject && <section className="island-feed-current" aria-label={focusVisible ? '专注计时' : '当前纸笺'}>
    <div className="island-overview" data-island-motion-part>
      <div className="island-current">
        <button type="button" className="island-current-title" onPointerEnter={event => showBodyPreview(event.currentTarget, peekSubject, peekOccurrence)}
          onPointerLeave={hideBodyPreview} onFocus={event => showBodyPreview(event.currentTarget, peekSubject, peekOccurrence)} onBlur={hideBodyPreview}
          onClick={() => openWorkbench(peekSubject.id, peekOccurrence?.originalDate)}>{islandTextTitle(peekSubject.text).text}</button>
        <small className="island-current-state"><i aria-hidden="true" />{focusVisible ? focusStatus : '当前纸笺'}</small>
      </div>
      {focusVisible && <div className="island-focus-readout"><span className="island-focus" aria-label="剩余专注时间">{clockLabel(remaining)}</span></div>}
    </div>
    {focusVisible && <div className="island-progress" data-paused={focus?.status === 'paused' || undefined} role="progressbar" aria-label="专注进度" aria-valuemax={total} aria-valuenow={total - remaining} data-island-motion-part>
      <span style={{ transform: `scaleX(${total > 0 ? (total - remaining) / total : 0})` }} />
    </div>}
    {(canCompletePeek || activeReminder || postponed) && <div className="island-quick-actions" data-island-motion-part>
      {canCompletePeek && <button className="primary-button" aria-label={peekDone ? '撤销本次完成' : '完成本次'}
        onClick={() => { void toggleRowDone(peekSubject, peekOccurrence); }}>
        <Icon name="check" size={14} />{peekDone ? '撤销本次完成' : '完成本次'}</button>}
      {activeReminder && <button className="plain-button island-secondary" onClick={() => { void snooze(); }}>
        <Icon name="clock" size={14} />推迟 15 分钟</button>}
      {!activeReminder && postponed && <span className="island-postponed" role="status">
        {sidePeek ? <StitchIcon name="clock" size={14} /> : <Icon name="clock" size={15} />}已推迟至 <time dateTime={postponed.toISOString()}>{dateKey(postponed) === today ? '' : `${postponed.getMonth() + 1}/${postponed.getDate()} `}{postponed.toTimeString().slice(0, 5)}</time></span>}
    </div>}
  </section>;
  const reminderBody = peekReminder && peekCountdown && <button type="button" className="island-reminder-preview" data-urgent={peekCountdown.urgent || undefined}
    data-island-motion-part onClick={() => openWorkbench(peekReminder.item.id, peekReminder.originalDate)}>
    <Icon name="bell" size={15} />
    <small>下个提醒</small>
    <span className="island-reminder-preview-title">{islandTextTitle(peekReminder.item.text).text}</span>
    <time dateTime={peekReminder.at.toISOString()}>{formatReminderTime(peekReminder.at)}</time>
    <strong>还有 {peekCountdown.value}</strong>
  </button>;
  function renderFeedRow({ item, occurrence, deadline }: FeedRow, sortable: boolean, orderIndex?: number, afterId?: string, beforeId?: string) {
    const original = occurrence?.originalDate;
    const heading = islandTextTitle(item.text);
    const title = heading.text;
    const rawExcerpt = islandTextExcerpt(item.text, heading.bodyStart)[0];
    const bodyText = item.text.slice(heading.bodyStart);
    const mdImageCount = item.bodyFormat === 'markdown' ? countMarkdownImages(bodyText) : 0;
    const cleanMdSummary = item.bodyFormat === 'markdown' ? markdownToPlainSummary(bodyText, 88) : '';
    const excerpt = item.bodyFormat === 'markdown' ? undefined : rawExcerpt;
    const displayMdExcerpt = item.bodyFormat === 'markdown'
      ? (cleanMdSummary || (mdImageCount > 0 ? `[图片 ×${mdImageCount}]` : ''))
      : '';
    const match = filteringFeed ? paperMatchExcerpt(item, title, paperQuery) : undefined;
    const actual = occurrence ? effectiveReminderAt(item, occurrence, snapshot?.reminders.receipts ?? []) : null;
    const reminderDate = actual ? dateKey(actual) : null;
    const reminderTime = actual?.toTimeString().slice(0, 5);
    const dateLabel = (date: string) => date === today ? '今日' : date.slice(5).replace('-', '/');
    const reminded = Boolean(occurrence?.time && scheduledReminderEnabled(item, occurrence));
    const deferred = occurrence && reminderDate && reminderTime && (reminderDate !== occurrence.date || reminderTime !== occurrence.time);
    const shifted = occurrence && original !== occurrence.date;
    const inFocus = focus?.status === 'running' && item.id === peekSubject?.id && original === peekDate;
    const done = occurrence?.done ?? item.done;
    const nextOccurrence = nextOccurrenceAfterCompletion(occurrence, today);
    const priority = entryPriority(item);
    const alert = !done && (deadline === 'overdue' || deadline === 'soon') ? deadlineLabels[deadline] : null;
    const priorityLabel = !done && priority !== 'normal' ? priorityLabels[priority] : null;
    const label = alert ?? priorityLabel ?? (!done && inFocus ? '进行中' : null);
    const rowKey = `${item.id}:${original ?? ''}`;
    return <div className="island-event" key={rowKey} data-focus={inFocus || undefined}
      {...(sortable ? eventDrag.row(item.id, rowKey) : {})}
      data-priority={priority !== 'normal' ? priority : undefined} data-deadline={deadline} data-done={done || undefined}>
      <input type="checkbox" checked={done} aria-label={`${done ? '撤销完成' : '完成纸笺'}：${title}`}
        title={done ? '撤销完成' : shifted ? `完成本次（原期 ${original}）` : '标记为完成'}
        onChange={() => { void toggleRowDone(item, occurrence); }} />
      <button type="button" onClick={() => openWorkbench(item.id, original)}
        onPointerEnter={event => showBodyPreview(event.currentTarget, item, occurrence)} onPointerLeave={hideBodyPreview}
        onFocus={event => showBodyPreview(event.currentTarget, item, occurrence)} onBlur={hideBodyPreview}>
        {heading.end ? <StyledText text={item.text} textStyles={item.textStyles} start={heading.start} end={heading.end} /> : title}
      </button>
      <div className="island-event-labels">
        {orderIndex !== undefined && <OrderGrip id={item.id} name={title} before={beforeId ?? visiblePendingIds[orderIndex - 1]}
          after={afterId} saving={orderSaving} drag={eventDrag} move={moveEvent} />}
        <button type="button" className="island-event-preview" title="查看正文" aria-label={`查看正文：${title}`}
          data-island-reader-target={rowKey} aria-haspopup="dialog"
          onKeyDown={navigateFeedMatches}
          onClick={event => showBodyPreview(event.currentTarget, item, occurrence, true)}>
          <Icon name="note" size={15} />
        </button>
      </div>
      {(label || occurrence || excerpt || displayMdExcerpt || match) && <div className="island-event-detail">
        {label && <small className={alert ? 'island-deadline-label' : priorityLabel ? 'island-priority' : 'island-event-active'}
          title={alert && priorityLabel ? `${alert} · ${priorityLabel}` : undefined}>
          {label}{alert && priorityLabel && <span className="sr-only">，{priorityLabel}</span>}
        </small>}
        {occurrence && <span className="island-event-time">
            <time dateTime={occurrence.time ? `${occurrence.date}T${occurrence.time}` : occurrence.date}>
              <span>{dateLabel(occurrence.date)}</span> {occurrence.time ?? '全天'}
            </time>
            {occurrence.time && !done && <span className={reminded ? 'island-event-remind-on' : 'island-event-remind-off'}
              title={reminded ? '已开启到点弹窗提醒' : '仅设截止时间，未开启弹窗提醒'}
              aria-label={reminded ? '已开启到点提醒' : '未开启到点提醒'}>
              <Icon name={reminded ? 'bell' : 'bellOff'} size={11} />
            </span>}
            {shifted && <span className="island-event-original">原 {original?.slice(5).replace('-', '/')}</span>}
            {deferred && <span className="island-event-reminder-delay">{dateLabel(reminderDate)} {reminderTime} 提醒</span>}
            {nextOccurrence && <time className="island-event-next" dateTime={`${nextOccurrence.date}${nextOccurrence.time ? `T${nextOccurrence.time}` : ''}`}>
              下次 {nextOccurrence.date.slice(0, 4) === today.slice(0, 4) ? dateLabel(nextOccurrence.date) : nextOccurrence.date} {nextOccurrence.time ?? '全天'}
            </time>}
          </span>}
        {match ? <span className="island-event-excerpt">{match.before}<mark>{match.hit}</mark>{match.after}</span>
          : displayMdExcerpt ? <span className="island-event-excerpt">{displayMdExcerpt}</span>
          : excerpt && <span className="island-event-excerpt"><StyledText text={item.text}
          textStyles={item.textStyles} start={excerpt.start} end={excerpt.end} /></span>}
      </div>}
    </div>;
  }
  const panelBackground = mode === 'peek' ? settings?.backgroundImage : undefined;
  const resizeEnabled = Boolean(api.isDesktop && mode === 'peek' && snapshot && !captureInPanel && !categoryForm && !categoryDirectoryOpen && !previewTrigger);
  const resizeProps = resizeEnabled && snapshot ? {
    dock,
    generation: snapshot.generation,
    workspace: snapshot.workspace,
    revision: snapshot.revision,
    preferred: [settings?.islandPanelWidth ?? defaultPanelWidth(dock), settings?.islandPanelHeight ?? islandPanelHeightRange.default] as [number, number],
    onSave: async ([width, height]: [number, number]) => (await dispatch({ type: 'resizePaperPanel', width, height }, snapshot.generation)).revision,
    onError: report,
    onActivity: (active: boolean) => {
      resizingPanel.current = active;
      if (active) { closeBodyPreview(); cancelLeave(); }
      else if (islandSurface.current && !islandSurface.current.matches(':hover')) schedulePeekCollapse();
    },
  } : undefined;
  const resizeEdges = resizeProps && <PanelResizeEdges key={`${snapshot!.generation}:${dock}:edges`} {...resizeProps} />;
  const panelMotionReduced = reducedMotion || (islandMotion === 'off' && (dock !== 'float' || mode !== 'compact'));
  return <main ref={islandSurface} data-island-motion-surface className={`island ${mode} dock-${dock}${sidePeek ? ' island-side-peek' : ''}${panelMotionReduced ? ' motion-reduced' : ''}`}
    data-drop-active={dropActive || undefined} data-capture-layout={mode === 'capture' ? captureLayout : undefined}
    data-edge-strip={mode === 'compact' && edgeStrip ? 'true' : undefined}
    data-liquid-edge={mode === 'compact' && liquidEdge ? 'true' : undefined}
    data-real-backdrop={Boolean(realBackdropLayer) || undefined}
    data-hover-paused={hoverPaused || undefined}
    data-click-through={clickThrough || undefined}
    data-peek-layout={mode === 'peek' ? peekLayout : undefined} data-island-content={content}
    data-review-no-time={unresolvedTime || undefined}
    style={{ ...islandThemeStyle(islandTheme, islandPalette, paintOpacity), '--material-alpha': `${paintOpacity}%`,
      '--island-ball-size': `${settings?.floatingIslandSize ?? floatingIslandSizeRange.default}px` } as CSSProperties}
    data-surface-translucent={paintOpacity < 100 || undefined}
    data-theme={islandTheme} data-tone={islandThemeTone(islandTheme, islandPalette)} data-compact-content={compactContent} data-motion={islandMotion} data-expand-trigger={expandTrigger}
    aria-label={mode === 'peek' ? '悬笺纸笺面板' : mode === 'capture' ? '悬笺快记' : dock === 'float' ? '悬笺球' : '悬笺纸笺岛'}
    data-testid="app" data-expanded={mode === 'peek' || mode === 'capture'} data-mode={mode}
    data-surface-target={mode === 'floatMenu' ? undefined : surface}
    data-surface={paintMaterial} data-material={paintMaterial} data-material-reason={realBackdropLayer ? 'real-backdrop-blur' : 'native-backdrop-disabled'}
    onMouseEnter={() => {
      if (mode === 'peek') waitingForPanelPointer.current = false;
      cancelLeave();
    }}
    onMouseMove={() => {
      if (mode === 'peek') waitingForPanelPointer.current = false;
      const edge = topEdge.current;
      if (!edge || requestedMode.current !== 'compact') return;
      cancelLeave();
      if (edge.pointerAck !== 'idle') return;
      edge.pointerAck = 'pending';
      void api.ackTopIslandPointer(edge.epoch).then(
        ready => { edge.pointerAck = ready ? 'ready' : 'idle'; },
        reason => { edge.pointerAck = 'idle'; report(reason); },
      );
    }}
    onMouseLeave={() => {
      clearTimeout(hover.current);
      if (dock === 'top' && mode === 'compact' && settings?.topIslandAutoHide && !settings?.edgeStrip && topEdge.current) {
        scheduleTopEdgeCollapse(topEdge.current.epoch);
        return;
      }
      // 展开请求等待原生窗口变更时，鼠标也可能已经移出了胶囊。
      if (!eventDrag.active) schedulePeekCollapse();
    }}
    onDragOver={event => {
      if (captureLocked || eventDrag.active) return;
      const types = event.dataTransfer?.types;
      if (!types || (!types.includes('text/uri-list') && !types.includes('text/plain') && !types.includes('Files'))) return;
      event.preventDefault();
      if (!dropActive) setDropActive(true);
    }}
    onDragLeave={event => {
      if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget as Node)) {
        setDropActive(false);
      }
    }}
    onDrop={event => {
      setDropActive(false);
      if (eventDrag.active) return;
      const transfer = event.dataTransfer;
      if (!transfer) return;
      const hasExternal = transfer.files.length > 0 || transfer.types.includes('text/uri-list') || transfer.types.includes('text/plain');
      if (!hasExternal) return;
      event.preventDefault();
      if (transfer.files.length > 0 || captureLocked || !currentState.current) return;
      const uriLine = transfer.getData('text/uri-list')
        .split(/\r?\n/u)
        .map(line => line.trim())
        .find(line => line && !line.startsWith('#')) ?? '';
      const plain = transfer.getData('text/plain');
      const linkRef = pastedReference(uriLine) ?? pastedReference(plain);
      if (linkRef) {
        appendReferences([linkRef]);
        if (!captureInPanel) switchRef.current('capture', true);
        return;
      }
      const droppedText = plain.trim();
      if (!droppedText) return;
      clearReview();
      const current = draftRef.current;
      const merged = current.text.trim() ? `${current.text.trimEnd()}\n${droppedText}` : droppedText;
      changeDraft({ ...current, text: merged.slice(0, 20000) });
      if (!captureInPanel) switchRef.current('capture', true);
      requestAnimationFrame(() => editor.current?.focus());
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (mode === 'peek' && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.key.toLowerCase() === 'k' &&
          !captureInPanel && !categoryForm) {
        const target = event.target as HTMLElement | null;
        if (!target?.closest('input, textarea, .cm-editor')) {
          event.preventDefault();
          void api.openQuickFind();
          return;
        }
      }
      if (mode === 'peek' && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.key.toLowerCase() === 'f' &&
          !captureInPanel && !categoryDirectoryOpen && !categoryForm && !previewTrigger && feedCount > 0) {
        event.preventDefault();
        openFeedSearch();
        return;
      }
      if (event.key === 'Escape' && !categoryForm) {
        event.preventDefault();
        if (panelDrag.cancel()) return;
        if (captureSavePending) { report(pendingCaptureMessage); return; }
        if (eventDrag.active) { eventDrag.end(); return; }
        if (toolsOpen) { setToolsOpen(false); return; }
        if (bodyPreview) { dismissBodyPreview(); return; }
        if (feedSearch !== null) { closeFeedSearch(); return; }
        if (categoryPanel && !savingCategory) { closeCategory(); return; }
        if (captureInPanel) { void closeInlineCapture(); return; }
        if (mode === 'floatMenu') {
          if (floatDesignPicker && !applyingFloatDesign) { setFloatDesignPicker(false); return; }
          restoreBallFocus.current = true;
        }
        switchMode('compact');
      }
    }}>
    {mode === 'compact' ? dock === 'float' ? <FloatingIslandButton pendingTaskCount={floatingPendingCount} totalCount={visiblePending.length}
      loadIssue={!snapshot ? (error || null) : null}
      upcoming={floatingUpcoming} activity={floatingActivity}
      subject={floatingTitle} captionLabel={summaryCompact ? undefined : compactBallCaptionLabel}
      tipCard={spiritActive ? (spiritTaskHoverTipCard ?? idleSpiritTipCard) : floatingTipCard} proactiveTipCard={proactiveSpiritTipCard}
      material={paintMaterial} surfaceOpacity={paintOpacity} skin={settings?.floatingIslandStyle ?? 'paper'}
      spirit={Boolean(settings?.floatingBallSpirit)} spiritAccessory={settings?.spiritAccessory} backdropLayer={realBackdropLayer}
      externalDrowsy={spiritActive && api.isDesktop ? systemDrowsy : undefined}
      moodOverride={activeSpiritSpeech?.mood}
      onSpiritPet={spiritActive ? () => triggerSpiritPet(false) : undefined}
      display={floatingDisplay} onResize={resizeBall} diameter={settings?.floatingIslandSize ?? floatingIslandSizeRange.default}
      design={ballDesign} shellMotion={settings && activeBallShell(settings)} scenario={ballScenario} appearance={ballDesign ? ballDesign.legacyAppearance : settings?.floatingBallAppearance}
      shape={effectiveFloatingShape} feedbackKey={floatingMotion.feedbackKey} celebrateKey={celebrateKey} celebrateAt={celebrateAt} motionEnabled={ballMotionEnabled}
      onInteractionChange={floatingMotion.onInteractionChange}
      onQuickActions={() => {
        if (requestedMode.current !== 'compact' || openingWindow.current) return;
        setStatus('');
        setSwitchedFloatDesignKey(null);
        setFloatDesignPicker(false);
        switchMode('floatMenu', true);
      }}
      onQuickCapture={() => {
        if (requestedMode.current !== 'compact' || openingWindow.current) return;
        openInlineCapture();
      }}
      generation={snapshot?.generation} onError={reason => {
        if (requestedMode.current === 'compact' && modeRef.current === 'compact') report(reason);
      }}
      onExpand={() => {
        if (modeRef.current === 'compact' && requestedMode.current === 'compact' && !openingWindow.current) switchMode('peek', true);
      }} /> : <div className="island-compact-surface"
      data-edge-strip={edgeStrip ? 'true' : undefined}
      data-liquid-edge={liquidEdge ? 'true' : undefined}
      data-real-backdrop={Boolean(realBackdropLayer) || undefined}
      style={liquidGeometry ? { clipPath: `url(#${liquidClipId})` } : undefined}
      onContextMenu={event => {
        if (expandTrigger !== 'hover') return;
        event.preventDefault();
        toggleHoverPaused();
      }}
      onWheel={event => {
        if (dock !== 'top' || edgeStrip || Math.abs(event.deltaY) < 4) return;
        event.preventDefault();
        setCompactGlance(current => cycleCompactGlance(current, event.deltaY));
      }}>
      {liquidGeometry && <>
        <svg className="island-liquid-defs" width="0" height="0" aria-hidden="true">
          <defs>
            <clipPath id={liquidClipId} clipPathUnits="objectBoundingBox">
              <path d={liquidGeometry.clipPath} />
            </clipPath>
          </defs>
        </svg>
        <svg className="island-liquid-rim" viewBox={`0 0 ${liquidGeometry.width} ${liquidGeometry.height}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={liquidGeometry.strokePath} vectorEffect="non-scaling-stroke" />
        </svg>
      </>}
      {realBackdropLayer}
      {edgeStrip ? <button className="island-capsule island-edge-strip-button" type="button" data-testid="capsule" aria-expanded={false}
        aria-label={`${capsuleLabel}${hoverPaused ? '（悬停展开已暂停）' : ''}，展开纸笺面板`}
        title={hoverPaused ? `${capsuleLabel}（已暂停悬停展开，单击展开、右键恢复）` : `${capsuleLabel}（悬停或单击展开）`}
        data-active={Boolean(glanceActivity || compactSubject) || undefined}
        data-urgent={glanceActivity?.urgent || compactOverdue || undefined}
        data-paused={hoverPaused || undefined}
        onMouseEnter={() => { if (!topEdge.current?.waitingForMotion) armCompactHover(); }}
        onMouseLeave={() => clearTimeout(hover.current)}
        onClick={event => switchMode('peek', true, event.detail > 0)}>
        <i className="island-edge-strip-bar" aria-hidden="true" />
      </button> : <>
      <button className="island-capsule" type="button" data-testid="capsule" aria-expanded={false}
        aria-label={`${compactGlanceText ? `${compactGlanceText.tag}：${compactGlanceText.text}` : capsuleLabel}${hoverPaused ? '（悬停展开已暂停）' : ''}，展开纸笺面板`}
        title={hoverPaused ? '悬停展开已暂停（单击展开，右键或托盘可恢复悬停）' : dock === 'top' ? '滚轮可切换待办 / 今日进度 / 公农历，右键可暂停悬停展开' : '右键可暂停悬停展开'}
        onMouseEnter={() => { if (!topEdge.current?.waitingForMotion) armCompactHover(); }}
        onMouseMove={event => {
          if (!topEdge.current?.waitingForMotion || event.clientY < 6) return;
          topEdge.current.waitingForMotion = false;
          armCompactHover();
        }}
        onMouseLeave={() => clearTimeout(hover.current)}
        onClick={event => switchMode('peek', true, event.detail > 0)}>
        {dock === 'top' ? <i className="island-capsule-indicator" aria-hidden="true" data-island-motion-part
          data-paused={hoverPaused || undefined}
          data-active={Boolean(glanceActivity || compactSubject) || undefined} data-urgent={glanceActivity?.urgent || compactOverdue || undefined} />
          : <><span className="island-edge-arrow" data-direction={dock === 'left' ? 'right' : 'left'} aria-hidden="true" data-island-motion-part><StitchIcon name="down" size={15} /></span><i className="island-bookmark" aria-hidden="true" data-island-motion-part /></>}
        {dock === 'top' ? <span className="island-capsule-subject" data-island-motion-part>
          {compactGlanceText ? <>
            <small className="island-capsule-glance-tag">{compactGlanceText.tag}</small>
            <span className="island-capsule-text">{compactGlanceText.text}</span>
          </> : <>
            <span className="island-capsule-text">{compactText}</span>
            {compactCountdown && <time className="island-deadline-countdown" dateTime={compactDueAt?.toISOString()}
              data-urgent={compactCountdown.urgent || undefined}>还有 {compactCountdown.value}</time>}
            {compactDateStatus && <span className="island-capsule-deadline" data-overdue={compactOverdue || undefined}>{compactDateStatus}</span>}
            {glanceActivity?.kind === 'focus' && <>
              {!summaryCompact && <small className="island-capsule-state">{glanceActivity.label}</small>}
              <span className="island-capsule-meta">{glanceActivity.value}</span>
            </>}
            {glanceActivity?.progress !== undefined && <span className="island-capsule-progress" aria-hidden="true"
              data-urgent={glanceActivity.urgent || undefined}>
              <i style={{ width: `${Math.round(glanceProgress * 100)}%` }} />
            </span>}
          </>}
          {hoverPaused && <small className="island-capsule-paused" aria-hidden="true">长关</small>}
          <span className="island-capsule-chevron" aria-hidden="true"><Icon name="down" size={13} /></span>
        </span> : <span className="island-side-readout" data-island-motion-part>
          <span className="island-capsule-text">{compactText}</span>
          {glanceActivity && <small className="island-side-timer" data-activity={glanceActivity.kind}
            data-urgent={glanceActivity.urgent || undefined}>{glanceActivity.compactValue}</small>}
        </span>}
      </button>
      {dock === 'top' && !compactGlanceText && !summaryCompact && compactSubject && canComplete && <button type="button" className="island-compact-done" data-island-motion-part
        aria-label={compactDone ? '撤销本次完成' : '完成本次'} title={compactDone ? '撤销本次完成' : '完成本次'} aria-pressed={compactDone}
        onClick={() => { void toggleRowDone(compactSubject, compactOccurrence); }}>
        <Icon name="check" size={13} /><span>{compactDone ? '已完成' : '完成'}</span>
      </button>}
      </>}
    </div> : mode === 'floatMenu' ? <div className="island-float-menu" role="menu"
      data-design-picker={floatDesignPicker || undefined}
      aria-label={floatDesignPicker ? '切换球面方案' : '悬笺球快捷操作'}
      onKeyDown={event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const actions = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const current = actions.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 :
          (current + (event.key === 'ArrowUp' ? -1 : 1) + actions.length) % actions.length;
        actions[next]?.focus();
      }}>
      {floatDesignPicker ? <>
        <header className="island-float-picker-head">
          <button ref={firstFloatAction} type="button" className="island-float-picker-back" role="menuitem"
            aria-label="返回快捷操作" tabIndex={-1} disabled={applyingFloatDesign}
            onClick={() => { setSwitchedFloatDesignKey(null); setFloatDesignPicker(false); }}>
            <Icon name="back" size={13} /><span>返回</span>
          </button>
          <strong className="island-float-picker-title" aria-hidden="true">切换球面</strong>
        </header>
        {showFeedback && <small className="island-float-picker-feedback" role={feedbackRole} title={showFeedback}>{showFeedback}</small>}
        <div className="island-float-picker-list">
          {savedBallDesigns.length > 0 && <div className="island-float-picker-group-label" aria-hidden="true">我的方案</div>}
          {savedBallDesigns.map(({ id, design }) => {
            const active = Boolean(settings?.activeBallDesign?.id === id && ballDesign && sameBallDesign(ballDesign, design));
            const justApplied = switchedFloatDesignKey === `saved:${id}`;
            const previewShape = design.base?.shape ?? floatingShape;
            return <button key={id} type="button" role="menuitemradio" tabIndex={-1}
              aria-checked={active} aria-label={design.name} title={design.name}
              data-just-applied={justApplied || undefined}
              disabled={applyingFloatDesign}
              onClick={() => { void applyFloatDesign({ type: 'applyBallDesign', id }, `saved:${id}`); }}>
              <span className="island-float-menu-preview" data-shape={previewShape} aria-hidden="true">
                <span className="island-ball-surface" data-shape={previewShape}
                  data-surface={design.base?.material ?? paintMaterial}
                  data-ball-style={design.base?.style ?? 'paper'}
                  data-design-surface={design.base?.showSurface === false ? 'artwork' : undefined}>
                  <FloatingBallFace value="" count={0} shape={previewShape} display="smart" design={design}
                    appearance={design.legacyAppearance} motionEnabled={false} surfaceOpacity={design.base?.opacity ?? paintOpacity} />
                </span>
              </span>
              <span className="island-float-menu-name">{design.name}</span>
              {(justApplied || active) && <span className="island-float-menu-badge" data-applied={justApplied || undefined} aria-hidden="true">
                <Icon name="check" size={12} />{justApplied ? '已启用' : '当前'}
              </span>}
            </button>;
          })}
          <div className="island-float-picker-group-label" aria-hidden="true">互动表情</div>
          <button type="button" role="menuitemcheckbox" tabIndex={-1}
            aria-checked={Boolean(settings?.floatingBallSpirit)}
            aria-label="灵动双眼（纸灵）"
            disabled={!snapshot || !settings || applyingFloatDesign}
            onClick={async () => {
              if (!snapshot || !settings) return;
              const nextSpirit = !settings.floatingBallSpirit;
              const updated = await dispatch({ type: 'setSettings', settings: { ...settings, floatingBallSpirit: nextSpirit } }, snapshot.generation);
              if (updated.saveError) { report(updated.saveError); return; }
              setSwitchedFloatDesignKey(nextSpirit ? 'spirit:on' : 'spirit:off');
            }}>
            <span className="island-float-menu-preview" data-shape={floatingShape} aria-hidden="true">
              <span className="island-ball-surface" data-shape={floatingShape} data-surface={paintMaterial} data-ball-style={settings?.floatingIslandStyle ?? 'paper'} data-spirit="true">
                <FloatingBallFace value="" count={0} shape={floatingShape} display="smart" motionEnabled={false} surfaceOpacity={paintOpacity} spirit spiritAccessory={settings?.spiritAccessory} />
              </span>
            </span>
            <span className="island-float-menu-name">灵动双眼（纸灵）</span>
            {settings?.floatingBallSpirit && <span className="island-float-menu-badge" data-applied={switchedFloatDesignKey === 'spirit:on' || undefined} aria-hidden="true">
              <Icon name="check" size={12} />{switchedFloatDesignKey === 'spirit:on' ? '已开启' : '开启'}
            </span>}
          </button>
          {savedBallDesigns.length > 0 && <div className="island-float-picker-group-label" aria-hidden="true">内置形态</div>}
          {floatingIslandShapes.map(([shape, name]) => {
            const active = !ballDesign && !settings?.floatingBallAppearance && floatingShape === shape;
            const justApplied = switchedFloatDesignKey === `builtin:${shape}`;
            const style = ballDesign || settings?.floatingBallAppearance ? 'paper' : settings?.floatingIslandStyle ?? 'paper';
            const fullLabel = `内置 · ${name}`;
            return <button key={shape} type="button" role="menuitemradio" tabIndex={-1}
              aria-checked={active} aria-label={fullLabel} title={fullLabel}
              data-just-applied={justApplied || undefined}
              disabled={applyingFloatDesign}
              onClick={() => { void applyFloatDesign({ type: 'applyBuiltinBallDesign', shape, style }, `builtin:${shape}`); }}>
              <span className="island-float-menu-preview" data-shape={shape} aria-hidden="true">
                <span className="island-ball-surface" data-shape={shape} data-surface={paintMaterial} data-ball-style={style}>
                  <FloatingBallFace value="" count={0} shape={shape} display="smart" motionEnabled={false} surfaceOpacity={paintOpacity} />
                </span>
              </span>
              <span className="island-float-menu-name">{fullLabel}</span>
              {(justApplied || active) && <span className="island-float-menu-badge" data-applied={justApplied || undefined} aria-hidden="true">
                <Icon name="check" size={12} />{justApplied ? '已启用' : '当前'}
              </span>}
            </button>;
          })}
        </div>
        <footer className="island-float-picker-foot">
          {(() => {
            const isDefaultCircle = !ballDesign && !settings?.floatingBallAppearance && floatingShape === 'circle' && (settings?.floatingIslandStyle ?? 'paper') === 'paper';
            const justReset = switchedFloatDesignKey === 'reset:default';
            return <button type="button" className="island-float-picker-reset" role="menuitem"
              aria-label="恢复默认圆球" tabIndex={-1} disabled={applyingFloatDesign}
              data-active={isDefaultCircle || undefined} data-just-applied={justReset || undefined}
              onClick={() => { void applyFloatDesign({ type: 'restoreDefaultBallDesign' }, 'reset:default'); }}>
              <Icon name="restore" size={13} />
              <span>恢复默认圆球</span>
              {(justReset || isDefaultCircle) && <span className="island-float-menu-badge" data-applied={justReset || undefined} aria-hidden="true">
                {justReset ? '已恢复' : '默认'}
              </span>}
            </button>;
          })()}
        </footer>
      </> : <>
      <button ref={firstFloatAction} type="button" role="menuitem" tabIndex={-1} onClick={openInlineCapture}><Icon name="plus" size={15} />快记</button>
      <button type="button" role="menuitem" tabIndex={-1} title={!summaryCompact && compactSubject ? islandTextTitle(compactSubject.text).text : undefined}
        disabled={!canComplete || compactDone} onClick={async () => {
          if (!compactSubject || requestedMode.current !== 'floatMenu') return;
          if (await toggleRowDone(compactSubject, compactOccurrence) && requestedMode.current === 'floatMenu') {
            restoreBallFocus.current = true;
            switchMode('compact');
          }
        }}><Icon name="check" size={15} />完成首项</button>
      <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => { void handoffToWindow(() => api.openWorkbenchSection('settings')); }}><StitchIcon name="gear" size={15} />偏好设置</button>
      <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => { setStatus(''); setSwitchedFloatDesignKey(null); setFloatDesignPicker(true); }}><Icon name="note" size={15} />切换球面方案</button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={!snapshot || !settings || applyingFloatDesign}
        onClick={async () => {
          if (!snapshot || !settings || requestedMode.current !== 'floatMenu') return;
          const index = floatingIslandDisplays.findIndex(([key]) => key === floatingDisplay);
          const next = floatingIslandDisplays[(index + 1) % floatingIslandDisplays.length][0];
          const updated = await dispatch({ type: 'setSettings', settings: { ...settings, floatingIslandDisplay: next } }, snapshot.generation);
          if (updated.saveError) { report(updated.saveError); return; }
          if (requestedMode.current === 'floatMenu') {
            restoreBallFocus.current = true;
            switchMode('compact');
          }
        }}>
        <Icon name="clock" size={15} /><span>显示：{floatingIslandDisplays.find(([key]) => key === floatingDisplay)?.[1] ?? '智能摘要'}</span>
      </button>
      {(() => {
        const focusMinutes = settings?.focusDurationMinutes ?? 25;
        const quickFocusEntry = focusTarget ?? visiblePending[0]?.item ?? snapshot?.data.items.find(item => !item.archived && !item.trashed);
        const focusActive = focus?.status === 'running' || focus?.status === 'paused';
        return <button type="button" role="menuitem" tabIndex={-1}
          disabled={(!focusActive && !quickFocusEntry) || applyingFloatDesign}
          title={!focusActive && !quickFocusEntry ? '先创建一张纸笺即可一键专注' : undefined}
          onClick={async () => {
            if (!snapshot || requestedMode.current !== 'floatMenu') return;
            try {
              if (focusActive) {
                await api.focusControl('finish', undefined, undefined, snapshot.generation);
              } else if (quickFocusEntry) {
                await api.focusControl('start', quickFocusEntry.id, focusMinutes * 60, snapshot.generation);
              }
              restoreBallFocus.current = true;
              switchMode('compact');
            } catch (reason) {
              report(reason);
            }
          }}>
          <Icon name="hourglass" size={15} />{focusActive ? '结束当前专注' : `一键专注 ${focusMinutes} 分钟`}
        </button>;
      })()}
      {settings?.floatingBallSpirit && (() => {
        const spiritLabel = resolveSpiritName(settings.spiritName);
        return <>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
            triggerSpiritPet(true);
            restoreBallFocus.current = true;
            switchMode('compact');
          }}><Icon name="spark" size={15} />和{spiritLabel}打招呼</button>
          <button type="button" role="menuitem" tabIndex={-1} disabled={!snapshot || !settings || applyingFloatDesign}
            onClick={async () => {
              if (!snapshot || !settings || requestedMode.current !== 'floatMenu') return;
              const nextMuted = !settings.spiritProactiveMuted;
              const updated = await dispatch({ type: 'setSettings', settings: { ...settings, spiritProactiveMuted: nextMuted } }, snapshot.generation);
              if (updated.saveError) { report(updated.saveError); return; }
              restoreBallFocus.current = true;
              switchMode('compact');
            }}><Icon name={settings.spiritProactiveMuted ? 'bellOff' : 'bell'} size={15} />{settings.spiritProactiveMuted ? `恢复${spiritLabel}冒泡` : `静音${spiritLabel}冒泡`}</button>
        </>;
      })()}
      </>}
      {!floatDesignPicker && showFeedback && <small role={feedbackRole} title={showFeedback}>{showFeedback}</small>}
    </div> : <section className="island-detail" data-testid={mode === 'peek' ? 'island-feed' : undefined}
      data-real-backdrop={Boolean(realBackdropLayer) || undefined}
      data-background-image={Boolean(panelBackground?.opacity) || undefined}>
      {realBackdropLayer}
      <WindowBackground image={panelBackground} />
      {mode === 'peek' &&
        <header className="island-feed-head" data-island-motion-part
          title={dock !== 'float' && expandTrigger === 'hover' ? '双击顶栏空白处可切换暂停悬停展开（长关）' : undefined}
          onDoubleClick={event => {
            if (dock === 'float' || expandTrigger !== 'hover') return;
            if ((event.target as HTMLElement).closest('button, input, select, textarea, a')) return;
            toggleHoverPaused(undefined, true);
          }}>
          {focusTools}
          <div className="island-feed-actions">
            <button className={captureInPanel ? 'island-capture-back' : 'icon-button small'} type="button"
              aria-label={captureInPanel ? '返回纸笺' : '快记'} title={captureInPanel ? undefined : '快记'}
              data-capture-toggle aria-expanded={captureInPanel} disabled={captureLocked}
              onClick={() => { if (captureInPanel) void closeInlineCapture(); else openInlineCapture(); }}>
              {captureInPanel ? <><Icon name="list" size={14} /><span>返回纸笺</span></> : <Icon name="plus" size={15} />}
            </button>
            {!captureInPanel && <button ref={searchTrigger} type="button" className="icon-button small island-feed-find"
              aria-label="查找纸笺" title="查找纸笺 (Ctrl+F)" aria-expanded={feedSearch !== null} aria-controls="island-feed-search"
              disabled={!feedCount} onClick={feedSearch === null ? openFeedSearch : closeFeedSearch}><Icon name="search" size={15} /></button>}
            {!captureInPanel && <button className="island-feed-link" type="button" aria-label="打开纸笺中心" title="打开纸笺中心"
              onClick={() => { void handoffToWindow(() => api.openWorkbenchSection('all', activeCategory ?? undefined)); }}>
              <Icon name="board" size={14} /><span>打开纸笺中心</span>
            </button>}
          </div>
          <div className="island-feed-window-actions">
            {pinAction}
            <button className="icon-button small" type="button" aria-label="设置" title="偏好设置"
              disabled={captureLocked} onClick={() => { void handoffToWindow(() => api.openWorkbenchSection('settings')); }}><Icon name="gear" size={15} /></button>
            {foldAction}
          </div>
        </header>}
      <div className={mode === 'peek' ? 'island-feed-layout' : 'island-capture-layout'} data-category-placement={mode === 'peek' ? categoryPlacement : undefined}>
      {mode === 'peek' && <IslandCategoryNav tabs={feedTabs} icons={categoryIcons} counts={categoryCounts} total={totalRows}
        active={activeCategory} placement={categoryPlacement} locked={captureInPanel && (captureLocked || savingCategory)}
        canCreate={Boolean(snapshot) && !captureLocked} shortcuts={categoryShortcuts} useDirectory={useCategoryDirectory}
        directoryOpen={useCategoryDirectory && categoryDirectoryOpen}
        onDirectory={open => {
          if (open) {
            if (captureLocked || composing.current || savingCategory) return;
            closeBodyPreview();
            switchMode('peek', true);
          }
          setCategoryDirectoryOpen(open);
        }}
        onSelect={selectFeed} onCreate={trigger => openCategoryDialog(trigger, captureInPanel)} />}
      <div className={mode === 'peek' ? 'island-feed-content' : 'island-capture-content'}
        {...(mode === 'peek' ? { role: 'tabpanel', id: 'island-feed-panel',
          'aria-labelledby': unlistedCategory ? 'island-feed-current-category' : `island-feed-tab-${activeCategoryIndex}` } : {})}>
      {mode === 'peek' && unlistedCategory && <div id="island-feed-current-category" className="island-feed-current-category" title={unlistedCategory.name}>
        <Icon name={categoryIcons.get(unlistedCategory.id) ?? 'folder'} size={14} /><span>{unlistedCategory.name}</span>
      </div>}
      {(mode === 'capture' || captureInPanel) && <section className={`island-capture-editor${captureInPanel ? ' inline' : ''}`} aria-label="快记编辑器">
        <div className="island-capture-body">
        <header className="island-capture-heading">
          <span className="island-capture-mark"><Icon name="note" size={15} /></span><h2>{captureInPanel ? '快记' : '快速记录'}</h2>
          <button type="button" className="island-capture-kind" disabled={captureLocked}
            title="切换记为待办或便签"
            onClick={() => {
              const nextKind = draft.kind === 'task' ? 'note' : 'task';
              const autoCat = (!draft.categoryId || draft.categoryId === defaults?.note || draft.categoryId === defaults?.task)
                ? (defaults?.[nextKind] ?? null) : draft.categoryId;
              changeDraft({ ...draftRef.current, kind: nextKind, categoryId: autoCat });
            }}>{draft.kind === 'task' ? '待办' : '便签'}</button>
          {!captureInPanel && <button className="icon-button island-fold" type="button" aria-label="收起快记" title="收起快记"
            disabled={captureLocked} onClick={() => switchMode('compact')}><Icon name="down" size={16} /></button>}
        </header>
        {guideCapture && <p className="island-guide-hint">选好时间并勾选「到时提醒」；留在托盘即会准时弹窗。</p>}
        <div className="island-capture-line" data-island-motion-part>
          <FormattedTextarea className="island-capture" ref={editor} aria-label="快记内容" placeholder="记下一件事，或粘贴链接（如：明早9点提醒我交周报）"
          value={draft.text} text={draft.text} textStyles={draft.textStyles} maxLength={20000} disabled={saving} readOnly={captureSavePending} showToolbar={formatOpen}
          onEdit={(text, textStyles) => {
            if (captureSavePending) return;
            if (text !== draftRef.current.text) clearReview();
            changeDraft({ ...draftRef.current, text, textStyles });
          }}
          onPaste={event => {
            if (captureSavePending) return;
            const reference = pastedReference(event.clipboardData.getData('text/plain'));
            if (reference) { event.preventDefault(); appendReferences([reference]); }
          }} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onBlur={() => { composing.current = false; }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && review && candidateTime) {
              event.preventDefault();
              void save('reminder');
              return;
            }
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void save(); }
          }} /></div>
        {(draft.checklist?.length || entryPriority(draft) !== 'normal') && <p className="island-capture-summary">
          {[entryPriority(draft) !== 'normal' ? priorityLabels[entryPriority(draft)] : '',
            draft.checklist?.length ? `${draft.checklist.length} 个清单步骤` : ''].filter(Boolean).join(' · ')}
        </p>}
        {references.length > 0 && <div className="island-reference-chips" aria-label="已收录引用">
          {references.map((reference, index) => {
            const { name, detail } = referenceLabels[index];
            const label = detail ? `${name} ${detail}` : name;
            return <div className="island-reference-chip" key={reference.kind + reference.target} title={reference.target} data-kind={reference.kind}>
              <Icon name={reference.kind === 'url' ? 'link' : 'note'} size={14} />
              <span>{label}</span>
              <button type="button" className="icon-button" disabled={captureLocked} aria-label={`移除引用 ${label}`}
                onClick={() => changeDraft({ ...draftRef.current, references: references.filter((_, i) => i !== index) })}><Icon name="close" size={12} /></button>
            </div>;
          })}
        </div>}
        {review && <section className="island-review" aria-label="确认提醒">
          {(unresolvedTime || technologyStyle) && <span className="island-review-icon"><Icon name="clock" size={16} /></span>}
          <div className="island-review-info">
            <div className="island-review-time"><strong>{unresolvedTime ? '未识别提醒时间' : customTime ? '提醒时间' : '识别到的提醒'}</strong>
              {!reviewEditing && (review.choices.length > 1 && !customTime ? <PaperSelect aria-label="提醒时间候选" value={candidateTime ? `${candidateTime.date}T${candidateTime.time}` : ''}
                onChange={event => setCandidate(review.choices.find(value => `${value.date}T${value.time}` === event.target.value) ?? null)}>
                <option value="">选择具体时间</option>
                {review.choices.map(choice => <option key={`${choice.date}T${choice.time}`} value={`${choice.date}T${choice.time}`}>{timeCaption(choice)}</option>)}
              </PaperSelect> : candidateTime && <time dateTime={`${candidateTime.date}T${candidateTime.time}`}>{timeCaption(candidateTime)}</time>)}
            </div>
            {reviewEditing && <div className="island-inline-schedule">
              <DateField label="确认提醒日期" autoFocus={!candidate?.date} value={candidate?.date ?? ''} min={today}
                onPickerOpenChange={setSchedulePickerOpen} onChange={date => setCandidate({ date, time: candidate?.time ?? '' })} />
              <TimeField label="确认提醒时间" autoFocus={Boolean(candidate?.date)} value={candidate?.time ?? ''} placeholder="未设置"
                onPickerOpenChange={setSchedulePickerOpen} onChange={time => setCandidate({ date: candidate?.date ?? '', time })} />
            </div>}
            <p title={review.title}><span>纸笺</span>{review.title}</p>
          </div>
          {!reviewEditing && <button type="button" className="text-button" onClick={() => {
            commitPendingTags(); setTagsOpen(false); setFormatOpen(false); setCategoryPanel(false); setReviewEditing(true);
          }}>{unresolvedTime ? '选时间' : '改时间'}</button>}
        </section>}
        {scheduleOpen && !review && <section id="capture-schedule" className="island-capture-schedule" aria-label="快记安排">
          <div className="island-capture-schedule-heading">
            <strong>截止与提醒</strong>
            {captureSchedule && <button className="text-button" type="button" disabled={saving}
              onClick={() => { quickSchedule({ date: '' }); openSchedule(false); }}>清除安排</button>}
          </div>
          <div className="island-inline-schedule island-deadline-field">
            <DateField label="快记截止日期" value={captureSchedule?.date ?? ''} allowClear={!repeats} disabled={saving} commitUnchanged
              onPickerOpenChange={setSchedulePickerOpen} onChange={date => quickSchedule({ date })} />
            <TimeField label="快记截止时间" value={captureSchedule?.time ?? ''} disabled={saving} commitUnchanged={Boolean(captureSchedule)}
              onPickerOpenChange={setSchedulePickerOpen} onChange={time => quickSchedule({ time: time || null })} />
            <label className="island-remind-toggle" title="悬笺在托盘运行时继续提醒，退出后停止">
              <input type="checkbox" checked={Boolean(captureSchedule?.remind)} disabled={saving || !captureSchedule?.time}
              onChange={event => quickSchedule({ remind: event.target.checked })} />到时提醒</label>
          </div>
          <AdvancedSchedule schedule={captureSchedule ?? emptyCaptureSchedule} onChange={quickSchedule} readOnly={saving} />
        </section>}
        {tagsOpen && <div className="island-tag-field">
          {draftTags.length > 0 && <ul className="island-tag-chips" aria-label="已添加标签">
            {draftTags.map(tag => <li className="island-tag-chip" key={tag} title={tag}>
              <span>#{tag}</span>
              <button type="button" className="icon-button" disabled={saving} aria-label={`移除标签：${tag}`}
                onClick={() => {
                  const current = draftRef.current;
                  changeDraft({ ...current, tags: current.tags?.filter(value => value !== tag) });
                }}><Icon name="close" size={12} /></button>
            </li>)}
          </ul>}
          <div className="paper-add-field" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget) && !composing.current) commitPendingTags();
          }}>
            <input ref={tagField} autoFocus aria-label="快记标签" placeholder="输入标签，多个用逗号隔开" value={tagText} disabled={saving}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={event => { composing.current = false; editPendingTag(event.currentTarget.value); }}
              onBlur={() => { composing.current = false; }}
              onChange={event => editPendingTag(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229 && !composing.current) {
                  event.preventDefault(); commitPendingTags();
                }
              }} />
            <button type="button" className="paper-add-button" aria-label="确认添加标签" disabled={saving || !tagText.trim()}
              onPointerDown={event => event.preventDefault()} onClick={() => {
                if (composing.current) return;
                commitPendingTags();
                tagField.current?.focus();
              }}>
              <Icon name="plus" size={14} />添加
            </button>
          </div>
        </div>}
        {categoryPanel && <div className="island-category-field" id="capture-category" data-testid="capture-category">
          <Icon name={selectedCategoryIcon} size={15} />
          <PaperSelect containerClassName="island-category-select" aria-label="选择快记分类" value={draft.categoryId ?? ''} onChange={event => {
            const id = event.target.value || null;
            changeDraft({ ...draftRef.current, categoryId: id });
            if (captureInPanel) setFeedCategory(id);
          }}>
            <option value="">使用默认分类</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </PaperSelect>
          <button type="button" className="plain-button" onClick={event => openCategoryDialog(event.currentTarget, true)}>
            <Icon name="plus" size={14} />新建分类
          </button>
        </div>}
        </div>
        {captureInPanel && showFeedback && <p className="island-message" role={feedbackRole} title={snapshot?.saveError ?? undefined}>{showFeedback}</p>}
        <div className="island-actions" data-island-motion-part>
          <div className="island-tool-actions">
          <TemplatePicker templates={snapshot?.data.templates ?? []} categories={snapshot?.data.categories ?? []}
            defaultCategories={snapshot?.data.defaultCategories} disabled={!snapshot || captureLocked || Boolean(review)}
            textOnly={templateInsertsText(draft)} shortLabel="模板" onApply={template => {
              if (!snapshot || captureLocked || composing.current) throw new Error('请先结束当前输入。');
              commitPendingTags();
              const active = draftRef.current;
              const explicitCategory = active.categoryId ?? (captureInPanel ? activeCategory ?? undefined : undefined);
              const applied = applyTemplate(template, active, snapshot.data, 20000, editor.current?.selectionEnd, explicitCategory);
              clearReview();
              changeDraft(applied.draft);
              requestAnimationFrame(() => {
                editor.current?.focus();
                editor.current?.setSelectionRange(applied.cursor, applied.cursor);
              });
            }} />
          {!review && <button className="plain-button island-secondary capture-reminder" type="button" aria-label="快记截止" disabled={captureLocked}
            title={scheduleCaption ? `${scheduleCaption}${repeats ? ' · 重复纸笺' : ''}` : '设置截止、提醒和重复'}
            aria-expanded={scheduleOpen} aria-controls={scheduleOpen ? 'capture-schedule' : undefined} onClick={() => openSchedule(!scheduleOpen)}>
            <Icon name="clock" size={14} /><span>{scheduleCaption || '截止/重复'}</span>{repeats && <small>重复</small>}
          </button>}
          <button type="button" className="plain-button island-category" aria-label="快记分类" aria-expanded={Boolean(categoryPanel)}
            aria-controls={categoryPanel ? 'capture-category' : undefined} disabled={!snapshot || captureLocked}
            title={selectedCategory?.name} onClick={event => openCategory(event.currentTarget)}><Icon name={selectedCategoryIcon} size={14} /><span>{selectedCategory?.name ?? '分类'}</span></button>
          <button className="plain-button island-secondary" type="button" aria-expanded={tagsOpen} title={draft.tags?.join('，') || '设置快记标签'} aria-label="设置快记标签" disabled={captureLocked}
            onClick={openTags}><Icon name="tag" size={14} /><span>标签</span>{draftTags.length > 0 && <small>{draftTags.length}</small>}</button>
          {!captureLocked && <details className="island-capture-tools"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
            onKeyDown={event => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}>
            <summary className="plain-button island-secondary" aria-label="更多快记工具" title="更多快记工具"><StitchIcon name="more" size={15} /></summary>
            <div className="island-capture-tool-menu" onClick={event => {
              const popup = event.currentTarget.closest('details');
              if (popup) popup.open = false;
            }}>
              <button type="button" className="plain-button island-secondary" aria-label="快记格式" aria-expanded={formatOpen}
                title="给选中文字设置格式" onClick={toggleFormat}><Icon name="edit" size={14} />文字格式</button>
              <button type="button" className="plain-button island-secondary" disabled={!snapshot}
                onClick={() => { void chooseFile(); }}><Icon name="paperclip" size={14} />添加文件</button>
            </div>
          </details>}
          </div>
          <div className="island-save-actions">
            <button type="button" className="plain-button island-save-only" disabled={captureLocked || savingCategory}
              onClick={() => { if (captureInPanel) void closeInlineCapture(); else switchMode('compact'); }}>取消</button>
            {captureSavePending ? <button type="button" ref={retryCaptureButton} className="primary-button" disabled={saving}
              onClick={() => { void retryCaptureSave(); }}>重试保存</button> : review ? <>
              <button type="button" className="plain-button island-save-only" disabled={!snapshot || saving || savingCategory} onClick={() => { void save('entry'); }}>不设提醒</button>
              <button type="button" className="primary-button" disabled={!snapshot || !candidateTime || saving || savingCategory} onClick={() => { void save('reminder'); }}>保存并设提醒</button>
            </> : <button type="button" className="primary-button" title="存入纸笺（回车）" disabled={!snapshot || !draft.text.trim() || saving || savingCategory} onClick={() => { void save(); }}>存入纸笺</button>}
          </div>
        </div>
      </section>}
      {mode === 'peek' && !captureInPanel && feedSearch !== null && <div className="island-feed-search" id="island-feed-search">
        <div className="island-directory-search"><Icon name="search" size={14} />
          <input ref={searchField} aria-label="查找纸笺" aria-controls="island-feed-results" value={feedSearch}
            onKeyDown={navigateFeedMatches}
            aria-description="向下键浏览匹配纸笺，回车查看正文" title="向下键浏览匹配纸笺，回车查看正文"
            placeholder="搜索标题、正文或 #标签" onChange={event => { closeBodyPreview(); setFeedSearch(event.target.value); }} />
          {feedSearch && <button type="button" className="icon-button small" aria-label="清除关键词" title="清除关键词"
            onClick={() => { setFeedSearch(''); searchField.current?.focus(); }}><Icon name="close" size={13} /></button>}
        </div>
        <button type="button" className="text-button" aria-label="结束查找" onClick={closeFeedSearch}>完成</button>
      </div>}
      {mode === 'peek' &&
        <section id="island-feed-results" key={activeCategory ?? ''} className={peekLayout === 'empty' && firstRun?.step !== 'ball' ? 'island-feed-empty' : 'island-feed-scroll'}
          onScroll={() => {
            if (!bodyPreview) return;
            if (!previewTrigger) closeBodyPreview();
            else if (previewTrigger.isConnected) setBodyPreview(value => value?.trigger ? { ...value, ...bodyPreviewPlacement(value.trigger, true) } : value);
          }}
          hidden={captureInPanel} aria-live={!snapshot ? 'polite' : undefined} data-island-motion-part>
          {firstRun?.step === 'ball' && <div className="island-guide-return">
            <span>桌面悬笺球</span>
            <button type="button" className="plain-button" disabled={guideBusy}
              onClick={() => { void followFirstRun('restore'); }}><StitchIcon name="back" size={14} />返回原停靠</button>
          </div>}
          {guideGeneration !== undefined && !activeCategory ? <div className="island-first-run" aria-labelledby="island-welcome-title">
            <Icon name="note" size={24} />
            <h2 id="island-welcome-title" ref={guideFocus} tabIndex={-1}>欢迎使用悬笺</h2>
            <p className="island-first-run-hint">常驻桌面的轻量待办与纸笺 · 悬停顶边速览 · <kbd>Ctrl+Alt+N</kbd> 随时快记</p>
            <div className="island-first-run-actions">
              <button type="button" className="primary-button" disabled={guideBusy}
                onClick={() => { void followFirstRun('write'); }}><Icon name="plus" size={14} />写第一张纸笺</button>
              <button type="button" className="plain-button" disabled={guideBusy}
                onClick={() => { void followFirstRun('ball'); }}>试桌面悬笺球</button>
              <button type="button" className="text-button" disabled={guideBusy}
                onClick={() => { void followFirstRun('skip'); }}>跳过</button>
            </div>
          </div> : peekLayout === 'empty' ? <EmptyState icon={<Icon name={!snapshot && showFeedback ? 'alert' : 'note'} size={23} />}
            title={snapshot ? activeCategory ? '这个分类还没有纸笺' : '还没有纸笺' : showFeedback ? '暂时无法读取纸笺' : '正在读取纸笺…'}
            hint={snapshot ? '在这里记录待办或随手记，方便之后找到。' : showFeedback || '正在载入本机纸笺与分类。'}>
            {snapshot ? <button type="button" className="primary-button" disabled={captureLocked} onClick={openInlineCapture}>
              <Icon name="plus" size={14} />新建纸笺
            </button> : error && <>
              <button type="button" className="primary-button" disabled={retrying} onClick={() => { void retryLoad(); }}>{retrying ? '正在读取…' : '重新读取'}</button>
              <button type="button" className="plain-button" onClick={() => { void handoffToWindow(() => api.openWorkbenchSection('all')); }}>打开纸笺中心</button>
            </>}
          </EmptyState> : <>{!filteringFeed && <>{currentBody}{reminderBody}</>}{displayGroups.map(({ id, label, rows, sortable: groupSortable, defaultOpen }) =>
            <FeedGroup key={id} id={id} label={label} count={rows.length} query={feedSearch?.trim() ?? ''}
              defaultOpen={defaultOpen}
              renderRows={visible => {
                const visibleRows = rows.slice(0, visible);
                const groupIds = [...new Set(rows.map(row => row.item.id))];
                const sortable = groupSortable && canDragOrder && groupIds.length > 1;
                const groupFirstRow = new Map<string, FeedRow>();
                for (const row of rows) {
                  if (!groupFirstRow.has(row.item.id)) groupFirstRow.set(row.item.id, row);
                }
                const groupPositions = new Map(groupIds.map((itemId, index) => [itemId, index]));
                const visibleIds = sortable && new Set(visibleRows.map(row => row.item.id));
                return visibleRows.map(row => {
                  const groupIndex = sortable && groupFirstRow.get(row.item.id) === row ? groupPositions.get(row.item.id) : undefined;
                  const beforeId = groupIndex !== undefined ? groupIds[groupIndex - 1] : undefined;
                  const afterId = groupIndex !== undefined ? groupIds[groupIndex + 1] : undefined;
                  return renderFeedRow(row, sortable, groupIndex, afterId && visibleIds && visibleIds.has(afterId) ? afterId : undefined, beforeId);
                });
              }} />
          )}{filteringFeed && !displayGroups.some(group => group.rows.length) && <p className="island-feed-no-matches" role="status">没有找到纸笺</p>}</>}
        </section>}
      {mode === 'capture' && showFeedback && <p role={feedbackRole} title={snapshot?.saveError ?? undefined} className="island-message">{showFeedback}</p>}
      </div>
      </div>
      {resizeEdges}
      {mode === 'peek' && !captureInPanel && snapshot && showFeedback && !readerWrite.feedback?.onRetry && (feedbackRole === 'alert') && <footer className="island-feed-footer">
          <span className="island-message" role={feedbackRole} title={showFeedback}>{showFeedback}</span>
        </footer>}
      {mode === 'peek' && bodyPreview && previewItem && previewValid && (previewTrigger ? <dialog ref={previewDialog}
        className="island-body-preview" aria-labelledby="island-paper-reader-title" data-active="true"
        style={{ top: bodyPreview.top, maxHeight: bodyPreview.maxHeight }} data-above={bodyPreview.above || undefined}
        onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); dismissBodyPreview(); }}>{paperPreview}</dialog> :
        <aside ref={previewSurface} className="island-body-preview" aria-label="纸笺正文预览"
          style={{ top: bodyPreview.top, maxHeight: bodyPreview.maxHeight }} data-above={bodyPreview.above || undefined}
          onPointerEnter={() => clearTimeout(previewTimer.current)} onPointerLeave={hideBodyPreview}
          onFocusCapture={() => clearTimeout(previewTimer.current)} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) hideBodyPreview();
          }}>{paperPreview}</aside>)}
    </section>}
    {categoryForm && mode !== 'compact' && <CategoryDialog key={categoryForm.id} category={categoryForm} categories={categories}
      defaults={defaults} nameLimit={categoryNameLimit} onClose={() => setCategoryForm(null)} onSave={saveCategory} />}
  </main>;
}
