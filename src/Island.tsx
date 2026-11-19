import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { entryPriority, priorityLabels, priorityLevels } from './types';
import type { CaptureReference, Draft, Entry } from './types';
import { dateKey, displayOccurrence, occurrencesOn, parseDay, upcomingOccurrence } from './calendar-utils';
import type { Occurrence } from './calendar-utils';
import { effectiveReminderAt, nextReminderAfter, occurrenceTime } from './reminder-display';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { Icon, StitchIcon } from './icons';
import { islandThemes, islandThemeStyle, islandThemeTone, playIslandMotion } from './island-appearance';
import { parseQuickReminder } from './quick-reminder';
import { captureReferenceLabels } from './capture-references';
import { StyledText } from './TextFormatting';
import { OrderControls, useOrderDrag } from './OrderControls';
import { fillOrderSlots, moveInOrder, prioritizeOrder } from './order-model';
import { DateField, TimeField } from './ScheduleFields';
import './island.css';

type IslandMode = 'compact' | 'peek' | 'capture';
const deadlineLabels = { overdue: '已逾期', soon: '即将到期', today: '今日' } as const;
type DeadlineStatus = keyof typeof deadlineLabels;
type FeedRow = { item: Entry; occurrence: Occurrence | null; deadline?: DeadlineStatus };
const draftId = 'island-capture';
type DueReminder = { key: string; item: Entry; occurrence: string; occurrenceDate: string };
type ReminderReview = NonNullable<ReturnType<typeof parseQuickReminder>>;
type ReminderTime = ReminderReview['choices'][number];
type PreviewRow = { id: string; originalDate?: string; context: string; left: number; top: number; above: boolean };

function byDeadline(a: FeedRow, b: FeedRow) {
  const deadline = (row: FeedRow) => row.occurrence ? `${row.occurrence.date}T${row.occurrence.time ?? '23:59'}` : '';
  return deadline(b).localeCompare(deadline(a)) ||
    priorityLevels.indexOf(entryPriority(b.item)) - priorityLevels.indexOf(entryPriority(a.item)) ||
    b.item.updatedAt.localeCompare(a.item.updatedAt);
}

function hasCaptureContent(draft: Draft) {
  return Boolean(draft.text.trim() || draft.schedule || draft.tags?.length || draft.references?.length);
}

