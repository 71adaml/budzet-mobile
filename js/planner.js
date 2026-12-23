// Planer płatności – odpowiednik logic/planner.py (terminy z planera; daty jako "RRRR-MM-DD").
// Wykrywanie stałych opłat działa tylko na komputerze; tam można je przenieść do planera
// („Dodaj ze stałych opłat”), a wtedy widać je też w telefonie.

import { matchText } from "./categorizer.js";

export const REPEAT_LABELS = { 0: "jednorazowo", 1: "co miesiąc", 2: "co 2 miesiące", 3: "co kwartał", 6: "co pół roku", 12: "co rok" };
export const MATCH_BEFORE_DAYS = 10;
export const MATCH_AFTER_DAYS = 15;
export const OVERDUE_LOOKBACK = 31;
export const UPCOMING_DAYS = 7;

const DAY = 86400000;
const toTime = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const toIso = (time) => new Date(time).toISOString().slice(0, 10);
export const addDays = (iso, days) => toIso(toTime(iso) + days * DAY);
export const daysBetween = (from, to) => Math.round((toTime(to) - toTime(from)) / DAY);

/** Ten sam dzień miesiąca `months` miesięcy później (31 → ostatni dzień krótszego miesiąca). */
export function addMonths(first, months) {
  const index = Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1 + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(first.slice(8, 10)), last);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Terminy płatności z przedziału [start, end]. */
export function dueDates(payment, start, end) {
  const last = payment.end_date && payment.end_date < end ? payment.end_date : end;
  const first = payment.due_date;
  if (!(payment.repeat_months > 0)) return first >= start && first <= last ? [first] : [];
  const step = payment.repeat_months;
  const months = (Number(start.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(start.slice(5, 7)) - Number(first.slice(5, 7));
  let k = Math.max(Math.floor(months / step) - 1, 0);
  const result = [];
  for (;;) {
    const due = addMonths(first, k * step);
    if (due > last) break;
    if (due >= start) result.push(due);
    k += 1;
  }
  return result;
}

/** Wszystkie słowa klucza występują w opisie transakcji (bez względu na kolejność). */
export function keywordMatches(keyword, description) {
  const words = matchText(keyword).split(" ").filter(Boolean);
  if (!words.length) return false;
  const text = new Set(matchText(description).split(" "));
  return words.every((w) => text.has(w));
}

/** paid | overdue | today | remind | upcoming */
export function status(occ, today) {
  if (occ.paidOn) return "paid";
  if (occ.due < today) return "overdue";
  if (occ.due === today) return "today";
  return daysBetween(today, occ.due) <= occ.remindDays ? "remind" : "upcoming";
}

export function needsAttention(occ, today) {
  return !occ.paidOn && occ.due >= addDays(today, -OVERDUE_LOOKBACK) && daysBetween(today, occ.due) <= occ.remindDays;
}

/** Terminy planera z [start, end] ze statusem zapłaty (ręcznie albo z transakcji z banku). */
export function occurrences(planned, paid, expenses, start, end) {
  const used = new Set();
  const result = [];
  for (const p of planned) {
    for (const due of dueDates(p, start, end)) {
      const occ = { name: p.name, due, amount: p.amount, paymentId: p.id, keyword: p.keyword,
        remindDays: p.remind_days, repeatLabel: REPEAT_LABELS[p.repeat_months] || "", paidOn: null, auto: false };
      const manual = paid.get(`${p.id}|${due}`);
      if (manual) {
        occ.paidOn = manual;
      } else if (p.keyword) {
        let best = null;
        for (const e of expenses) {
          if (used.has(e.id)) continue;
          const delta = daysBetween(due, e.date);
          if (delta >= -MATCH_BEFORE_DAYS && delta <= MATCH_AFTER_DAYS && keywordMatches(p.keyword, e.description)) {
            if (!best || Math.abs(delta) < Math.abs(daysBetween(due, best.date))) best = e;
          }
        }
        if (best) {
          used.add(best.id);
          Object.assign(occ, { paidOn: best.date, amount: best.amount, auto: true });
        }
      }
      result.push(occ);
    }
  }
  result.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)
    || (a.paidOn ? 1 : 0) - (b.paidOn ? 1 : 0) || a.name.localeCompare(b.name, "pl"));
  return result;
}

/** Terminy z bazy (Repository) dla zakresu dat. */
export function plannerOccurrences(repo, start, end) {
  const expenses = repo.expenseRows(addDays(start, -MATCH_AFTER_DAYS), addDays(end, MATCH_BEFORE_DAYS));
  return occurrences(repo.listPlanned(), repo.plannedPaid(), expenses, start, end);
}

/** Niezapłacone terminy z najbliższych `days` dni oraz zaległe z ostatniego miesiąca. */
export function upcoming(repo, today, days = UPCOMING_DAYS) {
  return plannerOccurrences(repo, addDays(today, -OVERDUE_LOOKBACK), addDays(today, days)).filter((o) => !o.paidOn);
}

export function reminders(repo, today) {
  return plannerOccurrences(repo, addDays(today, -OVERDUE_LOOKBACK), addDays(today, 31)).filter((o) => needsAttention(o, today));
}

export function summarize(monthItems, soon, today) {
  const sum = (list) => list.reduce((s, o) => s + o.amount, 0);
  const unpaid = monthItems.filter((o) => !o.paidOn);
  const paid = monthItems.filter((o) => o.paidOn);
  const overdue = soon.filter((o) => status(o, today) === "overdue");
  return {
    dueSoon: sum(soon), dueSoonCount: soon.length, overdue: sum(overdue), overdueCount: overdue.length,
    left: sum(unpaid), leftCount: unpaid.length, paid: sum(paid), paidCount: paid.length, totalCount: monthItems.length,
  };
}
