import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop, onNative, openWorkbench } from './api';
import { useSnapshot } from './state';
import type { Entry } from './types';
import { categoryColor } from './calendar-utils';
import { Icon } from './icons';
import './calendar.css';

interface DueReminder { key: string; item: Entry; occurrence: string; occurrenceDate: string }

export default function ReminderView() {
  const [items, setItems] = useState<DueReminder[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const { snapshot, error: storeError, mutate } = useSnapshot();
  const categories = snapshot?.data.categories ?? [];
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
  const handle = async (key: string, action: 'complete' | 'dismiss' | 'snooze', minutes?: number) => {
    if (!snapshot || busy) return;
    setBusy(key); setError('');
    try { if (await mutate({ type: 'reminderAction', key, action, minutes }, snapshot.generation)) await reload(); }
    finally { setBusy(null); }
  };
  const hide = () => { if (isDesktop) void invoke('hide_reminders').catch(reason => setError(String(reason))); else window.close(); };
  const issue = error || storeError || snapshot?.saveError;
  return <main className="reminder-app" data-testid="reminder-app">
    <header><div data-tauri-drag-region={isDesktop ? '' : undefined}><i className="reminder-bookmark" aria-hidden="true" /><h1 data-tauri-drag-region={isDesktop ? '' : undefined}>悬笺 · 提醒</h1></div><button aria-label="隐藏提醒" data-testid="hide-reminders" onClick={hide}><Icon name="close" size={17} /></button></header>
    <div className="reminder-list">{items.length ? items.map((reminder, index) => {
      const [title, ...paragraphs] = reminder.item.text.split('\n');
      const body = paragraphs.join('\n');
      const date = new Date(reminder.occurrence);
      const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
      const dateText = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' }).format(date);
      const featured = index === 0;
      const categoryId = reminder.item.categoryId;
      const category = categoryId && <span className="reminder-category" style={{ '--category-color': categoryColor(categoryId) } as React.CSSProperties}>{categories.find(value => value.id === categoryId)?.name || '未分类'}</span>;
      return <div key={reminder.key}>
        {index === 1 && <h2 className="reminder-queue-heading">其余待处理（{items.length - 1}）</h2>}
        <article className={`reminder-card${featured ? ' reminder-featured' : ''}`} data-testid={`reminder-${reminder.item.id}`}>
          <div className="reminder-meta">
            <time dateTime={reminder.occurrence} aria-label={`${dateText} ${time}`}>{time}</time>
            <small className="reminder-day">{dateText}</small>
            {featured && category}
          </div>
          <div className="reminder-subject"><h2>{title}</h2>{reminder.item.priority && <small className="reminder-priority">优先</small>}</div>
          {featured ? body && <p>{body}</p> : (category || body) && <details className="reminder-details">
            <summary>查看详情</summary>
            {category}
            {body && <p>{body}</p>}
          </details>}
          <div className="reminder-card-actions">
            {reminder.item.kind === 'task' && <button className={featured ? 'reminder-confirm' : 'reminder-action'} disabled={Boolean(busy) || !snapshot} onClick={() => { void handle(reminder.key, 'complete'); }}>完成本次</button>}
            <button className="reminder-delay" disabled={Boolean(busy) || !snapshot} onClick={() => { void handle(reminder.key, 'snooze', 5); }}>5 分钟后</button>
            {featured && <button className="reminder-delay" disabled={Boolean(busy) || !snapshot} onClick={() => { void handle(reminder.key, 'snooze', 15); }}>15 分钟后</button>}
            <button className="reminder-action reminder-open" onClick={() => { void openWorkbench(reminder.item.id, undefined, reminder.occurrenceDate).catch(reason => setError(`无法打开事项：${String(reason)}`)); }}>打开事项</button>
            <button className="reminder-action" disabled={Boolean(busy) || !snapshot} onClick={() => { void handle(reminder.key, 'dismiss'); }}>知道了</button>
          </div>
        </article>
      </div>;
    }) : <div className="reminder-empty"><span>暂时没有提醒</span><button onClick={hide}>关闭</button></div>}</div>
    {items.length > 0 && <footer className="reminder-status">共 {items.length} 项待处理提醒</footer>}
    {issue && <p className="reminder-error" role="alert">{issue}</p>}
  </main>;
}
