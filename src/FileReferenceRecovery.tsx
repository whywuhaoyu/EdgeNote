import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { chooseCaptureFile, isDesktop } from './api';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import type { Snapshot, V2Operation } from './types';

type Missing = { entryId: string; index: number; target: string };

export default function FileReferenceRecovery({ snapshot, onApply }: {
  snapshot: Snapshot;
  onApply: (operation: V2Operation, generation: number) => Promise<Snapshot>;
}) {
  const { showToast, showAlert } = useAppConfirmation();
  const [result, setResult] = useState<Missing[]>();
  const [page, setPage] = useState(0);
  const [working, setWorking] = useState(false);
  const entries = new Map(snapshot.data.items.map(item => [item.id, item]));
  const rows = (result ?? []).filter(row => entries.get(row.entryId)?.references?.[row.index]?.target === row.target);
  const pageSize = 10;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));

  async function run(action: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    try { await action(); } catch (reason) {
      showAlert({ title: '检查文件引用未完成', message: reason instanceof Error ? reason.message : String(reason) });
    } finally { setWorking(false); }
  }

  return <div className="library-reference-recovery">
    <div className="library-row"><span>换机后检查文件引用<small>查找纸笺里当前无法访问的文件</small></span>
      <button type="button" className="plain-button" disabled={!isDesktop || working} onClick={() => void run(async () => {
        const next = await invoke<Missing[]>('find_missing_file_references', { generation: snapshot.generation });
        setResult(next);
        setPage(0);
        showToast({ message: next.length ? `发现 ${next.length} 条失效文件引用。` : '当前纸笺没有失效的文件引用。', tone: next.length ? 'warning' : 'success' });
      })}>{working && !result ? '正在检查…' : '检查失效引用'}</button>
    </div>
    {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(row => {
      const item = entries.get(row.entryId);
      if (!item) return null;
      return <div className="library-row" key={JSON.stringify([row.entryId, row.index, row.target])}>
        <span>{item.text.split('\n', 1)[0]}<small className="library-reference-path" title={row.target}>{row.target}</small></span>
        <button type="button" className="plain-button" disabled={working} onClick={() => void run(async () => {
          const target = await chooseCaptureFile();
          if (!target) return;
          const references = item.references ?? [];
          if (references.some((reference, index) => index !== row.index && reference.kind === 'file' &&
            reference.target.toLowerCase() === target.toLowerCase())) throw new Error('这张纸笺已经引用该文件。');
          await onApply({ type: 'saveEntry', id: item.id, expectedRevision: item.revision ?? 0, kind: item.kind,
            text: item.text, categoryId: item.categoryId, schedule: item.schedule ?? null,
            references: references.map((reference, index) => index === row.index ? { kind: 'file', target } : reference),
          }, snapshot.generation);
          showToast({ message: '文件引用已修复。', tone: 'success' });
        })}>重新选择文件…</button>
      </div>;
    })}
    <Pagination page={currentPage} pageSize={pageSize} totalItems={rows.length}
      onPageChange={setPage} itemLabel="条失效引用" ariaLabel="失效引用分页" compact />
  </div>;
}
