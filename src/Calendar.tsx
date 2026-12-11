import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Solar } from 'lunar-javascript';
import { isDesktop } from './api';
import { StitchIcon as Icon } from './icons';
import PaperSelect from './PaperSelect';
import TemplatePicker from './TemplatePicker';
import { FormattedTextarea, StyledText } from './TextFormatting';
import { markdownToPlainSummary, stripMarkdownSyntax } from './markdown-preview';
import { activeIslandPalette, islandThemeTone } from './island-appearance';
import { applyTemplate, templateInsertsText } from './templates';
import { useDraftPersistence } from './draft-persistence';
import { entryPriority, priorityLabels, priorityLevels, templateTextLimit, type CalendarPreferences as Preferences, type Draft, type Entry, type EntryTemplate, type PriorityLevel, type Snapshot } from './types';
import type { useSnapshot } from './state';
import { effectiveReminderAt } from './reminder-display';
import { calendarCreateFormId, calendarWorkStatus, categoryColor, dateKey, effectiveDay, hasWorkCalendar, occurrenceFor, occurrencesOn, monthDays, parseDay, scheduleForOccurrence, type Occurrence } from './calendar-utils';
import { calendarLunarDay } from './lunar';
import { calendarDayPreview, isOverdueCalendarTask, orderCalendarAgenda } from './calendar-display';
import { matchesPaperQuery, parsePaperQuery } from './quick-find-search';
import './calendar.css';

