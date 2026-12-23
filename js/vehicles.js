// Pojazdy – odpowiednik logic/vehicles.py. Kwoty w groszach, litry w setnych (liters_x100), daty "RRRR-MM-DD".

import { keywordMatches, addMonths, addDays, daysBetween } from "./planner.js";
import { shiftMonth, monthStart, monthEnd } from "./format.js";

export const VEHICLE_KINDS = { car: "Samochód", motorcycle: "Motocykl", other: "Inny" };
export const COST_KINDS = { fuel: "Paliwo", service: "Serwis", insurance: "Ubezpieczenie", other: "Inne" };
export const DEADLINE_REPEATS = { 0: "jednorazowo", 1: "co miesiąc", 3: "co kwartał", 6: "co pół roku", 12: "co rok", 24: "co 2 lata", 36: "co 3 lata" };
export const FUEL_STATIONS = ["ORLEN", "BP", "SHELL", "CIRCLE K", "LOTOS", "AMIC", "MOYA", "AVIA", "STACJA PALIW"];
export const ALERT_DAYS = 30;
export const ALERT_KM = 1000;
export const CHART_MONTHS = 12;
export const CANDIDATE_DAYS = 90;

export const isFuel = (description) => FUEL_STATIONS.some((k) => keywordMatches(k, description));

export function currentKm(vehicle, costs) {
  return Math.max(vehicle.odometer, ...costs.filter((c) => c.odometer !== null).map((c) => c.odometer));
}

/** Średnie spalanie l/100 km (1 miejsce po przecinku) albo null. */
export function consumption(costs) {
  const fills = costs.filter((c) => c.kind === "fuel" && c.odometer !== null && c.liters_x100)
    .sort((a, b) => a.odometer - b.odometer || (a.date < b.date ? -1 : 1));
  if (fills.length < 2) return null;
  const km = fills[fills.length - 1].odometer - fills[0].odometer;
  if (km <= 0) return null;
  const liters = fills.slice(1).reduce((t, c) => t + c.liters_x100, 0);
  return Math.round(liters / km * 10) / 10;   // (l×100)·100/km/100 → l/100 km
}

export function kmDriven(costs, start, end) {
  const marks = costs.filter((c) => c.odometer !== null && c.date >= start && c.date <= end).map((c) => c.odometer);
  return marks.length < 2 ? null : Math.max(...marks) - Math.min(...marks);
}

export function deadlineStatus(d, vehicle, km, today) {
  const daysLeft = d.due_date ? daysBetween(today, d.due_date) : null;
  const kmLeft = d.due_km !== null ? d.due_km - km : null;
  let state = "ok";
  if ((daysLeft !== null && daysLeft < 0) || (kmLeft !== null && kmLeft < 0)) state = "overdue";
  else if ((daysLeft !== null && daysLeft <= ALERT_DAYS) || (kmLeft !== null && kmLeft <= ALERT_KM)) state = "soon";
  return { deadline: d, vehicle, daysLeft, kmLeft, state, needsAttention: state !== "ok" };
}

const km = (n) => n.toLocaleString("pl-PL").replace(/\u00a0/g, " ");
export function describe(s) {
  const parts = [];
  if (s.daysLeft !== null) parts.push(s.daysLeft < 0 ? `${-s.daysLeft} dni po terminie` : s.daysLeft === 0 ? "dziś" : `za ${s.daysLeft} dni`);
  if (s.kmLeft !== null) parts.push(s.kmLeft < 0 ? `przekroczono o ${km(-s.kmLeft)} km` : `zostało ok. ${km(s.kmLeft)} km`);
  return parts.join(", ");
}

/** Następny termin po wykonaniu (null, gdy się nie powtarza). */
export function complete(d, kmNow) {
  if (!d.repeat_months && !d.repeat_km) return null;
  const due_date = d.due_date && d.repeat_months ? addMonths(d.due_date, d.repeat_months) : "";
  const due_km = d.due_km !== null && d.repeat_km ? kmNow + d.repeat_km : null;
  if (!due_date && due_km === null) return null;
  return { ...d, due_date, due_km };
}

