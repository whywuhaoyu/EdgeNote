import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { CaptureReference, Draft, Entry, EntryKind } from './types';
import { dateKey, displayOccurrence, occurrencesOn, parseDay } from './calendar-utils';
import { effectiveReminderAt, nextReminderAfter } from './reminder-display';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { Icon, StitchIcon } from './icons';
import { islandThemes, islandThemeStyle, playIslandMotion } from './island-appearance';
import { parseQuickReminder } from './quick-reminder';
import { captureReferenceLabels } from './capture-references';
import './island.css';

type IslandMode = 'compact' | 'peek' | 'capture';
const draftId = 'island-capture';
type DueReminder = { key: string; item: Entry; occurrence: string; occurrenceDate: string };
type ReminderReview = NonNullable<ReturnType<typeof parseQuickReminder>>;
type ReminderTime = ReminderReview['choices'][number];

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
  const [draft, setDraft] = useState<Draft>({ text: '', kind: 'task', categoryId: null });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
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
  const composing = useRef(false);
  const modeRef = useRef(mode);
  const requestedMode = useRef(mode);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const transition = useRef(Promise.resolve());
  const hover = useRef<ReturnType<typeof setTimeout>>();
  const leave = useRef<ReturnType<typeof setTimeout>>();
  const settings = snapshot?.data.settings;
  const dock = settings?.dock ?? 'top';
  const islandTheme = settings?.islandTheme ?? 'warm';
  const compactContent = settings?.islandCompactContent ?? 'detail';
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
  const referenceLabels = captureReferenceLabels(references);
  const candidateTime = candidate?.date && candidate.time ? candidate : null;
  const customTime = candidateTime && !review?.choices.some(choice => choice.date === candidateTime.date && choice.time === candidateTime.time);
  const unresolvedTime = review?.choices.length === 0 && !candidateTime;
  const scheduleCaption = draft.schedule && timeCaption({ date: draft.schedule.date, time: draft.schedule.time ?? '' });
  const captureLayout = review
    ? (references.length || reviewEditing || tagsOpen ? 'captureDetails' : 'captureReview')
    : ((scheduleOpen || tagsOpen) && references.length ? 'captureDetails'
      : scheduleOpen || tagsOpen ? 'captureSchedule' : references.length ? 'captureReferences' : 'capture');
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
    if (composing.current || saving) throw new Error('请先结束快记输入。');
    const result = await flush();
    const saveError = result ? result.saveError : currentState.current?.saveError;
    if (saveError) throw new Error(saveError);
  }, reload, report);
  const switchMode = (next: IslandMode, activate = false) => {
    clearTimeout(hover.current);
    clearTimeout(leave.current);
    requestedMode.current = next;
    transition.current = transition.current.then(async () => {
      if (next === 'compact' && modeRef.current === 'capture') {
        if (saving || composing.current) throw new Error('请先结束快记输入。');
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
    return () => { alive = false; clearTimeout(hover.current); clearTimeout(leave.current); cleanups.forEach(fn => fn()); };
  }, []);

  useEffect(() => {
    if (!currentState.current) return;
    const stored = currentState.current.data.drafts?.[draftId];
    setDraft(stored || { text: '', kind: 'task', categoryId: null });
    setTagText(stored?.tags?.join('，') ?? '');
    setReview(null);
    setCandidate(null);
    setReviewEditing(false);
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
  }, [mode, dock, snapshot?.generation, solidMaterial]);

  const changeDraft = (next: Draft) => { draftRef.current = next; setDraft(next); stage(next); };
  const clearReview = () => { setReview(null); setCandidate(null); setReviewEditing(false); };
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
  const drag = useRef({ appendReferences, saving });
  drag.current = { appendReferences, saving };
  useEffect(() => {
    if (!api.isDesktop) return;
    let alive = true;
    const stop = getCurrentWindow().onDragDropEvent(({ payload }) => {
      if (!alive) return;
      setDropActive(payload.type === 'enter' || payload.type === 'over');
      if (payload.type !== 'drop' || drag.current.saving || !currentState.current) return;
      drag.current.appendReferences(payload.paths.map(target => ({ kind: 'file', target })));
      switchRef.current('capture', true);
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

  const save = async (confirmed?: 'reminder' | 'entry') => {
    const current = draftRef.current;
    if (!current.text.trim() || saving || composing.current) return;
    if (!confirmed && review) return;
    let title = current.text.trim();
    let schedule = current.kind === 'task' ? current.schedule ?? null : null;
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
    } else if (!confirmed && current.kind === 'task' && !schedule) {
      const proposal = parseQuickReminder(title);
      if (proposal) {
        setStatus('');
        setReview(proposal);
        setCandidate(proposal.choices.length === 1 ? proposal.choices[0] : null);
        setReviewEditing(false);
        setScheduleOpen(false);
        setTagsOpen(false);
        return;
      }
    }
    setSaving(true);
    try {
      await flush().catch(() => null);
      const okay = await mutate({ type: 'saveEntry', id: crypto.randomUUID(), expectedRevision: null, kind: current.kind,
        text: title, categoryId: current.categoryId, tags: current.tags, references: current.references,
        schedule, draftId }, snapshot?.generation);
      if (okay) {
        setDraft({ text: '', kind: current.kind, categoryId: current.categoryId });
        clearReview();
        setScheduleOpen(false);
        setTagsOpen(false); setTagText('');
        setStatus('已记下');
        switchMode('peek');
      }
    } finally { setSaving(false); }
  };

  const today = dateKey(now);
  const items = snapshot?.data.items;
  const tasks = useMemo(() => (items ?? []).filter(item => item.kind === 'task' && !item.archived && !item.trashed), [items]);
  const eventsToday = useMemo(() => occurrencesOn(tasks, parseDay(today)!).filter(value => !value.done), [tasks, today]);
  const todayTasks = eventsToday.length;
  const nextReminder = useMemo(() => nextReminderAfter(items ?? [], snapshot?.reminders.receipts ?? [], now), [items, snapshot?.reminders.receipts, now]);
  useEffect(() => {
    const current = Date.now();
    const delay = Math.min(60_000 - current % 60_000, nextReminder ? Math.max(0, nextReminder.at.getTime() - current) : 60_000);
    const timer = setTimeout(() => setNow(new Date()), delay + 25);
    return () => clearTimeout(timer);
  }, [now, nextReminder]);
  const focus = snapshot?.focus;
  const subject = items?.find(item => item.id === (focus && focus.status !== 'finished' ? focus.entryId : snapshot?.workspace.currentEntryId) && !item.archived && !item.trashed);
  const subjectOccurrence = subject ? displayOccurrence(subject, today) : null;
  const total = (focus?.minutes ?? 25) * 60;
  const remaining = Math.max(0, Math.floor(total - (focus?.elapsedSeconds ?? 0)));
  const focusVisible = Boolean(focus && focus.status !== 'finished');
  const compactOccurrence = subject ? subjectOccurrence : eventsToday[0];
  const compactSubject = subject ?? compactOccurrence?.item;
  const focusStatus = focus?.status === 'paused' ? '已暂停' : '专注中';
  const summary = focusVisible ? focusStatus : snapshot ? `今天 ${todayTasks} 件` : error ? '读取失败' : '正在读取';
  const compactText = summaryCompact ? summary : compactSubject?.text.split('\n')[0] ?? (todayTasks ? `今天 ${todayTasks} 件` : '悬笺 · 快记');
  const topCapsuleLabel = summaryCompact && focusVisible ? `${compactText}，剩余 ${clockLabel(remaining)}` : compactText;
  const compactDone = compactOccurrence?.done ?? compactSubject?.done ?? false;
  const canComplete = compactSubject?.kind === 'task' && (compactOccurrence || !compactSubject.schedule || compactSubject.schedule.repeat === 'none');
  const sideText = focusVisible ? focusStatus : todayTasks ? `${todayTasks}件待办` : '快记';
  const nextTime = nextReminder ? `${dateKey(nextReminder.at) === today ? '' : `${nextReminder.at.getMonth() + 1}/${nextReminder.at.getDate()} `}${nextReminder.at.toTimeString().slice(0, 5)}` : '';
  const nextTitle = summaryCompact ? undefined : nextReminder?.item.text.split('\n')[0];
  const nextIsCurrent = nextReminder?.item.id === compactSubject?.id
    && nextReminder?.originalDate === compactOccurrence?.originalDate;
  const openWorkbench = (id?: string, date?: string) => { void api.openWorkbench(id, undefined, date).catch(report); };
  const showFeedback = snapshot?.saveError || error || status;
  const peekSubject = compactSubject;
  const peekDate = compactOccurrence?.originalDate;
  const activeReminder = reminders.find(reminder => reminder.item.id === peekSubject?.id && reminder.occurrenceDate === peekDate);
  const snoozedReceipt = snapshot?.reminders.receipts.find(value => value.itemId === peekSubject?.id && value.occurrenceDate === peekDate && value.status === 'snoozed');
  const actualReminder = snoozedReceipt && compactOccurrence ? effectiveReminderAt(compactOccurrence.item, compactOccurrence, [snoozedReceipt]) : null;
  const postponed = actualReminder && actualReminder.getTime() / 1000 === snoozedReceipt?.snoozeUntil ? actualReminder : null;
  const snooze = async () => {
    if (!activeReminder || !compactOccurrence) return;
    try {
      await dispatch({ type: 'reminderAction', key: activeReminder.key, action: 'snooze', minutes: 15 }, snapshot?.generation);
      setStatus('');
    } catch (reason) { report(reason); }
  };
  const agenda = eventsToday;
  const peekDetail = peekSubject?.text.split('\n').slice(1).join(' ').trim();
  const draftTags = draft.tags ?? [];
  const focusAction = (action: 'start' | 'pause' | 'resume' | 'finish') => {
    if (action === 'start' && !peekSubject) return;
    void api.focusControl(action, peekSubject?.id, action === 'start' ? 1500 : undefined, snapshot?.generation).catch(report);
  };
  const quickSchedule = (date: string, clock: string | null) => {
    changeDraft({ ...draft, schedule: date ? { date, time: clock, repeat: 'none', remind: Boolean(clock) } : null });
  };
  const openSchedule = (open: boolean) => {
    clearReview();
    setScheduleOpen(open);
    setTagsOpen(false);
  };
  const openTags = () => {
    setTagsOpen(!tagsOpen); setScheduleOpen(false);
    setReviewEditing(false);
  };

  const focusTools = <div className="island-tools" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false); }}>
    <button type="button" className="island-focus-status" aria-label="专注与快记" aria-expanded={toolsOpen} title="专注与快记" onClick={() => setToolsOpen(!toolsOpen)}>
      <i className="island-status-dot" aria-hidden="true" />
      {focusVisible ? `${focus?.status === 'paused' ? '专注已暂停' : '专注中'}${sidePeek ? ' · 番茄钟' : ` · ${clockLabel(remaining)}`}` : peekSubject ? '当前事项' : '今日事务'}</button>
    {toolsOpen && <div className="island-tool-menu">{focusVisible ? <>
      <button type="button" onClick={() => { focusAction(focus?.status === 'running' ? 'pause' : 'resume'); setToolsOpen(false); }}><Icon name={focus?.status === 'running' ? 'pause' : 'play'} size={15} />{focus?.status === 'running' ? '暂停专注' : '继续专注'}</button>
      <button type="button" onClick={() => { focusAction('finish'); setToolsOpen(false); }}><Icon name="stop" size={15} />结束专注</button>
    </> : peekSubject?.kind === 'task' && !compactDone && <button type="button" onClick={() => { focusAction('start'); setToolsOpen(false); }}><Icon name="focus" size={15} />开始专注</button>}
    <button type="button" onClick={() => switchMode('capture', true)}><Icon name="edit" size={16} />快记</button>
    </div>}
  </div>;
  const pinAction = <button type="button" className="icon-button small island-pin" aria-pressed={pinned} title={pinned ? '恢复自动收起' : '固定展开'} aria-label={pinned ? '恢复自动收起' : '固定展开'} onClick={() => { clearTimeout(leave.current); setPinned(!pinned); }}>
    {sidePeek ? <StitchIcon name="pin" size={16} /> : <Icon name="pin" size={16} />}
  </button>;
  const foldAction = <button className="icon-button island-fold" type="button" aria-label="收起事务岛" title="收起事务岛" data-direction={sidePeek ? dock : undefined} onClick={() => switchMode('compact')}>
    {sidePeek ? <StitchIcon name="down" size={16} /> : <Icon name="down" size={16} />}
  </button>;
  const currentBody = <>
    <div className="island-overview" data-island-motion-part>
      <div className="island-current">
        {peekSubject ? <button type="button" className="island-current-title" title={peekSubject.text} onClick={() => openWorkbench(peekSubject.id, peekDate)}>{peekSubject.text.split('\n')[0]}</button>
          : <strong className="island-current-title">{todayTasks ? `今天还有 ${todayTasks} 件待办` : '今天没有到期待办'}</strong>}
        {!sidePeek && peekDetail && <p>{peekDetail}</p>}
      </div>
      {focusVisible && <div className="island-focus-readout"><span className="island-focus">{clockLabel(remaining)}</span>{!sidePeek && <small>剩余时间</small>}</div>}
    </div>
    {sidePeek && peekDetail && <p className="island-side-description" title={peekDetail} data-island-motion-part>{peekDetail}</p>}
    {focusVisible && <div className="island-progress" role="progressbar" aria-label="专注进度" aria-valuemax={total} aria-valuenow={total - remaining} data-island-motion-part><span style={{ width: `${100 * (total - remaining) / total}%` }} /></div>}
    {peekSubject && <div className="island-quick-actions" data-island-motion-part>
      {canComplete && <button className="primary-button" aria-label={compactDone ? '撤销本次完成' : '完成本次'}
        onClick={() => { void mutate({ type: 'setDone', id: peekSubject.id, date: peekDate, done: !compactDone }, snapshot?.generation); }}>
        {sidePeek ? <StitchIcon name="check" size={14} /> : <Icon name="check" size={15} />}{compactDone ? '撤销本次完成' : '完成本次'}</button>}
      {activeReminder && <button className="plain-button island-secondary" onClick={() => { void snooze(); }}>
        {sidePeek ? <StitchIcon name="clock" size={14} /> : <Icon name="clock" size={15} />}推迟 15 分钟</button>}
      {!activeReminder && postponed && <span className="island-postponed" role="status">
        {sidePeek ? <StitchIcon name="clock" size={14} /> : <Icon name="clock" size={15} />}已推迟至 <time dateTime={postponed.toISOString()}>{dateKey(postponed) === today ? '' : `${postponed.getMonth() + 1}/${postponed.getDate()} `}{postponed.toTimeString().slice(0, 5)}</time></span>}
    </div>}
  </>;
  const agendaBody = <>
    <div className="island-agenda-heading" data-island-motion-part><span>{sidePeek ? `今日余下事项 (${agenda.length})` : `今日待办事项（${agenda.length} 项）`}</span><button type="button" className="text-button" onClick={() => {
      void api.openWorkbenchSection('today').catch(report);
    }}>看板视图 <span aria-hidden="true">›</span></button></div>
    <div className="island-events" aria-label="今日剩余待办" data-island-motion-part>{agenda.length ? agenda.slice(0, 4).map(value => {
      const title = value.item.text.split('\n')[0];
      const reminder = reminders.find(candidate => candidate.item.id === value.item.id && candidate.occurrenceDate === value.originalDate);
      const actual = effectiveReminderAt(value.item, value, snapshot?.reminders.receipts ?? []);
      const time = actual ? actual.toTimeString().slice(0, 5) : value.time;
      const dayLabel = actual && dateKey(actual) !== today ? `${actual.getMonth() + 1}/${actual.getDate()}` : '今天';
      const shifted = value.originalDate !== value.date;
      const inFocus = focus?.status === 'running' && value.item.id === peekSubject?.id && value.originalDate === peekDate;
      const reminderMoved = actual && (time !== value.time || dayLabel !== '今天');
      const tooltip = [value.item.text, shifted && `原期 ${value.originalDate}`,
        reminderMoved && `排期 ${value.date}${value.time ? ` ${value.time}` : ''}`].filter(Boolean).join('\n');
      const eventLabel = value.item.priority ? '紧急' : inFocus ? '进行中' : shifted ? `原 ${value.originalDate.slice(5).replace('-', '/')}`
        : sidePeek ? (value.item.schedule?.repeat === 'none' ? '排期' : '例行') : null;
      return <div className="island-event" key={`${value.item.id}:${value.originalDate ?? ''}`} data-focus={sidePeek && inFocus ? true : undefined} data-priority={sidePeek && value.item.priority ? true : undefined}>
        <span className="island-event-time" data-other-day={dayLabel !== '今天'}>{time && <time dateTime={actual?.toISOString()}>{dayLabel !== '今天' && `${dayLabel} `}{time}</time>}</span>
        <input type="checkbox" checked={false} aria-label={`完成本次：${title}`} title={shifted ? `原期 ${value.originalDate}` : undefined} onChange={() => { void mutate(reminder
          ? { type: 'reminderAction', key: reminder.key, action: 'complete' }
          : { type: 'setDone', id: value.item.id, date: value.originalDate, done: true }, snapshot?.generation); }} />
        <button onClick={() => openWorkbench(value.item.id, value.originalDate)} title={tooltip}>{title}</button>
        {eventLabel && <small className={value.item.priority ? 'island-priority' : inFocus ? 'island-event-active' : undefined}>{eventLabel}</small>}
      </div>;
    }) : <small className="empty-inline">{snapshot ? '今天没有剩余待办' : '正在读取…'}</small>}</div>
  </>;
  const storedLocally = Boolean(snapshot && !snapshot.saveError && snapshot.savedRevision >= snapshot.revision);
  const capsuleTitle = dock === 'top' ? (nextTitle ? `${compactText} · 下个提醒 ${nextTime} ${nextTitle}` : topCapsuleLabel) : sideText;

  return <main ref={islandSurface} className={`island ${mode} dock-${dock}${sidePeek ? ' island-side-peek' : ''} ${islandMotion === 'off' ? 'motion-reduced' : ''}`}
    data-drop-active={dropActive || undefined} data-capture-layout={mode === 'capture' ? captureLayout : undefined}
    data-review-no-time={unresolvedTime || undefined}
    style={islandThemeStyle(islandTheme)} data-theme={islandTheme} data-compact-content={compactContent} data-motion={islandMotion} data-expand-trigger={expandTrigger}
    aria-label="悬笺事务岛" data-testid="app" data-expanded={mode !== 'compact'} data-mode={mode} data-material={acrylic ? 'acrylic' : 'paper'} data-material-reason={material}
    onMouseEnter={() => {
      clearTimeout(leave.current);
      if (modeRef.current === 'compact' && expandTrigger === 'hover') {
        clearTimeout(hover.current);
        hover.current = setTimeout(() => {
          if (modeRef.current === 'compact' && currentState.current?.data.settings.islandExpandTrigger !== 'click') switchRef.current('peek');
        }, 200);
      }
    }}
    onMouseLeave={() => { clearTimeout(hover.current); if (modeRef.current === 'peek' && !pinned) leave.current = setTimeout(() => switchRef.current('compact'), 550); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (toolsOpen) { setToolsOpen(false); return; }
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
            {focusVisible && <span className="island-capsule-meta" title={focus?.status === 'paused' ? '专注已暂停' : '专注中'}>{clockLabel(remaining)}</span>}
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
    </div> : <section className="island-detail">
      {mode === 'peek' && (sidePeek ? <header className="island-side-head">
        <div className="island-side-label" data-island-motion-part><i aria-hidden="true" /><span>事务岛</span><small>{todayTasks}项</small></div>
        <div className="island-side-tools" data-island-motion-part>
          <button className="icon-button" type="button" aria-label="快记" title="快记" onClick={() => switchMode('capture', true)}><StitchIcon name="plus" size={16} /></button>
          {pinAction}
          <button className="icon-button" type="button" aria-label="设置" title="偏好设置" onClick={() => { void api.openWorkbenchSection('settings').catch(report); }}><StitchIcon name="gear" size={16} /></button>
          {foldAction}
        </div>
      </header> : <div className="island-head" data-island-motion-part>{focusTools}
        {expandTrigger === 'click' && <button className="icon-button small island-head-capture" type="button" aria-label="快记" title="快记" onClick={() => switchMode('capture', true)}><StitchIcon name="plus" size={16} /></button>}
        {pinAction}{foldAction}</div>)}
      {mode === 'capture' ? <>
        <div className="island-capture-line" data-island-motion-part><label className="capture-kind" title="切换快记类型">
          <span aria-hidden="true">{draft.kind === 'task' ? '待办' : '便签'}</span><Icon name="down" size={12} />
          <select aria-label="快记类型" disabled={saving} value={draft.kind} onChange={event => {
            const kind = event.target.value as EntryKind;
            clearReview();
            changeDraft({ ...draft, kind, schedule: kind === 'note' ? null : draft.schedule });
            if (kind === 'note' && scheduleOpen) openSchedule(false);
          }}><option value="task">待办</option><option value="note">便签</option></select></label><span className="capture-kind-divider" aria-hidden="true" /><textarea className="island-capture" ref={editor} aria-label="快记内容" placeholder="记下一件事，或粘贴链接" value={draft.text} maxLength={20000} disabled={saving}
          onChange={event => { clearReview(); changeDraft({ ...draftRef.current, text: event.target.value }); }}
          onPaste={event => {
            const reference = pastedReference(event.clipboardData.getData('text/plain'));
            if (reference) { event.preventDefault(); appendReferences([reference]); }
          }} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !composing.current) { event.preventDefault(); void save(); }
          }} /><button className="icon-button island-fold" type="button" aria-label="收起事务岛" title="收起事务岛" onClick={() => switchMode('compact')}><Icon name="down" size={16} /></button></div>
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
              <input type="date" aria-label="确认提醒日期" autoFocus={!candidate?.date} value={candidate?.date ?? ''} min={dateKey(new Date())}
                onChange={event => setCandidate({ date: event.target.value, time: candidate?.time ?? '' })} />
              <input type="time" aria-label="确认提醒时间" autoFocus={Boolean(candidate?.date)} value={candidate?.time ?? ''}
                onChange={event => setCandidate({ date: candidate?.date ?? '', time: event.target.value })} />
            </div>}
            <p title={review.title}><span>事项</span>{review.title}</p>
          </div>
          {!reviewEditing && <button type="button" className="text-button" onClick={() => { setTagsOpen(false); setReviewEditing(true); }}>{unresolvedTime ? '选时间' : '改时间'}</button>}
        </section>}
        {draft.kind === 'task' && scheduleOpen && !review && <div className="island-inline-schedule">
          <input type="date" aria-label="快记日期" value={draft.schedule?.date ?? ''} onChange={event => quickSchedule(event.target.value, draft.schedule?.time ?? null)} />
          <input type="time" aria-label="快记提醒时间" value={draft.schedule?.time ?? ''} onChange={event => quickSchedule(draft.schedule?.date ?? today, event.target.value || null)} />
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
        <div className="island-actions" data-island-motion-part>
          {draft.kind === 'task' && !review && <button className="plain-button island-secondary capture-reminder" type="button" aria-label={draft.schedule?.time ?? '设定提醒'} title={scheduleCaption || undefined} aria-expanded={scheduleOpen} onClick={() => openSchedule(!scheduleOpen)}><Icon name="alarm" size={14} /><span>{scheduleCaption || '提醒'}</span></button>}
          <label className="island-category" data-selected={Boolean(draft.categoryId)}><Icon name="folder" size={14} /><select aria-label="快记分类" value={draft.categoryId ?? ''} onChange={event => changeDraft({ ...draft, categoryId: event.target.value || null })}>
            <option value="">分类</option>{snapshot?.data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select></label>
          <button className="plain-button island-secondary" type="button" aria-expanded={tagsOpen} title={draft.tags?.join('，')} aria-label="设置快记标签"
            onClick={openTags}><Icon name="tag" size={14} /><span className="island-capture-tag">{draftTags[0] ?? '标签'}</span>{draftTags.length > 1 && <small>+{draftTags.length - 1}</small>}</button>
          <button type="button" className="plain-button island-secondary" disabled={!snapshot || saving} onClick={() => { void chooseFile(); }}><Icon name="paperclip" size={14} />添加文件</button>
          <div className="island-save-actions">
            {review ? <>
              <button type="button" className="plain-button island-save-only" disabled={!snapshot || saving} onClick={() => { void save('entry'); }}>不设提醒</button>
              <button type="button" className="primary-button" disabled={!snapshot || !candidateTime || saving} onClick={() => { void save('reminder'); }}>保存并设提醒</button>
            </> : <button type="button" className="primary-button" title="存入纸笺（回车）" disabled={!snapshot || !draft.text.trim() || saving} onClick={() => { void save(); }}>存入纸笺</button>}
          </div>
        </div>
      </> : sidePeek ? <>
        <div className="island-side-current">
          <div className="island-side-status" data-island-motion-part>{focusTools}{focusVisible && <span>剩余专注时间</span>}</div>
          {currentBody}
        </div>
        <div className="island-side-agenda">{agendaBody}</div>
      </> : <>{currentBody}{agendaBody}</>}
      {sidePeek ? <footer className="island-side-footer">
        {showFeedback ? <p role={error || snapshot?.saveError ? 'alert' : 'status'} className="island-message" title={showFeedback}>{showFeedback}</p>
          : <span className="island-side-storage" data-saved={storedLocally}><i aria-hidden="true" />{storedLocally ? '本地已持久化' : snapshot ? '正在保存…' : '正在读取…'}</span>}
        <span className="island-side-escape">Esc 键即可折回贴边</span>
      </footer> : showFeedback && <p role={error || snapshot?.saveError ? 'alert' : 'status'} className="island-message">{showFeedback}</p>}
    </section>}
  </main>;
}
