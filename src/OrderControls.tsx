import { useCallback, useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, PointerEvent } from 'react';
import './ordering.css';

type Move = (id: string, targetId: string, after: boolean) => void | Promise<void>;
type DropTarget = { id: string; key: string; after: boolean };

type OrderDrag = {
  id: string;
  pointer: number;
  grip: HTMLButtonElement;
  rows: HTMLElement;
  scroll: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  dragging: boolean;
};

const orderRow = '[data-order-id]';

function pointerTarget({ id, rows, x, y }: OrderDrag, viewport: DOMRect): DropTarget | undefined {
  if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) return;
  const boxes = [...rows.querySelectorAll<HTMLElement>(`:scope > ${orderRow}`)].map(row => ({ row, rect: row.getBoundingClientRect() }));
  if (!boxes.length) return;
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  // 允许在首尾外侧的窄间距放下，但不能落进附近的添加分类等操作。
  const before = Math.max(first.rect.top - 8, first.row.previousElementSibling?.getBoundingClientRect().bottom ?? viewport.top);
  const after = Math.min(last.rect.bottom + 8, last.row.nextElementSibling?.getBoundingClientRect().top ?? viewport.bottom);
  if (y < before || y > after) return;

  // 行间距也属于可放置范围，按最近一行的中线判定插在前面还是后面。
  const index = boxes.findIndex(({ rect }, position) =>
    position === boxes.length - 1 || y <= (rect.bottom + boxes[position + 1].rect.top) / 2);
  const { row, rect } = boxes[index];
  const target = row.dataset.orderId;
  const key = row.dataset.orderKey;
  if (!target || target === id || !key) return;
  const itemIds = [...new Set(boxes.map(({ row }) => row.dataset.orderId))];
  const from = itemIds.indexOf(id);
  const to = itemIds.indexOf(target);
  if (from < 0) return;
  // 拖到行中央时沿移动方向跨过目标行，插入线只标实际会改变的顺序。
  const offset = y - rect.top - rect.height / 2;
  const insertAfter = Math.abs(offset) <= Math.min(5, rect.height / 8) ? from < to : offset > 0;
  if (from === to + Number(insertAfter) - Number(from < to)) return;
  return { id: target, key, after: insertAfter };
}

export function useOrderDrag(move: Move, saving: boolean, scrollSelector: string, onStart?: () => void, onEnd?: () => void) {
  const session = useRef<OrderDrag>();
  const frame = useRef(0);
  const afterDrag = useRef(onEnd);
  afterDrag.current = onEnd;
  const [indicator, setIndicator] = useState<{ source?: string; target?: DropTarget }>({});
  const [active, setActive] = useState(false);
  const end = useCallback(() => {
    const held = session.current;
    if (!held) return;
    session.current = undefined;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (held.grip.hasPointerCapture(held.pointer)) held.grip.releasePointerCapture(held.pointer);
    setIndicator({});
    setActive(false);
    afterDrag.current?.();
  }, []);
  useEffect(() => end, [end]);
  const endPointer = (event: PointerEvent<HTMLButtonElement>) => {
    if (session.current?.pointer === event.pointerId) end();
  };

  const updateTarget = () => {
    frame.current = 0;
    const held = session.current;
    if (!held?.dragging) return;
    if (!held.grip.isConnected) { end(); return; }
    const viewport = held.scroll.getBoundingClientRect();
    const { top, bottom, left, right } = viewport;
    const inside = held.x >= left && held.x <= right && held.y >= top && held.y <= bottom;
    const previous = held.scroll.scrollTop;
    if (inside) {
      const edge = 28;
      if (held.y < top + edge) held.scroll.scrollTop -= Math.ceil((top + edge - held.y) / 3);
      if (held.y > bottom - edge) held.scroll.scrollTop += Math.ceil((held.y - bottom + edge) / 3);
    }
    const target = pointerTarget(held, viewport);
    setIndicator(current => current.source === held.id && current.target?.key === target?.key &&
      current.target?.after === target?.after ? current : { source: held.id, target });
    if (held.scroll.scrollTop !== previous) frame.current = requestAnimationFrame(updateTarget);
  };

  return {
    active,
    end,
    handle: (id: string) => ({
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (saving || session.current || !event.isPrimary || event.button !== 0) return;
        const grip = event.currentTarget;
        const rows = grip.closest(orderRow)?.parentElement;
        const scroll = rows?.closest<HTMLElement>(scrollSelector);
        if (!rows || !scroll) return;
        event.preventDefault();
        grip.focus({ preventScroll: true });
        grip.setPointerCapture(event.pointerId);
        session.current = { id, pointer: event.pointerId, grip, rows, scroll,
          startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, dragging: false };
        setActive(true);
        onStart?.();
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const held = session.current;
        if (!held || held.pointer !== event.pointerId) return;
        held.x = event.clientX;
        held.y = event.clientY;
        if (!held.dragging && Math.hypot(held.x - held.startX, held.y - held.startY) < 5) return;
        held.dragging = true;
        if (!frame.current) frame.current = requestAnimationFrame(updateTarget);
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const held = session.current;
        if (!held || held.pointer !== event.pointerId) return;
        held.x = event.clientX;
        held.y = event.clientY;
        const target = held.dragging && !saving ? pointerTarget(held, held.scroll.getBoundingClientRect()) : undefined;
        end();
        if (target) void move(held.id, target.id, target.after);
      },
      onPointerCancel: endPointer,
      onLostPointerCapture: endPointer
    }),
    row: (id: string, key = id) => ({
      'data-order-id': id,
      'data-order-key': key,
      'data-order-dragging': indicator.source === id || undefined,
      'data-sort-drop': indicator.target?.key === key ? indicator.target.after ? 'after' : 'before' : undefined,
    }),
  };
}

export function OrderGrip({ id, name, before, after, saving, drag, move }: {
  id: string;
  name: string;
  before?: string;
  after?: string;
  saving: boolean;
  drag: { handle: (id: string) => ButtonHTMLAttributes<HTMLButtonElement> };
  move: Move;
}) {
  return <div className="row-order-controls">
    <button type="button" className="order-grip" aria-label={`拖动排序：${name}`} aria-keyshortcuts="ArrowUp ArrowDown"
      aria-disabled={saving || undefined} title="按住拖动，或按上下方向键调整顺序" {...drag.handle(id)}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const descending = event.key === 'ArrowDown';
        const target = descending ? after : before;
        if (saving || !target) return;
        const grip = event.currentTarget;
        void Promise.resolve(move(id, target, descending)).then(() => {
          requestAnimationFrame(() => {
            if (grip.isConnected && document.activeElement === document.body) grip.focus({ preventScroll: true });
          });
        });
      }}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
        <circle cx="6" cy="4" r="1.35" /><circle cx="10" cy="4" r="1.35" />
        <circle cx="6" cy="8" r="1.35" /><circle cx="10" cy="8" r="1.35" />
        <circle cx="6" cy="12" r="1.35" /><circle cx="10" cy="12" r="1.35" />
      </svg>
    </button>
  </div>;
}
