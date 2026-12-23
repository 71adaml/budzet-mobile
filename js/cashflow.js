// Cashflow – prognoza salda kont dzień po dniu (odpowiednik logic/cashflow.py, kwoty w groszach).
// W telefonie stałe płatności pochodzą tylko z planera (wykrywanie stałych opłat działa na komputerze).

import { addDays, upcoming, keywordMatches, plannerOccurrences } from "./planner.js";
import { shiftMonth, monthStart, monthEnd, daysInMonth } from "./format.js";

export const HISTORY_MONTHS = 3;
export const DEFAULT_HORIZON = 6;
export const DEFAULT_THRESHOLD = 200000;
const DAYS_PER_MONTH = 30.44;

/** Pełne miesiące przed miesiącem `reference` (np. ostatnich danych). */
export function historyMonths(reference, count = HISTORY_MONTHS) {
  let month = reference.slice(0, 7);
  if (reference === monthEnd(month)) month = shiftMonth(month, 1);
  return Array.from({ length: count }, (_, i) => shiftMonth(month, i - count));
}

/** Mediana dnia miesiąca, w którym wpływa największy przychód (domyślnie 10.). */
export function typicalPayday(incomeDays) {
  const biggest = new Map();
  for (const { date, total } of incomeDays) {
    const key = date.slice(0, 7);
    if (!biggest.has(key) || total > biggest.get(key).total) biggest.set(key, { date, total });
  }
  if (!biggest.size) return 10;
  const days = [...biggest.values()].map((x) => Number(x.date.slice(8, 10))).sort((a, b) => a - b);
  const mid = Math.floor(days.length / 2);
  return days.length % 2 ? days[mid] : Math.floor((days[mid - 1] + days[mid]) / 2);
}

/** Saldo dzień po dniu od jutra do końca `horizon`-tego miesiąca (bieżący = 1.). */
export function simulate(a, fixed, today, horizon, threshold) {
  const end = monthEnd(shiftMonth(today.slice(0, 7), horizon - 1));
  const daily = a.variable / DAYS_PER_MONTH;
  const byDay = new Map();
  const tomorrow = addDays(today, 1);
  for (const { due, amount } of fixed) {
    const day = due < tomorrow ? tomorrow : due;
    if (day <= end) byDay.set(day, (byDay.get(day) || 0) + amount);
  }
  let balance = a.startBalance;
  const points = [{ date: today, balance: Math.round(balance) }];
  const months = new Map();
  let day = today;
  while (day < end) {
    day = addDays(day, 1);
    const key = day.slice(0, 7);
    if (!months.has(key)) months.set(key, { month: key, income: 0, fixed: 0, variable: 0, endBalance: 0, low: balance, lowDate: null });
    const row = months.get(key);
    if (Number(day.slice(8, 10)) === Math.min(a.payday, daysInMonth(key))) {
      balance += a.avgIncome;
      row.income += a.avgIncome;
    }
    const spent = byDay.get(day) || 0;
    balance -= spent + daily;
    row.fixed += spent;
    row.variable += daily;
    if (row.lowDate === null || balance < row.low) { row.low = balance; row.lowDate = day; }
    row.endBalance = balance;
    points.push({ date: day, balance: Math.round(balance) });
  }
  const rows = [...months.values()].map((r) => ({ ...r, income: Math.round(r.income), fixed: Math.round(r.fixed),
    variable: Math.round(r.variable), endBalance: Math.round(r.endBalance), low: Math.round(r.low) }));
  const low = points.reduce((m, p) => (p.balance < m.balance ? p : m), points[0]);
  const firstBelow = points.find((p) => p.balance < threshold) || null;
  return { assumptions: a, points, months: rows, threshold, low, firstBelow, end: points[points.length - 1].balance };
}

/** Założenia prognozy z bazy: saldo kont bieżących, średnie z historii, typowy dzień wypłaty. */
export function assumptions(repo, today, startBalance = null) {
  const accounts = repo.listAssets().filter((x) => x.kind === "account");
  const latest = repo.latestDate() || today;
  const months = historyMonths(latest < today ? latest : today);
  const totals = repo.totalsByMonth(months);
  let used = months.filter((m) => totals[m].income || totals[m].expenses);
  if (!used.length) used = months;
  const n = used.length;
  const avgIncome = Math.round(used.reduce((s, m) => s + totals[m].income, 0) / n);
  const avgExpenses = Math.round(used.reduce((s, m) => s + totals[m].expenses, 0) / n);
  const keywords = repo.listPlanned().map((p) => p.keyword).filter(Boolean);
  let variable = 0;
  for (const m of used) {
    for (const e of repo.expenseRows(monthStart(m), monthEnd(m))) {
      if (!keywords.some((k) => keywordMatches(k, e.description))) variable += e.amount;
    }
  }
  const first = monthStart(today.slice(0, 7));
  const last = monthEnd(shiftMonth(today.slice(0, 7), 11));
  const fixedTotal = plannerOccurrences(repo, first, last).reduce((s, o) => s + o.amount, 0);
  const incomeDays = used.flatMap((m) => repo.incomeDays(monthStart(m), monthEnd(m)));
  return {
    startBalance: startBalance ?? accounts.reduce((s, x) => s + (x.current ?? x.balance), 0),
    accounts: accounts.length, avgIncome, avgExpenses, avgFixed: Math.round(fixedTotal / 12),
    payday: typicalPayday(incomeDays), history: months, variable: Math.round(variable / n),
  };
}

export function forecast(repo, today, { horizon = DEFAULT_HORIZON, threshold = DEFAULT_THRESHOLD, startBalance = null } = {}) {
  const a = assumptions(repo, today, startBalance);
  const end = monthEnd(shiftMonth(today.slice(0, 7), horizon - 1));
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  const fixed = upcoming(repo, today, days).map((o) => ({ due: o.due, amount: o.amount }));
  return simulate(a, fixed, today, horizon, threshold);
}
