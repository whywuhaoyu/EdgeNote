declare module 'lunar-javascript' {
  interface LunarDate {
    getDay(): number;
    getDayInGanZhi(): string;
    getWuHou(): string;
    getYearInGanZhi(): string;
    getYearShengXiao(): string;
    getMonthZhi(): string;
    getDayInChinese(): string;
    getMonthInChinese(): string;
    getJieQi(): string;
    getFestivals(): string[];
  }
  export const Solar: {
    fromYmd(year: number, month: number, day: number): { getLunar(): LunarDate; getFestivals(): string[] };
  };
}
