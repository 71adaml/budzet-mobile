// Dane Pulpitu (bez DOM): historia miesięcy, saldo narastająco, stopa oszczędności.
// Odpowiada logic/dashboard.py w programie na Windows.
import { shiftMonth } from "./format.js";

export const HISTORY_MONTHS = 6;

/** Część przychodów, która została (w %, zaokrąglona); null, gdy nie było przychodów. */
export function savingsRate(income, expenses) {
  if (income <= 0) return null;
  return Math.round(((income - expenses) / income) * 100);
}

/** Ostatnie `count` miesięcy kończące się na `month`, od najstarszego. */
export function historyMonths(month, count = HISTORY_MONTHS) {
  return Array.from({ length: count }, (_, i) => shiftMonth(month, i - (count - 1)));
}

/** Wiersze miesięcy i saldo narastająco; kwoty w groszach. */
export function monthRows(repo, month, count = HISTORY_MONTHS) {
  const months = historyMonths(month, count);
  const totals = repo.totalsByMonth(months);
  const counts = repo.countByMonth(months);
  let running = 0;
  return months.map((m) => {
    const { income, expenses } = totals[m];
    const balance = income - expenses;
    running += balance;
    return { month: m, income, expenses, balance, cumulative: running,
      operations: counts[m], savingsRate: savingsRate(income, expenses) };
  });
}

/** Punkty polilinii SVG dla wartości w polu width×height (z marginesem pionowym). */
export function linePoints(values, width, height, pad = 6) {
  if (!values.length) return "";
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const span = high - low || 1;
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values.map((v, i) => {
    const x = Math.round(i * step * 10) / 10;
    const y = Math.round((pad + (1 - (v - low) / span) * (height - 2 * pad)) * 10) / 10;
    return `${x},${y}`;
  }).join(" ");
}
