import { useMemo } from 'react';
import './pagination.css';

export interface PaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  ariaLabel?: string;
  controlsId?: string;
  compact?: boolean;
  alwaysShow?: boolean;
  className?: string;
}

type PageSlot = number | 'ellipsis-start' | 'ellipsis-end';

export function buildPageSlots(currentPage: number, pageCount: number): PageSlot[] {
  if (pageCount <= 5) return Array.from({ length: pageCount }, (_, i) => i);
  const slots: PageSlot[] = [0];
  const start = Math.max(1, Math.min(currentPage - 1, pageCount - 4));
  const end = Math.min(pageCount - 2, start + 2);
  if (start > 1) slots.push('ellipsis-start');
  for (let i = start; i <= end; i += 1) slots.push(i);
  if (end < pageCount - 2) slots.push('ellipsis-end');
  slots.push(pageCount - 1);
  return slots;
}

export function Pagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  itemLabel = '项',
  ariaLabel = '列表分页',
  controlsId,
  compact = false,
  alwaysShow = false,
  className = '',
}: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  const slots = useMemo(() => buildPageSlots(safePage, pageCount), [safePage, pageCount]);

  if (!alwaysShow && pageCount <= 1) return null;

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(next, pageCount - 1));
    if (clamped !== safePage) onPageChange(clamped);
  };

  return (
    <nav
      className={`app-pagination ${compact ? 'is-compact' : ''} ${className}`.trim()}
      aria-label={ariaLabel}
    >
      <span className="app-pagination-summary" role="status" aria-live="polite">
        第 {safePage + 1} / {pageCount} 页 · 共 {totalItems} {itemLabel}
      </span>
      <div className="app-pagination-controls">
        <button
          type="button"
          className="app-pagination-nav"
          disabled={safePage === 0}
          aria-controls={controlsId}
          onClick={() => go(safePage - 1)}
        >
          上一页
        </button>
        {!compact && pageCount > 1 && (
          <div className="app-pagination-numbers" role="group" aria-label="页码">
            {slots.map((slot) =>
              typeof slot === 'number' ? (
                <button
                  key={slot}
                  type="button"
                  className="app-pagination-num"
                  aria-current={slot === safePage ? 'page' : undefined}
                  aria-controls={controlsId}
                  onClick={() => go(slot)}
                >
                  {slot + 1}
                </button>
              ) : (
                <span key={slot} className="app-pagination-ellipsis" aria-hidden="true">…</span>
              )
            )}
          </div>
        )}
        <button
          type="button"
          className="app-pagination-nav"
          disabled={safePage >= pageCount - 1}
          aria-controls={controlsId}
          onClick={() => go(safePage + 1)}
        >
          下一页
        </button>
      </div>
    </nav>
  );
}
