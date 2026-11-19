import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { Icon } from './icons';
import './ordering.css';

type Move = (id: string, targetId: string, after: boolean) => void;

export function useOrderDrag(move: Move, saving: boolean) {
  const source = useRef<string>();
  const [target, setTarget] = useState<{ id: string; after: boolean }>();

  const end = () => {
    source.current = undefined;
    setTarget(undefined);
  };
  const isAfter = (event: DragEvent<HTMLElement>) => {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    return event.clientY > top + height / 2;
  };

  return {
    handle: (id: string) => ({
      draggable: !saving,
      onDragStart(event: DragEvent<HTMLButtonElement>) {
        if (saving) { event.preventDefault(); return; }
        source.current = id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
      },
      onDragEnd: end
    }),
    row: (id: string) => ({
      'data-sort-drop': target?.id === id ? target.after ? 'after' : 'before' : undefined,
      onDragOver(event: DragEvent<HTMLDivElement>) {
        if (saving || !source.current || source.current === id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const after = isAfter(event);
        if (target?.id !== id || target.after !== after) setTarget({ id, after });
      },
      onDragLeave(event: DragEvent<HTMLDivElement>) {
        if (target?.id === id && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setTarget(undefined);
        }
      },
      onDrop(event: DragEvent<HTMLDivElement>) {
        if (saving || !source.current || source.current === id) return;
        event.preventDefault();
        move(source.current, id, isAfter(event));
        end();
      }
    }),
    end
  };
}

export function OrderControls({ id, name, before, after, saving, drag, move }: {
  id: string;
  name: string;
  before?: string;
  after?: string;
  saving: boolean;
  drag: ReturnType<typeof useOrderDrag>;
  move: Move;
}) {
  return <div className="row-order-controls">
    <button type="button" className="order-grip" tabIndex={-1} aria-label={`拖动排序：${name}`}
      title="拖动排序" {...drag.handle(id)}><Icon name="list" size={14} /></button>
    <button type="button" className="order-up" aria-label={`上移：${name}`} title="上移"
      aria-disabled={saving || !before} onClick={() => { if (!saving && before) move(id, before, false); }}><Icon name="down" size={15} /></button>
    <button type="button" aria-label={`下移：${name}`} title="下移"
      aria-disabled={saving || !after} onClick={() => { if (!saving && after) move(id, after, true); }}><Icon name="down" size={15} /></button>
  </div>;
}