export function toPlanned(d, vehicle) {
  return { name: `${d.name} – ${vehicle.name}`, amount: d.amount, due_date: d.due_date,
    repeat_months: [1, 3, 6, 12].includes(d.repeat_months) ? d.repeat_months : 0, remind_days: 7 };
}

export const fromTransaction = (t, vehicleId) => ({ vehicle_id: vehicleId, date: t.date, kind: isFuel(t.description) ? "fuel" : "other",
  amount: t.amount, odometer: null, liters_x100: null, note: t.description, transaction_id: t.id });

const rank = { overdue: 0, soon: 1, ok: 2 };
export function summarize(vehicles, costs, deadlines, today, months = CHART_MONTHS) {
  const current = today.slice(0, 7);
  const rows = [];
  for (let offset = months - 1; offset >= 0; offset--) {
    const month = shiftMonth(current, -offset), start = monthStart(month), end = monthEnd(month);
    const byKind = {};
    for (const k of Object.keys(COST_KINDS)) byKind[k] = costs.filter((c) => c.kind === k && c.date >= start && c.date <= end).reduce((t, c) => t + c.amount, 0);
    rows.push({ month, byKind, total: Object.values(byKind).reduce((a, b) => a + b, 0) });
  }
  const yearStart = monthStart(rows[0].month);
  const cost12m = costs.filter((c) => c.date >= yearStart && c.date <= today).reduce((t, c) => t + c.amount, 0);
  let kmTotal = 0;
  const cons = [];
  for (const v of vehicles) {
    const own = costs.filter((c) => c.vehicle_id === v.id);
    kmTotal += kmDriven(own, yearStart, today) || 0;
    const c = consumption(own.filter((x) => x.date >= addDays(yearStart, -60)));
    if (c !== null) cons.push(c);
  }
  const running = costs.filter((c) => (c.kind === "fuel" || c.kind === "service") && c.date >= yearStart && c.date <= today).reduce((t, c) => t + c.amount, 0);
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const kms = new Map(vehicles.map((v) => [v.id, currentKm(v, costs.filter((c) => c.vehicle_id === v.id))]));
  const statuses = deadlines.filter((d) => byId.has(d.vehicle_id))
    .map((d) => deadlineStatus(d, byId.get(d.vehicle_id), kms.get(d.vehicle_id), today))
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.daysLeft ?? 1e6) - (b.daysLeft ?? 1e6) || (a.kmLeft ?? 1e9) - (b.kmLeft ?? 1e9));
  return {
    cost12m,
    costPerKm: kmTotal ? Math.round(running / kmTotal) : null,      // grosze na km
    consumption: cons.length ? Math.round(cons.reduce((a, b) => a + b, 0) / cons.length * 10) / 10 : null,
    km12m: kmTotal || null,
    months: rows,
    deadlines: statuses,
    alerts: statuses.filter((s) => s.needsAttention),
  };
}

export function vehicleSummary(repo, today, vehicleId = null) {
  const vehicles = repo.listVehicles().filter((v) => !vehicleId || v.id === vehicleId);
  return summarize(vehicles, repo.listVehicleCosts(vehicleId), repo.listDeadlines(vehicleId), today);
}

export function candidates(repo, today) {
  const used = repo.vehicleTransactionIds();
  return repo.expenseRows(addDays(today, -CANDIDATE_DAYS), today).filter((t) => !used.has(t.id) && isFuel(t.description));
}

export function markDone(repo, d) {
  const vehicle = repo.listVehicles().find((v) => v.id === d.vehicle_id);
  const next = complete(d, currentKm(vehicle, repo.listVehicleCosts(vehicle.id)));
  if (next) repo.saveDeadline(next); else repo.deleteDeadline(d.id);
  return next;
}

export function addToPlanner(repo, d) {
  if (!d.due_date) throw new Error("Do Kalendarza płatności można dodać tylko termin z datą.");
  const vehicle = repo.listVehicles().find((v) => v.id === d.vehicle_id);
  const pid = repo.savePlanned(toPlanned(d, vehicle));
  repo.saveDeadline({ ...d, planned_id: pid });
  return pid;
}
