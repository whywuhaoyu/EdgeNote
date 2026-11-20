import { useId, useState } from 'react';
import { hasWorkCalendar, parseDay } from './calendar-utils';
import { Icon } from './icons';
import type { Repeat, Schedule } from './types';
import './advanced-schedule.css';

const frequencies: [Repeat, string][] = [['daily', '每天'], ['workday', '工作日'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年']];
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const units = { daily: '天', weekly: '周', monthly: '月', yearly: '年' };
const minimumInterval = 1;
const maximumInterval = 365;

function selectedWeekdays(schedule: Schedule) {
  return schedule.weekdays?.length ? schedule.weekdays : [parseDay(schedule.date)?.getDay() || 7];
}

function repeatLabel(schedule: Schedule) {
  const { repeat, interval = 1 } = schedule;
  if (repeat === 'none') return '仅安排一次';
  if (repeat === 'workday') return '每个工作日';
  if (repeat === 'weekly') {
    const days = selectedWeekdays(schedule).map(day => weekdays[day - 1]).join('、');
    return interval === 1 ? `每周${days}` : `每 ${interval} 周的周${days}`;
  }
  return interval === 1 ? `每${units[repeat]}` : `每 ${interval} ${units[repeat]}一次`;
}

export function ScheduleSwitch({ label, description, checked, onChange, disabled }: {
  label: string; description?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean;
}) {
  const hintId = useId();
  return <label className="schedule-switch" data-disabled={disabled || undefined}>
    <span className="schedule-switch-copy"><span>{label}</span>{description && <small id={hintId}>{description}</small>}</span>
    <span className="schedule-switch-control">
      <input type="checkbox" role="switch" aria-label={label} aria-describedby={description ? hintId : undefined}
        checked={checked} onChange={event => onChange(event.target.checked)} disabled={disabled} />
      <span aria-hidden="true" />
    </span>
  </label>;
}

function RepeatInterval({ interval, unit, onChange }: { interval: number; unit: string; onChange: (value: number) => void }) {
  const id = useId();
  const unitId = useId();
  const [input, setInput] = useState<string>();
  const step = (amount: number) => {
    setInput(undefined);
    const next = Math.max(minimumInterval, Math.min(maximumInterval, interval + amount));
    if (next !== interval) onChange(next);
  };
  return <div className="rule-interval">
    <label htmlFor={id}>重复间隔</label>
    <div className="rule-interval-control">
      <div className="rule-interval-stepper">
        <button type="button" aria-label="减少重复间隔" disabled={interval <= minimumInterval} onClick={() => step(-1)}><Icon name="collapse" size={13} /></button>
        <input id={id} type="number" inputMode="numeric" aria-describedby={unitId} min={minimumInterval} max={maximumInterval} step={1}
          value={input ?? interval} onBlur={() => setInput(undefined)}
          onChange={event => {
            const { value, valueAsNumber } = event.currentTarget;
            setInput(value);
            if (Number.isInteger(valueAsNumber) && valueAsNumber >= minimumInterval && valueAsNumber <= maximumInterval && valueAsNumber !== interval) {
              onChange(valueAsNumber);
            }
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              step(event.key === 'ArrowUp' ? 1 : -1);
            }
          }} />
        <button type="button" aria-label="增加重复间隔" disabled={interval >= maximumInterval} onClick={() => step(1)}><Icon name="plus" size={13} /></button>
      </div>
      <span id={unitId}>{unit}</span>
    </div>
  </div>;
}

export default function AdvancedSchedule({ schedule, onChange, readOnly = false }: {
  schedule: Schedule; readOnly?: boolean; onChange: (patch: Partial<Schedule>) => void;
}) {
  const anchor = parseDay(schedule.date);
  const selected = selectedWeekdays(schedule);
  const { repeat } = schedule;
  const enabled = repeat !== 'none';
  const select = (next: Repeat) => {
    if (next === repeat) return;
    onChange({ repeat: next, interval: 1, weekdays: [], shiftHolidays: next === 'workday' || next === 'none' ? false : schedule.shiftHolidays });
  };
  const toggleDay = (day: number) => {
    const next = !schedule.weekdays?.length ? [day] :
      selected.includes(day) ? selected.filter(value => value !== day) : [...selected, day];
    if (next.length) onChange({ weekdays: next.sort((a, b) => a - b) });
  };

  return <fieldset className="schedule-rule" aria-label="周期重复规则" disabled={readOnly}>
    <ScheduleSwitch label="重复事项" description={repeatLabel(schedule)} checked={enabled} disabled={readOnly}
      onChange={checked => select(checked ? 'weekly' : 'none')} />
    {enabled && <>
      <div className="rule-frequencies" role="group" aria-label="选择重复周期">{frequencies.map(([frequency, label]) =>
        <button type="button" key={frequency} aria-pressed={repeat === frequency} onClick={() => select(frequency)}>{label}</button>)}</div>
      <div className="rule-detail">
        {repeat === 'weekly' && <div className="rule-week">
          <div className="rule-week-heading"><span>重复星期</span><small>{schedule.weekdays?.length ? '可多选' : '默认沿用起始日'}</small></div>
          <div className="rule-week-days" role="group" aria-label="重复星期">
            {weekdays.map((label, index) => <button type="button" aria-label={'周' + label} aria-pressed={selected.includes(index + 1)}
              aria-disabled={schedule.weekdays?.length === 1 && selected.includes(index + 1) || undefined}
              key={label} onClick={() => toggleDay(index + 1)}>{label}</button>)}
          </div>
        </div>}
        {repeat !== 'workday' && <RepeatInterval key={repeat} interval={schedule.interval || minimumInterval}
          unit={units[repeat]} onChange={interval => onChange({ interval })} />}
        {repeat === 'workday' ? <small>按中国内地工作日排期，包含周末补班。</small> :
          <ScheduleSwitch label="遇休息日自动顺延" checked={Boolean(schedule.shiftHolidays)}
            onChange={checked => onChange({ shiftHolidays: checked })} disabled={readOnly} />}
        {(repeat === 'workday' || schedule.shiftHolidays) && <small className="rule-year-note">
          {anchor && !hasWorkCalendar(anchor.getFullYear()) ? '起始年份未收录调休。' : '已收录 2026、2027 年调休。'}
          {repeat === 'workday' ? '其余年份按周一至周五。' : '其余年份保留原定日期。'}
        </small>}
      </div>
    </>}
  </fieldset>;
}
