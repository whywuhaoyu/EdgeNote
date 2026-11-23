import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { dateKey, monthDays, parseDay } from './calendar-utils';
import { Icon } from './icons';
import './schedule-fields.css';

type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  allowClear?: boolean;
  commitUnchanged?: boolean;
  onPickerOpenChange?: (open: boolean) => void;
};

function ScheduleField({ label, value, onChange, disabled, autoFocus, placeholder, type, valid, renderPicker, allowClear = true,
  commitUnchanged, onPickerOpenChange }: FieldProps & {
  type: 'date' | 'time';
  valid: (value: string) => boolean;
  renderPicker: (choose: (next: string) => void) => ReactNode;
}) {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const openChange = useRef(onPickerOpenChange);
  openChange.current = onPickerOpenChange;
  const display = editing ?? value;
  const invalid = display !== '' && !valid(display);
  const formatHint = type === 'date' ? '请输入有效日期，格式为 YYYY-MM-DD。' : '请输入有效时间，格式为 HH:MM（24 小时制）。';

  useLayoutEffect(() => {
    input.current?.setCustomValidity(invalid ? formatHint : '');
  }, [invalid, formatHint]);

  useLayoutEffect(() => {
    const panel = popup.current;
    const anchor = field.current;
    if (!open || !panel || !anchor) return;
    panel.setAttribute('popover', 'manual');
    function place() {
      if (!panel || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const gap = 6;
      const above = rect.top - gap * 2;
      const below = window.innerHeight - rect.bottom - gap * 2;
      const width = Math.min(270, window.innerWidth - gap * 2);
      const popupHeight = panel.scrollHeight + 2;
      const flip = below < popupHeight && above > below;
      panel.style.width = `${width}px`;
      panel.style.left = `${Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap))}px`;
      panel.style.maxHeight = `${Math.max(48, flip ? above : below)}px`;
      panel.style.top = `${flip ? Math.max(gap, rect.top - gap - panel.offsetHeight) : rect.bottom + gap}px`;
    }
    panel.showPopover();
    place();
    panel.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true });
    const leave = (event: PointerEvent | FocusEvent) => {
      const target = event.target as Node;
      if (!anchor.contains(target)) setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', leave, true);
    document.addEventListener('focusin', leave);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', leave, true);
      document.removeEventListener('focusin', leave);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    openChange.current?.(true);
    return () => openChange.current?.(false);
  }, [open]);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  const close = () => {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const choose = (next: string) => {
    setEditing(null);
    if (commitUnchanged || next !== value) onChange(next);
    close();
  };

  return <div className="schedule-field" data-kind={type} data-open={open || undefined} ref={field}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Escape' && invalid) {
        event.preventDefault();
        event.stopPropagation();
        setEditing(null);
      }
    }}>
    <input ref={input} type="text" aria-label={label} disabled={disabled} autoFocus={autoFocus} autoComplete="off" required={!allowClear}
      spellCheck={false} placeholder={placeholder} value={display} aria-invalid={invalid || undefined} title={formatHint}
      onBlur={() => {
        if (display === '' && allowClear && value !== '') onChange('');
        if (!invalid) setEditing(null);
      }}
      onChange={event => {
        const next = event.target.value;
        setEditing(next);
        if (next && valid(next) && next !== value) onChange(next);
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'ArrowDown' && event.altKey) {
          event.preventDefault();
          setOpen(true);
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          if (!invalid) event.currentTarget.blur();
          else event.currentTarget.reportValidity();
        }
      }} />
    <button ref={trigger} type="button" className="schedule-field-trigger" disabled={disabled}
      aria-label={`选择${label}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}><Icon name={type === 'date' ? 'calendar' : 'clock'} size={15} /></button>
    {open && <div ref={popup} id={id} className="schedule-picker" role="dialog" aria-label={`选择${label}`}>
      {renderPicker(choose)}
    </div>}
  </div>;
}

const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];

function moveDay(date: Date, days: number) {
  const target = new Date(date);
  target.setDate(target.getDate() + days);
  return target;
}

function DatePicker({ value, min, allowClear, choose }: { value: string; min?: string; allowClear: boolean; choose: (value: string) => void }) {
  const today = dateKey(new Date());
  const tomorrow = dateKey(moveDay(parseDay(today)!, 1));
  const first = value && (!min || value >= min) ? value : min && min > today ? min : today;
  const [active, setActive] = useState(first);
  const [month, setMonth] = useState(() => parseDay(first) ?? new Date());
  const calendar = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);
  const selectedMonth = dateKey(month).slice(0, 7);
  const minMonth = min?.slice(0, 7);
  const days = monthDays(month);
  const changeMonth = (step: number) => {
    const target = new Date(month);
    target.setDate(1);
    target.setMonth(target.getMonth() + step);
    const key = dateKey(target);
    if (key.startsWith('0000') || key.length !== 10 || (minMonth && key.slice(0, 7) < minMonth)) return;
    setMonth(target);
    setActive(min && key < min ? min : key);
  };
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    calendar.current?.querySelector<HTMLElement>(`[data-date="${active}"]`)?.focus();
  }, [active]);

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, day: Date) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = moveDay(day, step);
    const key = dateKey(next);
    if ((min && key < min) || key.startsWith('0000') || key.length !== 10) return;
    pendingFocus.current = true;
    setMonth(next);
    setActive(key);
  };

  return <>
    <header className="schedule-picker-head">
      <button type="button" aria-label="上个月" disabled={selectedMonth === minMonth || selectedMonth === '0001-01'} onClick={() => changeMonth(-1)}><Icon name="back" size={16} /></button>
      <strong aria-live="polite">{month.getFullYear()} 年 {month.getMonth() + 1} 月</strong>
      <button type="button" aria-label="下个月" disabled={selectedMonth === '9999-12'} onClick={() => changeMonth(1)}><Icon name="back" size={16} /></button>
    </header>
    <div className="schedule-picker-calendar" ref={calendar} role="group" aria-label="日期">
      {weekdayNames.map(day => <span key={day} aria-label={`星期${day}`}>{day}</span>)}
      {days.map(day => {
        const key = dateKey(day);
        return <button key={key} type="button" data-date={key} data-outside={day.getMonth() !== month.getMonth() || undefined}
          data-sunday={day.getDay() === 0 || undefined}
          aria-label={key} aria-current={key === today ? 'date' : undefined} aria-pressed={key === value}
          disabled={key.startsWith('0000') || key.length !== 10 || Boolean(min && key < min)}
          data-initial-focus={key === active || undefined} tabIndex={key === active ? 0 : -1}
          onKeyDown={event => moveFocus(event, day)} onClick={() => choose(key)}>{day.getDate()}</button>;
      })}
    </div>
    <footer className="schedule-picker-actions">
      <button type="button" disabled={Boolean(min && today < min)} onClick={() => choose(today)}>今天</button>
      <button type="button" disabled={Boolean(min && tomorrow < min)} onClick={() => choose(tomorrow)}>明天</button>
      {allowClear && <button type="button" className="schedule-picker-clear" disabled={!value} onClick={() => choose('')}>清除</button>}
    </footer>
  </>;
}

function TimePicker({ value, placeholder, choose }: { value: string; placeholder: string; choose: (value: string) => void }) {
  const [hour, setHour] = useState(value.slice(0, 2) || '09');
  const [minute, setMinute] = useState(value.slice(3) || '00');
  const [noTime, setNoTime] = useState(false);
  const hours = useRef<HTMLDivElement>(null);
  const minutes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const column of [hours.current, minutes.current]) {
      const selected = column?.querySelector<HTMLElement>('[aria-pressed=true]');
      if (column && selected) column.scrollTop = selected.offsetTop - column.clientHeight / 2 + selected.offsetHeight / 2;
    }
  }, []);
  const options = (count: number, current: string, select: (value: string) => void, unit: string) =>
    Array.from({ length: count }, (_, index) => {
      const option = String(index).padStart(2, '0');
      return <button key={option} type="button" aria-label={`${option}${unit}`} aria-pressed={current === option} disabled={noTime} tabIndex={current === option ? 0 : -1}
        data-initial-focus={unit === '时' && current === option || undefined}
        onClick={() => select(option)} onKeyDown={event => {
          const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
          if (!step) return;
          event.preventDefault();
          const button = step > 0 ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
          if (button instanceof HTMLButtonElement) { select(String(index + step).padStart(2, '0')); button.focus(); }
        }}>{option}</button>;
    });
  return <>
    <header className="schedule-picker-head schedule-time-head"><span>选择时间</span><strong aria-live="polite">{noTime ? placeholder : `${hour}:${minute}`}</strong></header>
    <div className="schedule-time-columns">
      <div><span>小时</span><div ref={hours} role="group" aria-label="小时">{options(24, hour, setHour, '时')}</div></div>
      <div><span>分钟</span><div ref={minutes} role="group" aria-label="分钟">{options(60, minute, setMinute, '分')}</div></div>
    </div>
    <footer className="schedule-picker-actions">
      <label className="schedule-time-clear"><input type="checkbox" checked={noTime} onChange={event => setNoTime(event.target.checked)} />{placeholder}</label>
      <button type="button" className="schedule-picker-confirm" onClick={() => choose(noTime ? '' : `${hour}:${minute}`)}>确定</button>
    </footer>
  </>;
}

export function DateField({ min, placeholder = 'YYYY-MM-DD', allowClear = true, ...props }: FieldProps & { min?: string }) {
  return <ScheduleField {...props} type="date" placeholder={placeholder} allowClear={allowClear}
    valid={value => Boolean(parseDay(value)) && !value.startsWith('0000') && (!min || value >= min)}
    renderPicker={choose => <DatePicker value={props.value} min={min} allowClear={allowClear} choose={choose} />} />;
}

export function TimeField({ placeholder = '全天', ...props }: FieldProps) {
  return <ScheduleField {...props} type="time" placeholder={placeholder}
    valid={value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)}
    renderPicker={choose => <TimePicker value={props.value} placeholder={placeholder} choose={choose} />} />;
}