const initialPreferences: Preferences = { opacity: 1, embedded: false, topmost: false, showLunar: true, weekStart: 'sunday' };
type ViewPreferences = Pick<Preferences, 'showLunar' | 'ganZhi' | 'weekStart'>;
const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
const sundayFirst = [0, 1, 2, 3, 4, 5, 6];
const mondayFirst = [1, 2, 3, 4, 5, 6, 0];
const repeatNames = { none: '', daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年', workday: '工作日' };
const calendarModes = [
  { label: '仅公历', showLunar: false, ganZhi: false },
  { label: '公历·农历', showLunar: true, ganZhi: false },
  { label: '干支节气', showLunar: true, ganZhi: true },
] as const;
const dayFlags = { holiday: { mark: '休', label: '放假' }, makeup: { mark: '班', label: '补班' } } as const;

const blankQuickDraft: Draft = { text: '', kind: 'task', categoryId: null };
const inlineDraftId = 'calendar-inline';
const legacyDraftId = 'calendar-window';
type QuickSave = { id: string; generation: number; category: string; query: string };

function MonthArrow({ next = false }: { next?: boolean }) {
  return <svg className="glyph" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={next ? 'm10 5 7 7-7 7' : 'm14 5-7 7 7 7'} />
  </svg>;
}

export { calendarCreateFormId };

interface InlineCalendar {
  active: boolean;
  query: string;
  setQuery: (value: string | ((current: string) => string)) => void;
  onEdit: (item: Entry, originalDate: string, adjustOccurrence: boolean) => Promise<void>;
  onCreate: (date: string, categoryId?: string) => Promise<void>;
  registerDraftFlush?: (flush: (() => Promise<unknown>) | null) => void;
  status?: ReactNode;
}

export function CalendarView({ model, inline }: {
  model: Pick<ReturnType<typeof useSnapshot>, 'snapshot' | 'dispatch' | 'mutate'>;
  inline: InlineCalendar;
}) {
  const [now, setNow] = useState(() => new Date());
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1, 12));
  const [selected, setSelected] = useState(() => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12));
  const selectedKey = dateKey(selected);
  const todayKey = dateKey(now);
  const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const { snapshot, dispatch, mutate } = model;
  const data = snapshot?.data;
  const theme = data?.settings.islandTheme ?? 'warm';
  const palette = activeIslandPalette(data?.settings, theme);
  const tone = islandThemeTone(theme, palette);
  const [error, setError] = useState('');
  const [preferenceError, setPreferenceError] = useState('');
  const [busy, setBusy] = useState(false);
  const { query, setQuery, active: viewActive, registerDraftFlush } = inline;
  const [legacyDraftGeneration, setLegacyDraftGeneration] = useState<number>();
  const restoringLegacyDraft = legacyDraftGeneration !== undefined && legacyDraftGeneration === snapshot?.generation;
  const draftId = restoringLegacyDraft ? legacyDraftId : inlineDraftId;
  const hasLegacyDraft = Boolean(data?.drafts?.[legacyDraftId]?.text.trim());
  const [quickDraft, setQuickDraft] = useState<Draft>(blankQuickDraft);
  const quickDraftRef = useRef(quickDraft);
  const [quickGeneration, setQuickGeneration] = useState<number>();
  const canQuickFill = isDesktop && snapshot !== null && quickGeneration === snapshot.generation;
  const [quickSaving, setQuickSaving] = useState(false);
  const quickSavingRef = useRef(false);
  const [quickSavePending, setQuickSavePending] = useState<QuickSave | null>(null);
  const pendingQuickSave = useRef<QuickSave | null>(null);
  const setSavePending = (value: QuickSave | null) => {
    pendingQuickSave.current = value;
    setQuickSavePending(value);
  };
  const [quickWriteError, setQuickWriteError] = useState('');
  const quickWriteErrorRef = useRef('');
  const reportQuickWrite = (message: string) => {
    quickWriteErrorRef.current = message;
    setQuickWriteError(message);
  };
  const [appliedTemplateName, setAppliedTemplateName] = useState<string | null>(null);
  const templateApplied = appliedTemplateName !== null;
  const multilineQuickDraft = templateApplied || quickDraft.text.includes('\n');
  const quickLocked = quickSaving || Boolean(quickSavePending);
  const quickRef = useRef<HTMLTextAreaElement>(null);
  const quickComposition = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsDialogRef = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState('all');
  const selectedCategory = data?.categories.find(value => value.id === category);
  const activeCategory = selectedCategory?.id ?? (category === 'uncategorized' ? category : 'all');
  const [preferences, setPreferences] = useState<Preferences>(initialPreferences);
  const [preferencesGeneration, setPreferencesGeneration] = useState<number>();
  const [preferenceBusy, setPreferenceBusy] = useState(false);
  const preferencesRef = useRef(initialPreferences);
  const preferenceQueue = useRef(Promise.resolve());
  const preferenceVersion = useRef(0);
  const generation = useRef(snapshot?.generation);
  generation.current = snapshot?.generation;
  const { stage: stageQuickDraft, flush: flushStagedQuickDraft } = useDraftPersistence(async (operation, expectedGeneration) => {
    try {
      const result = await dispatch(operation, expectedGeneration);
      if (generation.current === expectedGeneration) reportQuickWrite(result.saveError || '');
      return result;
    } catch (reason) {
      if (generation.current === expectedGeneration) reportQuickWrite(String(reason));
      throw reason;
    }
  }, draftId, snapshot?.generation);
  const preferencesReady = !isDesktop || (generation.current !== undefined && preferencesGeneration === generation.current);
  const showLunar = preferences.showLunar;
  const ganZhi = showLunar && Boolean(preferences.ganZhi);
  const weekStart = preferences.weekStart ?? 'sunday';

  useLayoutEffect(() => {
    if (viewActive) gridRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [data?.settings.uiFontScale, selected, viewActive, weekStart]);

  useLayoutEffect(() => {
    const stored = snapshot?.data.drafts?.[draftId] ?? blankQuickDraft;
    quickDraftRef.current = stored;
    setQuickDraft(stored);
    setQuickGeneration(snapshot?.generation);
    setSavePending(null);
    setAppliedTemplateName(null);
    reportQuickWrite('');
  }, [draftId, snapshot?.generation]);

  const flushQuickDraft = async () => {
    if (quickComposition.current || quickSavingRef.current) throw new Error('请先结束当前月历快填操作。');
    await flushStagedQuickDraft();
    if (pendingQuickSave.current) throw new Error('月历纸笺尚未写入本机，请重试保存。');
    if (quickWriteErrorRef.current) throw new Error(quickWriteErrorRef.current);
  };
  const flushQuickDraftRef = useRef(flushQuickDraft);
  flushQuickDraftRef.current = flushQuickDraft;
  useLayoutEffect(() => {
    registerDraftFlush?.(() => flushQuickDraftRef.current());
    return () => registerDraftFlush?.(null);
  }, [registerDraftFlush]);

  const switchQuickDraft = async () => {
    const expectedGeneration = snapshot?.generation;
    if (!canQuickFill || expectedGeneration === undefined || quickComposition.current ||
      quickSavingRef.current || pendingQuickSave.current) return;
    const flushed = flushQuickDraft();
    quickSavingRef.current = true;
    setQuickSaving(true);
    try {
      await flushed;
      if (generation.current === expectedGeneration) {
        setLegacyDraftGeneration(restoringLegacyDraft ? undefined : expectedGeneration);
        setError('');
        requestAnimationFrame(() => quickRef.current?.focus({ preventScroll: true }));
      }
    } catch (reason) {
      if (generation.current === expectedGeneration) setError(`草稿无法切换：${String(reason)}`);
    } finally {
      quickSavingRef.current = false;
      setQuickSaving(false);
    }
  };

  useLayoutEffect(() => {
    if (!viewActive) return;
    setNow(new Date());
    const clock = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(clock);
  }, [viewActive]);

  useEffect(() => {
    if (data && category !== activeCategory) setCategory(activeCategory);
  }, [activeCategory, category, data]);

  useEffect(() => {
    if (!isDesktop || !snapshot?.calendarPreferences || preferenceBusy) return;
    preferencesRef.current = snapshot.calendarPreferences;
    setPreferences(snapshot.calendarPreferences);
    setPreferencesGeneration(snapshot.generation);
  }, [snapshot?.calendarPreferences, snapshot?.generation, preferenceBusy]);

  useLayoutEffect(() => {
    if (!viewActive || !settingsOpen) return;
    const dialog = settingsDialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [settingsOpen, viewActive]);

  useEffect(() => {
    if (viewActive) return;
    setSettingsOpen(false);
  }, [viewActive]);

  const setting = (update: Partial<ViewPreferences>) => {
    const next = { ...preferencesRef.current, ...update };
    const version = ++preferenceVersion.current;
    const expectedGeneration = generation.current;
    setPreferenceError('');
    preferencesRef.current = next; setPreferences(next); setPreferenceBusy(true);
    preferenceQueue.current = preferenceQueue.current.then(async () => {
      try {
        if (generation.current !== expectedGeneration) return;
        if (isDesktop) await invoke('calendar_preferences', { ...update, generation: expectedGeneration });
      } catch (reason) {
        if (generation.current !== expectedGeneration || version !== preferenceVersion.current) return;
        setPreferenceError(`视图偏好保存失败：${String(reason)}`);
        try {
          const actual = await invoke<Preferences>('get_calendar_preferences');
          if (generation.current === expectedGeneration && version === preferenceVersion.current) {
            preferencesRef.current = actual;
            setPreferences(actual);
          }
        } catch { }
      } finally { if (version === preferenceVersion.current) setPreferenceBusy(false); }
    });
  };

  const closePreferences = () => {
    setSettingsOpen(false);
    settingsDialogRef.current?.close();
    settingsButtonRef.current?.focus({ preventScroll: true });
  };
  const edit = async (event: Occurrence, adjustOccurrence = false) => {
    try {
      await inline.onEdit(event.item, event.originalDate, adjustOccurrence);
    }
    catch (reason) { setError(`打开失败：${String(reason)}`); }
  };
  const add = async (date = selected) => {
    try {
      await inline.onCreate(dateKey(date), selectedCategory?.id);
    }
    catch (reason) { setError(`打开失败：${String(reason)}`); }
  };
  const changeMonth = (offset: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + offset, 1, 12);
    setMonth(next); setSelected(next);
  };
  const today = () => { const date = new Date(); setMonth(new Date(date.getFullYear(), date.getMonth(), 1, 12)); setSelected(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)); };
  const monthSource = viewActive ? data?.items : undefined;
  const visibleItems = useMemo(() => {
    const search = parsePaperQuery(query);
    return (monthSource ?? []).filter(item =>
      !item.trashed && (activeCategory === 'all' || (item.categoryId ?? 'uncategorized') === activeCategory) && matchesPaperQuery(item, search));
  }, [monthSource, activeCategory, query]);
  const days = useMemo(() => viewActive ? monthDays(month, weekStart) : [], [month, weekStart, viewActive]);
  const monthItems = useMemo(() => new Map(days.map(day => [dateKey(day), orderCalendarAgenda(occurrencesOn(visibleItems, day))])), [days, visibleItems]);
  const lunarDays = useMemo(() => showLunar ? new Map(days.map(day => [dateKey(day), calendarLunarDay(day)])) : null, [days, showLunar]);
  const selectedItems = useMemo(() => monthItems.get(selectedKey) ?? orderCalendarAgenda(occurrencesOn(visibleItems, selected)),
    [monthItems, selectedKey, visibleItems, selected]);
  const selectedLunar = useMemo(() => lunarDays && (lunarDays.get(selectedKey) ?? calendarLunarDay(selected)), [lunarDays, selectedKey, selected]);
  const selectedWorkStatus = calendarWorkStatus(selected);
  const selectedFlag = selectedWorkStatus === 'holiday' || selectedWorkStatus === 'makeup' ? dayFlags[selectedWorkStatus] : null;
  const quickHasText = Boolean(quickDraft.text.trim());
  const quickTargetKey = quickHasText ? quickDraft.schedule?.date ?? selectedKey : selectedKey;
  const quickTargetDate = parseDay(quickTargetKey) ?? selected;
  const updateQuickDraft = (value: Draft, target = quickDraftRef.current.schedule?.date ?? selectedKey) => {
    const hasText = Boolean(value.text.trim());
    const hadText = Boolean(quickDraftRef.current.text.trim());
    const next: Draft = {
      ...value,
      schedule: hasText ? { date: target, time: null, remind: false, repeat: 'none' } : null,
    };
    quickDraftRef.current = next;
    setQuickDraft(next);
    if (hasText || hadText) stageQuickDraft(hasText ? next : null);
  };
  const skippedItems = useMemo(() => visibleItems.filter(item => !item.archived).flatMap(item =>
    Object.entries(item.overrides ?? {}).flatMap(([originalDate, exception]) =>
      exception.skipped && exception.date === selectedKey ? [{ item, originalDate, exception }] : [])), [visibleItems, selectedKey]);
  const receipts = useMemo(() => {
    const byItem = new Map<string, NonNullable<typeof snapshot>['reminders']['receipts']>();
    for (const receipt of snapshot?.reminders.receipts ?? []) {
      const group = byItem.get(receipt.itemId);
      if (group) group.push(receipt); else byItem.set(receipt.itemId, [receipt]);
    }
    return byItem;
  }, [snapshot?.reminders.receipts]);
  const postponedReminderTime = (value: Occurrence) => {
    const at = effectiveReminderAt(value.item, value, receipts.get(value.item.id) ?? []);
    if (!at) return null;
    const clock = at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const day = dateKey(at);
    if (day === value.date) return clock === value.time ? null : clock;
    return day.slice(5) + ' ' + clock;
  };
  const categoryName = (item: Occurrence['item']) => data?.categories.find(value => value.id === item.categoryId)?.name || '未分类';
  const issue = error || (!settingsOpen && preferenceError);
  const toggleDone = (event: Occurrence) => mutate({ type: 'setDone', id: event.item.id, date: event.originalDate, done: !event.done }, snapshot?.generation);
  const changeOccurrence = async (event: Occurrence, action: 'postpone' | 'skip') => {
    if (!snapshot || busy) return;
    const item = snapshot.data.items.find(value => value.id === event.item.id);
    const current = item && occurrenceFor(item, event.originalDate);
    if (!current || current.done || current.date !== event.date || current.time !== event.time) {
      setError('本期纸笺已变化，请重新确认。');
      return;
    }
    const actual = action === 'postpone' ? effectiveReminderAt(current.item, current, receipts.get(current.item.id) ?? []) : null;
    const date = actual || parseDay(current.date);
    if (!date || (action === 'postpone' && !current.time)) return;
    let targetDate = current.date;
    let targetTime = current.time;
    if (action === 'postpone' && targetTime) {
      const [hours, minutes] = actual ? [actual.getHours(), actual.getMinutes()] : targetTime.split(':').map(Number);
      date.setHours(hours + 1, minutes, 0, 0);
      targetDate = dateKey(date);
      targetTime = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await mutate({ type: 'setOccurrence', id: current.item.id, date: current.originalDate,
        expectedOccurrenceRevision: event.item.occurrenceRevisions?.[event.originalDate] ?? 0,
        override: {
          date: targetDate,
          time: targetTime,
          skipped: action === 'skip',
          remind: targetTime ? current.item.overrides?.[current.originalDate]?.remind ?? undefined : undefined,
        } }, snapshot.generation);
      if (saved && current.date !== targetDate) {
        setSelected(value => dateKey(value) === current.date ? date : value);
        if (!monthItems.has(targetDate)) setMonth(value => value === month ? new Date(date.getFullYear(), date.getMonth(), 1, 12) : value);
      }
    } finally { setBusy(false); }
  };
  const restoreOccurrence = ({ item, originalDate, exception }: (typeof skippedItems)[number]) => {
    const schedule = scheduleForOccurrence(item, originalDate);
    const followsSeries = schedule && exception.date === effectiveDay(schedule, originalDate) && exception.time === schedule.time;
    void mutate({ type: 'setOccurrence', id: item.id, date: originalDate,
      expectedOccurrenceRevision: item.occurrenceRevisions?.[originalDate] ?? 0,
      override: followsSeries ? null : { ...exception, skipped: false } }, snapshot?.generation);
  };
  const fillFromTemplate = (template: EntryTemplate) => {
    if (!data || !canQuickFill || quickSavingRef.current || pendingQuickSave.current || quickComposition.current) {
      throw new Error('请先结束当前快填操作。');
    }
    const next = applyTemplate(template, quickDraftRef.current, data, templateTextLimit, quickRef.current?.selectionStart, selectedCategory?.id);
    updateQuickDraft(next.draft);
    setAppliedTemplateName(template.name);
    requestAnimationFrame(() => {
      quickRef.current?.focus({ preventScroll: true });
      quickRef.current?.setSelectionRange(next.cursor, next.cursor);
    });
  };
  const finishQuickSave = (result: Snapshot, attempt: QuickSave) => {
    const saved = result.data.items.find(item => item.id === attempt.id);
    if (!saved || generation.current !== attempt.generation) return;
    quickDraftRef.current = blankQuickDraft;
    setQuickDraft(blankQuickDraft);
    if (restoringLegacyDraft) setLegacyDraftGeneration(undefined);
    setAppliedTemplateName(null);
    setSavePending(null);
    reportQuickWrite('');
    // 未分类视图中的新事项仍落入实际分类，提交后同步筛选以便看到该事项。
    const savedCategory = saved.categoryId ?? 'uncategorized';
    setCategory(current => current === attempt.category && current !== 'all' ? savedCategory : current);
    setQuery(current => current === attempt.query && !matchesPaperQuery(saved, parsePaperQuery(current)) ? '' : current);
  };
  useEffect(() => {
    if (!snapshot || !quickSavePending) return;
    if (snapshot.generation === quickSavePending.generation && !snapshot.saveError && snapshot.savedRevision >= snapshot.revision) {
      finishQuickSave(snapshot, quickSavePending);
    }
  }, [snapshot, quickSavePending]);
  const retryQuickDraft = async () => {
    if (!canQuickFill || !snapshot || quickComposition.current || quickSavingRef.current || pendingQuickSave.current) return;
    const expectedGeneration = snapshot.generation;
    quickSavingRef.current = true;
    setQuickSaving(true);
    setError('');
    try {
      const current = quickDraftRef.current;
      stageQuickDraft(current.text.trim() ? current : null);
      const result = await flushStagedQuickDraft();
      if (result?.saveError && generation.current === expectedGeneration) {
        const retried = await dispatch({ type: 'retrySave' }, expectedGeneration);
        if (generation.current === expectedGeneration) reportQuickWrite(retried.saveError || '');
      }
    } catch (reason) {
      if (generation.current === expectedGeneration) reportQuickWrite(String(reason));
    } finally {
      quickSavingRef.current = false;
      setQuickSaving(false);
    }
  };
  const saveQuickEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const current = quickDraftRef.current;
    if (!canQuickFill || !snapshot || !current.text.trim() || quickComposition.current || quickSavingRef.current) return;
    const expectedGeneration = snapshot.generation;
    quickSavingRef.current = true;
    setQuickSaving(true);
    setError('');
    try {
      const pending = pendingQuickSave.current;
      if (pending) {
        if (pending.generation !== expectedGeneration) return;
        const result = await dispatch({ type: 'retrySave' }, expectedGeneration);
        if (!result.saveError) finishQuickSave(result, pending);
        return;
      }
      // 先等草稿队列，避免较晚的 saveDraft 重新写回已提交的内容。
      await flushStagedQuickDraft();
      if (generation.current !== expectedGeneration) return;
      const attempt = { id: crypto.randomUUID(), generation: expectedGeneration, category, query };
      const { kind, text, textStyles, bodyFormat, tags, checklist } = current;
      const draftCategoryId = data?.categories.find(value => value.id === current.categoryId)?.id;
      const categoryId = (restoringLegacyDraft ? draftCategoryId : selectedCategory?.id ?? draftCategoryId) ??
        data?.defaultCategories?.[kind] ?? null;
      const result = await dispatch({ type: 'saveEntry', id: attempt.id, expectedRevision: null, kind, text, textStyles, bodyFormat: bodyFormat ?? 'markdown', tags,
        checklist, priority: entryPriority(current), categoryId, draftId,
        schedule: { date: current.schedule?.date ?? selectedKey, time: null, remind: false, repeat: 'none' } }, expectedGeneration);
      if (generation.current !== attempt.generation) return;
      if (result.saveError) setSavePending(attempt);
      else finishQuickSave(result, attempt);
    } catch (reason) {
      if (generation.current === expectedGeneration) setError(String(reason));
    } finally {
      quickSavingRef.current = false;
      setQuickSaving(false);
    }
  };
  const monthLabel = `${month.getFullYear()}年 ${month.getMonth() + 1}月`;
  const monthLunar = useMemo(() => {
    const lunar = Solar.fromYmd(month.getFullYear(), month.getMonth() + 1, 15).getLunar();
    return lunar.getYearInGanZhi() + lunar.getYearShengXiao() + '年 · ' + lunar.getMonthZhi() + '月';
  }, [month]);
  // 草稿与退出保存仍在上方监听；离开月历后无需维护隐藏的日期格子。
  if (!viewActive) return null;
  const monthEvents = days.filter(day => day.getMonth() === month.getMonth()).flatMap(day => monthItems.get(dateKey(day)) ?? []);
  const weeks = Array.from({ length: days.length / 7 }, (_, week) => days.slice(week * 7, (week + 1) * 7));
  const currentEntry = selectedItems.find(value => !value.done);

  return <section className={`calendar-app calendar-inline ${data?.settings.reducedMotion ? 'motion-reduced' : ''}`}
    data-testid="calendar-app" data-theme={theme} data-tone={tone}>
    <form id={calendarCreateFormId} onSubmit={event => { event.preventDefault(); void add(); }} />
    <div className="calendar-toolbar">
      <div className="calendar-month-controls">
        <nav className="calendar-navigation" aria-label="月份切换">
          <button className="icon-button" type="button" aria-label="上个月" data-testid="previous-month" onClick={() => changeMonth(-1)}><MonthArrow /></button>
          <h1 data-testid="calendar-month">{monthLabel}</h1>
          <button className="icon-button" type="button" aria-label="下个月" data-testid="next-month" onClick={() => changeMonth(1)}><MonthArrow next /></button>
        </nav>
        <button type="button" className="text-button calendar-today" data-testid="calendar-today" onClick={today}>回到今天</button>
        {showLunar && <span className="calendar-lunar-month" title={monthLunar}>{monthLunar}</span>}
      </div>
      <div className="calendar-actions">
        <div className="calendar-modes" role="group" aria-label="历法视图">
          {calendarModes.map(({ label, ...mode }) => <button type="button" key={label}
            aria-pressed={showLunar === mode.showLunar && ganZhi === mode.ganZhi}
            disabled={!preferencesReady} onClick={() => setting(mode)}>{label}</button>)}
        </div>
        <button ref={settingsButtonRef} className="text-button calendar-preferences" type="button"
          aria-label="视图偏好（日历设置）" aria-haspopup="dialog" aria-expanded={settingsOpen}
          title={activeCategory === 'all' ? '视图偏好' : `视图偏好（${selectedCategory?.name ?? '未分类'}）`}
          data-testid="calendar-settings" onClick={() => setSettingsOpen(true)}><Icon name="settings" size={16} /><span>视图偏好</span></button>
      </div>
      {!hasWorkCalendar(month.getFullYear()) && <span className="calendar-workday-notice"
        title="工作日按周一至周五计算，节假日顺延保留原日期">{month.getFullYear()} 年调休数据未收录</span>}
    </div>
    <div className="calendar-content">
      <section className="calendar-grid-area" aria-label="月历">
        <div ref={gridRef} className="calendar-grid" role="grid" aria-label={monthLabel}>
          <div className="calendar-weekdays" role="row">{(weekStart === 'monday' ? mondayFirst : sundayFirst)
            .map(day => <span key={day} role="columnheader" data-weekday={day}>周{weekdayNames[day]}</span>)}</div>
          {weeks.map(week => <div className="calendar-week-row" role="row" key={dateKey(week[0])}>
          {week.map(date => {
            const key = dateKey(date);
            const items = monthItems.get(key) ?? [];
            const previewItems = calendarDayPreview(items, todayKey, localTime);
            const lunar = lunarDays?.get(key);
            const lunarLabel = lunar && (ganZhi ? [lunar.ganZhi, lunar.solarTerm].filter(Boolean).join(' · ')
              : lunar.solarTerm || lunar.festivals[0] || lunar.lunarDate);
            const workStatus = calendarWorkStatus(date);
            const flag = workStatus === 'holiday' || workStatus === 'makeup' ? dayFlags[workStatus] : null;
            const dayDescription = [key, flag?.label ?? (workStatus === 'weekend' ? '周末' : ''), lunarLabel].filter(Boolean).join('，');
            return <div key={key} role="gridcell" aria-label={dayDescription} aria-current={key === todayKey ? 'date' : undefined}
              aria-selected={key === selectedKey} tabIndex={key === selectedKey ? 0 : -1} data-testid={`calendar-day-${key}`} data-work-status={workStatus}
              className={`calendar-day${date.getMonth() === month.getMonth() ? '' : ' other-month'}${key === todayKey ? ' is-today' : ''}${key === selectedKey ? ' is-selected' : ''}${lunar?.solarTerm ? ' solar-term' : ''}`}
              onClick={() => setSelected(date)} onDoubleClick={() => { setSelected(date); void add(date); }} onKeyDown={event => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(date); return; }
                const offsets: Record<string, number> = { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 };
                const offset = offsets[event.key];
                if (offset === undefined) return;
                event.preventDefault();
                const target = parseDay(key)!;
                target.setDate(target.getDate() + offset);
                setSelected(target);
                if (target.getFullYear() !== month.getFullYear() || target.getMonth() !== month.getMonth()) {
                  setMonth(new Date(target.getFullYear(), target.getMonth(), 1, 12));
                }
                requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-testid="calendar-day-${dateKey(target)}"]`)?.focus({ preventScroll: true }));
              }}>
              <div className="day-heading">
                {key === todayKey ? <span className="calendar-today-date">
                  <span className="day-number">{date.getDate()}</span><span className="calendar-today-tag">今天</span>
                </span> : <span className="day-number">{date.getDate()}</span>}
                {flag && <span className="calendar-day-flag" data-work-status={workStatus} title={flag.label}>{flag.mark}</span>}
              </div>
              {lunarLabel && <span className="lunar-date" title={lunarLabel}>{lunarLabel}</span>}
              <div className="day-events">
                {previewItems.map(value => {
                  const time = value.time;
                  const priority = entryPriority(value.item);
                  const overdue = isOverdueCalendarTask(value, todayKey, localTime);
                  const cleanTitle = value.item.text.split('\n', 1)[0] ?? '';
                  const cleanBody = markdownToPlainSummary(value.item.text.slice(cleanTitle.length + 1), 80);
                  const description = [time, cleanTitle, cleanBody, priorityLabels[priority], overdue && '已逾期'].filter(Boolean).join(' · ');
                  return <button type="button" tabIndex={-1} key={`${value.item.id}-${value.originalDate}`} className={`calendar-event${value.done ? ' done' : ''}`}
                    data-priority={priority} data-overdue={overdue || undefined} title={description}
                    aria-label={`编辑纸笺 ${description}`} data-testid={`calendar-entry-${key}-${value.item.id}-${value.originalDate}`}
                    onDoubleClick={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setSelected(date); void edit(value); }}>
                    <i className="calendar-priority-mark" data-priority={priority} aria-hidden="true" />
                    <span className="event-time">{time}</span><span><StyledText text={value.item.text} textStyles={value.item.textStyles} end={value.item.text.split('\n')[0].length} /></span>
                  </button>;
                })}
                {items.length > previewItems.length && <span className="more-events" title={`另有 ${items.length - previewItems.length} 项`}>
                  +{items.length - previewItems.length}
                </span>}
              </div>
            </div>;
          })}</div>)}
        </div>
      </section>
      <aside className="calendar-agenda" aria-label="选中日期纸笺">
        <div className="agenda-date">
          <div className="agenda-day-heading">
            <h2><i className="calendar-bookmark" aria-hidden="true" />{selected.getMonth() + 1}月{selected.getDate()}日</h2>
            <span className="agenda-weekday">星期{weekdayNames[selected.getDay()]}</span>
            {selectedKey === todayKey && <span>今天</span>}
            {selectedFlag && <span className="agenda-day-flag" data-work-status={selectedWorkStatus}>{selectedFlag.label}</span>}
          </div>
          <div className="agenda-summary">
            {selectedLunar && <span>{ganZhi ? `${selectedLunar.ganZhi}日 · ` : ''}农历{selectedLunar.lunarDate}</span>}
            <span className="agenda-count">{selectedItems.length} 张纸笺</span>
          </div>
          {(selectedLunar?.solarTerm || Boolean(selectedLunar?.festivals.length)) && <div className="agenda-calendar-context">
            {selectedLunar?.solarTerm && <span className="agenda-solar-term">{selectedLunar.solarTerm}{selectedLunar.phenology && ` · ${selectedLunar.phenology}`}</span>}
            {selectedLunar?.festivals.map(festival => <span key={festival}>{festival}</span>)}
          </div>}
        </div>
        <div className="agenda-list" role="group" aria-label="当日纸笺" tabIndex={!selectedItems.length && !skippedItems.length ? 0 : undefined}>
          {!data && !issue ? <p className="calendar-empty">正在读取…</p> : !selectedItems.length && !skippedItems.length && <p className="calendar-empty">
            {query.trim() || activeCategory !== 'all' ? '这一天没有符合筛选的安排' : '这一天还没有安排'}
          </p>}
          {selectedItems.map(value => {
            const [title, ...lines] = value.item.text.split('\n');
            const rawDetails = lines.join('\n').trim();
            const details = value.item.bodyFormat === 'markdown'
              ? stripMarkdownSyntax(rawDetails, { keepImagePlaceholder: true })
              : rawDetails;
            const schedule = scheduleForOccurrence(value.item, value.originalDate);
            const reminderTime = postponedReminderTime(value);
            const priority = entryPriority(value.item);
            const isTask = value.item.kind === 'task';
            const agendaTime = (isTask || value.time) && <time className="agenda-time"
              dateTime={`${value.date}${value.time ? `T${value.time}` : ''}`}>{value.time || '全天'}</time>;
            const overdue = isOverdueCalendarTask(value, todayKey, localTime);
            const repeating = Boolean(schedule && schedule.repeat !== 'none');
            const overridden = Boolean(value.item.overrides?.[value.originalDate]);
            const showOccurrenceActions = (value === currentEntry || overridden) && !value.done;
            return <article className={`agenda-card${value.done ? ' done' : ''}`} key={`${value.item.id}-${value.originalDate}`}
              data-priority={priority} data-overdue={overdue || undefined} data-kind={value.item.kind}>
              <div className="agenda-row">
                {isTask ? <input type="checkbox" checked={value.done} disabled={busy} onChange={() => { void toggleDone(value); }}
                  aria-label={`${value.done ? '撤销' : '完成'} ${value.originalDate} ${title}`} />
                  : <button className="agenda-note-mark" type="button" aria-label={`${title}完成状态`} aria-pressed={value.done}
                    title={value.done ? '撤销完成' : '标记完成'} disabled={busy} onClick={() => { void toggleDone(value); }}>
                    <Icon name={value.done ? 'check' : 'note'} size={15} />
                  </button>}
                <div className="agenda-item-content">
                  <button type="button" className="agenda-item" data-testid={`agenda-entry-${value.item.id}-${value.originalDate}`} onClick={() => { void edit(value); }}>
                    {agendaTime}
                    <span className="agenda-item-title"><StyledText text={value.item.text} textStyles={value.item.textStyles} end={title.length} /></span>
                  </button>
                  <div className="agenda-meta">
                    {agendaTime}
                    {overdue && <span className="agenda-overdue">已逾期</span>}
                    {!isTask && value.done && <span>已完成</span>}
                    {reminderTime && <span className="agenda-reminder">提醒改至 {reminderTime}</span>}
                    {schedule && repeating && <span className="agenda-repeat">{repeatNames[schedule.repeat]}重复</span>}
                    <span className="agenda-category"><i className="agenda-marker" style={{ background: categoryColor(value.item.categoryId) }} />{categoryName(value.item)}</span>
                    {value.date !== value.originalDate && <span>原定 {value.originalDate.slice(5)}</span>}
                  </div>
                  {details && <p className="agenda-details">{details}</p>}
                </div>
                <PaperSelect containerClassName="agenda-priority" aria-label={`${title}的优先级`}
                  data-priority={priority} value={priority} disabled={!isDesktop || busy}
                  onChange={event => void mutate({ type: 'setPriority', id: value.item.id, priority: event.currentTarget.value as PriorityLevel }, snapshot?.generation)}>
                  {priorityLevels.map(level => <option key={level} value={level}>{priorityLabels[level]}</option>)}
                </PaperSelect>
              </div>
              {(showOccurrenceActions || repeating || overridden) && <div className="agenda-occurrence-actions">
                {showOccurrenceActions && <>
                  <button className="agenda-complete" type="button" disabled={busy} onClick={() => { void toggleDone(value); }}><Icon name="check" size={12} />完成本次</button>
                  {value.time && <button type="button" disabled={busy} aria-label="顺延本次 1 小时" onClick={() => { void changeOccurrence(value, 'postpone'); }}>推迟 1 小时</button>}
                  <button type="button" disabled={busy} aria-label="跳过本次" onClick={() => { void changeOccurrence(value, 'skip'); }}>跳过</button>
                </>}
                {(repeating || overridden) && <button className="agenda-rule-link" type="button" onClick={() => { void edit(value, true); }}>
                  {repeating ? '规则调整' : '调整排期'}
                </button>}
              </div>}
            </article>;
          })}
          {skippedItems.map(value => <div key={`${value.item.id}-${value.originalDate}-skipped`} className="agenda-card agenda-skipped">
            <div><div className="agenda-item-title"><StyledText text={value.item.text} textStyles={value.item.textStyles} end={value.item.text.split('\n')[0].length} /></div><small>已跳过本次</small></div>
            <button type="button" className="text-button" onClick={() => restoreOccurrence(value)}>还原</button>
          </div>)}
        </div>
        <footer className="agenda-footer">
          <form className="agenda-quick-entry" onSubmit={event => { void saveQuickEntry(event); }}>
            <div className="calendar-template-bar">
              {viewActive && <TemplatePicker templates={data?.templates ?? []} categories={data?.categories ?? []}
                defaultCategories={data?.defaultCategories} disabled={quickLocked || !canQuickFill}
                textOnly={templateInsertsText(quickDraft)} label="插入模板纸笺" shortLabel={appliedTemplateName ?? '模板'} onApply={fillFromTemplate} />}
              <small>{multilineQuickDraft ? 'Ctrl+Enter 保存' : '回车添加'}</small>
            </div>
            <div className="agenda-quick-controls">
              <div className="agenda-quick-input"><FormattedTextarea ref={quickRef} rows={multilineQuickDraft ? 4 : 1}
                aria-label="月历快填内容" aria-describedby="calendar-quick-target" placeholder="添加纸笺…" data-testid="calendar-quick-entry"
                value={quickDraft.text} text={quickDraft.text} textStyles={quickDraft.textStyles} showToolbar={false}
                disabled={!canQuickFill} readOnly={quickLocked} maxLength={templateTextLimit}
                onEdit={(text, textStyles) => {
                  if (canQuickFill && !quickSavingRef.current && !pendingQuickSave.current) updateQuickDraft({ ...quickDraftRef.current, text, textStyles });
                }}
                onCompositionStart={() => { quickComposition.current = true; }} onCompositionEnd={() => { quickComposition.current = false; }}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || quickComposition.current || event.keyCode === 229) return;
                  if (event.ctrlKey || (!multilineQuickDraft && !event.shiftKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
                }} /></div>
              <button className="primary-button" type="submit" disabled={!quickHasText || quickSaving || !canQuickFill}>
                {quickSavePending ? '重试保存' : '添加到月历'}
              </button>
            </div>
            <div className="calendar-quick-target">
              <span id="calendar-quick-target" aria-live="polite">保存到 <time dateTime={quickTargetKey} title={quickTargetKey}>
                {quickTargetDate.getFullYear() !== selected.getFullYear() && `${quickTargetDate.getFullYear()}年`}
                {quickTargetDate.getMonth() + 1}月{quickTargetDate.getDate()}日
              </time></span>
              {quickHasText && quickTargetKey !== selectedKey && <button className="text-button" type="button" disabled={quickLocked || !canQuickFill}
                onClick={() => {
                  if (!quickComposition.current && !quickSavingRef.current && !pendingQuickSave.current) updateQuickDraft(quickDraftRef.current, selectedKey);
                }}>改为选中日期</button>}
            </div>
            {hasLegacyDraft || restoringLegacyDraft ? <button className="text-button calendar-legacy-draft" type="button"
              disabled={quickLocked || !canQuickFill} onClick={() => { void switchQuickDraft(); }}>
              {restoringLegacyDraft ? '返回当前草稿' : '恢复旧月历草稿'}
            </button> : null}
            {quickSavePending ? <p className="calendar-quick-error" role="alert">纸笺尚未写入本机，草稿已保留。</p>
              : quickWriteError && <div className="calendar-quick-error">
                <span role="alert" title={quickWriteError}>快填草稿尚未写入本机。</span>
                <button className="text-button" type="button" disabled={quickLocked} onClick={() => { void retryQuickDraft(); }}>重试写入草稿</button>
              </div>}
          </form>
        </footer>
      </aside>
    </div>
    <footer className="calendar-status">
      <span>月历 · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      <span className="calendar-month-summary">本月 {monthEvents.length} 张纸笺 · {monthEvents.filter(value => value.done).length} 张已完成</span>
      {inline.status || (snapshot && !snapshot.saveError && snapshot.savedRevision < snapshot.revision && <span role="status">正在保存</span>)}
    </footer>
    {issue && <div className="calendar-error" role="alert"><span>{issue}</span>
      <button className="icon-button" type="button" aria-label="关闭日历提示" onClick={() => { if (error) setError(''); else setPreferenceError(''); }}>
        <Icon name="close" size={16} />
      </button>
    </div>}
    {viewActive && settingsOpen && <dialog ref={settingsDialogRef} className="calendar-preference-dialog" aria-labelledby="calendar-preference-title"
      onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); closePreferences(); }}>
      <header className="calendar-preference-header">
        <Icon name="settings" size={18} />
        <h2 id="calendar-preference-title">视图偏好</h2>
        <button className="icon-button" type="button" aria-label="关闭视图偏好" onClick={closePreferences}><Icon name="close" size={16} /></button>
      </header>
      <div className="calendar-preference-body">
        <div className="calendar-preference-fields">
          <label className="calendar-option"><span>一周开始于</span>
            <PaperSelect data-testid="calendar-week-start" value={weekStart} disabled={!preferencesReady}
              onChange={event => setting({ weekStart: event.target.value === 'monday' ? 'monday' : 'sunday' })}>
              <option value="sunday">周日</option><option value="monday">周一</option>
            </PaperSelect>
          </label>
          <label className="calendar-option"><span>日历分类</span>
            <PaperSelect data-testid="calendar-category" value={activeCategory} onChange={event => setCategory(event.target.value)}>
              <option value="all">全部分类</option><option value="uncategorized">未分类</option>
              {data?.categories.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
            </PaperSelect>
          </label>
        </div>
        {preferenceError && <p className="calendar-preference-error" role="alert">{preferenceError}</p>}
        <section className="calendar-legend" aria-labelledby="calendar-legend-title">
          <h3 id="calendar-legend-title">月历图例</h3>
          <div className="calendar-legend-groups">
            <div className="calendar-legend-group" role="group" aria-label="纸笺优先级">
              <span className="calendar-legend-label">纸笺优先级</span>
              {priorityLevels.map(priority => <span className="calendar-legend-item" key={priority}>
                <i className="calendar-priority-mark" data-priority={priority} aria-hidden="true" />{priorityLabels[priority]}
              </span>)}
            </div>
            <div className="calendar-legend-group" role="group" aria-label="假期与调休">
              <span className="calendar-legend-label">假期与调休</span>
              <span className="calendar-legend-item"><i className="calendar-day-flag" data-work-status="holiday" aria-hidden="true">休</i>放假</span>
              <span className="calendar-legend-item"><i className="calendar-day-flag" data-work-status="makeup" aria-hidden="true">班</i>补班</span>
            </div>
          </div>
        </section>
      </div>
      <footer className="calendar-preference-footer"><button className="primary-button" type="button" onClick={closePreferences}>完成</button></footer>
    </dialog>}
  </section>;
}
