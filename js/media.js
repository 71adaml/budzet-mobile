// Media – odpowiednik logic/media.py. Stany liczników w tysięcznych (value_milli),
// cena w dziesięciotysięcznych złotego (price_x10000), koszty w groszach.

import { keywordMatches, addDays, daysBetween } from "./planner.js";
import { shiftMonth, monthStart, monthEnd } from "./format.js";

export const METER_KINDS = {
  electricity: ["Prąd", "kWh"],
  gas: ["Gaz", "m³"],
  water: ["Woda", "m³"],
  heat: ["Ciepło", "GJ"],
  other: ["Inne", ""],
};
export const DAYS_PER_MONTH = 30.44;
export const WARN_RATIO = 1.2;
export const CHART_MONTHS = 12;

/** Stan licznika w dniu `day` (liniowo między odczytami); null poza zakresem. */
export function interpolate(readings, day) {
  if (!readings.length || day < readings[0].date || day > readings[readings.length - 1].date) return null;
  for (let i = 0; i + 1 < readings.length; i++) {
    const a = readings[i], b = readings[i + 1];
    if (a.date <= day && day <= b.date) {
      return a.value_milli + ((b.value_milli - a.value_milli) * daysBetween(a.date, day)) / daysBetween(a.date, b.date);
    }
  }
  return readings[readings.length - 1].value_milli;
}

/** Zużycie w miesiącu w tysięcznych (null, gdy odczyty nie obejmują całego miesiąca). */
export function monthUsage(readings, month) {
  const first = interpolate(readings, monthStart(month));
  const last = interpolate(readings, addDays(monthEnd(month), 1));
  return first === null || last === null ? null : Math.round(last - first);
}

/** Koszt w groszach dla zużycia w jednostkach (liczba). */
export const costOf = (meter, usage) => Math.round(usage * meter.price_x10000 / 100 + meter.fixed_monthly);

export function meterStats(meter, readings, today, expenses = [], months = CHART_MONTHS) {
  const s = { meter, readings, last: null, daily: null, recentDaily: null, monthlyUsage: null, monthlyCost: null, months: [], daysSince: null };
  const n = readings.length;
  if (n) {
    s.last = readings[n - 1];
    s.daysSince = daysBetween(s.last.date, today);
  }
  if (n >= 2) {
    const days = daysBetween(readings[0].date, readings[n - 1].date);
    if (days > 0) {
      s.daily = Math.round((readings[n - 1].value_milli - readings[0].value_milli) / days) / 1000;
      s.monthlyUsage = Math.round(s.daily * DAYS_PER_MONTH * 10) / 10;
      s.monthlyCost = costOf(meter, s.daily * DAYS_PER_MONTH);
    }
    const a = readings[n - 2], b = readings[n - 1], span = daysBetween(a.date, b.date);
    if (span > 0) s.recentDaily = Math.round((b.value_milli - a.value_milli) / span) / 1000;
  }
  s.change = s.daily && s.recentDaily !== null ? Math.round((s.recentDaily / s.daily - 1) * 100) : null;
  s.warning = n >= 3 && s.daily !== null && s.recentDaily !== null && s.recentDaily > s.daily * WARN_RATIO;
  const current = today.slice(0, 7);
  for (let offset = months - 1; offset >= 0; offset--) {
    const month = shiftMonth(current, -offset);
    const milli = monthUsage(readings, month);
    const usage = milli === null ? null : milli / 1000;
    const start = monthStart(month), end = monthEnd(month);
    const paid = meter.keyword
      ? expenses.filter((e) => e.date >= start && e.date <= end && keywordMatches(meter.keyword, e.description)).reduce((t, e) => t + e.amount, 0)
      : 0;
    s.months.push({ month, usage, cost: usage === null ? null : costOf(meter, usage), paid });
  }
  return s;
}

export function mediaStats(repo, today) {
  const start = monthStart(shiftMonth(today.slice(0, 7), -(CHART_MONTHS - 1)));
  const expenses = repo.expenseRows(start, today);
  return repo.listMeters().map((m) => meterStats(m, repo.listReadings(m.id), today, expenses));
}
