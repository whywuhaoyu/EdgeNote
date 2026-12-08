import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Snapshot, V2Operation } from './types';

export type PaperReaderFeedback = { message: string; tone: 'status' | 'error'; onRetry?: () => void };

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