function deadlineStatus(occurrence: Occurrence | null, today: string, now: Date): DeadlineStatus | undefined {
  if (!occurrence || occurrence.done) return;
  if (occurrence.date < today) return 'overdue';
  const at = occurrenceTime(occurrence);
  if (at) {
    const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
    const minutesLeft = (at.getTime() - currentMinute) / 60_000;
    if (minutesLeft < 0) return 'overdue';
    if (minutesLeft <= 120) return 'soon';
  }
  return occurrence.date === today ? 'today' : undefined;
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

export function clockLabel(remaining: number) {
  return `${Math.floor(remaining / 60).toString().padStart(2, '0')}:${(remaining % 60).toString().padStart(2, '0')}`;
}

export default function Island() {
  const { snapshot, error, mutate, dispatch, reload } = useSnapshot(true);
  const [status, setStatus] = useState('');
  const [mode, setMode] = useState<IslandMode>(api.isDesktop ? 'compact' : 'peek');
  const [feedCategory, setFeedCategory] = useState<string | null>();
  const [ordering, setOrdering] = useState(false);
  const [orderSaving, setOrderSaving] = useState(false);
  const [captureInPanel, setCaptureInPanel] = useState(false);
  const [bodyPreview, setBodyPreview] = useState<PreviewRow | null>(null);
  const [draft, setDraft] = useState<Draft>({ text: '', kind: 'note', categoryId: null });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [categoryPanel, setCategoryPanel] = useState<'select' | 'new' | null>(null);
  const [categoryName, setCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [review, setReview] = useState<ReminderReview | null>(null);
  const [candidate, setCandidate] = useState<ReminderTime | null>(null);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [tagText, setTagText] = useState('');
  const [pinned, setPinned] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [material, setMaterial] = useState('unobservable');
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  const [reminders, setReminders] = useState<DueReminder[]>([]);
  const editor = useRef<HTMLTextAreaElement>(null);
  const feedTablist = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const modeRef = useRef(mode);
  const requestedMode = useRef(mode);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const transition = useRef(Promise.resolve());
  const hover = useRef<ReturnType<typeof setTimeout>>();
  const leave = useRef<ReturnType<typeof setTimeout>>();
  const previewTimer = useRef<ReturnType<typeof setTimeout>>();
  const openingWorkbench = useRef(false);
  const settings = snapshot?.data.settings;
  const dock = settings?.dock ?? 'top';
  const islandTheme = settings?.islandTheme ?? 'warm';
  const islandPalette = settings?.islandPalette?.[islandTheme];
  const categoryPlacement = settings?.islandCategoryPlacement ?? 'left';
  const compactContent = settings?.islandCompactContent ?? 'detail';
  const content = settings?.islandContent ?? 'auto';
  const expandTrigger = settings?.islandExpandTrigger ?? 'hover';
  const islandMotion = settings?.reducedMotion ? 'off' : settings?.islandMotion ?? 'system';
  const islandSurface = useRef<HTMLElement>(null);
  const appearance = useRef({ dock, motion: islandMotion });
  appearance.current = { dock, motion: islandMotion };
  const animatedMode = useRef(mode);
  const stopMotion = useRef<() => void>();
  const previousDock = useRef(dock);
  const currentState = useRef(snapshot);
  currentState.current = snapshot;
  const { stage, flush } = useDraftPersistence(dispatch, draftId, snapshot?.generation);
  const sidePeek = mode === 'peek' && dock !== 'top';
  const summaryCompact = dock === 'top' && compactContent === 'summary';
  const technologyStyle = islandThemes[islandTheme].solid;
  const solidMaterial = technologyStyle || !!settings?.solidIslandFallback;
  const acrylic = mode === 'compact' && dock === 'top' && !solidMaterial && material === 'verified';
  const references = draft.references ?? [];
  const categories = snapshot?.data.categories ?? [];
  const defaults = snapshot?.data.defaultCategories;
  const draftCategory = draft.categoryId ?? defaults?.note ?? null;
  const selectedCategory = categories.find(category => category.id === draftCategory);
  const preferredCategory = content === 'notes' ? defaults?.note : content === 'tasks' ? defaults?.task :
    content === 'category' ? settings?.islandCategoryId : null;
  const requestedCategory = feedCategory === undefined ? preferredCategory : feedCategory;
  const activeCategory = categories.find(category => category.id === requestedCategory)?.id ?? null;
  const feedTabs = [{ id: null, name: '全部' }, ...categories];
  const activeCategoryIndex = feedTabs.findIndex(tab => tab.id === activeCategory);
  useLayoutEffect(() => {
    if (mode === 'peek') feedTablist.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [mode, activeCategory]);
  const referenceLabels = captureReferenceLabels(references);
  const candidateTime = candidate?.date && candidate.time ? candidate : null;
  const customTime = candidateTime && !review?.choices.some(choice => choice.date === candidateTime.date && choice.time === candidateTime.time);
  const unresolvedTime = review?.choices.length === 0 && !candidateTime;
  const scheduleCaption = draft.schedule && timeCaption({ date: draft.schedule.date, time: draft.schedule.time ?? '' });
  const captureLayout = schedulePickerOpen ? 'capturePicker' : review
    ? (references.length || reviewEditing || tagsOpen || categoryPanel ? 'captureDetails' : 'captureReview')
    : ((scheduleOpen || tagsOpen || categoryPanel) && references.length ? 'captureDetails'
      : scheduleOpen || tagsOpen || categoryPanel ? 'captureSchedule' : references.length ? 'captureReferences' : 'capture');
  const captureLayoutRef = useRef<api.IslandMode>(captureLayout);
  captureLayoutRef.current = captureLayout;
  const appliedCaptureLayout = useRef<api.IslandMode>('capture');

  useLayoutEffect(() => {
    if (animatedMode.current === mode || !islandSurface.current) return;
    animatedMode.current = mode;
    const { dock, motion } = appearance.current;
    if (mode === 'compact' && (motion === 'swift' || motion === 'spring')) return;
    const cancel = playIslandMotion(islandSurface.current, motion, dock);
    stopMotion.current = cancel;
    return cancel;
  }, [mode]);

  useLayoutEffect(() => {
    if (islandMotion === 'off') stopMotion.current?.();
  }, [islandMotion]);

  const report = (reason: unknown) => setStatus(String(reason));
  useNativeDraftFlush(async () => {
    if (composing.current || saving || savingCategory) throw new Error('请先结束快记输入。');
    const result = await flush();
    const saveError = result ? result.saveError : currentState.current?.saveError;
    if (saveError) throw new Error(saveError);
  }, reload, report);
  const switchMode = (next: IslandMode, activate = false) => {
    clearTimeout(hover.current);
    clearTimeout(leave.current);
    requestedMode.current = next;
    transition.current = transition.current.then(async () => {
      if (next === 'compact' && (modeRef.current === 'capture' || captureInPanel)) {
        if (saving || savingCategory || composing.current) throw new Error('请先结束快记输入。');
        const result = await flush();
        const failure = result?.saveError || currentState.current?.saveError;
        if (failure) throw new Error(failure);
      }
      const nativeMode = next === 'capture' ? captureLayoutRef.current : next;
      await api.setIslandMode(nativeMode, dock, activate);
      if (next === 'capture') {
        appliedCaptureLayout.current = nativeMode;
        if (modeRef.current !== 'capture') setStatus('');
      }
      if (next === 'compact') setPinned(false);
      if (next !== 'peek') {
        setCaptureInPanel(false);
        setOrdering(false);
      }
      clearTimeout(previewTimer.current);
      setBodyPreview(null);
      setToolsOpen(false);
      modeRef.current = next;
      setMode(next);
      if (next === 'capture' && activate) requestAnimationFrame(() => editor.current?.focus());
    }).catch(reason => { if (requestedMode.current === next) requestedMode.current = modeRef.current; report(reason); });
  };
  const switchRef = useRef(switchMode);
  switchRef.current = switchMode;

  useLayoutEffect(() => {
    if (mode === 'capture' && requestedMode.current === 'capture' && captureLayout !== appliedCaptureLayout.current) {
      switchRef.current('capture');
    }
  }, [mode, captureLayout]);
  useEffect(() => { setFeedCategory(undefined); }, [content, settings?.islandCategoryId, snapshot?.generation]);
  useEffect(() => { setOrdering(false); }, [snapshot?.generation]);
  useEffect(() => {
    if (status !== '已记下') return;
    const timeout = setTimeout(() => setStatus(value => value === '已记下' ? '' : value), 1600);
    return () => clearTimeout(timeout);
  }, [status]);

  useLayoutEffect(() => {
    clearTimeout(hover.current);
  }, [expandTrigger]);

  useEffect(() => {
    let alive = true;
    const cleanups: Array<() => void> = [];
    for (const [name, action] of [
      ['request-open', () => switchRef.current('capture', true)],
      ['request-collapse', () => switchRef.current('compact')],
    ] as const) {
      void api.onNative(name, action).then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    }
    void api.onNative<{ message: string }>('native-error', ({ message }) => { if (alive) report(message); })
      .then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    void api.onNative('focus-finished', () => { if (alive) setStatus('专注时间结束'); })
      .then(cleanup => alive ? cleanups.push(cleanup) : cleanup()).catch(report);
    if (api.isDesktop) {
      const loadDue = () => { void invoke<DueReminder[]>('get_due_reminders').then(next => { if (alive) setReminders(next); }).catch(report); };
      void api.onNative('reminders-changed', loadDue).then(cleanup => { if (alive) cleanups.push(cleanup); else cleanup(); }).catch(report);
      loadDue();
    }
    return () => { alive = false; clearTimeout(hover.current); clearTimeout(leave.current); clearTimeout(previewTimer.current); cleanups.forEach(fn => fn()); };
  }, []);

  useEffect(() => {
    if (!currentState.current) return;
    const stored = currentState.current.data.drafts?.[draftId];
    setDraft(stored || { text: '', kind: 'note', categoryId: currentState.current.data.defaultCategories?.note ?? null });
    setTagText(stored?.tags?.join('，') ?? '');
    setReview(null);
    setCandidate(null);
    setReviewEditing(false);
    setCategoryPanel(null);
    setCategoryName('');
    setCaptureInPanel(false);
    clearTimeout(previewTimer.current);
    setBodyPreview(null);
  }, [snapshot?.generation]);

  useEffect(() => {
    if (dock === previousDock.current) return;
    previousDock.current = dock;
    switchRef.current(modeRef.current);
  }, [dock]);

  useEffect(() => {
    if (!api.isDesktop || snapshot?.generation === undefined) return;
    let active = true;
    const contrast = window.matchMedia('(forced-colors: active)');
    const transparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const sync = () => {
      void invoke<string>('sync_island_material', { solidFallback: solidMaterial || contrast.matches || transparency.matches })
        .then(value => { if (active) setMaterial(value); }).catch(() => { if (active) setMaterial('unobservable'); });
    };
    sync();
    contrast.addEventListener('change', sync);
    transparency.addEventListener('change', sync);
    const subscription = api.onNative('monitors-changed', sync);
    return () => { active = false; contrast.removeEventListener('change', sync); transparency.removeEventListener('change', sync); void subscription.then(off => off()).catch(report); };
  }, [mode, dock, snapshot?.generation, solidMaterial, settings?.islandWidth]);

  const changeDraft = (next: Draft) => { draftRef.current = next; setDraft(next); stage(next); };
  const clearReview = () => { setReview(null); setCandidate(null); setReviewEditing(false); };
  const closeBodyPreview = () => { clearTimeout(previewTimer.current); setBodyPreview(null); };
  const selectFeed = (id: string | null) => {
    closeBodyPreview();
    setFeedCategory(id);
    if (captureInPanel && id && !saving && !composing.current && !hasCaptureContent(draftRef.current)) {
      changeDraft({ ...draftRef.current, categoryId: id });
    }
  };
  const openInlineCapture = (createCategory = false) => {
    if (saving || savingCategory || composing.current) return;
    closeBodyPreview();
    clearTimeout(leave.current);
    setOrdering(false);
    setStatus('');
    if (activeCategory && activeCategory !== draftRef.current.categoryId && !hasCaptureContent(draftRef.current)) {
      changeDraft({ ...draftRef.current, categoryId: activeCategory });
    }
    setCaptureInPanel(true);
    if (createCategory) {
      clearReview();
      setTagsOpen(false);
      setScheduleOpen(false);
      setCategoryName('');
      setCategoryPanel('new');
    }
    switchMode('peek', true);
    if (!createCategory) requestAnimationFrame(() => editor.current?.focus());
  };
  const closeInlineCapture = async () => {
    if (saving || savingCategory || composing.current) return;
    try {
      const result = await flush();
      const failure = result?.saveError || currentState.current?.saveError;
      if (failure) throw new Error(failure);
      setCaptureInPanel(false);
      clearReview();
      setScheduleOpen(false);
      setTagsOpen(false);
      setCategoryPanel(null);
      setCategoryName('');
      islandSurface.current?.querySelector<HTMLButtonElement>('.island-feed-head button[aria-label=快记]')?.focus();
    } catch (reason) { report(reason); }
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
      kind: current.text.trim() ? current.kind : 'task' });
  };
  const drag = useRef({ appendReferences, saving, captureInPanel });
  drag.current = { appendReferences, saving, captureInPanel };
  useEffect(() => {
    if (!api.isDesktop) return;
    let alive = true;
    const stop = getCurrentWindow().onDragDropEvent(({ payload }) => {
      if (!alive) return;
      setDropActive(payload.type === 'enter' || payload.type === 'over');
      if (payload.type !== 'drop' || drag.current.saving || !currentState.current) return;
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
      if (target && generation !== undefined && generation === currentState.current?.generation && !drag.current.saving) {
        appendReferences([{ kind: 'file', target }]);
      }
    } catch (reason) { report(reason); }
  };

  const closeCategory = () => {
    setCategoryPanel(null);
    setCategoryName('');
    editor.current?.focus();
  };
  const openCategory = () => {
    if (categoryPanel) { closeCategory(); return; }
    setScheduleOpen(false);
    setTagsOpen(false);
    setReviewEditing(false);
    setCategoryPanel(categories.length ? 'select' : 'new');
  };
  const saveCategory = async () => {
    const name = categoryName.trim();
    const generation = snapshot?.generation;
    if (!name || generation === undefined || savingCategory || composing.current) return;
    setSavingCategory(true);
    setStatus('');
    try {
      const id = crypto.randomUUID();
      const result = await dispatch({ type: 'saveCategory', id, name }, generation);
      if (result.saveError) throw new Error(result.saveError);
      if (currentState.current?.generation !== generation) return;
      changeDraft({ ...draftRef.current, categoryId: id });
      if (captureInPanel) setFeedCategory(id);
      setCategoryName('');
      setCategoryPanel(panel => panel === 'new' ? 'select' : panel);
    } catch (reason) { report(reason); }
    finally { setSavingCategory(false); }
  };

  const save = async (confirmed?: 'reminder' | 'entry') => {
    const current = draftRef.current;
    if (!current.text.trim() || saving || savingCategory || composing.current) return;
    if (!confirmed && review) return;
    const invalidSchedule = islandSurface.current?.querySelector<HTMLInputElement>('.schedule-field input[aria-invalid=true]');
    if (confirmed !== 'entry' && invalidSchedule) {
      setStatus(invalidSchedule.validationMessage);
      invalidSchedule.focus();
      return;
    }
    let title = current.text.trim();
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
      schedule = { ...candidate, repeat: 'none', remind: true };
    } else if (!confirmed && !schedule) {
      const proposal = parseQuickReminder(title);
      if (proposal) {
        setStatus('');
        setReview(proposal);
        setCandidate(proposal.choices.length === 1 ? proposal.choices[0] : null);
        setReviewEditing(false);
        setScheduleOpen(false);
        setTagsOpen(false);
        setCategoryPanel(null);
        return;
      }
    }
    setSaving(true);
    try {
      await flush().catch(() => null);
      const okay = await mutate({ type: 'saveEntry', id: crypto.randomUUID(), expectedRevision: null, kind: current.kind,
        text: title, categoryId: current.categoryId ?? draftCategory, tags: current.tags, references: current.references,
        schedule, draftId }, snapshot?.generation);
      if (okay) {
        const next = { text: '', kind: 'note' as const, categoryId: current.categoryId ?? draftCategory };
        draftRef.current = next;
        setDraft(next);
        if (captureInPanel && activeCategory && next.categoryId !== activeCategory) setFeedCategory(next.categoryId);
        setCaptureInPanel(false);
        clearReview();
        setScheduleOpen(false);
        setTagsOpen(false); setTagText('');
        setCategoryPanel(null);
        setCategoryName('');
        setStatus('已记下');
        switchMode('peek');
      }
    } finally { setSaving(false); }
  };

  const today = dateKey(now);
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
  const compactCategory = categories.find(category => category.id === preferredCategory);
  const nextReminder = useMemo(() => nextReminderAfter(compactCategory ? activeItems.filter(item => item.categoryId === compactCategory.id) : activeItems,
    snapshot?.reminders.receipts ?? [], now), [activeItems, compactCategory, snapshot?.reminders.receipts, now]);
  useEffect(() => {
    const current = Date.now();
    const delay = Math.min(60_000 - current % 60_000, nextReminder ? Math.max(0, nextReminder.at.getTime() - current) : 60_000);
    const timer = setTimeout(() => setNow(new Date()), delay + 25);
    return () => clearTimeout(timer);
  }, [now, nextReminder]);
  const focus = snapshot?.focus;
  const focusActive = Boolean(focus && focus.status !== 'finished');
  const currentSubject = activeItems.find(item => item.id === (focusActive ? focus?.entryId : snapshot?.workspace.currentEntryId));
  const subjectOccurrence = currentSubject ? todayRows.find(row => row.item.id === currentSubject.id)?.occurrence
    ?? displayOccurrence(currentSubject, today) : null;
  const subject = (subjectOccurrence?.done ?? currentSubject?.done) ? undefined : currentSubject;
  const total = (focus?.minutes ?? 25) * 60;
  const remaining = Math.max(0, Math.floor(total - (focus?.elapsedSeconds ?? 0)));
  const isFocused = Boolean(subject && focusActive);
  const inCompactCategory = (row: FeedRow) => !compactCategory || row.item.categoryId === compactCategory.id;
  const compactPending = [...todayRows, ...otherRows].filter(inCompactCategory);
  const capsuleHasSubject = subject && content !== 'today' && (!compactCategory || subject.categoryId === compactCategory.id);
  const compactRow = capsuleHasSubject ? { item: subject, occurrence: subjectOccurrence } : content === 'today' ? todayRows[0] : compactPending[0];
  const compactOccurrence = compactRow?.occurrence;
  const compactSubject = compactRow?.item;
  const compactFocus = isFocused && compactSubject?.id === focus?.entryId;
  const totalRows = todayRows.length + otherRows.length + doneRows.length;
  const categoryCounts = new Map<string, number>();
  for (const row of [...todayRows, ...otherRows, ...doneRows]) {
    const id = row.item.categoryId;
    if (id) categoryCounts.set(id, (categoryCounts.get(id) ?? 0) + 1);
  }
  const inFeed = (row: FeedRow) => !activeCategory || row.item.categoryId === activeCategory;
  const savedOrder = snapshot?.workspace.islandOrder ?? [];
  const pending = prioritizeOrder([...todayRows, ...otherRows].sort(byDeadline), savedOrder, row => row.item.id);
  const visiblePending = pending.filter(inFeed)
    .map(row => ({ ...row, deadline: deadlineStatus(row.occurrence, today, now) }));
  // 节假日顺延可将同一事项的多个期次排在同一天，手动位置随事项保留。
  const firstRowById = new Map<string, FeedRow>();
  for (const row of visiblePending) {
    if (!firstRowById.has(row.item.id)) firstRowById.set(row.item.id, row);
  }
  const visiblePendingIds = [...firstRowById.keys()];
  const visiblePositions = new Map(visiblePendingIds.map((id, index) => [id, index]));
  const saveIslandOrder = async (ids: string[]) => {
    if (!snapshot || orderSaving) return;
    setOrderSaving(true);
    try {
      const result = await dispatch({ type: 'setIslandOrder', ids, expectedIds: savedOrder }, snapshot.generation);
      if (!result.saveError) setStatus(ids.length ? '事项顺序已保存' : '已恢复截止倒序');
    } catch (reason) { report(reason); }
    finally { setOrderSaving(false); }
  };
  const moveEvent = (id: string, targetId: string, after: boolean) => {
    const ordered = moveInOrder(visiblePendingIds, id, targetId, after);
    if (!ordered) return;
    const allPending = fillOrderSlots([...new Set(pending.map(row => row.item.id))], ordered);
    void saveIslandOrder(fillOrderSlots(savedOrder, allPending));
  };
  const eventDrag = useOrderDrag(moveEvent, orderSaving);
  const orderEnabled = ordering && !captureInPanel;
  const orderVisible = orderEnabled && visiblePending.length > 0;
  const feedGroups = [
    { id: 'pending', label: '未完成', rows: visiblePending },
    { id: 'completed', label: '已完成', rows: doneRows.filter(inFeed).sort(byDeadline) },
  ];
  const peekSubject = subject && (!activeCategory || subject.categoryId === activeCategory) ? subject : undefined;
  const focusVisible = isFocused && Boolean(peekSubject);
  const feedCount = feedGroups.reduce((count, group) => count + group.rows.length, 0);
  const peekLayout = feedCount > 3 ? 'current' : peekSubject || feedCount ? 'list' : 'empty';
  const focusStatus = focus?.status === 'paused' ? '已暂停' : '专注中';
  const summary = compactFocus ? focusStatus : !snapshot ? error ? '读取失败' : '正在读取' :
    compactCategory ? `${compactCategory.name} · ${compactPending.length} 项` :
      todayRows.length || content === 'today' ? `今天 ${todayRows.length} 件` : `${compactPending.length} 项未完成`;
  const compactText = summaryCompact ? summary : compactSubject?.text.split('\n')[0] ?? summary;
  const topCapsuleLabel = summaryCompact && compactFocus ? `${compactText}，剩余 ${clockLabel(remaining)}` : compactText;
  const compactDone = compactOccurrence?.done ?? compactSubject?.done ?? false;
  const canComplete = compactSubject && (compactOccurrence || !compactSubject.schedule || compactSubject.schedule.repeat === 'none');
  const sideText = compactFocus ? focusStatus : compactCategory ? compactCategory.name :
    todayRows.length || content === 'today' ? `${todayRows.length}件今日` : compactPending.length ? `${compactPending.length}项未完` : '快记';
  const nextTime = nextReminder ? `${dateKey(nextReminder.at) === today ? '' : `${nextReminder.at.getMonth() + 1}/${nextReminder.at.getDate()} `}${nextReminder.at.toTimeString().slice(0, 5)}` : '';
  const nextTitle = summaryCompact || (content === 'today' && nextReminder && dateKey(nextReminder.at) !== today)
    ? undefined : nextReminder?.item.text.split('\n')[0];
  const nextIsCurrent = nextReminder?.item.id === compactSubject?.id
    && nextReminder?.originalDate === compactOccurrence?.originalDate;
  const handoffToWorkbench = async (open: () => Promise<void>) => {
    if (openingWorkbench.current || saving || savingCategory || composing.current) return;
    openingWorkbench.current = true;
    clearTimeout(hover.current);
    clearTimeout(leave.current);
    closeBodyPreview();
    try {
      if (captureInPanel) {
        const result = await flush();
        const failure = result?.saveError || currentState.current?.saveError;
        if (failure) throw new Error(failure);
      }
      await open();
      switchMode('compact');
    } catch (reason) { report(reason); }
    finally { openingWorkbench.current = false; }
  };
  const openWorkbench = (id: string, date?: string) => { void handoffToWorkbench(() => api.openWorkbench(id, undefined, date)); };
  const showFeedback = snapshot?.saveError || error || status;
  const peekOccurrence = peekSubject ? subjectOccurrence : null;
  const peekDate = peekOccurrence?.originalDate;
  const peekDone = peekOccurrence?.done ?? peekSubject?.done ?? false;
  const canCompletePeek = peekSubject && (peekOccurrence || !peekSubject.schedule || peekSubject.schedule.repeat === 'none');
  const focusTarget = peekSubject ?? todayRows.find(inFeed)?.item ?? otherRows.find(inFeed)?.item;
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
    void api.focusControl(action, action === 'start' ? focusTarget?.id : peekSubject?.id,
      action === 'start' ? 1500 : undefined, snapshot?.generation).catch(report);
  };
  const quickSchedule = (date: string, clock: string | null) => {
    changeDraft({ ...draft, schedule: date ? { date, time: clock, repeat: 'none', remind: Boolean(clock && draft.schedule?.remind) } : null });
  };
  const openSchedule = (open: boolean) => {
    clearReview();
    setScheduleOpen(open);
    setTagsOpen(false);
    setCategoryPanel(null);
  };
  const openTags = () => {
    setTagsOpen(!tagsOpen); setScheduleOpen(false);
    setReviewEditing(false);
    setCategoryPanel(null);
  };

  const focusTools = <div className="island-tools" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false); }}>
    <button type="button" className="island-focus-status" aria-label="专注与快记" aria-expanded={toolsOpen} title="专注与快记" onClick={() => setToolsOpen(!toolsOpen)}>
      <i className="island-status-dot" aria-hidden="true" />
      事务岛 <small>{feedCount} 项</small></button>
    {toolsOpen && <div className="island-tool-menu">{focusActive ? <>
      <button type="button" onClick={() => { focusAction(focus?.status === 'running' ? 'pause' : 'resume'); setToolsOpen(false); }}><Icon name={focus?.status === 'running' ? 'pause' : 'play'} size={15} />{focus?.status === 'running' ? '暂停专注' : '继续专注'}</button>
      <button type="button" onClick={() => { focusAction('finish'); setToolsOpen(false); }}><Icon name="stop" size={15} />结束专注</button>
    </> : focusTarget && <button type="button" onClick={() => { focusAction('start'); setToolsOpen(false); }}><Icon name="focus" size={15} />开始专注</button>}
    <button type="button" onClick={() => openInlineCapture()}><Icon name="edit" size={16} />快记</button>
    </div>}
  </div>;
  const pinAction = <button type="button" className="icon-button small island-pin" aria-pressed={pinned} title={pinned ? '恢复自动收起' : '固定展开'} aria-label={pinned ? '恢复自动收起' : '固定展开'} onClick={() => { clearTimeout(leave.current); setPinned(!pinned); }}>
    {sidePeek ? <StitchIcon name="pin" size={16} /> : <Icon name="pin" size={16} />}
  </button>;
  const foldAction = <button className="icon-button island-fold" type="button" aria-label="收起事务岛" title="收起事务岛" data-direction={sidePeek ? dock : undefined} onClick={() => switchMode('compact')}>
    {sidePeek ? <StitchIcon name="down" size={16} /> : <Icon name="down" size={16} />}
  </button>;
  const showBodyPreview = (anchor: HTMLElement, item: Entry, originalDate?: string, context = '') => {
    if (orderEnabled) return;
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      if (!anchor.isConnected || modeRef.current !== 'peek' || openingWorkbench.current) return;
      const { top, bottom } = anchor.getBoundingClientRect();
      const above = innerHeight - bottom < Math.min(176, innerHeight / 2);
      const width = Math.min(304, innerWidth - 24);
      setBodyPreview({ id: item.id, originalDate, context, left: innerWidth - width - 12,
        top: above ? Math.max(48, top - 4) : bottom + 4, above });
    }, 360);
  };
  const hideBodyPreview = () => {
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => setBodyPreview(null), 160);
  };
  const previewItem = bodyPreview && activeItems.find(item => item.id === bodyPreview.id);
  const previewTitle = previewItem?.text.split('\n', 1)[0];
  const currentBody = peekSubject && <section className="island-feed-current" aria-label={focusVisible ? '专注计时' : '当前事项'}>
    <div className="island-overview" data-island-motion-part>
      <div className="island-current">
        <small className="island-current-state"><i aria-hidden="true" />{focusVisible ? focusStatus : '当前事项'}</small>
        <button type="button" className="island-current-title" onPointerEnter={event => showBodyPreview(event.currentTarget, peekSubject, peekDate)}
          onPointerLeave={hideBodyPreview} onFocus={event => showBodyPreview(event.currentTarget, peekSubject, peekDate)} onBlur={hideBodyPreview}
          onClick={() => openWorkbench(peekSubject.id, peekDate)}>{peekSubject.text.split('\n')[0]}</button>
      </div>
      {focusVisible && <div className="island-focus-readout"><span className="island-focus" aria-label="剩余专注时间">{clockLabel(remaining)}</span></div>}
    </div>
    {focusVisible && <div className="island-progress" role="progressbar" aria-label="专注进度" aria-valuemax={total} aria-valuenow={total - remaining} data-island-motion-part><span style={{ width: `${100 * (total - remaining) / total}%` }} /></div>}
    {(canCompletePeek || activeReminder || postponed) && <div className="island-quick-actions" data-island-motion-part>
      {canCompletePeek && <button className="primary-button" aria-label={peekDone ? '撤销本次完成' : '完成本次'}
        onClick={() => { void mutate({ type: 'setDone', id: peekSubject.id, date: peekDate, done: !peekDone }, snapshot?.generation); }}>
        <Icon name="check" size={14} />{peekDone ? '撤销本次完成' : '完成本次'}</button>}
      {activeReminder && <button className="plain-button island-secondary" onClick={() => { void snooze(); }}>
        <Icon name="clock" size={14} />推迟 15 分钟</button>}
      {!activeReminder && postponed && <span className="island-postponed" role="status">
        {sidePeek ? <StitchIcon name="clock" size={14} /> : <Icon name="clock" size={15} />}已推迟至 <time dateTime={postponed.toISOString()}>{dateKey(postponed) === today ? '' : `${postponed.getMonth() + 1}/${postponed.getDate()} `}{postponed.toTimeString().slice(0, 5)}</time></span>}
    </div>}
  </section>;
  function renderFeedRow({ item, occurrence, deadline }: FeedRow, orderIndex?: number) {
    const original = occurrence?.originalDate;
    const title = item.text.split('\n')[0];
    const reminder = reminders.find(candidate => candidate.item.id === item.id && candidate.occurrenceDate === original);
    const actual = occurrence ? effectiveReminderAt(item, occurrence, snapshot?.reminders.receipts ?? []) : null;
    const reminderDate = actual ? dateKey(actual) : null;
    const reminderTime = actual?.toTimeString().slice(0, 5);
    const dateLabel = (date: string) => date === today ? '今日' : date.slice(5).replace('-', '/');
    const deferred = occurrence && reminderDate && reminderTime && (reminderDate !== occurrence.date || reminderTime !== occurrence.time);
    const shifted = occurrence && original !== occurrence.date;
    const inFocus = focus?.status === 'running' && item.id === peekSubject?.id && original === peekDate;
    const previewContext = shifted ? `原期 ${original}` : '';
    const done = occurrence?.done ?? item.done;
    const priority = entryPriority(item);
    const label = done ? '已完成' : priority !== 'normal' ? priorityLabels[priority] : inFocus ? '进行中' : shifted ? `原 ${original?.slice(5).replace('-', '/')}` : null;
    return <div className="island-event" key={`${item.id}:${original ?? ''}`} data-focus={inFocus || undefined}
      {...(orderIndex !== undefined ? eventDrag.row(item.id) : {})}
      data-priority={priority !== 'normal' ? priority : undefined} data-deadline={deadline} data-done={done || undefined}>
      <span className="island-event-time" data-other-day={Boolean(occurrence && occurrence.date !== today)}>
        {occurrence ? <time dateTime={occurrence.time ? `${occurrence.date}T${occurrence.time}` : occurrence.date}>
          {dateLabel(occurrence.date)} {occurrence.time ?? '全天'}截止
        </time> : '无截止'}
        {deferred && <span className="island-event-reminder-delay">{dateLabel(reminderDate)} {reminderTime} 提醒</span>}
      </span>
      <input type="checkbox" checked={done} aria-label={`${done ? '撤销完成' : '完成事项'}：${title}`}
        title={done ? '撤销完成' : shifted ? `完成本次（原期 ${original}）` : '标记为完成'}
        onChange={() => { void mutate(reminder && !done
          ? { type: 'reminderAction', key: reminder.key, action: 'complete' }
          : { type: 'setDone', id: item.id, date: original, done: !done }, snapshot?.generation); }} />
      <button type="button" onClick={() => openWorkbench(item.id, original)}
        onPointerEnter={event => showBodyPreview(event.currentTarget, item, original, previewContext)} onPointerLeave={hideBodyPreview}
        onFocus={event => showBodyPreview(event.currentTarget, item, original, previewContext)} onBlur={hideBodyPreview}><StyledText text={item.text} textStyles={item.textStyles} end={title.length} /></button>
      {(deadline || label) && <span className="island-event-labels">
        {deadline && <small className="island-deadline-label">{deadlineLabels[deadline]}</small>}
        {label && <small className={done ? 'island-completed-label' : priority !== 'normal' ? 'island-priority' : inFocus ? 'island-event-active' : undefined}>{label}</small>}
      </span>}
      {orderIndex !== undefined && <OrderControls id={item.id} name={title} before={visiblePendingIds[orderIndex - 1]}
        after={visiblePendingIds[orderIndex + 1]} saving={orderSaving} drag={eventDrag} move={moveEvent} />}
    </div>;
  }
  const boardLink = <button className="text-button island-feed-link" type="button" onClick={() => {
    void handoffToWorkbench(() => api.openWorkbenchSection('all', activeCategory ?? undefined));
  }}>打开便签看板 <span aria-hidden="true">›</span></button>;
  const capsuleTitle = dock === 'top' ? (nextTitle ? `${compactText} · 下个提醒 ${nextTime} ${nextTitle}` : topCapsuleLabel) : sideText;

  return <main ref={islandSurface} className={`island ${mode} dock-${dock}${sidePeek ? ' island-side-peek' : ''} ${islandMotion === 'off' ? 'motion-reduced' : ''}`}
    data-drop-active={dropActive || undefined} data-capture-layout={mode === 'capture' ? captureLayout : undefined}
    data-peek-layout={mode === 'peek' ? peekLayout : undefined} data-island-content={content}
    data-review-no-time={unresolvedTime || undefined}
    style={islandThemeStyle(islandTheme, islandPalette)} data-theme={islandTheme} data-tone={islandThemeTone(islandTheme, islandPalette)} data-compact-content={compactContent} data-motion={islandMotion} data-expand-trigger={expandTrigger}
    aria-label="悬笺事务岛" data-testid="app" data-expanded={mode !== 'compact'} data-mode={mode} data-material={acrylic ? 'acrylic' : 'paper'} data-material-reason={material}
    onMouseEnter={() => {
      clearTimeout(leave.current);
      if (modeRef.current === 'compact' && requestedMode.current === 'compact' && !openingWorkbench.current && expandTrigger === 'hover') {
        clearTimeout(hover.current);
        hover.current = setTimeout(() => {
          if (modeRef.current === 'compact' && currentState.current?.data.settings.islandExpandTrigger !== 'click') switchRef.current('peek');
        }, 200);
      }
    }}
    onMouseLeave={() => { clearTimeout(hover.current); if (modeRef.current === 'peek' && !pinned && !captureInPanel && !orderVisible && !openingWorkbench.current) leave.current = setTimeout(() => switchRef.current('compact'), 550); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (toolsOpen) { setToolsOpen(false); return; }
        if (bodyPreview) { closeBodyPreview(); return; }
        if (categoryPanel && !savingCategory) { closeCategory(); return; }
        if (captureInPanel) { void closeInlineCapture(); return; }
        if (ordering) { setOrdering(false); eventDrag.end(); return; }
        switchMode('compact');
      }
    }}>
    {mode === 'compact' ? <div className="island-compact-surface">
      <button className="island-capsule" type="button" data-testid="capsule" aria-expanded={expandTrigger === 'click' ? false : undefined}
        aria-label={`${dock === 'top' ? topCapsuleLabel : sideText}，${expandTrigger === 'click' ? '点击展开' : '点击快记'}`}
        title={expandTrigger === 'click' ? `${capsuleTitle} · 点击胶囊查看事项` : capsuleTitle}
        onClick={() => switchMode(expandTrigger === 'click' ? 'peek' : 'capture', true)}>
        {dock === 'top' ? <span className="island-focus-ring" aria-hidden="true" data-island-motion-part>
          <Icon name="hourglass" size={14} />
        </span> : <><span className="island-edge-arrow" data-direction={dock === 'left' ? 'right' : 'left'} aria-hidden="true" data-island-motion-part><StitchIcon name="down" size={15} /></span><i className="island-bookmark" aria-hidden="true" data-island-motion-part /></>}
        {dock === 'top' ? <>
          <span className="island-capsule-subject" data-island-motion-part><span className="island-capsule-text">{compactText}</span>
            {compactFocus && <span className="island-capsule-meta" title={focus?.status === 'paused' ? '专注已暂停' : '专注中'}>{clockLabel(remaining)}</span>}
          </span>
          {nextTitle && <span className={`island-next-reminder${nextIsCurrent ? ' same-occurrence' : ''}`} aria-label={`下个提醒 ${nextTime} ${nextTitle}`} data-island-motion-part>
            <i aria-hidden="true" /><time dateTime={nextReminder?.at.toISOString()}>{nextTime}</time>{!nextIsCurrent && <span>{nextTitle}</span>}
          </span>}
        </> : <span className="island-capsule-text" data-island-motion-part>{sideText}</span>}
      </button>
      {dock === 'top' && !summaryCompact && compactSubject && canComplete && <button type="button" className="island-compact-done" data-island-motion-part
        aria-label={compactDone ? '撤销本次完成' : '完成本次'} title={compactDone ? '撤销本次完成' : '完成本次'} aria-pressed={compactDone}
        onMouseEnter={() => clearTimeout(hover.current)}
        onClick={() => { void mutate({ type: 'setDone', id: compactSubject.id, date: compactOccurrence?.originalDate, done: !compactDone }, snapshot?.generation); }}>
        <Icon name="check" size={13} /><span>{compactDone ? '已完成' : '完成'}</span>
      </button>}
    </div> : <section className="island-detail" data-testid={mode === 'peek' ? 'island-feed' : undefined}>
      {mode === 'peek' &&
        <header className="island-feed-head" data-island-motion-part>
          {focusTools}
          <button className="icon-button small" type="button" aria-label="快记" title="快记" aria-expanded={captureInPanel} onClick={() => openInlineCapture()}><Icon name="plus" size={16} /></button>
          {pinAction}
          <button className="icon-button small" type="button" aria-label="设置" title="偏好设置"
            onClick={() => { void handoffToWorkbench(() => api.openWorkbenchSection('settings')); }}><StitchIcon name="gear" size={16} /></button>
          {foldAction}
        </header>}
      <div className={mode === 'peek' ? 'island-feed-layout' : 'island-capture-layout'} data-category-placement={mode === 'peek' ? categoryPlacement : undefined}>
      {mode === 'peek' && <div className="island-feed-nav" data-island-motion-part><span className="island-feed-nav-title">分类</span><div className="island-feed-tabs" ref={feedTablist} role="tablist" aria-orientation={categoryPlacement === 'top' ? 'horizontal' : 'vertical'} aria-label="事务岛分类"
          onKeyDown={event => {
            const [previous, next] = categoryPlacement === 'top' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
            if (![previous, next, 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const last = feedTabs.length - 1;
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? last :
              (activeCategoryIndex + (event.key === next ? 1 : last)) % feedTabs.length;
            selectFeed(feedTabs[index].id);
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[index]?.focus();
          }}>
          {feedTabs.map(({ id, name }, index) => <button key={id ?? ''} type="button" role="tab" id={`island-feed-tab-${index}`}
            aria-controls="island-feed-panel" aria-selected={activeCategory === id} aria-label={name} tabIndex={activeCategory === id ? 0 : -1}
            disabled={captureInPanel && (saving || savingCategory)} onClick={() => selectFeed(id)}><span>{name}</span><small aria-hidden="true">{id ? categoryCounts.get(id) ?? 0 : totalRows}</small></button>)}
        </div><button type="button" className="island-feed-add-category" aria-label="新建分类" disabled={!snapshot || saving || savingCategory}
          onClick={() => openInlineCapture(true)}><Icon name="plus" size={13} /><span>新分类</span></button></div>}
      <div className={mode === 'peek' ? 'island-feed-content' : 'island-capture-content'} onScroll={() => { if (bodyPreview) closeBodyPreview(); }}>
      {(mode === 'capture' || captureInPanel) && <section className={`island-capture-editor${captureInPanel ? ' inline' : ''}`} aria-label="快记编辑器">
        <div className="island-capture-line" data-island-motion-part><textarea className="island-capture" ref={editor} aria-label="快记内容" placeholder="记下一件事，或粘贴链接" value={draft.text} maxLength={20000} disabled={saving}
          onChange={event => { clearReview(); changeDraft({ ...draftRef.current, text: event.target.value }); }}
          onPaste={event => {
            const reference = pastedReference(event.clipboardData.getData('text/plain'));
            if (reference) { event.preventDefault(); appendReferences([reference]); }
          }} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !composing.current) { event.preventDefault(); void save(); }
          }} />{!captureInPanel && <button className="icon-button island-fold" type="button" aria-label="收起事务岛" title="收起事务岛" onClick={() => switchMode('compact')}><Icon name="down" size={16} /></button>}</div>
        {references.length > 0 && <div className="island-reference-chips" aria-label="已收录引用">
          {references.map((reference, index) => {
            const { name, detail } = referenceLabels[index];
            const label = detail ? `${name} ${detail}` : name;
            return <div className="island-reference-chip" key={reference.kind + reference.target} title={reference.target} data-kind={reference.kind}>
              <Icon name={reference.kind === 'url' ? 'link' : 'note'} size={14} />
              <span>{label}</span>
              <button type="button" className="icon-button" disabled={saving} aria-label={`移除引用 ${label}`}
                onClick={() => changeDraft({ ...draftRef.current, references: references.filter((_, i) => i !== index) })}><Icon name="close" size={12} /></button>
            </div>;
          })}
        </div>}
        {review && <section className="island-review" aria-label="确认提醒">
          {(unresolvedTime || technologyStyle) && <span className="island-review-icon"><Icon name="clock" size={16} /></span>}
          <div className="island-review-info">
            <div className="island-review-time"><strong>{unresolvedTime ? '未识别提醒时间' : customTime ? '提醒时间' : '识别到的提醒'}</strong>
              {!reviewEditing && (review.choices.length > 1 && !customTime ? <select aria-label="提醒时间候选" value={candidateTime ? `${candidateTime.date}T${candidateTime.time}` : ''}
                onChange={event => setCandidate(review.choices.find(value => `${value.date}T${value.time}` === event.target.value) ?? null)}>
                <option value="">选择具体时间</option>
                {review.choices.map(choice => <option key={`${choice.date}T${choice.time}`} value={`${choice.date}T${choice.time}`}>{timeCaption(choice)}</option>)}
              </select> : candidateTime && <time dateTime={`${candidateTime.date}T${candidateTime.time}`}>{timeCaption(candidateTime)}</time>)}
            </div>
            {reviewEditing && <div className="island-inline-schedule">
              <DateField label="确认提醒日期" autoFocus={!candidate?.date} value={candidate?.date ?? ''} min={today}
                onPickerOpenChange={setSchedulePickerOpen} onChange={date => setCandidate({ date, time: candidate?.time ?? '' })} />
              <TimeField label="确认提醒时间" autoFocus={Boolean(candidate?.date)} value={candidate?.time ?? ''} placeholder="未设置"
                onPickerOpenChange={setSchedulePickerOpen} onChange={time => setCandidate({ date: candidate?.date ?? '', time })} />
            </div>}
            <p title={review.title}><span>事项</span>{review.title}</p>
          </div>
          {!reviewEditing && <button type="button" className="text-button" onClick={() => { setTagsOpen(false); setCategoryPanel(null); setReviewEditing(true); }}>{unresolvedTime ? '选时间' : '改时间'}</button>}
        </section>}
        {scheduleOpen && !review && <div className="island-inline-schedule island-deadline-field">
          <DateField label="快记截止日期" value={draft.schedule?.date ?? ''} onPickerOpenChange={setSchedulePickerOpen}
            onChange={date => quickSchedule(date, draft.schedule?.time ?? null)} />
          <TimeField label="快记截止时间" value={draft.schedule?.time ?? ''} onPickerOpenChange={setSchedulePickerOpen}
            onChange={time => quickSchedule(draft.schedule?.date ?? today, time || null)} />
          <label className="island-remind-toggle"><input type="checkbox" checked={Boolean(draft.schedule?.remind)} disabled={!draft.schedule?.time}
            onChange={event => { if (draft.schedule) changeDraft({ ...draft, schedule: { ...draft.schedule, remind: event.target.checked } }); }} />到时提醒</label>
          {draft.schedule && <button className="text-button" type="button" onClick={() => { quickSchedule('', null); openSchedule(false); }}>清除</button>}
        </div>}
        {tagsOpen && <div className="island-tag-field"><input autoFocus aria-label="快记标签" placeholder="输入标签，用逗号分隔" value={tagText}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onChange={event => {
            const value = event.target.value; setTagText(value);
            changeDraft({ ...draft, tags: [...new Set(value.split(/[,，、\s]+/u).map(tag => tag.replace(/^#+/, '')).filter(Boolean))] });
          }} onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing.current) {
              event.preventDefault(); openTags(); editor.current?.focus();
            }
          }} /></div>}
        {categoryPanel && <div className="island-category-field" id="capture-category" data-testid="capture-category">
          <Icon name="folderOpen" size={15} />
          {categoryPanel === 'select' ? <>
            <select aria-label="选择快记分类" value={draftCategory ?? ''} onChange={event => {
              const id = event.target.value || null;
              changeDraft({ ...draftRef.current, categoryId: id });
              if (captureInPanel) setFeedCategory(id);
            }}>
              {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
            <button type="button" className="plain-button" onClick={() => { setCategoryName(''); setCategoryPanel('new'); }}>
              <Icon name="plus" size={14} />新建分类
            </button>
          </> : <>
            <input type="text" aria-label="输入分类名称" placeholder="输入分类名称" value={categoryName} maxLength={16} autoFocus disabled={savingCategory}
              onChange={event => setCategoryName(event.target.value)}
              onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing.current) {
                  event.preventDefault();
                  void saveCategory();
                }
              }} />
            <button type="button" className="primary-button" disabled={savingCategory || !categoryName.trim()} onClick={() => { void saveCategory(); }}>添加</button>
            <button type="button" className="icon-button" aria-label="取消新建分类" disabled={savingCategory} onClick={() => {
              setCategoryName('');
              if (categories.length) setCategoryPanel('select');
              else closeCategory();
            }}><Icon name="close" size={14} /></button>
          </>}
        </div>}
        <div className="island-actions" data-island-motion-part>
          {!review && <button className="plain-button island-secondary capture-reminder" type="button" aria-label="快记截止" title={scheduleCaption || undefined} aria-expanded={scheduleOpen} onClick={() => openSchedule(!scheduleOpen)}><Icon name="clock" size={14} /><span>{scheduleCaption || '截止'}</span></button>}
          <button type="button" className="plain-button island-category" aria-label="快记分类" aria-expanded={Boolean(categoryPanel)}
            aria-controls={categoryPanel ? 'capture-category' : undefined} data-selected={Boolean(selectedCategory)} disabled={!snapshot || saving || savingCategory}
            title={selectedCategory?.name} onClick={openCategory}><Icon name="folder" size={14} /><span>{selectedCategory?.name ?? '分类'}</span></button>
          <button className="plain-button island-secondary" type="button" aria-expanded={tagsOpen} title={draft.tags?.join('，')} aria-label="设置快记标签"
            onClick={openTags}><Icon name="tag" size={14} /><span className="island-capture-tag">{draftTags[0] ?? '标签'}</span>{draftTags.length > 1 && <small>+{draftTags.length - 1}</small>}</button>
          <button type="button" className="plain-button island-secondary" disabled={!snapshot || saving} onClick={() => { void chooseFile(); }}><Icon name="paperclip" size={14} />添加文件</button>
          <div className="island-save-actions">
            {captureInPanel && <button type="button" className="plain-button island-save-only" disabled={saving || savingCategory} onClick={() => { void closeInlineCapture(); }}>取消</button>}
            {review ? <>
              <button type="button" className="plain-button island-save-only" disabled={!snapshot || saving || savingCategory} onClick={() => { void save('entry'); }}>不设提醒</button>
              <button type="button" className="primary-button" disabled={!snapshot || !candidateTime || saving || savingCategory} onClick={() => { void save('reminder'); }}>保存并设提醒</button>
            </> : <button type="button" className="primary-button" title="存入纸笺（回车）" disabled={!snapshot || !draft.text.trim() || saving || savingCategory} onClick={() => { void save(); }}>存入纸笺</button>}
          </div>
        </div>
      </section>}
      {mode === 'peek' &&
        <section key={activeCategory ?? ''} className={peekLayout === 'empty' ? 'island-feed-empty' : 'island-feed-scroll'} role="tabpanel" onScroll={closeBodyPreview}
          id="island-feed-panel" aria-labelledby={`island-feed-tab-${activeCategoryIndex}`} data-island-motion-part>
          {peekLayout === 'empty' ? <>
            <div className="island-empty-message"><i aria-hidden="true"><Icon name="check" size={16} /></i>
              <span>{showFeedback || (snapshot ? '暂无事项' : '正在读取…')}</span></div>
          </> : <>{currentBody}{feedGroups.filter(group => group.rows.length > 0).map(({ id, label, rows }) =>
            <section key={id} className="island-feed-group" data-feed-group={id} aria-label={label}>
              <div className="island-feed-group-head">
                <h2><span>{label}</span><small>{rows.length} 项</small></h2>
                {id === 'pending' && <div className="island-order-tools">
                  {!orderEnabled && <small className="island-feed-sort-caption">{savedOrder.length ? '手动优先' : '截止倒序'}</small>}
                  {orderEnabled && savedOrder.length > 0 && <button type="button" disabled={orderSaving}
                    title="清除所有手动事项位置，按截止时间排序"
                    onClick={() => { void saveIslandOrder([]); }}>恢复默认排序</button>}
                  {api.isDesktop && !captureInPanel && (visiblePendingIds.length > 1 || orderEnabled || savedOrder.length > 0) &&
                    <button type="button" aria-pressed={orderEnabled}
                      onClick={() => {
                        clearTimeout(previewTimer.current);
                        clearTimeout(leave.current);
                        setBodyPreview(null);
                        eventDrag.end();
                        setOrdering(!orderEnabled);
                      }}>{orderEnabled ? '完成排序' : '调整顺序'}</button>}
                </div>}
              </div>
              <div className="island-events">{rows.map(row => renderFeedRow(row,
                id === 'pending' && orderEnabled && firstRowById.get(row.item.id) === row ? visiblePositions.get(row.item.id) : undefined))}</div>
            </section>
          )}</>}
        </section>}
      {mode === 'capture' && showFeedback && <p role={error || snapshot?.saveError ? 'alert' : 'status'} className="island-message">{showFeedback}</p>}
      </div>
      </div>
        {mode === 'peek' && <footer className="island-feed-footer">
          {showFeedback && <span className="island-message" role={error || snapshot?.saveError ? 'alert' : 'status'} title={showFeedback}>{showFeedback}</span>}
          {boardLink}
        </footer>}
      {mode === 'peek' && bodyPreview && previewItem && <aside className="island-body-preview" aria-label="事项正文预览"
        style={{ left: bodyPreview.left, top: bodyPreview.top, maxHeight: bodyPreview.above ? bodyPreview.top - 8 : innerHeight - bodyPreview.top - 8 }}
        data-above={bodyPreview.above || undefined} onPointerEnter={() => clearTimeout(previewTimer.current)} onPointerLeave={hideBodyPreview} onFocusCapture={() => clearTimeout(previewTimer.current)}>
        <header><Icon name="note" size={13} /><strong>正文预览 · {previewTitle}</strong>
          <button type="button" className="icon-button" aria-label="关闭正文预览" onClick={closeBodyPreview}><Icon name="close" size={13} /></button></header>
        <div className="island-body-preview-text">
          <p><StyledText text={previewItem.text} textStyles={previewItem.textStyles}
            start={previewTitle && previewTitle.length < previewItem.text.length ? previewTitle.length + 1 : 0} /></p>
          {bodyPreview.context && <small>{bodyPreview.context}</small>}
        </div>
        <footer><button type="button" className="text-button" onClick={() => openWorkbench(previewItem.id, bodyPreview.originalDate)}>在编辑器打开 <span aria-hidden="true">›</span></button></footer>
      </aside>}
    </section>}
  </main>;
}
