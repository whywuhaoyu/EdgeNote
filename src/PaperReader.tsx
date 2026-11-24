import { useEffect, useRef, useState } from 'react';
import type { Ref, RefObject } from 'react';
import type { Occurrence } from './calendar-utils';
import { dateKey } from './calendar-utils';
import { isOverdueCalendarTask } from './calendar-display';
import { Icon } from './icons';
import { islandTextTitle } from './island-text';
import { PaperBody } from './PaperMarkdown';
import { StyledText } from './TextFormatting';
import type { Entry, Snapshot, V2Operation } from './types';
import './paper-reader.css';

export type PaperReaderFeedback = { message: string; tone: 'status' | 'error'; onRetry?: () => void };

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
};

export function PaperReader({ entry, occurrence, categoryLabel, onClose, onEdit, onAdjustSchedule,
  onCompletion, busy, feedback, readOnlyPreview, closeButtonRef, titleId }: PaperReaderProps) {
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
    </div>
    <div className="paper-reader-body" data-field={hasReadOnlyField || undefined}
      tabIndex={hasReadOnlyField ? 0 : undefined} role={hasReadOnlyField ? (markdownBody ? 'region' : 'textbox') : undefined}
      aria-label={hasReadOnlyField ? '纸笺正文' : undefined} aria-readonly={(hasReadOnlyField && !markdownBody) || undefined}
      aria-multiline={(hasReadOnlyField && !markdownBody) || undefined}>
      {hasBody ? markdownBody ? <PaperBody text={entry.text} textStyles={entry.textStyles} bodyFormat={entry.bodyFormat} /> :
        <p><StyledText text={entry.text} textStyles={entry.textStyles} start={title.bodyStart} /></p> :
        <p className="paper-reader-empty">这张纸笺只有标题。</p>}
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

type CompletionOperation = Extract<V2Operation, { type: 'setDone' | 'reminderAction' }>;
type ReaderWrite = { key: string; state: 'busy' | 'saved' | 'failed' | 'retry'; message?: string; revision?: number };

export function usePaperReaderCompletion({ dispatch, snapshotRef, targetKey }: {
  dispatch: (operation: V2Operation, generation: number) => Promise<Snapshot>;
  snapshotRef: RefObject<Snapshot | null>;
  targetKey: string | null;
}) {
  const [write, setWrite] = useState<ReaderWrite>();
  const pending = useRef<ReaderWrite>();
  const save = (result: ReaderWrite) => { pending.current = result; setWrite(result); };
  useEffect(() => {
    if (!write || write.key === targetKey || write.state === 'retry' || write.state === 'busy' || pending.current !== write) return;
    pending.current = undefined;
    setWrite(undefined);
  }, [targetKey, write]);
  const perform = async (key: string, generation: number, operation: CompletionOperation | { type: 'retrySave' }, pendingRevision?: number) => {
    const current = snapshotRef.current;
    if (!current || current.generation !== generation || pending.current?.state === 'busy') return;
    if (pendingRevision !== undefined && current.savedRevision >= pendingRevision) {
      save({ key, state: 'saved' });
      return;
    }
    save({ key, state: 'busy' });
    try {
      const result = await dispatch(operation, generation);
      const revision = pendingRevision ?? result.revision;
      if (result.savedRevision < revision) save({ key, state: 'retry', revision });
      else save({ key, state: 'saved' });
    } catch (reason) {
      if (pendingRevision !== undefined) save({ key, state: 'retry', revision: pendingRevision });
      else save({ key, state: 'failed', message: reason instanceof Error ? reason.message : String(reason) });
    }
  };
  const complete = async (operation: CompletionOperation, generation: number) => {
    if (!targetKey || (pending.current?.key === targetKey && pending.current.state === 'retry' &&
        (pending.current.revision ?? 0) > (snapshotRef.current?.savedRevision ?? 0))) return;
    await perform(targetKey, generation, operation);
  };
  const active = write?.key === targetKey ? write : undefined;
  const generation = snapshotRef.current?.generation;
  const retryNeeded = active?.state === 'retry' && (active.revision ?? 0) > (snapshotRef.current?.savedRevision ?? 0);
  const feedback: PaperReaderFeedback | undefined = retryNeeded && generation !== undefined ? {
    tone: 'error', message: '完成状态尚未写入资料库。',
    onRetry: () => { void perform(active.key, generation, { type: 'retrySave' }, active.revision); },
  } : active?.state === 'busy' ? { tone: 'status', message: '正在保存完成状态…' }
    : active?.state === 'failed' ? { tone: 'error', message: active.message || '操作未完成，请再试一次。' }
      : active?.state === 'saved' || active?.state === 'retry' ? { tone: 'status', message: '完成状态已保存' } : undefined;
  return { busy: write?.state === 'busy', feedback, complete };
}
