// Umowy i dokumenty – odpowiednik logic/contracts.py (daty "RRRR-MM-DD", kwoty w groszach).

import { addMonths, daysBetween } from "./planner.js";

export const CONTRACT_KINDS = {
  internet: "Internet / TV", phone: "Telefon", energy: "Prąd / gaz", insurance: "Ubezpieczenie",
  subscription: "Subskrypcja", lease: "Najem / leasing", warranty: "Gwarancja", other: "Inne",
};
export const RENEW_LABELS = { 0: "nie", 1: "co miesiąc", 12: "co rok", 24: "co 2 lata", 36: "co 3 lata" };
export const ALERT_DAYS = 30;
export const STATE_LABELS = {
  notice: "czas na wypowiedzenie", ending: "kończy się", late: "po terminie wypowiedzenia",
  expired: "zakończona", active: "aktywna", open: "bezterminowa",
};

export function effectiveEnd(c, today) {
  let end = c.end_date || null;
  if (!end || !c.renew_months) return end;
  while (end < today) end = addMonths(end, c.renew_months);
  return end;
}

export function noticeDeadline(c, today) {
  const end = effectiveEnd(c, today);
  if (!end || c.kind === "warranty" || c.notice_months <= 0) return null;
  return addMonths(end, -c.notice_months);
}

export function status(c, today) {
  const end = effectiveEnd(c, today), notice = noticeDeadline(c, today);
  let state;
  if (!end) state = "open";
  else if (end < today) state = "expired";
  else if (notice && today <= notice && daysBetween(today, notice) <= ALERT_DAYS) state = "notice";
  else if (daysBetween(today, end) <= ALERT_DAYS) state = "ending";
  else if (notice && notice < today) state = "late";
  else state = "active";
  return { contract: c, end, notice, state, label: STATE_LABELS[state], needsAttention: state === "notice" || state === "ending", active: state !== "expired" };
}

const RANK = { notice: 0, ending: 1, late: 2, active: 3, open: 4, expired: 5 };
function first(s) {
  if (s.state === "late") return s.end || "9999-12-31";
  return [s.notice, s.end].filter(Boolean).sort()[0] || "9999-12-31";
}

export function summarize(contracts, today) {
  const statuses = contracts.map((c) => status(c, today)).sort((a, b) =>
    RANK[a.state] - RANK[b.state] || (first(a) < first(b) ? -1 : first(a) > first(b) ? 1 : 0)
    || a.contract.name.toLowerCase().localeCompare(b.contract.name.toLowerCase()));
  const active = statuses.filter((s) => s.active);
  const upcoming = active.filter((s) => s.notice && s.notice >= today).sort((a, b) => (a.notice < b.notice ? -1 : 1));
  return { statuses, active, alerts: statuses.filter((s) => s.needsAttention), monthly: active.reduce((t, s) => t + s.contract.amount, 0), nextNotice: upcoming[0] || null };
}

export function toPlanned(c, today) {
  if (!(c.amount > 0)) throw new Error("Podaj koszt miesięczny umowy, żeby dodać ją do kalendarza.");
  const day = Math.min(Number((c.start_date || today).slice(8, 10)), 28);
  let due = `${today.slice(0, 7)}-${String(day).padStart(2, "0")}`;
  if (due < today) due = addMonths(due, 1);
  return { name: c.provider ? `${c.name} (${c.provider})` : c.name, amount: c.amount, due_date: due, repeat_months: 1, remind_days: 3,
    keyword: "", end_date: c.end_date && !c.renew_months ? c.end_date : "" };
}

export function addToPlanner(repo, c, today) {
  const pid = repo.savePlanned(toPlanned(c, today));
  repo.saveContract({ ...c, planned_id: pid });
  return pid;
}
