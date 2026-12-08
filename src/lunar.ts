import { Solar } from 'lunar-javascript';

export function calendarLunarDay(date: Date) {
  const solar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const lunar = solar.getLunar();
  const solarTerm = lunar.getJieQi();
  const festivals = [...lunar.getFestivals(), ...solar.getFestivals().filter(name =>
    name === '元旦节' || name === '劳动节' || name === '国庆节')];
  const month = `${lunar.getMonthInChinese()}月`;
  const day = lunar.getDayInChinese();
  return {
    lunarDate: `${month}${day}`,
    ganZhi: lunar.getDayInGanZhi(),
    solarTerm,
    festivals,
    label: solarTerm || festivals[0] || (lunar.getDay() === 1 ? month : day),
    phenology: solarTerm ? lunar.getWuHou() : '',
  };
}

export function lunarLabel(date: Date): string {
  return calendarLunarDay(date).label;
}

export function lunarFull(date: Date): string {
  return calendarLunarDay(date).lunarDate;
}
