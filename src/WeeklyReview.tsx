import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { islandTextTitle } from './island-text';
import type { AppData } from './types';
import { weeklyReview, type WeeklyReviewData, type WeeklyReviewPeriod, type WeeklyReviewRow } from './weekly-review';
import './weekly-review.css';

type ReviewGroupId = 'created' | 'completed' | 'pending' | 'upcoming';
const rowsPerPage = 8;

interface WeeklyReviewProps {
  active: boolean;
  data: AppData;
  clock: Date;
  period: WeeklyReviewPeriod;
  onPeriodChange: (period: WeeklyReviewPeriod) => void;
  onBack: () => void;
  onLocate: (id: string) => void;
  onWrite: (text: string) => void;
}

const weekChoices = [
  { period: 'this', label: '本周' }, { period: 'last', label: '上周' },
] as const;

function paperDate(date: string, year = false) {
  const [y, m, d] = date.split('-').map(Number);
  return `${year ? `${y}年` : ''}${m}月${d}日`;
}

function weekLabel({ start, end }: WeeklyReviewData['week']) {
  return `${paperDate(start, true)}至${paperDate(end, start.slice(0, 4) !== end.slice(0, 4))}`;
}

function ReviewGroup({ id, title, rows, empty, coverage, categoryNames, onLocate }: {
  id: ReviewGroupId;
  title: string;
  rows: WeeklyReviewRow[];
  empty: string;
  coverage?: WeeklyReviewData['coverage'];
  categoryNames: ReadonlyMap<string, string>;
  onLocate: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const regionId = useId();
  const [openByUser, setOpenByUser] = useState<boolean>();
  const [visibleCount, setVisibleCount] = useState(rowsPerPage);
  const absence = coverage?.kind === 'unknown';
  const trackedSince = coverage?.startedOn ? paperDate(coverage.startedOn, true) : null;
  const notice = absence ? '当周尚未记录实际完成日期。'
    : coverage?.kind === 'partial' ? `当周从${trackedSince}起记录实际完成日期。此前的完成情况没有记录。` : '';
  const expanded = openByUser ?? (Boolean(notice) || rows.length > 0);
  const groups = useMemo(() => {
    if (id !== 'completed') return rows.map(row => [row]);
    const byEntry = new Map<string, WeeklyReviewRow[]>();
    for (const row of rows) {
      const history = byEntry.get(row.item.id);
      if (history) history.push(row);
      else byEntry.set(row.item.id, [row]);
    }
    return [...byEntry.values()];
  }, [id, rows]);

  return <section className="weekly-review-group" data-review-group={id}
    data-coverage={coverage?.kind} data-expanded={expanded || undefined}>
    <h2>
      <button type="button" className="weekly-review-disclosure"
        aria-expanded={expanded} aria-controls={regionId} onClick={() => setOpenByUser(!expanded)}>
        <Icon name="down" size={16} />
        <span className="weekly-review-group-label">{title}</span>
        <span className="weekly-review-count">
          {absence ? <><span aria-hidden="true">—</span><span className="sr-only">完成次数未知</span></>
            : `${rows.length} ${id === 'completed' ? '次' : '项'}`}
        </span>
        {absence && trackedSince && <span className="weekly-review-coverage-start">自{trackedSince}起记录</span>}
      </button>
    </h2>
    <div className="weekly-review-group-content" id={regionId} hidden={!expanded}>
      {expanded && <>
        {notice && <p className="weekly-review-coverage" role="status"><Icon name="clock" size={17} /><span>{notice}</span></p>}
        {groups.length ? <ul className="weekly-review-rows">
        {groups.slice(0, visibleCount).map((group, index) => {
          const [{ item, date, occurrenceDate, overdue }] = group;
          const title = islandTextTitle(item.text).text;
          const category = item.archived ? '归档' : categoryNames.get(item.categoryId ?? '') ?? '未分类';
          const repeated = id === 'completed' && group.length > 1;
          const categoryId = `${regionId}-category-${index}`;
          const datesId = `${regionId}-dates-${index}`;
          return <li key={`${item.id}-${occurrenceDate ?? date}`}>
            <button type="button" className="weekly-review-row" aria-label={`定位纸笺：${title}`}
              aria-describedby={`${categoryId} ${datesId}`}
              title={title} data-entry-id={item.id} data-occurrence-date={!repeated ? occurrenceDate ?? undefined : undefined}
              onClick={event => onLocate(item.id, event.currentTarget)}>
              <span className="weekly-review-row-mark" aria-hidden="true">{id === 'completed' && <Icon name="check" size={10} />}</span>
              <span className="weekly-review-row-title">
                <span title={title}>{title}</span>
                <span className="weekly-review-row-category" id={categoryId} title={category}>{category}</span>
              </span>
              <span className="weekly-review-row-dates" id={datesId} data-repeated={repeated || undefined}>
                {overdue && <span className="weekly-review-overdue">逾期</span>}
                {repeated && <span className="weekly-review-repeated"><Icon name="repeat" size={14} />{group.length} 次</span>}
                {group.map(({ date, time, occurrenceDate }) => <time key={occurrenceDate ?? date}
                  dateTime={date} data-occurrence-date={occurrenceDate ?? undefined}
                  title={occurrenceDate && occurrenceDate !== date ? `原期次 ${paperDate(occurrenceDate, true)}` : undefined}>
                  {paperDate(date)}{time && ` ${time}`}
                </time>)}
              </span>
              <Icon name="arrow" size={14} />
            </button>
          </li>;
        })}
        </ul> : !absence && <p className="weekly-review-group-empty">{empty}</p>}
        {visibleCount < groups.length && <button type="button" className="text-button weekly-review-more"
          onClick={() => setVisibleCount(count => count + rowsPerPage)}>
          显示更多（还有 {groups.length - visibleCount} 条）
        </button>}
      </>}
    </div>
  </section>;
}

export default function WeeklyReview({ active, data, clock, period, onPeriodChange, onBack, onLocate, onWrite }: WeeklyReviewProps) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const scrollBody = useRef<HTMLElement>(null);
  const readingPosition = useRef<{ top: number; trigger?: HTMLButtonElement }>({ top: 0 });
  const review = useMemo(() => weeklyReview(data, period, clock), [data, period, clock]);
  const categoryNames = useMemo(() => new Map(data.categories.map(category => [category.id, category.name])), [data.categories]);
  const range = weekLabel(review.week);
  const groups = [
    { id: 'created', title: '新增纸笺', empty: '当周没有新建纸笺。' },
    { id: 'completed', title: '已记录完成', empty: '当周没有已记录的完成。' },
    { id: 'pending', title: '仍需处理', empty: '没有逾期或当周仍未完成的待办。' },
    { id: 'upcoming', title: period === 'this' ? '下周安排' : '本周安排', empty: '这周没有待办安排。' },
  ] as const;

  useLayoutEffect(() => {
    readingPosition.current = { top: 0 };
    scrollBody.current?.scrollTo({ top: 0 });
  }, [period]);
  useLayoutEffect(() => {
    if (!active) return;
    const { top, trigger } = readingPosition.current;
    (trigger?.isConnected ? trigger : heading.current)?.focus({ preventScroll: true });
    scrollBody.current?.scrollTo({ top });
  }, [active]);

  return <section ref={scrollBody} className="workbench-main weekly-review" data-testid="weekly-review"
    hidden={!active} aria-labelledby={headingId}>
    <div className="weekly-review-page">
      <button type="button" className="text-button weekly-review-back" onClick={onBack} title="返回今日事务（Alt+←）"
        aria-keyshortcuts="Alt+ArrowLeft"><Icon name="back" size={16} />返回今日事务</button>
      <header className="weekly-review-header">
        <div className="weekly-review-heading">
          <h1 id={headingId} ref={heading} tabIndex={-1}>周回顾</h1>
          <p className="weekly-review-range" aria-live="polite" data-week-start={review.week.start} data-week-end={review.week.end}>
            <time dateTime={review.week.start}>{paperDate(review.week.start, true)}</time>
            <span aria-label="至">–</span>
            <time dateTime={review.week.end}>{paperDate(review.week.end, review.week.start.slice(0, 4) !== review.week.end.slice(0, 4))}</time>
          </p>
        </div>
        <div className="weekly-review-tools">
          <div className="weekly-review-period" role="group" aria-label="回顾范围">
            {weekChoices.map(choice => <button key={choice.period} type="button" aria-pressed={period === choice.period}
              onClick={() => onPeriodChange(choice.period)}>{choice.label}</button>)}
          </div>
          <button type="button" className="primary-button weekly-review-write"
            onClick={() => onWrite(`周回顾｜${range}\n\n进展\n\n待跟进\n\n后续安排`)}>
            <Icon name="pencil" size={16} />写周回顾
          </button>
        </div>
      </header>
      <div className="weekly-review-groups">
        {groups.map(group => <ReviewGroup key={`${period}-${group.id}`} {...group} rows={review[group.id]}
          coverage={group.id === 'completed' ? review.coverage : undefined} categoryNames={categoryNames}
          onLocate={(id, trigger) => {
            readingPosition.current = { top: scrollBody.current?.scrollTop ?? 0, trigger };
            onLocate(id);
          }} />)}
      </div>
    </div>
  </section>;
}
