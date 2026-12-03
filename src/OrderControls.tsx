import { useCallback, useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, PointerEvent } from 'react';
import './ordering.css';

type Move = (id: string, targetId: string, after: boolean) => void | Promise<void>;
type DropTarget = { id: string; key: string; after: boolean };
type OrderAxis = 'vertical' | 'horizontal';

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

function pointerTarget({ id, rows, x, y }: OrderDrag, viewport: DOMRect, axis: OrderAxis): DropTarget | undefined {
  if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) return;
  const boxes = [...rows.querySelectorAll<HTMLElement>(`:scope > ${orderRow}`)].map(row => ({ row, rect: row.getBoundingClientRect() }));
  if (!boxes.length) return;
  const horizontal = axis === 'horizontal';
  const [start, end, size] = horizontal ? ['left', 'right', 'width'] as const : ['top', 'bottom', 'height'] as const;
  const position = horizontal ? x : y;
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  // 允许在首尾外侧的窄间距放下，但不能落进附近的添加分类等操作。
  const before = Math.max(first.rect[start] - 8, first.row.previousElementSibling?.getBoundingClientRect()[end] ?? viewport[start]);
  const after = Math.min(last.rect[end] + 8, last.row.nextElementSibling?.getBoundingClientRect()[start] ?? viewport[end]);
  if (position < before || position > after) return;

  // 行间距也属于可放置范围，按最近一行的中线判定插在前面还是后面。
  const index = boxes.findIndex(({ rect }, index) =>
    index === boxes.length - 1 || position <= (rect[end] + boxes[index + 1].rect[start]) / 2);
  const { row, rect } = boxes[index];
  const target = row.dataset.orderId;
  const key = row.dataset.orderKey;
  if (!target || target === id || !key) return;
  const itemIds = [...new Set(boxes.map(({ row }) => row.dataset.orderId))];
  const from = itemIds.indexOf(id);
  const to = itemIds.indexOf(target);
  if (from < 0) return;
  // 拖到行中央时沿移动方向跨过目标行，插入线只标实际会改变的顺序。
  const offset = position - rect[start] - rect[size] / 2;
  const insertAfter = Math.abs(offset) <= Math.min(5, rect[size] / 8) ? from < to : offset > 0;
  if (from === to + Number(insertAfter) - Number(from < to)) return;
  return { id: target, key, after: insertAfter };
}

export function useOrderDrag(move: Move, saving: boolean, scrollSelector: string, onStart?: () => void, onEnd?: () => void, axis: OrderAxis = 'vertical') {
  const session = useRef<OrderDrag>();
  const suppressClick = useRef(false);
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
    const horizontal = axis === 'horizontal';
    const offset = horizontal ? 'scrollLeft' : 'scrollTop';
    const position = horizontal ? held.x : held.y;
    const start = horizontal ? left : top;
    const edgeEnd = horizontal ? right : bottom;
    const previous = held.scroll[offset];
    if (inside) {
      const edge = 28;
      if (position < start + edge) held.scroll[offset] -= Math.ceil((start + edge - position) / 3);
      if (position > edgeEnd - edge) held.scroll[offset] += Math.ceil((position - edgeEnd + edge) / 3);
    }
    const target = pointerTarget(held, viewport, axis);
    setIndicator(current => current.source === held.id && current.target?.key === target?.key &&
      current.target?.after === target?.after ? current : { source: held.id, target });
    if (held.scroll[offset] !== previous) frame.current = requestAnimationFrame(updateTarget);
  };

  return {
    active,
    end,
    handle: (id: string) => ({
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        suppressClick.current = false;
        if (session.current && !session.current.grip.isConnected) end();
        if (saving || session.current || !event.isPrimary || event.button !== 0) return;
        const grip = event.currentTarget;
        const rows = grip.closest(orderRow)?.parentElement;
        const scroll = rows?.closest<HTMLElement>(scrollSelector);
        if (!rows || !scroll) return;
        // 设置页签兼作切页按钮，让浏览器按实际输入区分鼠标聚焦和键盘聚焦。
        if (grip.getAttribute('role') !== 'tab') {
          event.preventDefault();
          grip.focus({ preventScroll: true });
        }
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
        suppressClick.current = held.dragging;
        const target = held.dragging && !saving ? pointerTarget(held, held.scroll.getBoundingClientRect(), axis) : undefined;
        end();
        if (target) void move(held.id, target.id, target.after);
      },
      onPointerCancel: endPointer,
      onLostPointerCapture: endPointer,
      onClickCapture(event: MouseEvent<HTMLButtonElement>) {
        if (!suppressClick.current || event.detail === 0) return;
        suppressClick.current = false;
        event.stopPropagation();
      },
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
