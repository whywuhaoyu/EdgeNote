import { hasWorkCalendar, parseDay } from './calendar-utils';
import type { Repeat, Schedule } from './types';
import './advanced-schedule.css';

const frequencies: [Repeat, string][] = [['workday', '工作日'], ['weekly', '每周'], ['monthly', '每月'], ['daily', '自定义天数'], ['yearly', '每年']];
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const unit = { none: '', workday: '', daily: '天', weekly: '周', monthly: '月', yearly: '年' };

export default function AdvancedSchedule({ schedule, onChange, readOnly = false, includeTime = false }: { schedule: Schedule; readOnly?: boolean; includeTime?: boolean; onChange: (patch: Partial<Schedule>) => void }) {
  const anchor = parseDay(schedule.date);
  const selected = schedule.weekdays?.length ? schedule.weekdays : [anchor?.getDay() || 7];
  const enabled = schedule.repeat !== 'none';
  const select = (repeat: Repeat) => onChange({ repeat, interval: 1, weekdays: repeat === 'weekly' ? selected : [], shiftHolidays: repeat === 'workday' ? false : schedule.shiftHolidays });
  const toggleDay = (day: number) => {
    const next = selected.includes(day) ? selected.filter(value => value !== day) : [...selected, day];
    if (next.length) onChange({ weekdays: next.sort((a, b) => a - b) });
  };
  return <fieldset className="schedule-rule" aria-label="周期重复规则" disabled={readOnly}>
    <div className="rule-heading"><strong>周期重复规则</strong><label><input aria-label="启用循环" type="checkbox" checked={enabled}
      onChange={event => select(event.target.checked ? 'weekly' : 'none')} />{enabled ? '已启用循环' : '不重复'}</label></div>
    {enabled && <div className="rule-frequencies" role="group" aria-label="选择重复周期">{frequencies.map(([repeat, label]) =>
      <button type="button" key={repeat} aria-pressed={schedule.repeat === repeat} onClick={() => select(repeat)}>{label}</button>)}</div>}
    <div className="rule-detail">
      {schedule.repeat === 'weekly' && <div className="rule-week"><span>重复发生的星期</span><div role="group" aria-label="重复星期">
        {weekdays.map((label, index) => <button type="button" aria-label={'周' + label} aria-pressed={selected.includes(index + 1)}
          key={label} onClick={() => toggleDay(index + 1)}>{label}</button>)}</div></div>}
      <div className="rule-times">{includeTime && <label className="rule-trigger"><span>循环触发时间点</span>
        <input type="time" aria-label="循环触发时间点" value={schedule.time || ''} onChange={event => onChange({ time: event.target.value || null })} /></label>}
      {enabled && schedule.repeat !== 'workday' && <label className="rule-interval"><span>每隔</span>
        <input type="number" aria-label="重复间隔" min={1} max={365} value={schedule.interval || 1}
          onChange={event => { const value = event.target.valueAsNumber; if (Number.isInteger(value) && value >= 1 && value <= 365) onChange({ interval: value }); }} />
        <span>{unit[schedule.repeat]}重复一次</span></label>}</div>
      {schedule.repeat === 'workday' ? <small>按中国内地工作日提醒，包含周末补班。</small> : <label className="rule-shift">
        <span>遇休息日自动顺延</span><input type="checkbox" checked={!!schedule.shiftHolidays}
          onChange={event => onChange({ shiftHolidays: event.target.checked })} /></label>}
      {(schedule.repeat === 'workday' || schedule.shiftHolidays) && <small className="rule-year-note">
        {anchor && !hasWorkCalendar(anchor.getFullYear()) ? '此年份未收录官方调休安排。' : '已收录 2026、2027 年官方调休安排。'}
        {schedule.repeat === 'workday' ? '未收录年份按周一至周五。' : '未收录年份保留原定日期。'}</small>}
    </div>
  </fieldset>;
}
