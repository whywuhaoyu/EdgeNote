import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { StitchIcon as Icon } from './icons';
import { Pagination } from './Pagination';
import { PaperBody, paperTextParts } from './PaperMarkdown';
import { StyledText } from './TextFormatting';
import type { Entry, EntryHistoryRecord } from './types';
import './library-history.css';

const fields = { text: '正文', tags: '标签', checklist: '清单' };
const kinds = { created: '创建', edited: '修改', restored: '恢复前' };
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

function historyTime(value: string) {
  const date = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return value;
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const day = date.toDateString();
  return `${day === today.toDateString() ? '今天' : day === yesterday.toDateString() ? '昨天' : dateFormat.format(date)} ${timeFormat.format(date)}`;
}

export default function EntryHistory({ entry, generation, onRestore, onClose }: {
  entry: Entry;
  generation: number;
  onRestore: (revision: number) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [records, setRecords] = useState<EntryHistoryRecord[]>();
  const [revision, setRevision] = useState<number>();
  const [historyPage, setHistoryPage] = useState(0);
  const [issue, setIssue] = useState('');
  const [saving, setSaving] = useState(false);
  const selected = records?.find(record => record.revision === revision);
  const versionsPerPage = 8;
  const historyTotal = records?.length ?? 0;
  const safeHistoryPage = Math.min(historyPage, Math.max(0, Math.ceil(historyTotal / versionsPerPage) - 1));
  const visibleRecords = records?.slice(safeHistoryPage * versionsPerPage, safeHistoryPage * versionsPerPage + versionsPerPage);
  const title = entry.text.split('\n', 1)[0];
  const complete = selected?.checklist.filter(row => row.done).length;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let current = true;
    void api.getEntryHistory(entry.id, generation).then(value => {
      if (!current) return;
      setRecords(value);
      setRevision(value[0]?.revision);
    }).catch(reason => { if (current) setIssue(String(reason)); });
    return () => { current = false; };
  }, [entry.id, generation]);

  async function restore() {
    if (!selected || saving) return;
    setIssue('');
    setSaving(true);
    try { await onRestore(selected.revision); }
    catch (reason) { setIssue(String(reason)); }
    finally { setSaving(false); }
  }

  return <dialog ref={dialog} className="history-dialog data-dialog" aria-labelledby="history-heading"
    onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <div className="history-title"><h2 id="history-heading">修改历史</h2><span title={title}>{title}</span></div>
      <button type="button" className="icon-button small" aria-label="关闭修改历史" disabled={saving} onClick={onClose}><Icon name="close" size={16} /></button>
    </header>
    {selected ? <div className="history-body">
      <nav aria-label="历史版本" className="history-versions">
        {visibleRecords?.map(record => <button type="button" key={record.revision} data-testid="history-version" aria-pressed={revision === record.revision}
          disabled={saving} onClick={() => { setRevision(record.revision); setIssue(''); }}>
          <span>{historyTime(record.savedAt)}</span>
          <small>{kinds[record.kind]} {record.changedFields.map(field => fields[field]).join(' · ')}</small>
        </button>)}
        <Pagination page={safeHistoryPage} pageSize={versionsPerPage} totalItems={historyTotal}
          onPageChange={setHistoryPage} itemLabel="版" ariaLabel="历史版本分页" compact />
      </nav>
      <section aria-label="所选版本快照" className="history-preview">
        <h3>所选版本快照（{historyTime(selected.savedAt)}）</h3>
        {selected.bodyFormat === 'markdown' ? <>
          <p><StyledText text={selected.text} textStyles={selected.textStyles} end={paperTextParts(selected.text).title.length} /></p>
          <PaperBody text={selected.text} textStyles={selected.textStyles} bodyFormat={selected.bodyFormat} />
        </> : <p><StyledText text={selected.text} textStyles={selected.textStyles} /></p>}
        {selected.tags.length > 0 && <ul className="history-tags" aria-label="标签">{selected.tags.map(tag => <li key={tag}>#{tag}</li>)}</ul>}
        {selected.checklist.length > 0 && <>
          <h3>待办清单（{complete}/{selected.checklist.length} 完成）</h3>
          <ul className="history-checklist">{selected.checklist.map(row => <li key={row.id} data-done={row.done}>
            <i aria-hidden="true">{row.done && <Icon name="check" size={12} />}</i>
            <span className="sr-only">{row.done ? '已完成' : '未完成'} </span><span>{row.text}</span>
          </li>)}</ul>
        </>}
      </section>
    </div> : <div className="history-empty"><Icon name="clock" size={21} />
      <strong>{issue ? '无法读取修改历史' : records ? '暂无修改历史' : '正在读取修改历史…'}</strong>
      {!issue && records && <small>修改正文、标签或清单后，旧版本会显示在这里。</small>}
    </div>}
    <footer>
      <small>{issue ? <span role="alert" className="history-error">{issue}</span> : '恢复正文、标签和清单'}</small>
      <div><button type="button" autoFocus className="plain-button" disabled={saving} onClick={onClose}>关闭</button>
        <button type="button" className="primary-button" disabled={!selected || !!issue || saving} onClick={() => { void restore(); }}>恢复此版本</button></div>
    </footer>
  </dialog>;
}
