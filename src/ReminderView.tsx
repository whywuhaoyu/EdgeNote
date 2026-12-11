import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop, onNative, openWorkbench } from './api';
import { useSnapshot } from './state';
import { entryPriority, priorityLabels, type Entry } from './types';
import { categoryColor, scheduleForOccurrence } from './calendar-utils';
import { Icon } from './icons';
import { islandThemeStyle, islandThemeTone, windowTheme } from './island-appearance';
import { stripMarkdownSyntax } from './markdown-preview';
import './reminder-view.css';

interface DueReminder { key: string; item: Entry; occurrence: string; occurrenceDate: string }

const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'short' });

function minutesUntilTomorrowMorning(): number {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  const diff = Math.round((target.getTime() - now.getTime()) / 60_000);
  return Math.max(15, Math.min(2880, diff));
}

export default function ReminderView() {
  const [items, setItems] = useState<DueReminder[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const { snapshot, error: storeError, dispatch } = useSnapshot();
  const categories = snapshot?.data.categories ?? [];
  const settings = snapshot?.data.settings;
  const { theme, palette } = windowTheme(settings);
  const revision = useRef(0);
  const reload = async () => {
    const request = ++revision.current;
    try { const next = isDesktop ? await invoke<DueReminder[]>('get_due_reminders') : []; if (request === revision.current) setItems(next); }
    catch (reason) { if (request === revision.current) setError(`读取提醒失败：${String(reason)}`); }
  };
  const reloadRef = useRef(reload); reloadRef.current = reload;
  useEffect(() => {
    let active = true; let cleanup = () => {};
    void reloadRef.current();
    onNative('reminders-changed', () => { void reloadRef.current(); }).then(unlisten => {
      if (active) { cleanup = unlisten; void reloadRef.current(); } else unlisten();
    }).catch(reason => { if (active) setError(`更新监听失败：${String(reason)}`); });
    return () => { active = false; ++revision.current; cleanup(); };
  }, []);
  const hide = (onlyIfEmpty = false) => {
    if (isDesktop) return invoke('hide_reminders', { onlyIfEmpty }).catch(reason => setError(String(reason)));
    if (!onlyIfEmpty) window.close();
  };
  const handle = async (key: string, action: 'complete' | 'dismiss' | 'snooze', minutes?: number) => {
    if (!snapshot || busy) return;
    setBusy(key); setError('');
    try {
      const result = await dispatch({ type: 'reminderAction', key, action, minutes }, snapshot.generation);
      await reload();
      if (!result.saveError && result.savedRevision === result.revision) await hide(true);
    } catch {
      // 数据操作错误由快照钩子呈现，保留提醒窗口。
    }
    finally { setBusy(null); }
  };
  const issue = error || storeError || snapshot?.saveError;
  const actionDisabled = busy !== null || !snapshot;
  return <main className="reminder-app" data-testid="reminder-app" data-tone={islandThemeTone(theme, palette)}
    data-motion-off={!snapshot || settings?.reducedMotion || undefined} style={islandThemeStyle(theme, palette)}>
    <header className="reminder-window-bar">
      <div data-tauri-drag-region={isDesktop ? '' : undefined}>
        <span className="reminder-window-icon"><Icon name="bell" size={16} /></span>
        <h1 data-tauri-drag-region={isDesktop ? '' : undefined}>悬笺 · 提醒</h1>
      </div>
      <button type="button" aria-label="隐藏提醒" title="隐藏提醒" data-testid="hide-reminders" onClick={() => { void hide(); }}><Icon name="close" size={17} /></button>
    </header>
    <div className="reminder-list" tabIndex={0} role="region" aria-label="待处理提醒">
      {items?.length ? items.map((reminder, index) => {
        const { item, key, occurrence, occurrenceDate } = reminder;
        const [title, ...paragraphs] = item.text.split('\n');
        const rawBody = paragraphs.join('\n').trim();
        const body = item.bodyFormat === 'markdown' ? stripMarkdownSyntax(rawBody, { keepImagePlaceholder: true }) : rawBody;
        const date = new Date(occurrence);
        const hasTime = Number.isFinite(date.getTime());
        const time = hasTime ? timeFormat.format(date) : '—';
        const dateText = hasTime ? `${date.getMonth() + 1}月${date.getDate()}日 · ${weekdayFormat.format(date)}` : '日期不可用';
        const featured = index === 0;
        const priority = entryPriority(item);
        const rule = scheduleForOccurrence(item, occurrenceDate);
        const repeated = rule && rule.repeat !== 'none';
        const receipt = snapshot?.reminders.receipts.find(value => value.key === key);
        const delayed = receipt?.snoozeUntil != null && receipt.snoozeUntil * 1000 === date.getTime();
        const category = item.categoryId && <span className="reminder-category" style={{ '--category-color': categoryColor(item.categoryId) } as CSSProperties}>
          {categories.find(value => value.id === item.categoryId)?.name || '未分类'}
        </span>;
        const context = (category || repeated) && <div className="reminder-context">
          {category}{repeated && <span className="reminder-repeat">重复纸笺</span>}
        </div>;
        const bodyText = body && <p className="reminder-body" tabIndex={0}>{body}</p>;
        return <div className="reminder-row" key={key}>
          {index === 1 && <h2 className="reminder-queue-heading">其余待处理（{items.length - 1}）</h2>}
          <article className={`reminder-card${featured ? ' reminder-featured' : ''}`} data-testid={`reminder-${item.id}`} data-priority={priority}>
            <div className="reminder-timeplate">
              {featured && <span className="reminder-signal" aria-hidden="true"><Icon name={delayed ? 'clock' : 'bell'} size={23} /></span>}
              <div className="reminder-clock">
                {(featured || delayed) && <span className="reminder-trigger">{delayed ? '延后提醒' : '到期提醒'}</span>}
                <time dateTime={hasTime ? occurrence : undefined} aria-label={`${dateText} ${time}`}>{time}</time>
              </div>
              <span className="reminder-day" aria-hidden="true"><Icon name="calendar" size={14} />{dateText}</span>
            </div>
            <div className="reminder-content">
              <div className="reminder-subject"><h2>{title}</h2>
                {priority !== 'normal' && <span className="reminder-priority">{priorityLabels[priority]}</span>}
              </div>
              {featured ? <>{context}{bodyText}</> : (context || bodyText) && <details className="reminder-details">
                <summary className="paper-disclosure">查看详情</summary>
                {context}{bodyText}
              </details>}
              <div className="reminder-card-actions">
                <div className="reminder-quick-actions">
                  <button type="button" className={featured ? 'reminder-confirm' : 'reminder-delay'} disabled={actionDisabled} onClick={() => { void handle(key, 'complete'); }}><Icon name="check" size={15} />完成本次</button>
                  {featured ? <>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 5); }}>5 分钟后</button>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 15); }}>15 分钟后</button>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 30); }}>30 分钟后</button>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 60); }}>1 小时后</button>
                    <button type="button" className="reminder-delay reminder-delay-wide" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', minutesUntilTomorrowMorning()); }}>明早 09:00</button>
                  </> : <>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 15); }}>15 分钟后</button>
                    <button type="button" className="reminder-delay" disabled={actionDisabled} onClick={() => { void handle(key, 'snooze', 60); }}>1 小时后</button>
                  </>}
                </div>
                <div className="reminder-other-actions">
                  <button type="button" className="reminder-action" onClick={() => { void openWorkbench(item.id).catch(reason => setError(`无法打开纸笺：${String(reason)}`)); }}>打开纸笺<Icon name="arrow" size={14} /></button>
                  <button type="button" className="reminder-action" disabled={actionDisabled} onClick={() => { void handle(key, 'dismiss'); }}>知道了</button>
                </div>
              </div>
            </div>
          </article>
        </div>;
      }) : <div className="reminder-empty">
        <span className="reminder-window-icon"><Icon name="bell" size={20} /></span>
        <span>{items ? '暂时没有提醒' : issue ? '提醒暂未读取' : '正在读取提醒'}</span>
        {(items || issue) && (
          <div className="reminder-other-actions">
            {issue && <button type="button" className="reminder-confirm" onClick={() => { setError(''); void reload(); }}>重新读取</button>}
            <button type="button" className="reminder-action" onClick={() => { void hide(); }}>关闭</button>
          </div>
        )}
      </div>}
    </div>
    {issue && <p className="reminder-error" role="alert">{issue}</p>}
    {items && items.length > 0 && <footer className="reminder-status" role="status">共 {items.length} 项待处理提醒</footer>}
  </main>;
}
