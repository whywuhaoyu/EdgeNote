import type { Ref } from 'react';
import type { Occurrence } from './calendar-utils';
import { dateKey } from './calendar-utils';
import { isOverdueCalendarTask } from './calendar-display';
import { Icon } from './icons';
import { islandTextTitle } from './island-text';
import { PaperBody } from './PaperMarkdown';
import { StyledText } from './TextFormatting';
import { PaperChecklist } from './PaperChecklist';
import { collectBacklinks } from './wiki-links';
import type { ChecklistItem, Entry } from './types';
import type { TextStyleSpan } from './text-styles';
import { usePaperReaderCompletion, type PaperReaderFeedback } from './paper-reader-state';
import './paper-reader.css';

export { usePaperReaderCompletion, type PaperReaderFeedback };

type PaperReaderProps = {
  entry: Entry;
  occurrence?: Pick<Occurrence, 'date' | 'time' | 'originalDate' | 'done'> | null;
  categoryLabel?: string;
  onClose?: () => void;
  onEdit?: () => void;
  onAdjustSchedule?: () => void;
  onCompletion?: () => void;
  busy?: boolean;
  feedback?: PaperReaderFeedback;
  readOnlyPreview?: boolean;
  closeButtonRef?: Ref<HTMLButtonElement>;
  titleId?: string;
  allItems?: readonly Entry[];
  onOpenWikiLink?: (targetTitle: string) => void;
  onToggleTask?: (nextFullText: string, nextStyles: TextStyleSpan[]) => void;
  onChangeChecklist?: (rows: ChecklistItem[]) => void;
};

export function PaperReader({ entry, occurrence, categoryLabel, onClose, onEdit, onAdjustSchedule,
  onCompletion, busy, feedback, readOnlyPreview, closeButtonRef, titleId, allItems, onOpenWikiLink, onToggleTask, onChangeChecklist }: PaperReaderProps) {
  const title = islandTextTitle(entry.text);
  const done = occurrence?.done ?? entry.done;
  const date = occurrence?.date ?? entry.schedule?.date;
  const time = occurrence ? occurrence.time : entry.schedule?.time;
  const shifted = occurrence && occurrence.originalDate !== occurrence.date;
  const now = new Date();
  const today = dateKey(now);
  const overdue = occurrence && isOverdueCalendarTask({ ...occurrence, item: entry }, today, now.toTimeString().slice(0, 5));
  const status = entry.archived ? '已归档' : overdue ? '已逾期' : entry.kind === 'task' ? (done ? '已完成' : '待完成') : undefined;
  const hasBody = Boolean(entry.text.slice(title.bodyStart).trim());
  const hasReadOnlyField = hasBody && !readOnlyPreview;
  const markdownBody = entry.bodyFormat === 'markdown';
  const hasActions = !readOnlyPreview && (onEdit || onAdjustSchedule || onCompletion);
  const blocked = busy || Boolean(feedback?.onRetry);
  const backlinks = allItems ? collectBacklinks(entry.id, allItems) : [];
  return <section className="paper-reader" data-preview={readOnlyPreview || undefined} data-overdue={overdue || undefined} data-done={done || undefined}>
    <header className="paper-reader-header">
      <span className="paper-reader-mark" aria-hidden="true" />
      <div className="paper-reader-heading">
        <h2 id={titleId} title={title.text}>{title.end
          ? <StyledText text={entry.text} textStyles={entry.textStyles} start={title.start} end={title.end} />
          : title.text}</h2>
        {entry.kind === 'task' && <span className="paper-reader-kind">待办</span>}
      </div>
      {onClose && <button type="button" className="paper-reader-close" aria-label="关闭正文预览"
        title="关闭正文预览" ref={closeButtonRef} onClick={onClose}><Icon name="close" size={17} /></button>}
    </header>
    <div className="paper-reader-meta">
      {categoryLabel && <span className="paper-reader-category" title={categoryLabel}>分类：{categoryLabel}</span>}
      {date && <span className="paper-reader-date"><Icon name="calendar" size={14} />
        <time dateTime={time ? `${date}T${time}` : date}>{date === today ? '今天' : date}{time ? ` ${time}` : ' 全天'}</time>
      </span>}
      {shifted && <span className="paper-reader-original">原期 {occurrence.originalDate}</span>}
      {status && <span className="paper-reader-state">{status}</span>}
      {Boolean(entry.tags?.length) && <span className="paper-reader-tags">
        {(entry.tags ?? []).map(tag => <span key={tag} className="paper-reader-tag">#{tag}</span>)}
      </span>}
    </div>
    <div className="paper-reader-body" data-field={hasReadOnlyField || undefined}
      tabIndex={hasReadOnlyField ? 0 : undefined} role={hasReadOnlyField ? (markdownBody ? 'region' : 'textbox') : undefined}
      aria-label={hasReadOnlyField ? '纸笺正文' : undefined} aria-readonly={(hasReadOnlyField && !markdownBody) || undefined}
      aria-multiline={(hasReadOnlyField && !markdownBody) || undefined}>
      {hasBody ? markdownBody ? <PaperBody text={entry.text} textStyles={entry.textStyles} bodyFormat={entry.bodyFormat}
        onToggleTask={!blocked ? onToggleTask : undefined} onOpenWikiLink={onOpenWikiLink} /> :
        <p><StyledText text={entry.text} textStyles={entry.textStyles} start={title.bodyStart} /></p> :
        <p className="paper-reader-empty">这张纸笺只有标题。</p>}
      {Boolean(entry.checklist?.length) && <PaperChecklist rows={entry.checklist ?? []}
        disabled={blocked || readOnlyPreview || !onChangeChecklist} onChange={rows => onChangeChecklist?.(rows)} />}
      {backlinks.length > 0 && <section className="paper-backlinks" aria-label="反向链接">
        <h3 className="paper-backlinks-heading"><Icon name="link" size={13} />反向链接（{backlinks.length}）</h3>
        <ul className="paper-backlinks-list">
          {backlinks.map(item => <li key={item.entry.id} className="paper-backlinks-item">
            <button type="button" onClick={() => onOpenWikiLink?.(item.title)}>
              <strong>{item.title}</strong>
              <small>{item.snippet}</small>
            </button>
          </li>)}
        </ul>
      </section>}
    </div>
    {feedback && <div className="paper-reader-feedback" data-tone={feedback.tone} role={feedback.tone === 'error' ? 'alert' : 'status'}>
      <span>{feedback.message}</span>
      {feedback.onRetry && <button type="button" aria-disabled={busy || undefined} className="paper-reader-action"
        onClick={busy ? undefined : feedback.onRetry}>重试保存</button>}
    </div>}
    {hasActions && <footer className="paper-reader-actions">
      {onCompletion && <button type="button" className="paper-reader-action paper-reader-completion" aria-disabled={blocked || undefined}
        onClick={blocked ? undefined : onCompletion}>
        <Icon name={done ? 'back' : 'check'} size={16} />{done ? '撤销完成' : '完成本次'}</button>}
      {(onAdjustSchedule || onEdit) && <div className="paper-reader-action-group">
        {onAdjustSchedule && <button type="button" className="paper-reader-action" aria-disabled={blocked || undefined} onClick={blocked ? undefined : onAdjustSchedule}>
          <Icon name="calendar" size={15} />调整排期</button>}
        {onEdit && <button type="button" className="paper-reader-action paper-reader-edit" aria-disabled={blocked || undefined} onClick={blocked ? undefined : onEdit}>
          <Icon name="pencil" size={15} />编辑正文</button>}
      </div>}
    </footer>}
  </section>;
}
