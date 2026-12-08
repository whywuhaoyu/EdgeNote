export type CompactGlanceMode = 'auto' | 'progress' | 'clock';

const compactGlanceOrder: readonly CompactGlanceMode[] = ['auto', 'progress', 'clock'];

export function cycleCompactGlance(current: CompactGlanceMode, deltaY: number): CompactGlanceMode {
  if (!Number.isFinite(deltaY) || deltaY === 0) return current;
  const index = compactGlanceOrder.indexOf(current);
  const step = deltaY > 0 ? 1 : -1;
  return compactGlanceOrder[(index + step + compactGlanceOrder.length) % compactGlanceOrder.length];
}

export function formatCompactProgress(
  todayDone: number,
  todayPending: number,
  overdueCount: number,
  pendingTotal: number,
): string {
  const todayTotal = todayDone + todayPending;
  const parts: string[] = [];
  if (todayTotal > 0) {
    parts.push(`今日已完成 ${todayDone}/${todayTotal}`);
  } else {
    parts.push('今日暂无排期');
  }
  if (overdueCount > 0) {
    parts.push(`逾期 ${overdueCount}`);
  } else if (pendingTotal > todayPending) {
    parts.push(`共 ${pendingTotal} 项未完成`);
  }
  return parts.join(' · ');
}

const weekNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function formatCompactClock(
  now: Date,
  lunar?: { lunarDate: string; solarTerm?: string },
): string {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const week = weekNames[now.getDay()];
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const parts = [`${month}月${day}日 ${week} ${hh}:${mm}`];
  if (lunar?.solarTerm) parts.push(lunar.solarTerm);
  if (lunar?.lunarDate) parts.push(`农历${lunar.lunarDate}`);
  return parts.join(' · ');
}
