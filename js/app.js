// Budżet domowy – wersja na iPhone. Interfejs aplikacji.

import { Repository, DEFAULT_PROFILES, MOBILE_PROFILES, UNCATEGORIZED, UserError, ASSET_KINDS } from "./db.js";
import { parseWithBestProfile, detectProfile } from "./importer.js";
import { suggestKeyword } from "./categorizer.js";
import * as store from "./store.js";
import { monthRows, savingsRate, linePoints } from "./dashboard.js";
import { plannerOccurrences, upcoming as plannerUpcoming, reminders as plannerReminders, status as occStatus,
  summarize as plannerSummary, daysBetween, addMonths, REPEAT_LABELS } from "./planner.js";
import { forecast as cashflowForecast, DEFAULT_HORIZON, DEFAULT_THRESHOLD } from "./cashflow.js";
import { METER_KINDS, mediaStats } from "./media.js";
import { CONTRACT_KINDS, RENEW_LABELS, summarize as summarizeContracts, addToPlanner as addContractToPlanner } from "./contracts.js";
import { VEHICLE_KINDS, COST_KINDS, DEADLINE_REPEATS, vehicleSummary, candidates, fromTransaction as vehicleFromTransaction,
  describe, markDone, addToPlanner } from "./vehicles.js";
import { summarize as sharedSummary, balanceText, settleUp, fromTransaction, expenseBalance } from "./shared.js";
import { wealthSummary, simulate, baseline, monthAfter, monthlyNeeded, AVALANCHE, SNOWBALL } from "./wealth.js";
import {
  formatPln, monthLabel, monthShortLabel, shiftMonth, currentMonth, monthStart, monthEnd,
  monthOf, daysInMonth, todayISO, MONTHS_SHORT, displayDate, dayHeader, escapeHtml as h, parseUserAmount,
  formatNumber,
} from "./format.js";

export const APP_VERSION = "1.12.0";

const state = {
  SQL: null,
  repo: null,
  view: "summary",
  month: currentMonth(),
  search: "",
  category: null,       // filtr transakcji: null | UNCATEGORIZED | id
  pendingImport: null,  // podgląd importu
  lastImport: null,
  meta: { dirty: false, savedToFileAt: null, openedFile: null },
  plan: { strategy: AVALANCHE, extra: 0 },
  plannerDay: null,     // wybrany dzień w kalendarzu płatności
  meterId: null,        // wybrany licznik w Mediach
  vehicleId: null,      // wybrany pojazd (null = wszystkie)
  cashflow: {           // próg i horyzont zapamiętane w telefonie, saldo wpisane ręcznie – do zamknięcia
    start: null,
    horizon: Number(localStorage.getItem("cashflow.horizon")) || DEFAULT_HORIZON,
    threshold: localStorage.getItem("cashflow.threshold") !== null ? Number(localStorage.getItem("cashflow.threshold")) : DEFAULT_THRESHOLD,
  },
};

const $ = (sel, root = document) => root.querySelector(sel);

const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let installPrompt = null; // Android/Chrome: zdarzenie instalacji

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (state.repo && state.view === "more") render();
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  toast("Aplikacja zainstalowana – uruchamiaj ją z ikony „Budżet”.", "good");
  if (state.repo) render();
});

function installCard() {
  if (isInstalled()) return "";
  if (installPrompt) {
    return `<div class="card help"><b>Zainstaluj aplikację</b>
      <p class="sub">Dostaniesz ikonę „Budżet” na ekranie głównym, a dane będą trwale zapisane w telefonie.</p>
      <button class="btn primary" data-action="install">Zainstaluj aplikację</button></div>`;
  }
  const how = IS_IOS
    ? "W Safari stuknij Udostępnij (kwadrat ze strzałką) → „Dodaj do ekranu początkowego”."
    : "W Chrome stuknij menu ⋮ → „Zainstaluj aplikację” (albo „Dodaj do ekranu głównego”).";
  return `<div class="card help"><b>Zainstaluj aplikację</b><p class="sub">${how}
    Uruchamiaj ją potem z ikony „Budżet” – tylko wtedy dane są trwale zapisane.</p></div>`;
}

// ----------------------------------------------------------------- start
async function start() {
  try {
    state.SQL = await window.initSqlJs({ locateFile: (f) => `vendor/${f}` });
    const [bytes, meta] = await Promise.all([store.get("db"), store.get("meta")]);
    state.meta = { ...state.meta, ...(meta || {}) };
    state.repo = new Repository(state.SQL, bytes || undefined);
    if (!bytes) await persist(false);
    const latest = state.repo.latestDate();
    state.month = latest && monthOf(latest) < currentMonth() ? monthOf(latest) : currentMonth();
    if (!state.repo.transactionCount()) state.view = "more";
    store.requestPersistence();
  } catch (exc) {
    $("#view").innerHTML = `<div class="card error">Nie udało się uruchomić aplikacji: ${h(exc.message)}</div>`;
    console.error(exc);
    return;
  }
  document.addEventListener("click", onClick);
  render();
}

/** Zapisuje bazę w pamięci telefonu po każdej zmianie. */
async function persist(markDirty = true) {
  const bytes = state.repo.export();
  if (markDirty) state.meta.dirty = true;
  await store.set("db", bytes);
  await store.set("meta", state.meta);
}

function toast(text, kind = "") {
  const el = $("#toast");
  el.textContent = text;
  el.className = `toast show ${kind}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = "toast"; }, 3200);
}

function guarded(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (exc) {
      console.error(exc);
      toast(exc instanceof UserError ? exc.message : `Błąd: ${exc.message}`, "bad");
    }
  };
}

// ---------------------------------------------------------------- render
const TITLES = { summary: "Pulpit", transactions: "Transakcje", import: "Import", budgets: "Budżety", more: "Więcej", accounts: "Konta i kredyty", planner: "Kalendarz płatności", cashflow: "Cashflow", shared: "Wspólne wydatki", media: "Media", vehicles: "Pojazdy", contracts: "Umowy i dokumenty" };
const MODULE_VIEWS = ["accounts", "planner", "cashflow", "shared", "media", "vehicles", "contracts"]; // otwierane z Więcej → Moduły

function render() {
  const withMonth = ["summary", "transactions", "budgets", "planner", "shared"].includes(state.view);
  $("#title").textContent = TITLES[state.view];
  $("#month-bar").hidden = !withMonth;
  $("#month-label").textContent = monthLabel(state.month);
  $("#sync-dot").hidden = !state.meta.dirty || !state.repo?.transactionCount();
  document.querySelectorAll(".tabbar button").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === (MODULE_VIEWS.includes(state.view) ? "more" : state.view));
  });
  const view = { summary: renderSummary, transactions: renderTransactions, import: renderImport,
    budgets: renderBudgets, more: renderMore, accounts: renderAccounts, planner: renderPlanner, cashflow: renderCashflow, shared: renderShared, media: renderMedia, vehicles: renderVehicles, contracts: renderContracts }[state.view];
  $("#view").innerHTML = view();
  bindView();
  updateBadge();
}

/** Liczba płatności do przypomnienia na ikonie aplikacji (iOS 16.4+ i Android, po instalacji). */
function updateBadge() {
  if (!("setAppBadge" in navigator) || !state.repo) return;
  try {
    const count = plannerReminders(state.repo, todayISO()).length + vehicleSummary(state.repo, todayISO()).alerts.length
      + summarizeContracts(state.repo.listContracts(), todayISO()).alerts.length;
    (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
  } catch (exc) {
    console.warn(exc);
  }
}

function categoryOptions(selected, { all = false } = {}) {
  const cats = state.repo.listCategories();
  const groups = [["Wydatki", cats.filter((c) => !c.is_income && !c.is_transfer)],
    ["Przychody", cats.filter((c) => c.is_income)], ["Przelewy własne", cats.filter((c) => c.is_transfer)]];
  let html = all ? `<option value="">Wszystkie kategorie</option>` : "";
  html += `<option value="${UNCATEGORIZED}" ${selected === UNCATEGORIZED ? "selected" : ""}>Bez kategorii</option>`;
  for (const [label, list] of groups) {
    if (!list.length) continue;
    html += `<optgroup label="${label}">${list.map((c) =>
      `<option value="${c.id}" ${selected === c.id ? "selected" : ""}>${h(c.name)}</option>`).join("")}</optgroup>`;
  }
  return html;
}

function amountClass(grosze) { return grosze < 0 ? "neg" : "pos"; }

// --------------------------------------------------------------- summary
function forecast(month, expenses) {
  if (month !== currentMonth()) return null;
  const day = Number(todayISO().slice(8, 10));
  if (day < 3) return null;
  return Math.round((expenses / day) * daysInMonth(month));
}

function renderSummary() {
  const repo = state.repo;
  const start = monthStart(state.month);
  const end = monthEnd(state.month);
  const { income, expenses } = repo.totals(start, end);
  const balance = income - expenses;
  const spending = repo.spendingByCategory(start, end);
  const limits = repo.getBudgetLimits(state.month);
  const uncategorized = repo.listTransactions(start, end, { category: UNCATEGORIZED }).length;
  const projected = forecast(state.month, expenses);

  if (!repo.transactionCount()) {
    return `<div class="empty">Brak danych. Zaimportuj wyciąg CSV albo wczytaj bazę z komputera.
      <button class="btn primary" data-action="go" data-view="import">Importuj CSV</button>
      <button class="btn" data-action="go" data-view="more">Wczytaj bazę z komputera</button></div>`;
  }

  const max = Math.max(1, ...spending.map((s) => Math.max(s.spent, limits[s.category_id] || 0)));
  const rows = spending.map((s) => {
    const limit = limits[s.category_id] || 0;
    const over = limit && s.spent > limit;
    const pct = Math.max(0, (s.spent / max) * 100);
    const limitMark = limit ? `<i class="limit" style="left:${(limit / max) * 100}%"></i>` : "";
    const catValue = s.category_id === null ? UNCATEGORIZED : s.category_id;
    return `<button class="cat-row" data-action="filter-cat" data-cat="${catValue}">
      <div class="cat-line"><span>${h(s.name)}</span><b>${formatPln(s.spent)}</b></div>
      <div class="bar"><span class="${over ? "over" : ""}" style="width:${pct}%"></span>${limitMark}</div>
      ${limit ? `<div class="sub ${over ? "bad" : ""}">limit ${formatPln(limit)}${over ? ` · przekroczony o ${formatPln(s.spent - limit)}` : ""}</div>` : ""}
    </button>`;
  }).join("");

  // Ostatnie 6 miesięcy
  const history = monthRows(repo, state.month);
  const top = Math.max(1, ...history.map((r) => Math.max(r.income, r.expenses)));
  const chart = history.map((r) => `
    <button class="col ${r.month === state.month ? "current" : ""}" data-action="month" data-month="${r.month}"
      aria-label="${monthLabel(r.month)}: przychody ${formatPln(r.income)}, wydatki ${formatPln(r.expenses)}">
      <div class="bars"><span class="inc" style="height:${(r.income / top) * 100}%"></span><span class="exp" style="height:${(r.expenses / top) * 100}%"></span></div>
      <small>${monthShortLabel(r.month)}</small>
    </button>`).join("");

  const rate = savingsRate(income, expenses);
  const saved = repo.savedTotal(start, end);
  const savedShare = income > 0 && saved > 0 ? Math.round((saved / income) * 100) : null;
  const spark = linePoints(history.map((r) => r.cumulative), 300, 56);
  const sources = repo.incomeByCategory(start, end).filter((s) => s.total > 0);
  const sourceTop = Math.max(1, ...sources.map((s) => s.total));
  const sourceRows = sources.map((s) => `
    <div class="cat-row static">
      <div class="cat-line"><span>${h(s.name)}</span><b>${formatPln(s.total)}</b></div>
      <div class="bar"><span style="width:${(s.total / sourceTop) * 100}%"></span></div>
    </div>`).join("");
  const table = [...history].reverse().map((r) => `
    <tr${r.month === state.month ? ' class="current"' : ""}>
      <th scope="row"><button class="link" data-action="month" data-month="${r.month}">${monthShortLabel(r.month)} ${r.month.slice(2, 4)}</button></th>
      <td class="pos">${formatPln(r.income)}</td><td>${formatPln(r.expenses)}</td>
      <td class="${r.balance < 0 ? "neg" : "pos"}">${formatPln(r.balance, true)}</td>
      <td>${r.savingsRate === null ? "—" : `${r.savingsRate}%`}</td></tr>`).join("");
  const hour = new Date().getHours();
  const greeting = hour < 5 || hour >= 18 ? "Dobry wieczór" : "Dzień dobry";

  return `
    <p class="greeting">${greeting} · ${h(dayHeader(todayISO()))}</p>
    <section class="hero" aria-label="Saldo miesiąca">
      <small>Saldo · ${h(monthLabel(state.month))}</small>
      <b>${formatPln(balance, true)}</b>
      <span>+${formatPln(income)} / −${formatPln(expenses)}</span>
      <svg viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true"><polyline points="${spark}"/></svg>
      <small>Saldo narastająco · ostatnie 6 miesięcy</small>
    </section>
    <div class="stats two">
      <div class="stat"><small>Przychody</small><b class="pos">${formatPln(income)}</b></div>
      <div class="stat"><small>Wydatki</small><b class="neg">${formatPln(expenses)}</b></div>
      <div class="stat wide"><small>Odłożone na oszczędności</small>
        <b class="${saved > 0 ? "pos" : saved < 0 ? "neg" : ""}">${formatPln(saved, saved < 0)}</b>
        <small>${saved < 0 ? "więcej wypłacono z oszczędności, niż odłożono"
          : savedShare !== null ? `${savedShare}% przychodów · zaokrąglenia i przelewy własne` : "zaokrąglenia i przelewy własne"}</small></div>
      <div class="stat"><small>Stopa oszczędności</small><b>${rate === null ? "—" : `${rate}%`}</b></div>
      <div class="stat"><small>${projected !== null ? "Prognoza wydatków" : "Operacje"}</small><b>${projected !== null ? formatPln(projected) : history[history.length - 1].operations}</b></div>
    </div>
    ${wealthTiles()}
    ${upcomingCard()}
    ${uncategorized ? `<button class="banner" data-action="filter-cat" data-cat="${UNCATEGORIZED}">
      ${uncategorized} ${plural(uncategorized, "transakcja", "transakcje", "transakcji")} bez kategorii – przypisz ›</button>` : ""}
    <h2>Wydatki wg kategorii</h2>
    <div class="card list">${rows || `<div class="empty small">Brak wydatków w tym miesiącu.</div>`}</div>
    <h2>Przychody i wydatki</h2>
    <div class="card chart">${chart}</div>
    <div class="legend"><span class="inc"></span>przychody <span class="exp"></span>wydatki</div>
    <h2>Przychody wg źródeł</h2>
    <div class="card list">${sourceRows || `<div class="empty small">Brak przychodów w tym miesiącu.</div>`}</div>
    <h2>Podsumowanie miesięcy</h2>
    <div class="card table-wrap"><table class="months">
      <thead><tr><th scope="col">Miesiąc</th><th scope="col">Przychody</th><th scope="col">Wydatki</th><th scope="col">Saldo</th><th scope="col">Oszcz.</th></tr></thead>
      <tbody>${table}</tbody></table></div>`;
}

// ------------------------------------------------------ planer płatności
const WEEKDAYS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const OCC_CLASS = { paid: "pos", overdue: "neg", today: "warn-text", remind: "warn-text", upcoming: "" };

function occStatusText(o, today) {
  const st = occStatus(o, today);
  if (st === "paid") return `zapłacone ${displayDate(o.paidOn).slice(0, 5)}${o.auto ? " (z banku)" : ""}`;
  if (st === "overdue") { const d = daysBetween(o.due, today); return `po terminie (${d} ${d === 1 ? "dzień" : "dni"})`; }
  if (st === "today") return "dziś";
  const d = daysBetween(today, o.due);
  return d === 1 ? "jutro" : `za ${d} dni`;
}

function upcomingCard() {
  const today = todayISO();
  const planned = state.repo.listPlanned().length;
  if (!planned) {
    return `<button class="banner soft" data-action="go" data-view="planner">Kalendarz płatności: dodaj raty i rachunki, a przypomnę o terminach ›</button>`;
  }
  const soon = plannerUpcoming(state.repo, today);
  const total = soon.reduce((sum, o) => sum + o.amount, 0);
  const rows = soon.slice(0, 5).map((o) => `
    <div class="cat-line up-row"><span><small class="${OCC_CLASS[occStatus(o, today)]}">${occStatus(o, today) === "overdue" ? "po terminie" : displayDate(o.due).slice(0, 5)}</small> ${h(o.name)}</span><b>${formatPln(o.amount)}</b></div>`).join("");
  return `<button class="card list up-card" data-action="go" data-view="planner" aria-label="Kalendarz płatności">
      <div class="cat-line"><span><b>Do zapłaty w 7 dni</b></span><b class="${total ? "warn-text" : ""}">${formatPln(total)}</b></div>
      ${rows || `<div class="sub">Nic do zapłaty w najbliższym tygodniu.</div>`}
      ${soon.length > 5 ? `<div class="sub">… i jeszcze ${soon.length - 5}</div>` : ""}
    </button>`;
}

function renderPlanner() {
  const repo = state.repo;
  const today = todayISO();
  const start = monthStart(state.month);
  const end = monthEnd(state.month);
  if (state.plannerDay && (state.plannerDay < start || state.plannerDay > end)) state.plannerDay = null;
  const items = plannerOccurrences(repo, start, end);
  const soon = plannerUpcoming(repo, today);
  const remind = plannerReminders(repo, today);
  const s = plannerSummary(items, soon, today);
  const count = (n) => `${n} ${n === 1 ? "płatność" : "płatności"}`;

  const byDay = new Map();
  for (const o of items) byDay.set(o.due, [...(byDay.get(o.due) || []), o]);
  const first = new Date(`${start}T00:00:00`);
  const offset = (first.getDay() + 6) % 7;
  const days = daysInMonth(state.month);
  let cells = WEEKDAYS.map((d) => `<div class="cal-head">${d}</div>`).join("") + "<div></div>".repeat(offset);
  for (let d = 1; d <= days; d += 1) {
    const iso = `${state.month}-${String(d).padStart(2, "0")}`;
    const list = byDay.get(iso) || [];
    const dots = list.slice(0, 3).map((o) => `<i class="dot ${occStatus(o, today)}"></i>`).join("");
    cells += `<button class="cal-day${iso === today ? " today" : ""}${iso === state.plannerDay ? " sel" : ""}${list.length ? " has" : ""}"
      data-action="planner-day" data-day="${iso}" aria-label="${d}: ${list.length} płatności"><span>${d}</span><span class="dots">${dots}</span></button>`;
  }

  const shown = state.plannerDay ? items.filter((o) => o.due === state.plannerDay) : items;
  let list = "";
  let day = null;
  for (const o of shown) {
    if (o.due !== day) {
      day = o.due;
      const diff = daysBetween(today, day);
      const prefix = diff === 0 ? "Dziś, " : diff === 1 ? "Jutro, " : "";
      list += `<div class="day">${prefix}${dayHeader(day)}</div>`;
    }
    const st = occStatus(o, today);
    list += `<button class="tx" data-action="occ" data-id="${o.paymentId}" data-due="${o.due}">
      <div class="tx-main"><div class="desc">${st === "paid" ? "✓ " : ""}${h(o.name)}</div>
        <div class="meta"><span class="chip">${h(o.repeatLabel)}</span><span class="note-ico ${OCC_CLASS[st]}">${occStatusText(o, today)}</span></div></div>
      <b class="${st === "paid" ? "pos" : ""}">${formatPln(o.amount)}</b></button>`;
  }

  return `
    ${remind.length ? `<div class="banner static">🔔 ${remind.slice(0, 3).map((o) => `<b>${h(o.name)}</b> ${formatPln(o.amount)} – ${occStatusText(o, today)}`).join("; ")}${remind.length > 3 ? ` i jeszcze ${remind.length - 3}` : ""}</div>` : ""}
    <div class="stats two">
      <div class="stat"><small>Do zapłaty w 7 dni</small><b class="${s.dueSoon ? "warn-text" : ""}">${formatPln(s.dueSoon)}</b><small>${count(s.dueSoonCount)}</small></div>
      <div class="stat"><small>Po terminie</small><b class="${s.overdueCount ? "neg" : ""}">${formatPln(s.overdue)}</b><small>${count(s.overdueCount)}</small></div>
      <div class="stat"><small>Zostało w miesiącu</small><b>${formatPln(s.left)}</b><small>${count(s.leftCount)}</small></div>
      <div class="stat"><small>Zapłacone</small><b class="${s.paid ? "pos" : ""}">${formatPln(s.paid)}</b><small>${s.paidCount} z ${s.totalCount}</small></div>
    </div>
    <div class="card cal">${cells}</div>
    <div class="legend"><i class="dot paid"></i>zapłacone <i class="dot remind"></i>wkrótce <i class="dot overdue"></i>po terminie <i class="dot upcoming"></i>później</div>
    <h2>${state.plannerDay ? `${h(dayHeader(state.plannerDay))} · <button class="link" data-action="planner-day" data-day="${state.plannerDay}">cały miesiąc</button>` : "Płatności w miesiącu"}</h2>
    <div class="card list">${list || `<div class="empty small">${repo.listPlanned().length ? "Brak płatności w tym okresie." : "Dodaj ratę, czynsz albo polisę – przypomnę o terminie."}</div>`}</div>
    <button class="btn primary" data-action="edit-planned">+ Płatność</button>
    <p class="sub center">Płatność z „opisem w banku” odhaczy się sama po imporcie wyciągu. Stałe opłaty wykryte w programie na komputerze dodasz tam przyciskiem „Dodaj ze stałych opłat” – ta sama baza.</p>`;
}

function openOccurrence(paymentId, due) {
  const today = todayISO();
  const o = plannerOccurrences(state.repo, due, due).find((x) => x.paymentId === paymentId);
  if (!o) return;
  const st = occStatus(o, today);
  const action = st === "paid"
    ? (o.auto ? `<p class="sub">Odhaczone na podstawie transakcji z banku z ${displayDate(o.paidOn)}.</p>`
      : `<button class="btn" data-action="unpaid" data-id="${paymentId}" data-due="${due}">Cofnij „zapłacone”</button>`)
    : `<button class="btn primary" data-action="paid" data-id="${paymentId}" data-due="${due}">✓ Oznacz jako zapłacone</button>`;
  openSheet(o.name, `
    <div class="note"><b>${formatPln(o.amount)}</b> · termin ${displayDate(o.due)} · ${h(o.repeatLabel)}<br>
      <span class="${OCC_CLASS[st]}">${occStatusText(o, today)}</span></div>
    ${action}
    <button class="btn" data-action="edit-planned" data-id="${paymentId}">Edytuj płatność</button>`);
}

function openPlanned(id) {
  const p = (id && state.repo.listPlanned().find((x) => x.id === id))
    || { name: "", amount: 0, due_date: state.plannerDay || todayISO(), repeat_months: 1, remind_days: 1, keyword: "", end_date: "" };
  openSheet(id ? "Płatność" : "Nowa płatność", `
    <label class="field">Nazwa<input id="f-name" value="${h(p.name)}" placeholder="np. Rata hipoteki, Czynsz, OC"></label>
    ${amountField("f-amount", "Kwota (zł)", p.amount)}
    <label class="field">Termin (pierwszy)<input id="f-date" type="date" value="${h(p.due_date)}"></label>
    <label class="field">Powtarzanie<select id="f-repeat">${Object.entries(REPEAT_LABELS).map(([k, v]) =>
      `<option value="${k}" ${Number(k) === p.repeat_months ? "selected" : ""}>${v[0].toUpperCase() + v.slice(1)}</option>`).join("")}</select></label>
    <label class="field">Przypomnij (dni przed terminem)<input id="f-remind" type="number" inputmode="numeric" min="0" max="30" value="${p.remind_days}"></label>
    <label class="field">Opis w banku (opcjonalnie)<input id="f-keyword" value="${h(p.keyword)}" placeholder="np. HIPOTEKA"></label>
    <p class="sub">Gdy po imporcie pojawi się wydatek z tymi słowami w pobliżu terminu, płatność odhaczy się sama.</p>
    <label class="field">Ostatni termin (opcjonalnie)<input id="f-end" type="date" value="${h(p.end_date)}"></label>
    ${sheetButtons("planned", id)}`);
}

const savePlanned = guarded(async (id) => {
  const remind = Number($("#f-remind").value);
  if (!Number.isInteger(remind)) throw new UserError("Podaj liczbę dni przypomnienia.");
  state.repo.savePlanned({ id, name: $("#f-name").value, amount: readAmount("f-amount", "kwota"),
    due_date: $("#f-date").value, repeat_months: Number($("#f-repeat").value), remind_days: remind,
    keyword: $("#f-keyword").value, end_date: $("#f-end").value });
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deletePlanned = guarded(async (id) => {
  if (!confirm("Usunąć tę płatność z planera (wszystkie terminy)?")) return;
  state.repo.deletePlanned(id);
  await persist();
  closeSheet();
  render();
});

const setPaid = guarded(async (id, due, paid) => {
  state.repo.setPlannedPaid(id, due, paid ? todayISO() : null);
  await persist();
  closeSheet();
  render();
  if (paid) toast("Oznaczono jako zapłacone.", "good");
});

// --------------------------------------------------------------- cashflow
const MONTHS_GENITIVE = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca",
  "sierpnia", "września", "października", "listopada", "grudnia"];
const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS_GENITIVE[Number(iso.slice(5, 7)) - 1]}`;

function cashflowChart(f) {
  const W = 320, H = 150, P = 4;
  const values = [...f.points.map((p) => p.balance), f.threshold];
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const first = Date.parse(`${f.months[0].month}-01T00:00:00Z`);
  const last = Date.parse(`${f.points[f.points.length - 1].date}T00:00:00Z`) + 86400000;
  const x = (iso) => ((Date.parse(`${iso}T00:00:00Z`) - first) / (last - first)) * W;
  const y = (v) => P + (1 - (v - min) / span) * (H - 2 * P);
  const line = f.points.map((p) => `${x(p.date).toFixed(1)},${y(p.balance).toFixed(1)}`).join(" ");
  const ticks = f.months.slice(1).map((m) => {
    const px = x(`${m.month}-01`).toFixed(1);
    return `<line x1="${px}" x2="${px}" y1="0" y2="${H}" class="grid"/><text x="${px}" y="${H + 13}">${monthShortLabel(m.month)}</text>`;
  }).join("");
  const zero = min < 0 && max > 0 ? `<line x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="zero"/>` : "";
  return `<svg class="cf-chart" viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Prognoza salda">
    ${ticks}${zero}
    <line x1="0" x2="${W}" y1="${y(f.threshold).toFixed(1)}" y2="${y(f.threshold).toFixed(1)}" class="limit"/>
    <polyline points="${line}"/></svg>
    <div class="legend"><span class="inc"></span>saldo <span class="limit-key"></span>próg</div>
    <div class="sub center">od ${formatPln(min)} do ${formatPln(max)}</div>`;
}

function renderCashflow() {
  const cf = state.cashflow;
  const today = todayISO();
  const f = cashflowForecast(state.repo, today, { horizon: cf.horizon, threshold: cf.threshold, startBalance: cf.start });
  const a = f.assumptions;
  const net = a.avgIncome - a.avgFixed - a.variable;
  const lastMonth = f.months[f.months.length - 1].month;
  const banner = f.firstBelow
    ? `<div class="banner static bad-banner">⚠ Saldo spadnie poniżej ${formatPln(f.threshold)} <b>${dayLabel(f.firstBelow.date)}</b> (${formatPln(f.firstBelow.balance)}). Najniżej ${dayLabel(f.low.date)}: <b>${formatPln(f.low.balance)}</b>.</div>`
    : `<div class="banner static ok-banner">✓ Saldo nie spada poniżej ${formatPln(f.threshold)}. Najniżej ${dayLabel(f.low.date)}: <b>${formatPln(f.low.balance)}</b>.</div>`;
  const rows = f.months.map((m) => `<tr><th scope="row">${monthShortLabel(m.month)}</th>
    <td class="pos">${formatPln(m.income)}</td><td>${formatPln(m.fixed + m.variable)}</td>
    <td class="${m.low < f.threshold ? "neg" : ""}">${formatPln(m.endBalance)}<br><small class="muted">min ${formatPln(m.low)}</small></td></tr>`).join("");
  const history = a.history.map((m) => `${monthShortLabel(m)} ${m.slice(0, 4)}`).join(", ");
  return `
    ${banner}
    <div class="stats two">
      <div class="stat"><small>Saldo dziś</small><b>${formatPln(a.startBalance)}</b><small>${cf.start !== null ? "wpisane ręcznie" : a.accounts ? `suma kont bieżących (${a.accounts})` : "brak kont – wpisz saldo"}</small></div>
      <div class="stat"><small>Najniższe saldo</small><b class="${f.low.balance < f.threshold ? "neg" : "pos"}">${formatPln(f.low.balance)}</b><small>${dayLabel(f.low.date)}</small></div>
      <div class="stat"><small>Na koniec prognozy</small><b class="${f.end < 0 ? "neg" : ""}">${formatPln(f.end)}</b><small>${h(monthLabel(lastMonth).toLowerCase())}</small></div>
      <div class="stat"><small>Średnio miesięcznie</small><b class="${net >= 0 ? "pos" : "neg"}">${formatPln(net, true)}</b><small>wpływy minus wydatki</small></div>
    </div>
    <div class="card">${cashflowChart(f)}</div>
    <div class="card">
      <label class="field">Saldo na dziś (zł)<input id="cf-start" inputmode="decimal" value="${inputAmount(a.startBalance)}" placeholder="0,00"></label>
      ${cf.start !== null ? `<button class="btn" data-action="cf-accounts">Weź sumę kont</button>` : ""}
      <label class="field">Próg ostrzeżenia (zł)<input id="cf-threshold" inputmode="decimal" value="${inputAmount(f.threshold)}" placeholder="0,00"></label>
      <label class="field">Prognoza na<select id="cf-horizon">${[3, 6, 12].map((n) =>
        `<option value="${n}" ${n === cf.horizon ? "selected" : ""}>${n} ${n === 3 ? "miesiące" : "miesięcy"}</option>`).join("")}</select></label>
    </div>
    <h2>Miesiąc po miesiącu</h2>
    <div class="card table-wrap"><table class="months">
      <thead><tr><th scope="col">Miesiąc</th><th scope="col">Wpływy</th><th scope="col">Wydatki</th><th scope="col">Na koniec</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <h2>Na czym opiera się prognoza</h2>
    <div class="card sub">
      <b>Wpływy:</b> ${formatPln(a.avgIncome)} miesięcznie około ${a.payday}. dnia (średnia z: ${h(history)}).<br>
      <b>Stałe płatności:</b> terminy z Kalendarza płatności, średnio ${formatPln(a.avgFixed)} miesięcznie; zaległe liczone od razu.<br>
      <b>Wydatki zmienne:</b> ${formatPln(a.variable)} miesięcznie, równo każdego dnia (średnie wydatki bez płatności z kalendarza).<br>
      Stan kont aktualizuj w Konta i kredyty. Program na komputerze uwzględnia też wykryte stałe opłaty, więc jego prognoza może się trochę różnić.
    </div>`;
}

// -------------------------------------------------------- wspólne wydatki
function renderShared() {
  const repo = state.repo;
  const cfg = repo.sharedConfig();
  const who = (p) => (p === "me" ? cfg.meName : cfg.partnerName);
  const items = repo.listShared(monthStart(state.month), monthEnd(state.month));
  const settlements = repo.listSettlements();
  const s = sharedSummary(items, repo.listShared(), settlements);
  const rows = items.map((e) => {
    const b = expenseBalance(e);
    return `<button class="tx" data-action="edit-shared" data-id="${e.id}">
      <div class="tx-main"><div class="desc">${h(e.description)}</div>
        <div class="meta"><span class="chip">${displayDate(e.date).slice(0, 5)}</span><span class="chip">${h(who(e.paid_by))}</span><span class="note-ico">${e.my_share}/${100 - e.my_share}${e.transaction_id ? " · z banku" : ""}</span></div></div>
      <div class="right"><b>${formatPln(e.amount)}</b><small class="${b >= 0 ? "pos" : "neg"}">${formatPln(b, true)}</small></div></button>`;
  }).join("");
  const settleRows = settlements.slice(0, 10).map((x) => `
    <button class="tx" data-action="edit-settlement" data-id="${x.id}"><div class="tx-main"><div class="desc">${h(who(x.paid_by))} oddał(a)</div>
      <div class="meta"><span class="chip">${displayDate(x.date)}</span>${x.note ? `<span class="note-ico">${h(x.note)}</span>` : ""}</div></div>
      <b>${formatPln(x.amount)}</b></button>`).join("");
  return `
    <section class="card balance-card">
      <small class="sub">Do wyrównania (wszystkie miesiące)</small>
      <b class="${s.balance === 0 ? "pos" : ""}">${h(balanceText(s.balance, cfg.meName, cfg.partnerName, formatPln))}</b>
      ${s.balance ? `<button class="btn primary" data-action="settle">Rozlicz teraz</button>` : ""}
    </section>
    <div class="stats two">
      <div class="stat"><small>Zapłacił(a): ${h(cfg.meName)}</small><b>${formatPln(s.paidMe)}</b></div>
      <div class="stat"><small>Zapłacił(a): ${h(cfg.partnerName)}</small><b>${formatPln(s.paidPartner)}</b></div>
      <div class="stat"><small>Udział: ${h(cfg.meName)}</small><b>${formatPln(s.myCost)}</b><small>${h(cfg.partnerName)}: ${formatPln(s.partnerCost)}</small></div>
      <div class="stat"><small>Bilans miesiąca</small><b class="${s.monthBalance >= 0 ? "pos" : "neg"}">${formatPln(s.monthBalance, true)}</b><small>${s.count} ${plural(s.count, "wydatek", "wydatki", "wydatków")}</small></div>
    </div>
    <h2>Wydatki w miesiącu</h2>
    <div class="card list">${rows || `<div class="empty small">Brak wspólnych wydatków. Swój wydatek z banku oznaczysz w Transakcjach (stuknij transakcję → „Wspólny wydatek”).</div>`}</div>
    <div class="row-buttons"><button class="btn primary" data-action="edit-shared">+ Wydatek</button><button class="btn" data-action="shared-config">Podział i osoby</button></div>
    <h2>Wyrównania</h2>
    <div class="card list">${settleRows || `<div class="empty small">Brak wyrównań.</div>`}</div>
    <button class="btn" data-action="edit-settlement">+ Wyrównanie</button>
    <p class="sub center">${h(cfg.meName)} i ${h(cfg.partnerName)} · domyślny podział ${cfg.myShare}/${100 - cfg.myShare}. Bilans na plus: ${h(cfg.partnerName)} jest winna/winien Tobie.</p>`;
}

function personOptions(cfg, selected) {
  return [["me", cfg.meName], ["partner", cfg.partnerName]].map(([k, v]) =>
    `<option value="${k}" ${k === selected ? "selected" : ""}>${h(v)}</option>`).join("");
}

function openShared(id) {
  const cfg = state.repo.sharedConfig();
  const e = (id && state.repo.listShared().find((x) => x.id === id))
    || { date: todayISO() < monthEnd(state.month) ? todayISO() : monthEnd(state.month), description: "", amount: 0, paid_by: "partner", my_share: cfg.myShare, transaction_id: null };
  openSheet(id ? "Wspólny wydatek" : "Nowy wspólny wydatek", `
    <label class="field">Data<input id="f-date" type="date" value="${h(e.date)}"></label>
    <label class="field">Opis<input id="f-name" value="${h(e.description)}" placeholder="np. Zakupy, Prąd, Wakacje"></label>
    ${amountField("f-amount", "Kwota (zł)", e.amount)}
    <label class="field">Zapłacił(a)<select id="f-paid">${personOptions(cfg, e.paid_by)}</select></label>
    <label class="field">Udział – ${h(cfg.meName)} (%)<input id="f-share" type="number" inputmode="numeric" min="0" max="100" value="${e.my_share}"></label>
    <input type="hidden" id="f-tx" value="${e.transaction_id ?? ""}">
    ${sheetButtons("shared", id)}`);
}

function openSettlement(id) {
  const cfg = state.repo.sharedConfig();
  const all = state.repo.listShared();
  const balance = sharedSummary([], all, state.repo.listSettlements()).balance;
  const x = (id && state.repo.listSettlements().find((r) => r.id === id))
    || settleUp(balance, todayISO()) || { date: todayISO(), amount: 0, paid_by: "partner", note: "" };
  openSheet(id ? "Wyrównanie" : "Nowe wyrównanie", `
    <label class="field">Data<input id="f-date" type="date" value="${h(x.date)}"></label>
    ${amountField("f-amount", "Kwota (zł)", x.amount)}
    <label class="field">Oddał(a)<select id="f-paid">${personOptions(cfg, x.paid_by)}</select></label>
    <label class="field">Notatka<input id="f-name" value="${h(x.note)}"></label>
    ${sheetButtons("settlement", id)}`);
}

function openSharedConfig() {
  const cfg = state.repo.sharedConfig();
  openSheet("Podział i osoby", `
    <label class="field">Ja<input id="f-me" value="${h(cfg.meName)}"></label>
    <label class="field">Druga osoba<input id="f-partner" value="${h(cfg.partnerName)}"></label>
    <label class="field">Mój domyślny udział (%)<input id="f-share" type="number" inputmode="numeric" min="0" max="100" value="${cfg.myShare}"></label>
    <div class="row-buttons"><button class="btn primary" data-action="save-shared-config">Zapisz</button></div>`);
}

const readShare = () => {
  const share = Number($("#f-share").value);
  if (!Number.isInteger(share)) throw new UserError("Udział podaj w procentach (0–100).");
  return share;
};

const saveSharedItem = guarded(async (kind, id) => {
  if (kind === "shared") {
    state.repo.saveShared({ id, date: $("#f-date").value, description: $("#f-name").value, amount: readAmount("f-amount", "kwota"),
      paid_by: $("#f-paid").value, my_share: readShare(), transaction_id: $("#f-tx").value ? Number($("#f-tx").value) : null });
  } else if (kind === "settlement") {
    state.repo.saveSettlement({ id, date: $("#f-date").value, amount: readAmount("f-amount", "kwota"), paid_by: $("#f-paid").value, note: $("#f-name").value });
  } else {
    state.repo.setSharedConfig($("#f-me").value, $("#f-partner").value, readShare());
  }
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deleteSharedItem = guarded(async (kind, id) => {
  if (!confirm(kind === "shared" ? "Usunąć ten wspólny wydatek?" : "Usunąć to wyrównanie?")) return;
  if (kind === "shared") state.repo.deleteShared(id); else state.repo.deleteSettlement(id);
  await persist();
  closeSheet();
  render();
});

const settleNow = guarded(async () => {
  const cfg = state.repo.sharedConfig();
  const balance = sharedSummary([], state.repo.listShared(), state.repo.listSettlements()).balance;
  const s = settleUp(balance, todayISO());
  if (!s) return;
  if (!confirm(`Zapisać wyrównanie: ${s.paid_by === "me" ? cfg.meName : cfg.partnerName} oddaje ${formatPln(s.amount)}?`)) return;
  state.repo.saveSettlement(s);
  await persist();
  render();
  toast("Rozliczone.", "good");
});

const markShared = guarded(async (id) => {
  const t = state.repo.getTransaction(id);
  state.repo.saveShared(fromTransaction(t, state.repo.sharedConfig().myShare));
  await persist();
  closeSheet();
  render();
  toast("Dodano do Wspólnych wydatków.", "good");
});

// ------------------------------------------------------------------ media
const fmtValue = (v, places = 1) => v.toLocaleString("pl-PL", { minimumFractionDigits: places, maximumFractionDigits: places }).replace(/\u00a0/g, " ");
const parseDecimal = (text, places, label) => {
  const cleaned = String(text).replace(/\s/g, "").replace(",", ".");
  if (!new RegExp(`^\\d+(\\.\\d{0,${places}})?$`).test(cleaned)) throw new UserError(`Niepoprawna liczba: ${label}.`);
  return Math.round(parseFloat(cleaned) * 10 ** places);
};
const kindLabel = (kind) => (METER_KINDS[kind] || METER_KINDS.other)[0];

function mediaChart(s) {
  const top = Math.max(...s.months.map((m) => m.usage || 0)) || 1;
  const cols = s.months.map((m) => `<div class="col"><div class="bars">
      <span class="inc" style="height:${((m.usage || 0) / top) * 100}%"></span></div><small>${MONTHS_SHORT[Number(m.month.slice(5)) - 1]}</small></div>`).join("");
  return `<div class="chart media-chart">${cols}</div>
    <div class="sub center">${s.months.some((m) => m.usage !== null) ? `najwięcej ${fmtValue(top, 0)} ${h(s.meter.unit)} w miesiącu` : "Zużycie pojawi się, gdy odczyty obejmą cały miesiąc."}</div>`;
}

function renderMedia() {
  const all = mediaStats(state.repo, todayISO());
  if (!all.length) {
    return `<div class="card empty"><p>Dodaj licznik (prąd, gaz, woda…) i wpisuj odczyty, np. raz w miesiącu.
      Aplikacja policzy zużycie, koszt i ostrzeże, gdy zużycie rośnie.</p>
      <button class="btn primary" data-action="edit-meter">+ Licznik</button></div>`;
  }
  const s = all.find((x) => x.meter.id === state.meterId) || all[0];
  state.meterId = s.meter.id;
  const unit = h(s.meter.unit);
  const chips = all.map((x) => `<button class="meter-chip ${x === s ? "active" : ""}" data-action="pick-meter" data-id="${x.meter.id}">
      <small>${h(kindLabel(x.meter.kind))}</small><b>${h(x.meter.name)}</b>
      <small class="${x.warning ? "warn-text" : ""}">${x.warning ? `▲ +${x.change}%` : x.monthlyCost !== null ? `~${formatPln(x.monthlyCost)}/mies.` : "brak danych"}</small></button>`).join("");
  const months = s.months.filter((m) => m.usage !== null || m.paid).reverse().map((m) => `<tr><th scope="row">${monthShortLabel(m.month)}</th>
      <td>${m.usage !== null ? `${fmtValue(m.usage)} ${unit}` : "—"}</td><td>${m.cost !== null ? formatPln(m.cost) : "—"}</td>
      <td class="muted">${m.paid ? formatPln(m.paid) : "—"}</td></tr>`).join("");
  const rs = [...s.readings].reverse();
  const readings = rs.slice(0, 12).map((r, i) => {
    const prev = rs[i + 1];
    const used = prev ? (r.value_milli - prev.value_milli) / 1000 : null;
    return `<button class="tx" data-action="edit-reading" data-id="${r.id}"><div class="tx-main"><div class="desc">${fmtValue(r.value_milli / 1000, 3)} ${unit}</div>
      <div class="meta"><span class="chip">${displayDate(r.date)}</span></div></div>
      <div class="right">${used !== null ? `<b>+${fmtValue(used)}</b><small class="muted">${fmtValue(used / Math.max(daysBetween(prev.date, r.date), 1), 2)}/dzień</small>` : ""}</div></button>`;
  }).join("");
  const banner = s.warning
    ? `<div class="banner static bad-banner">▲ Ostatnio zużycie o <b>${s.change}%</b> wyższe niż średnio (${fmtValue(s.recentDaily, 2)} vs ${fmtValue(s.daily, 2)} ${unit}/dzień).</div>` : "";
  return `
    <div class="meter-chips">${chips}<button class="meter-chip add" data-action="edit-meter">+ Licznik</button></div>
    ${banner}
    <button class="btn primary wide" data-action="edit-reading">+ Odczyt – ${h(s.meter.name)}</button>
    <div class="stats two">
      <div class="stat"><small>Ostatni odczyt</small><b>${s.last ? `${fmtValue(s.last.value_milli / 1000)} ${unit}` : "—"}</b><small>${s.last ? `${displayDate(s.last.date)} · ${s.daysSince} dni temu` : "dodaj pierwszy"}</small></div>
      <div class="stat"><small>Średnio dziennie</small><b>${s.daily !== null ? `${fmtValue(s.daily, 2)} ${unit}` : "—"}</b><small>${s.daily !== null ? `z ${s.readings.length} odczytów` : "potrzebne 2 odczyty"}</small></div>
      <div class="stat"><small>Miesięcznie (szac.)</small><b class="pos">${s.monthlyCost !== null ? formatPln(s.monthlyCost) : "—"}</b><small>${s.monthlyUsage !== null ? `~${fmtValue(s.monthlyUsage, 0)} ${unit}` : ""}</small></div>
      <div class="stat"><small>Ostatni okres</small><b class="${s.warning ? "warn-text" : ""}">${s.change !== null ? `${s.change > 0 ? "+" : ""}${s.change}%` : "—"}</b><small>${s.change !== null ? "vs średnia" : "potrzebne 3 odczyty"}</small></div>
    </div>
    <h2>Zużycie w miesiącach</h2>
    <div class="card">${mediaChart(s)}</div>
    ${months ? `<h2>Miesiące</h2><div class="card table-wrap"><table class="months">
      <thead><tr><th scope="col">Miesiąc</th><th scope="col">Zużycie</th><th scope="col">Koszt</th><th scope="col">Z banku</th></tr></thead>
      <tbody>${months}</tbody></table></div>` : ""}
    <h2>Odczyty</h2>
    <div class="card list">${readings || `<div class="empty small">Brak odczytów.</div>`}</div>
    <div class="row-buttons"><button class="btn" data-action="edit-meter" data-id="${s.meter.id}">Edytuj licznik</button></div>
    <p class="sub center">Zużycie w miesiącu liczone liniowo między odczytami, więc nie trzeba spisywać licznika równo 1. dnia.</p>`;
}

function openMeter(id) {
  const m = (id && state.repo.listMeters().find((x) => x.id === id))
    || { name: "", kind: "electricity", unit: "kWh", price_x10000: 0, fixed_monthly: 0, keyword: "" };
  const kinds = Object.entries(METER_KINDS).map(([k, [label]]) => `<option value="${k}" ${k === m.kind ? "selected" : ""}>${label}</option>`).join("");
  openSheet(id ? "Licznik" : "Nowy licznik", `
    <label class="field">Nazwa<input id="f-name" value="${h(m.name)}" placeholder="np. Prąd – mieszkanie"></label>
    <label class="field">Rodzaj<select id="f-kind">${kinds}</select></label>
    <label class="field">Jednostka<input id="f-unit" value="${h(m.unit)}"></label>
    <label class="field">Cena za jednostkę (zł)<input id="f-price" inputmode="decimal" value="${m.price_x10000 ? fmtValue(m.price_x10000 / 10000, 4).replace(/ /g, "") : ""}" placeholder="np. 1,05"></label>
    ${amountField("f-fixed", "Opłaty stałe / mies. (zł)", m.fixed_monthly)}
    <label class="field">Opis w banku (opcjonalnie)<input id="f-keyword" value="${h(m.keyword)}" placeholder="np. TAURON"></label>
    <p class="sub">Cena razem z opłatami zmiennymi z rachunku; opłaty stałe to abonament i przesył. „Opis w banku” pokaże zapłacone rachunki obok kosztu.</p>
    ${sheetButtons("meter", id)}`);
}

function openReading(id) {
  const s = mediaStats(state.repo, todayISO()).find((x) => x.meter.id === state.meterId);
  if (!s) return;
  const r = (id && s.readings.find((x) => x.id === id)) || { date: todayISO(), value_milli: null };
  openSheet(`Odczyt – ${s.meter.name}`, `
    <label class="field">Data<input id="f-date" type="date" value="${h(r.date)}"></label>
    <label class="field">Stan licznika (${h(s.meter.unit)})<input id="f-value" inputmode="decimal" value="${r.value_milli !== null ? String(r.value_milli / 1000).replace(".", ",") : ""}"
      placeholder="${s.last ? String(s.last.value_milli / 1000).replace(".", ",") : "0"}"></label>
    ${!id && s.last ? `<p class="sub">Poprzedni: ${fmtValue(s.last.value_milli / 1000, 3)} ${h(s.meter.unit)} (${displayDate(s.last.date)})</p>` : ""}
    ${sheetButtons("reading", id)}`);
  if (!id) setTimeout(() => $("#f-value")?.focus(), 250);
}

const saveMediaItem = guarded(async (kind, id) => {
  if (kind === "meter") {
    const price = $("#f-price").value.trim() ? parseDecimal($("#f-price").value, 4, "cena") : 0;
    const mid = state.repo.saveMeter({ id, name: $("#f-name").value, kind: $("#f-kind").value, unit: $("#f-unit").value,
      price_x10000: price, fixed_monthly: readAmount("f-fixed", "opłaty stałe"), keyword: $("#f-keyword").value });
    state.meterId = mid;
  } else {
    state.repo.saveReading({ id, meter_id: state.meterId, date: $("#f-date").value, value_milli: parseDecimal($("#f-value").value, 3, "stan licznika") });
  }
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deleteMediaItem = guarded(async (kind, id) => {
  if (!confirm(kind === "meter" ? "Usunąć licznik razem z odczytami?" : "Usunąć ten odczyt?")) return;
  if (kind === "meter") { state.repo.deleteMeter(id); state.meterId = null; } else state.repo.deleteReading(id);
  await persist();
  closeSheet();
  render();
});

// ---------------------------------------------------------------- pojazdy
const DEADLINE_PRESETS = ["OC", "AC", "Przegląd techniczny", "Wymiana oleju i filtrów", "Wymiana opon", "Rozrząd"];
const KIND_CLASS = { fuel: "k-fuel", service: "k-service", insurance: "k-ins", other: "k-other" };
const kmText = (n) => (n === null || n === undefined ? "—" : `${n.toLocaleString("pl-PL").replace(/\u00a0/g, " ")} km`);
const vehicleName = (id) => state.repo.listVehicles().find((v) => v.id === id)?.name || "";

function vehiclesChart(sum) {
  const top = Math.max(...sum.months.map((m) => m.total)) || 1;
  const cols = sum.months.map((m) => `<div class="col"><div class="stack" style="height:${(m.total / top) * 100}%">
      ${Object.keys(COST_KINDS).filter((k) => m.byKind[k]).map((k) => `<span class="${KIND_CLASS[k]}" style="flex:${m.byKind[k]}"></span>`).join("")}</div>
      <small>${MONTHS_SHORT[Number(m.month.slice(5)) - 1]}</small></div>`).join("");
  const used = Object.keys(COST_KINDS).filter((k) => sum.months.some((m) => m.byKind[k]));
  return `<div class="chart vehicle-chart">${cols}</div>
    <div class="legend">${used.map((k) => `<span class="${KIND_CLASS[k]}"></span>${COST_KINDS[k]}`).join(" ")}</div>`;
}

function renderVehicles() {
  const repo = state.repo;
  const vehicles = repo.listVehicles();
  if (!vehicles.length) {
    return `<div class="card empty"><p>Dodaj pojazd, a potem tankowania, serwis i terminy: OC, przegląd, wymianę oleju.
      Aplikacja przypomni o terminach i policzy spalanie oraz koszt na km.</p>
      <button class="btn primary" data-action="edit-vehicle">+ Pojazd</button></div>`;
  }
  if (state.vehicleId && !vehicles.some((v) => v.id === state.vehicleId)) state.vehicleId = null;
  if (vehicles.length === 1) state.vehicleId = null;
  const today = todayISO();
  const sum = vehicleSummary(repo, today, state.vehicleId);
  const cand = candidates(repo, today).length;
  const chips = vehicles.length > 1 ? `<div class="meter-chips">
      <button class="meter-chip small ${state.vehicleId === null ? "active" : ""}" data-action="pick-vehicle" data-id="0"><b>Wszystkie</b></button>
      ${vehicles.map((v) => `<button class="meter-chip small ${v.id === state.vehicleId ? "active" : ""}" data-action="pick-vehicle" data-id="${v.id}">
        <small>${VEHICLE_KINDS[v.kind] || "Inny"}</small><b>${h(v.name)}</b></button>`).join("")}</div>` : "";
  const deadlines = sum.deadlines.map((d) => {
    const when = [d.deadline.due_date ? displayDate(d.deadline.due_date) : "", d.deadline.due_km !== null ? kmText(d.deadline.due_km) : ""].filter(Boolean).join(" / ");
    const cls = d.state === "overdue" ? "neg" : d.state === "soon" ? "warn-text" : "muted";
    return `<button class="tx" data-action="deadline" data-id="${d.deadline.id}"><div class="tx-main">
      <div class="desc">${d.needsAttention ? `<b class="${cls}">! </b>` : ""}${h(d.deadline.name)}${d.deadline.planned_id ? ` <span class="chip">w kalendarzu</span>` : ""}</div>
      <div class="meta">${vehicles.length > 1 && !state.vehicleId ? `<span class="chip">${h(d.vehicle.name)}</span>` : ""}<span class="note-ico">${h(when)}</span></div></div>
      <div class="right"><small class="${cls}">${h(describe(d))}</small></div></button>`;
  }).join("");
  const costs = repo.listVehicleCosts(state.vehicleId).reverse().slice(0, 20).map((c) => `
    <button class="tx" data-action="edit-vcost" data-id="${c.id}"><div class="tx-main"><div class="desc">${h(c.note || COST_KINDS[c.kind])}</div>
      <div class="meta"><span class="chip">${displayDate(c.date).slice(0, 5)}</span><span class="chip ${KIND_CLASS[c.kind]}-chip">${COST_KINDS[c.kind]}</span>
      ${c.odometer !== null ? `<span class="note-ico">${kmText(c.odometer)}</span>` : ""}${c.liters_x100 ? `<span class="note-ico">${fmtValue(c.liters_x100 / 100, 2)} l</span>` : ""}</div></div>
      <div class="right"><b>${formatPln(c.amount)}</b>${vehicles.length > 1 && !state.vehicleId ? `<small class="muted">${h(vehicleName(c.vehicle_id))}</small>` : ""}</div></button>`).join("");
  const alertBanner = sum.alerts.length
    ? `<div class="banner static bad-banner">! ${sum.alerts.map((a) => `<b>${h(a.deadline.name)}</b> (${h(a.vehicle.name)}): ${h(describe(a))}`).join("<br>! ")}</div>` : "";
  return `
    ${chips}
    ${alertBanner}
    <div class="row-buttons"><button class="btn primary" data-action="add-vcost" data-kind="fuel">Tankowanie</button>
      <button class="btn" data-action="add-vcost" data-kind="service">Serwis</button>
      ${cand ? `<button class="btn" data-action="fuel-bank">Z banku (${cand})</button>` : ""}</div>
    <div class="stats two">
      <div class="stat"><small>Koszt w 12 mies.</small><b>${formatPln(sum.cost12m)}</b><small>średnio ${formatPln(Math.round(sum.cost12m / 12))}/mies.</small></div>
      <div class="stat"><small>Koszt na km</small><b>${sum.costPerKm !== null ? formatPln(sum.costPerKm) : "—"}</b><small>${sum.costPerKm !== null ? `paliwo i serwis · ${kmText(sum.km12m)}` : "wpisuj przebieg"}</small></div>
      <div class="stat"><small>Średnie spalanie</small><b>${sum.consumption !== null ? `${fmtValue(sum.consumption, 1)} l/100` : "—"}</b><small>${sum.consumption !== null ? "z tankowań do pełna" : "2 tankowania z litrami"}</small></div>
      <div class="stat"><small>Alerty</small><b class="${sum.alerts.length ? "warn-text" : "pos"}">${sum.alerts.length}</b><small>30 dni / 1000 km</small></div>
    </div>
    <h2>Koszty – 12 miesięcy</h2>
    <div class="card">${vehiclesChart(sum)}</div>
    <h2>Alerty i terminy</h2>
    <div class="card list">${deadlines || `<div class="empty small">Brak terminów. Dodaj OC, przegląd albo wymianę oleju.</div>`}</div>
    <button class="btn" data-action="edit-deadline">+ Termin</button>
    <h2>Koszty</h2>
    <div class="card list">${costs || `<div class="empty small">Brak kosztów.</div>`}</div>
    <div class="row-buttons"><button class="btn" data-action="edit-vehicle">+ Pojazd</button>
      ${state.vehicleId || vehicles.length === 1 ? `<button class="btn" data-action="edit-vehicle" data-id="${state.vehicleId || vehicles[0].id}">Edytuj pojazd</button>` : ""}</div>`;
}

function vehicleOptions(selected) {
  return state.repo.listVehicles().map((v) => `<option value="${v.id}" ${v.id === selected ? "selected" : ""}>${h(v.name)}</option>`).join("");
}
const defaultVehicle = () => state.vehicleId || state.repo.listVehicles()[0]?.id;
const kmInput = (id, label, value) => `<label class="field">${label}<input id="${id}" type="number" inputmode="numeric" min="0" value="${value ?? ""}" placeholder="km"></label>`;
const readKm = (id) => {
  const text = $(`#${id}`).value.trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0) throw new UserError("Przebieg podaj w pełnych kilometrach.");
  return n;
};

function openVehicle(id) {
  const v = (id && state.repo.listVehicles().find((x) => x.id === id)) || { name: "", kind: "car", plate: "", odometer: 0 };
  const kinds = Object.entries(VEHICLE_KINDS).map(([k, label]) => `<option value="${k}" ${k === v.kind ? "selected" : ""}>${label}</option>`).join("");
  openSheet(id ? "Pojazd" : "Nowy pojazd", `
    <label class="field">Nazwa<input id="f-name" value="${h(v.name)}" placeholder="np. Skoda Octavia"></label>
    <label class="field">Rodzaj<select id="f-kind">${kinds}</select></label>
    <label class="field">Rejestracja<input id="f-plate" value="${h(v.plate)}"></label>
    ${kmInput("f-km", "Aktualny przebieg (km)", v.odometer || "")}
    ${sheetButtons("vehicle", id)}`);
}

function openVehicleCost(id, kind = "fuel") {
  const c = (id && state.repo.listVehicleCosts().find((x) => x.id === id))
    || { vehicle_id: defaultVehicle(), date: todayISO(), kind, amount: 0, odometer: null, liters_x100: null, note: "", transaction_id: null };
  const kinds = Object.entries(COST_KINDS).map(([k, label]) => `<option value="${k}" ${k === c.kind ? "selected" : ""}>${label}</option>`).join("");
  openSheet(id ? "Koszt pojazdu" : kind === "fuel" ? "Tankowanie" : "Serwis", `
    <label class="field">Pojazd<select id="f-vehicle">${vehicleOptions(c.vehicle_id)}</select></label>
    <label class="field">Data<input id="f-date" type="date" value="${h(c.date)}"></label>
    <label class="field">Rodzaj<select id="f-kind">${kinds}</select></label>
    ${amountField("f-amount", "Kwota (zł)", c.amount)}
    ${kmInput("f-km", "Przebieg (km)", c.odometer)}
    <label class="field">Litry<input id="f-liters" inputmode="decimal" value="${c.liters_x100 ? String(c.liters_x100 / 100).replace(".", ",") : ""}" placeholder="przy tankowaniu"></label>
    <label class="field">Opis<input id="f-name" value="${h(c.note)}" placeholder="np. Orlen, wymiana klocków"></label>
    <input type="hidden" id="f-tx" value="${c.transaction_id ?? ""}">
    <p class="sub">Przebieg i litry przy tankowaniach do pełna pozwalają policzyć spalanie i koszt na km.</p>
    ${sheetButtons("vcost", id)}`);
}

function openDeadline(id) {
  const d = (id && state.repo.listDeadlines().find((x) => x.id === id))
    || { vehicle_id: defaultVehicle(), name: "", due_date: todayISO(), due_km: null, repeat_months: 12, repeat_km: 0, amount: 0, planned_id: null };
  const repeats = Object.entries(DEADLINE_REPEATS).map(([k, label]) => `<option value="${k}" ${Number(k) === d.repeat_months ? "selected" : ""}>${label}</option>`).join("");
  openSheet(id ? "Termin" : "Nowy termin", `
    <label class="field">Pojazd<select id="f-vehicle">${vehicleOptions(d.vehicle_id)}</select></label>
    <label class="field">Co<input id="f-name" list="deadline-presets" value="${h(d.name)}" placeholder="np. OC, Przegląd techniczny">
      <datalist id="deadline-presets">${DEADLINE_PRESETS.map((p) => `<option value="${p}">`).join("")}</datalist></label>
    <label class="field">Data (opcjonalnie)<input id="f-date" type="date" value="${h(d.due_date)}"></label>
    ${kmInput("f-km", "Przy przebiegu (opcjonalnie)", d.due_km)}
    <label class="field">Powtarzaj<select id="f-repeat">${repeats}</select></label>
    ${kmInput("f-rkm", "albo co (km)", d.repeat_km || "")}
    ${amountField("f-amount", "Przewidywany koszt (zł)", d.amount)}
    <input type="hidden" id="f-planned" value="${d.planned_id ?? ""}">
    <p class="sub">Przypomnę 30 dni albo 1000 km wcześniej.</p>
    ${sheetButtons("deadline", id)}`);
}

function openDeadlineActions(id) {
  const s = vehicleSummary(state.repo, todayISO()).deadlines.find((x) => x.deadline.id === id);
  if (!s) return;
  const d = s.deadline;
  openSheet(d.name, `
    <p class="sub">${h(s.vehicle.name)} · ${h([d.due_date ? displayDate(d.due_date) : "", d.due_km !== null ? kmText(d.due_km) : ""].filter(Boolean).join(" / "))}<br>${h(describe(s))}
      ${d.amount ? `<br>Przewidywany koszt: ${formatPln(d.amount)}` : ""}</p>
    <div class="row-buttons"><button class="btn primary" data-action="deadline-done" data-id="${id}">Zrobione</button>
      ${d.due_date && !d.planned_id ? `<button class="btn" data-action="deadline-planner" data-id="${id}">Do kalendarza płatności</button>` : ""}
      <button class="btn" data-action="edit-deadline" data-id="${id}">Edytuj</button></div>`);
}

function openFuelCandidates() {
  const list = candidates(state.repo, todayISO());
  openSheet("Tankowania z banku", `
    <p class="sub">Wydatki na stacjach paliw z ostatnich 90 dni, jeszcze nieprzypisane do pojazdu.</p>
    <label class="field">Pojazd<select id="f-vehicle">${vehicleOptions(defaultVehicle())}</select></label>
    <div class="card list">${list.map((t) => `<label class="check tx static"><input type="checkbox" class="fuel-pick" value="${t.id}" checked>
      <span class="tx-main">${displayDate(t.date).slice(0, 5)} ${h(t.description)}</span><b>${formatPln(t.amount)}</b></label>`).join("")}</div>
    <div class="row-buttons"><button class="btn primary" data-action="save-fuel-bank">Dodaj zaznaczone</button></div>`);
}

const saveVehicleItem = guarded(async (kind, id) => {
  const repo = state.repo;
  if (kind === "vehicle") {
    const vid = repo.saveVehicle({ id, name: $("#f-name").value, kind: $("#f-kind").value, plate: $("#f-plate").value, odometer: readKm("f-km") || 0 });
    if (!id && repo.listVehicles().length > 1) state.vehicleId = vid;
  } else if (kind === "vcost") {
    const ckind = $("#f-kind").value;
    const liters = ckind === "fuel" && $("#f-liters").value.trim() ? parseDecimal($("#f-liters").value, 2, "litry") : null;
    repo.saveVehicleCost({ id, vehicle_id: Number($("#f-vehicle").value), date: $("#f-date").value, kind: ckind,
      amount: readAmount("f-amount", "kwota"), odometer: readKm("f-km"), liters_x100: liters, note: $("#f-name").value,
      transaction_id: $("#f-tx").value ? Number($("#f-tx").value) : null });
  } else if (kind === "deadline") {
    repo.saveDeadline({ id, vehicle_id: Number($("#f-vehicle").value), name: $("#f-name").value, due_date: $("#f-date").value,
      due_km: readKm("f-km"), repeat_months: Number($("#f-repeat").value), repeat_km: readKm("f-rkm") || 0,
      amount: readAmount("f-amount", "koszt"), planned_id: $("#f-planned").value ? Number($("#f-planned").value) : null });
  } else if (kind === "fuel-bank") {
    const vid = Number($("#f-vehicle").value);
    const picked = new Set([...document.querySelectorAll(".fuel-pick:checked")].map((x) => Number(x.value)));
    const list = candidates(repo, todayISO()).filter((t) => picked.has(t.id));
    repo.transaction(() => list.forEach((t) => repo.saveVehicleCost(vehicleFromTransaction(t, vid))));
  }
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deleteVehicleItem = guarded(async (kind, id) => {
  const msg = { vehicle: "Usunąć pojazd razem z kosztami i terminami?", vcost: "Usunąć ten koszt?", deadline: "Usunąć ten termin?" }[kind];
  if (!confirm(msg)) return;
  if (kind === "vehicle") { state.repo.deleteVehicle(id); state.vehicleId = null; }
  else if (kind === "vcost") state.repo.deleteVehicleCost(id);
  else state.repo.deleteDeadline(id);
  await persist();
  closeSheet();
  render();
});

const deadlineAction = guarded(async (action, id) => {
  const d = state.repo.listDeadlines().find((x) => x.id === id);
  if (!d) return;
  if (action === "done") {
    const next = markDone(state.repo, d);
    toast(next ? "Zrobione – ustawiono następny termin." : "Zrobione.", "good");
  } else {
    addToPlanner(state.repo, d);
    toast("Dodano do Kalendarza płatności.", "good");
  }
  await persist();
  closeSheet();
  render();
});

// ------------------------------------------------------------------ umowy
function renderContracts() {
  const today = todayISO();
  const sum = summarizeContracts(state.repo.listContracts(), today);
  if (!sum.statuses.length) {
    return `<div class="card empty"><p>Dodaj umowy na internet, telefon, prąd, ubezpieczenia i gwarancje sprzętu.
      Aplikacja przypomni, do kiedy wypowiedzieć umowę, żeby nie przedłużyła się sama.</p>
      <button class="btn primary" data-action="edit-contract">+ Umowa</button></div>`;
  }
  const banner = sum.alerts.length ? `<div class="banner static bad-banner">${sum.alerts.map((s) => s.state === "notice"
    ? `⚠ <b>${h(s.contract.name)}</b>: wypowiedz do <b>${displayDate(s.notice)}</b> (za ${daysBetween(today, s.notice)} dni)`
    : `⚠ <b>${h(s.contract.name)}</b>: ${s.contract.kind === "warranty" ? "gwarancja" : "umowa"} kończy się ${displayDate(s.end)}`).join("<br>")}</div>` : "";
  const rows = sum.statuses.map((s) => {
    const c = s.contract;
    const cls = s.needsAttention ? "warn-text" : s.state === "expired" || s.state === "late" ? "muted" : "pos";
    return `<button class="tx" data-action="edit-contract" data-id="${c.id}"><div class="tx-main">
      <div class="desc ${s.state === "expired" ? "muted" : ""}">${h(c.name)}${c.document ? " 📎" : ""}</div>
      <div class="meta"><span class="chip">${CONTRACT_KINDS[c.kind] || "Inne"}</span>${c.provider ? `<span class="note-ico">${h(c.provider)}</span>` : ""}
        <span class="note-ico">${s.end ? `do ${displayDate(s.end)}` : "bezterminowo"}</span>${s.notice && s.active && s.state !== "late" ? `<span class="note-ico">wyp. do ${displayDate(s.notice)}</span>` : ""}</div></div>
      <div class="right">${c.amount ? `<b>${formatPln(c.amount)}</b>` : ""}<small class="${cls}">${s.label}</small></div></button>`;
  }).join("");
  const n = sum.nextNotice;
  return `
    ${banner}
    <div class="stats two">
      <div class="stat"><small>Aktywne umowy</small><b>${sum.active.length}</b><small>wszystkich: ${sum.statuses.length}</small></div>
      <div class="stat"><small>Koszt miesięczny</small><b class="pos">${formatPln(sum.monthly)}</b><small>${formatPln(sum.monthly * 12)} rocznie</small></div>
      <div class="stat"><small>Najbliższe wypowiedzenie</small><b class="${n && daysBetween(today, n.notice) <= 30 ? "warn-text" : ""}">${n ? displayDate(n.notice) : "—"}</b><small>${n ? h(n.contract.name) : "brak"}</small></div>
      <div class="stat"><small>Alerty</small><b class="${sum.alerts.length ? "warn-text" : "pos"}">${sum.alerts.length}</b><small>w ciągu 30 dni</small></div>
    </div>
    <h2>Umowy</h2>
    <div class="card list">${rows}</div>
    <button class="btn primary" data-action="edit-contract">+ Umowa</button>
    <p class="sub center">„Wypowiedzenie do” = koniec umowy minus okres wypowiedzenia. Plik umowy otworzysz w programie na komputerze.</p>`;
}

function openContract(id) {
  const today = todayISO();
  const c = (id && state.repo.listContracts().find((x) => x.id === id))
    || { name: "", kind: "internet", provider: "", start_date: "", end_date: addMonths(today, 12), notice_months: 1, renew_months: 0, amount: 0, document: "", note: "", planned_id: null };
  const kinds = Object.entries(CONTRACT_KINDS).map(([k, label]) => `<option value="${k}" ${k === c.kind ? "selected" : ""}>${label}</option>`).join("");
  const renew = Object.entries(RENEW_LABELS).map(([k, label]) => `<option value="${k}" ${Number(k) === c.renew_months ? "selected" : ""}>${label}</option>`).join("");
  openSheet(id ? "Umowa" : "Nowa umowa", `
    <label class="field">Nazwa<input id="f-name" value="${h(c.name)}" placeholder="np. Internet + TV, Gwarancja – pralka"></label>
    <label class="field">Rodzaj<select id="f-kind">${kinds}</select></label>
    <label class="field">Firma<input id="f-provider" value="${h(c.provider)}"></label>
    <label class="field">Początek (opcjonalnie)<input id="f-start" type="date" value="${h(c.start_date)}"></label>
    <label class="field">Koniec / gwarancja do (puste = bezterminowo)<input id="f-end" type="date" value="${h(c.end_date)}"></label>
    <label class="field">Okres wypowiedzenia (miesiące)<input id="f-notice" type="number" inputmode="numeric" min="0" max="12" value="${c.notice_months}"></label>
    <label class="field">Przedłuża się sama<select id="f-renew">${renew}</select></label>
    ${amountField("f-amount", "Koszt miesięczny (zł)", c.amount)}
    <label class="field">Notatka<input id="f-note" value="${h(c.note)}"></label>
    ${c.document ? `<p class="sub">Plik umowy: ${h(c.document)}</p>` : ""}
    <input type="hidden" id="f-doc" value="${h(c.document)}"><input type="hidden" id="f-planned" value="${c.planned_id ?? ""}">
    ${id && c.amount && !c.planned_id ? `<button class="btn" data-action="contract-planner" data-id="${id}">Do kalendarza płatności</button>` : ""}
    ${sheetButtons("contract", id)}`);
}

const contractFromForm = (id) => {
  const notice = Number($("#f-notice").value || 0);
  if (!Number.isInteger(notice)) throw new UserError("Okres wypowiedzenia podaj w pełnych miesiącach.");
  return { id, name: $("#f-name").value, kind: $("#f-kind").value, provider: $("#f-provider").value, start_date: $("#f-start").value,
    end_date: $("#f-end").value, notice_months: notice, renew_months: Number($("#f-renew").value), amount: readAmount("f-amount", "koszt"),
    document: $("#f-doc").value, note: $("#f-note").value, planned_id: $("#f-planned").value ? Number($("#f-planned").value) : null };
};

const saveContract = guarded(async (id) => {
  state.repo.saveContract(contractFromForm(id));
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deleteContract = guarded(async (id) => {
  if (!confirm("Usunąć tę umowę?")) return;
  state.repo.deleteContract(id);
  await persist();
  closeSheet();
  render();
});

const contractToPlanner = guarded(async (id) => {
  state.repo.saveContract(contractFromForm(id));
  addContractToPlanner(state.repo, state.repo.listContracts().find((x) => x.id === id), todayISO());
  await persist();
  closeSheet();
  render();
  toast("Dodano do Kalendarza płatności.", "good");
});

// ------------------------------------------------------- konta i kredyty
const MONTHS_LOCATIVE = ["styczniu", "lutym", "marcu", "kwietniu", "maju", "czerwcu", "lipcu",
  "sierpniu", "wrześniu", "październiku", "listopadzie", "grudniu"];
const inMonth = (month) => `w ${MONTHS_LOCATIVE[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const ratePct = (bp) => `${(bp / 100).toLocaleString("pl-PL", { maximumFractionDigits: 2 })}%`;
const inputAmount = (grosze) => (grosze ? (grosze / 100).toFixed(2).replace(".", ",") : "");

function wealthTiles() {
  const assets = state.repo.listAssets();
  const loans = state.repo.listLoans();
  const w = wealthSummary(assets, loans);
  const empty = !assets.length && !loans.length;
  return `<button class="stats two tiles-link" data-action="go" data-view="accounts" aria-label="Konta i kredyty">
      <div class="stat"><small>Wartość netto</small><b>${empty ? "—" : formatPln(w.netWorth)}</b></div>
      <div class="stat"><small>Zadłużenie</small><b class="${w.debts ? "warn-text" : ""}">${empty ? "dodaj ›" : formatPln(w.debts)}</b></div>
    </button>`;
}

function renderAccounts() {
  const repo = state.repo;
  const assets = repo.listAssets();
  const loans = repo.listLoans();
  const goals = repo.listGoals();
  const w = wealthSummary(assets, loans);
  const today = todayISO();
  const assetRows = assets.map((a) => `
    <button class="tx" data-action="edit-asset" data-id="${a.id}">
      <div class="tx-main"><div class="desc">${h(a.name)}</div>
        <div class="meta"><span class="chip">${h(ASSET_KINDS[a.kind] || a.kind)}</span>${a.updated ? `<span class="note-ico">${displayDate(a.updated)}</span>` : ""}${a.track ? `<span class="chip">z wyciągu ${formatPln(a.tracked, true)}</span>` : ""}</div></div>
      <b>${formatPln(a.current)}</b></button>`).join("");
  const loanRows = loans.map((l) => `
    <button class="tx" data-action="edit-loan" data-id="${l.id}">
      <div class="tx-main"><div class="desc">${h(l.name)}</div>
        <div class="meta"><span class="chip">rata ${formatPln(l.payment)}</span><span class="chip">${ratePct(l.rate_bp)}</span></div></div>
      <b>${formatPln(l.balance)}</b></button>`).join("");

  let plan = `<div class="empty small">Dodaj kredyty, żeby zobaczyć kolejność i termin spłaty.</div>`;
  const active = loans.filter((l) => l.balance > 0);
  if (active.length) {
    const start = today.slice(0, 7);
    const p = simulate(active, state.plan.extra, state.plan.strategy);
    const b = baseline(active);
    const steps = p.results.map((r, i) => `<li><b>${h(r.loan.name)}</b> – ${r.months === null
      ? '<span class="bad">rata nie pokrywa odsetek</span>' : `spłacony ${inMonth(monthAfter(start, r.months))}`}</li>`).join("");
    let result = "Przynajmniej jeden kredyt nie spłaca się przy obecnej racie. Zwiększ ratę albo nadpłatę.";
    if (p.months !== null) {
      result = `Wszystkie długi spłacone <b>${inMonth(monthAfter(start, p.months))}</b>, odsetki razem ok. <b>${formatPln(Math.round(p.interest / 100) * 100)}</b>.`;
      if (b.months !== null && (b.months > p.months || b.interest > p.interest)) {
        const diff = b.months - p.months;
        const years = Math.floor(diff / 12);
        const months = diff % 12;
        const yearWord = years === 1 ? "rok" : (years % 10 >= 2 && years % 10 <= 4 && (years % 100 < 12 || years % 100 > 14) ? "lata" : "lat");
        const span = [years ? `${years} ${yearWord}` : "", months ? `${months} mies.` : ""].filter(Boolean).join(" ") || "0 mies.";
        result += `<br>Bez nadpłat: <b>${span} później</b>, odsetki większe o <b>${formatPln(Math.round((b.interest - p.interest) / 100) * 100)}</b>.`;
      }
    }
    plan = `
      <label class="field">Strategia<select id="plan-strategy">
        <option value="${AVALANCHE}" ${state.plan.strategy === AVALANCHE ? "selected" : ""}>Lawina: najpierw najwyżej oprocentowany</option>
        <option value="${SNOWBALL}" ${state.plan.strategy === SNOWBALL ? "selected" : ""}>Kula śnieżna: najpierw najmniejszy dług</option>
      </select></label>
      <label class="field">Dodatkowa nadpłata miesięcznie (zł)<input id="plan-extra" inputmode="decimal" value="${inputAmount(state.plan.extra)}" placeholder="0"></label>
      <ol class="plan-steps">${steps}</ol>
      <div class="note ok-note">${result}</div>`;
  }

  const goalRows = goals.map((g) => {
    const pct = Math.min(100, (g.saved / g.target) * 100);
    const needed = monthlyNeeded(g, today);
    const late = g.saved < g.target && g.deadline && g.deadline < today;
    const note = g.saved >= g.target ? "Cel osiągnięty!"
      : late ? `Termin minął, brakuje ${formatPln(g.target - g.saved)}`
      : needed !== null ? `Odkładaj ${formatPln(needed)} miesięcznie, żeby zdążyć`
      : `Brakuje ${formatPln(g.target - g.saved)}`;
    return `<button class="cat-row" data-action="edit-goal" data-id="${g.id}">
      <div class="cat-line"><span>${h(g.name)}</span><b>${Math.round(pct)}%</b></div>
      <div class="bar"><span class="${late ? "warn" : ""}" style="width:${pct}%"></span></div>
      <div class="sub">${formatPln(g.saved)} / ${formatPln(g.target)}${g.deadline ? ` · do ${displayDate(g.deadline)}` : ""} · ${note}</div>
    </button>`;
  }).join("");

  return `
    <div class="stats two">
      <div class="stat"><small>Aktywa</small><b class="pos">${formatPln(w.assets)}</b></div>
      <div class="stat"><small>Zadłużenie</small><b class="${w.debts ? "warn-text" : ""}">${formatPln(w.debts)}</b></div>
      <div class="stat"><small>Wartość netto</small><b>${formatPln(w.netWorth)}</b></div>
      <div class="stat"><small>Raty miesięcznie</small><b>${formatPln(w.monthlyPayments)}</b></div>
    </div>
    <h2>Konta i majątek</h2>
    <div class="card list">${assetRows || `<div class="empty small">Brak kont. Stan wpisujesz ręcznie, np. raz w miesiącu.</div>`}</div>
    <button class="btn" data-action="edit-asset">+ Konto lub majątek</button>
    <h2>Kredyty i zobowiązania</h2>
    <div class="card list">${loanRows || `<div class="empty small">Brak kredytów.</div>`}</div>
    <button class="btn" data-action="edit-loan">+ Kredyt</button>
    <h2>Plan spłaty długów</h2>
    <div class="card">${plan}</div>
    <h2>Cele oszczędnościowe</h2>
    <div class="card list">${goalRows || `<div class="empty small">Dodaj cel, np. wakacje albo poduszkę bezpieczeństwa.</div>`}</div>
    <button class="btn" data-action="edit-goal">+ Cel</button>
    <p class="sub center">Te same dane co w programie na komputerze (Konta i kredyty) – przenoszą się razem z plikiem bazy.</p>`;
}

function amountField(id, label, grosze) {
  return `<label class="field">${label}<input id="${id}" inputmode="decimal" value="${inputAmount(grosze)}" placeholder="0,00"></label>`;
}

function readAmount(id, label) {
  const value = parseUserAmount($(`#${id}`).value);
  if (value === null) throw new UserError(`Niepoprawna kwota: ${label}.`);
  return value;
}

function sheetButtons(kind, id) {
  return `<div class="row-buttons">
    ${id ? `<button class="btn danger" data-action="del-${kind}" data-id="${id}">Usuń</button>` : ""}
    <button class="btn primary" data-action="save-${kind}" data-id="${id || ""}">Zapisz</button></div>`;
}

function openAsset(id) {
  const a = (id && state.repo.listAssets().find((x) => x.id === id)) || { name: "", kind: "account", balance: 0 };
  openSheet(id ? "Konto lub majątek" : "Nowe konto lub majątek", `
    <label class="field">Nazwa<input id="f-name" value="${h(a.name)}" placeholder="np. Konto osobiste, Lokata, Mieszkanie"></label>
    <label class="field">Rodzaj<select id="f-kind">${Object.entries(ASSET_KINDS).map(([k, v]) =>
      `<option value="${k}" ${k === a.kind ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    ${amountField("f-balance", "Stan / wartość (zł)", a.balance)}
    <label class="field">Stan na dzień<input id="f-date" type="date" value="${h(a.updated || todayISO())}"
      data-balance="${a.balance}" data-updated="${h(a.updated || todayISO())}"></label>
    <label class="check"><input type="checkbox" id="f-track" ${a.track ? "checked" : ""}> Doliczaj przelewy własne z wyciągu konta głównego</label>
    <label class="field">Tylko opisy ze słowami (opcjonalnie)<input id="f-keyword" value="${h(a.keyword || "")}" placeholder="np. zaokrąglenie"></label>
    <p class="sub">Z doliczaniem stan wpisujesz raz: zaokrąglenia i przelewy na to konto (kategoria „Oszczędności i przelewy własne”) z późniejszych dni dodadzą się same, wypłaty odejmą. Puste słowa = przelewy własne nieprzypisane innym kontom. Odsetki poprawisz, wpisując co jakiś czas aktualny stan.</p>
    ${sheetButtons("asset", id)}`);
}

function openLoan(id) {
  const l = (id && state.repo.listLoans().find((x) => x.id === id)) || { name: "", balance: 0, payment: 0, rate_bp: 0, end_date: "" };
  openSheet(id ? "Kredyt" : "Nowy kredyt", `
    <label class="field">Nazwa<input id="f-name" value="${h(l.name)}" placeholder="np. Hipoteka, Karta kredytowa"></label>
    ${amountField("f-balance", "Zostało do spłaty (zł)", l.balance)}
    ${amountField("f-payment", "Rata miesięczna (zł)", l.payment)}
    <label class="field">Oprocentowanie roczne (%)<input id="f-rate" inputmode="decimal" value="${l.rate_bp ? String(l.rate_bp / 100).replace(".", ",") : ""}" placeholder="0"></label>
    <label class="field">Koniec spłaty (opcjonalnie)<input id="f-date" type="date" value="${h(l.end_date)}"></label>
    ${sheetButtons("loan", id)}`);
}

function openGoal(id) {
  const g = (id && state.repo.listGoals().find((x) => x.id === id)) || { name: "", target: 0, saved: 0, deadline: "" };
  openSheet(id ? "Cel oszczędnościowy" : "Nowy cel", `
    <label class="field">Nazwa<input id="f-name" value="${h(g.name)}" placeholder="np. Wakacje 2027"></label>
    ${amountField("f-target", "Cel (zł)", g.target)}
    ${amountField("f-saved", "Już odłożone (zł)", g.saved)}
    ${id ? amountField("f-deposit", "Dopłać teraz (zł)", 0) : ""}
    <label class="field">Termin (opcjonalnie)<input id="f-date" type="date" value="${h(g.deadline)}"></label>
    ${sheetButtons("goal", id)}`);
}

const saveWealth = guarded(async (kind, id) => {
  const repo = state.repo;
  const name = $("#f-name").value;
  if (kind === "asset") {
    const balance = readAmount("f-balance", "stan");
    const dateInput = $("#f-date");
    let updated = dateInput.value || todayISO();
    // Nowy stan zwykle przepisujesz z aplikacji banku – wtedy jest na dziś.
    if (balance !== Number(dateInput.dataset.balance) && updated === dateInput.dataset.updated) updated = todayISO();
    repo.saveAsset({ id, name, kind: $("#f-kind").value, balance, updated,
      track: $("#f-track").checked, keyword: $("#f-keyword").value });
  } else if (kind === "loan") {
    const rate = parseUserAmount($("#f-rate").value);
    if (rate === null) throw new UserError("Niepoprawne oprocentowanie.");
    repo.saveLoan({ id, name, balance: readAmount("f-balance", "do spłaty"), payment: readAmount("f-payment", "rata"),
      rate_bp: rate, end_date: $("#f-date").value });
  } else {
    const deposit = id ? readAmount("f-deposit", "dopłata") : 0;
    repo.saveGoal({ id, name, target: readAmount("f-target", "cel"), saved: readAmount("f-saved", "odłożone") + deposit,
      deadline: $("#f-date").value });
  }
  await persist();
  closeSheet();
  render();
  toast("Zapisano.", "good");
});

const deleteWealth = guarded(async (kind, id) => {
  if (!confirm("Usunąć tę pozycję?")) return;
  ({ asset: () => state.repo.deleteAsset(id), loan: () => state.repo.deleteLoan(id), goal: () => state.repo.deleteGoal(id) })[kind]();
  await persist();
  closeSheet();
  render();
});

function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}

// ---------------------------------------------------------- transactions
function renderTransactions() {
  const list = state.repo.listTransactions(monthStart(state.month), monthEnd(state.month),
    { search: state.search, category: state.category });
  let html = `
    <div class="filters">
      <input type="search" id="search" placeholder="Szukaj w opisach i notatkach" value="${h(state.search)}" enterkeyhint="search">
      <select id="cat-filter">${categoryOptions(state.category, { all: true })}</select>
    </div>`;
  if (!list.length) return html + `<div class="empty">Brak transakcji${state.search || state.category !== null ? " dla tych filtrów" : " w tym miesiącu"}.</div>`;
  const total = list.reduce((s, t) => s + t.amount, 0);
  html += `<div class="sub center">${list.length} ${plural(list.length, "transakcja", "transakcje", "transakcji")} · razem ${formatPln(total, true)}</div>`;
  let day = null;
  html += `<div class="card list">`;
  for (const t of list) {
    if (t.date !== day) {
      day = t.date;
      html += `<div class="day">${dayHeader(t.date)}</div>`;
    }
    const cat = t.splits.length
      ? `<span class="chip">podzielona (${t.splits.length})</span>`
      : `<span class="chip ${t.category_id === null ? "none" : ""}">${h(t.category_name || "Bez kategorii")}</span>`;
    html += `<button class="tx" data-action="tx" data-id="${t.id}">
      <div class="tx-main"><div class="desc">${h(t.description)}</div>
        <div class="meta">${cat}${t.note ? `<span class="note-ico" title="notatka">✎ ${h(t.note)}</span>` : ""}</div></div>
      <b class="${amountClass(t.amount)} ${t.is_transfer ? "muted" : ""}">${formatPln(t.amount, true)}</b>
    </button>`;
  }
  return html + `</div>`;
}

function openTransaction(id) {
  const t = state.repo.getTransaction(id);
  if (!t) return;
  const split = t.splits.length > 0;
  const keyword = suggestKeyword(t.description);
  const body = `
    <div class="sheet-amount ${amountClass(t.amount)}">${formatPln(t.amount, true)}</div>
    <div class="sub center">${displayDate(t.date)}</div>
    <p class="full-desc">${h(t.description)}</p>
    ${split ? `<div class="card list">${t.splits.map((p) => `<div class="split-row"><span>${h(p.category_name || "Bez kategorii")}${p.note ? ` – ${h(p.note)}` : ""}</span><b>${formatPln(p.amount, true)}</b></div>`).join("")}</div>
      <p class="sub">Transakcja podzielona na części – podział zmienisz w programie na komputerze.</p>`
    : `<label class="field">Kategoria<select id="tx-cat">${categoryOptions(t.category_id ?? UNCATEGORIZED)}</select></label>
      <label class="check"><input type="checkbox" id="tx-rule"> Zapamiętaj regułę dla podobnych transakcji</label>
      <label class="field" id="rule-box" hidden>Słowo w opisie<input id="tx-keyword" value="${h(keyword)}" autocapitalize="characters"></label>`}
    <label class="field">Notatka<textarea id="tx-note" rows="2">${h(t.note)}</textarea></label>
    ${t.amount < 0 ? (state.repo.sharedTransactionIds().has(t.id)
      ? `<p class="sub">✓ Wspólny wydatek – zmienisz go w Więcej → Wspólne wydatki.</p>`
      : `<button class="btn" data-action="mark-shared" data-id="${t.id}">Wspólny wydatek (z: ${h(state.repo.sharedConfig().partnerName)})</button>`) : ""}
    <div class="row-buttons">
      <button class="btn danger" data-action="tx-delete" data-id="${t.id}">Usuń</button>
      <button class="btn primary" data-action="tx-save" data-id="${t.id}">Zapisz</button>
    </div>`;
  openSheet("Transakcja", body);
  const rule = $("#tx-rule");
  if (rule) rule.addEventListener("change", () => { $("#rule-box").hidden = !rule.checked; });
}

const saveTransaction = guarded(async (id) => {
  const repo = state.repo;
  const t = repo.getTransaction(id);
  let message = "Zapisano.";
  repo.setTransactionNote(id, $("#tx-note").value);
  if (!t.splits.length) {
    const value = Number($("#tx-cat").value);
    const categoryId = value === UNCATEGORIZED ? null : value;
    repo.setTransactionCategory(id, categoryId);
    if ($("#tx-rule").checked) {
      if (categoryId === null) throw new UserError("Wybierz kategorię, żeby zapisać regułę.");
      repo.addRule($("#tx-keyword").value, categoryId);
      const updated = repo.applyRulesToUncategorized();
      message = updated ? `Zapisano regułę. Przypisano też ${updated} innych transakcji.` : "Zapisano regułę.";
    }
  }
  await persist();
  closeSheet();
  render();
  toast(message, "good");
});

const deleteTransaction = guarded(async (id) => {
  if (!confirm("Usunąć tę transakcję? Ponowny import tego samego wyciągu doda ją z powrotem.")) return;
  state.repo.deleteTransaction(id);
  await persist();
  closeSheet();
  render();
  toast("Usunięto transakcję.");
});

// ---------------------------------------------------------------- import
function renderImport() {
  const p = state.pendingImport;
  const r = state.lastImport;
  let html = "";
  if (r) {
    html += `<div class="card ok">
      <b>Zaimportowano ${r.added} ${plural(r.added, "transakcję", "transakcje", "transakcji")}.</b>
      <div class="sub">${r.duplicates ? `Pominięto ${r.duplicates} już zapisanych. ` : ""}${r.uncategorized ? `${r.uncategorized} bez kategorii.` : ""}</div>
      <div class="row-buttons">
        ${r.uncategorized ? `<button class="btn" data-action="filter-cat" data-cat="${UNCATEGORIZED}" data-month="${r.month}">Przypisz kategorie</button>` : ""}
        <button class="btn primary" data-action="month" data-month="${r.month}" data-view="summary">Zobacz podsumowanie</button>
      </div></div>`;
  }
  if (p) {
    const dates = p.result.rows.map((x) => x.date).sort();
    const preview = p.result.rows.slice(0, 8).map((x) => {
      const cid = p.categorizer.categorize(x.description);
      return `<div class="tx static"><div class="tx-main"><div class="desc">${h(x.description)}</div>
        <div class="meta"><span class="chip ${cid === null ? "none" : ""}">${h(cid === null ? "Bez kategorii" : p.names[cid])}</span> <small>${displayDate(x.date)}</small></div></div>
        <b class="${amountClass(x.amount)}">${formatPln(x.amount, true)}</b></div>`;
    }).join("");
    const errors = p.result.errors;
    html += `<div class="card">
      <b>${h(p.fileName)}</b>
      <div class="sub">Profil: ${h(p.profile.name)} · ${p.result.rows.length} ${plural(p.result.rows.length, "transakcja", "transakcje", "transakcji")}
      ${dates.length ? ` · ${displayDate(dates[0])} – ${displayDate(dates[dates.length - 1])}` : ""}</div>
      ${errors.length ? `<details class="sub"><summary>Pominięte wiersze: ${errors.length}</summary>${errors.slice(0, 30).map(([n, e]) => `<div>linia ${n}: ${h(e)}</div>`).join("")}</details>` : ""}
    </div>
    ${preview ? `<h2>Podgląd</h2><div class="card list">${preview}</div>` : ""}
    <div class="row-buttons">
      <button class="btn" data-action="import-cancel">Anuluj</button>
      <button class="btn primary" data-action="import-do" ${p.result.rows.length ? "" : "disabled"}>Importuj ${p.result.rows.length}</button>
    </div>`;
    return html;
  }
  html += `
    <label class="btn primary big file-btn">Wybierz plik CSV<input type="file" id="csv-file"></label>
    <div class="card help">
      <b>Jak pobrać wyciąg na telefonie</b>
      <ol>
        <li>Otwórz w ${IS_IOS ? "Safari" : "Chrome"} stronę swojego banku i zaloguj się.</li>
        <li>Wejdź w historię rachunku, wybierz okres i eksport (pobranie) do pliku CSV.</li>
        <li>Plik zapisze się ${IS_IOS ? "w aplikacji Pliki (folder Pobrane)" : "w folderze Pobrane (Download)"}.</li>
        <li>Wróć tutaj, stuknij „Wybierz plik CSV” i wskaż ten plik.</li>
      </ol>
      <p class="sub">Aplikacja sama rozpoznaje plik z Credit Agricole i z większości innych banków (po nazwach kolumn). Możesz importować ten sam wyciąg wiele razy – transakcje, które już są w bazie, zostaną pominięte (także te zaimportowane na komputerze).</p>
    </div>`;
  return html;
}

const pickCsv = guarded(async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const repo = state.repo;
  const saved = repo.listProfiles();
  const names = new Set(saved.map((x) => x.name));
  const profiles = [...saved, ...DEFAULT_PROFILES.filter((x) => !names.has(x.name)), ...DEFAULT_PROFILES,
    ...MOBILE_PROFILES];
  const detected = detectProfile(bytes);
  if (detected) profiles.push(detected);
  const best = await parseWithBestProfile(bytes, profiles);
  if (!best || !best.result.rows.length) {
    throw new UserError("Nie rozpoznano transakcji w tym pliku. Czy to eksport historii rachunku do CSV?");
  }
  const names2 = Object.fromEntries(repo.listCategories().map((c) => [c.id, c.name]));
  state.pendingImport = { fileName: file.name, profile: best.profile, result: best.result,
    categorizer: repo.categorizer(), names: names2 };
  state.lastImport = null;
  render();
});

const doImport = guarded(async () => {
  const p = state.pendingImport;
  const report = state.repo.insertTransactions(p.result.rows, p.categorizer, p.fileName);
  const latest = p.result.rows.map((x) => x.date).sort().pop();
  state.lastImport = { ...report, month: monthOf(latest) };
  state.pendingImport = null;
  state.month = monthOf(latest);
  await persist(report.added > 0);
  render();
});

// --------------------------------------------------------------- budgets
function renderBudgets() {
  const repo = state.repo;
  const limits = repo.getBudgetLimits(state.month);
  const spentBy = Object.fromEntries(repo.spendingByCategory(monthStart(state.month), monthEnd(state.month))
    .map((s) => [s.category_id, s.spent]));
  const cats = repo.listCategories().filter((c) => !c.is_income && !c.is_transfer);
  let totalLimit = 0, totalSpent = 0;
  const isCurrent = state.month === currentMonth();
  const day = Number(todayISO().slice(8, 10));
  const left = daysInMonth(state.month) - day + 1;
  const rows = cats.map((c) => {
    const limit = limits[c.id] || 0;
    const spent = spentBy[c.id] || 0;
    if (limit) { totalLimit += limit; totalSpent += spent; }
    const ratio = limit ? spent / limit : 0;
    const perDay = isCurrent && limit && spent < limit ? Math.floor((limit - spent) / left) : null;
    return `<div class="budget-row" data-action="budget-cat" data-cat="${c.id}">
      <div class="cat-line"><span class="cat-link">${h(c.name)} ›</span>
        <input class="limit-input" inputmode="decimal" data-cat="${c.id}" placeholder="bez limitu"
          value="${limit ? formatNumber(limit).replace(/ /g, " ") : ""}" aria-label="Limit ${h(c.name)}"></div>
      <div class="bar"><span class="${ratio > 1 ? "over" : ratio > 0.85 ? "warn" : ""}" style="width:${Math.min(100, ratio * 100)}%"></span></div>
      <div class="sub">wydano ${formatPln(spent)}${limit ? ` z ${formatPln(limit)}${spent > limit ? ` · <span class="bad">ponad limit o ${formatPln(spent - limit)}</span>` : ` · zostało ${formatPln(limit - spent)}`}` : ""}${perDay !== null ? ` · ${formatPln(perDay)}/dzień` : ""}</div>
    </div>`;
  }).join("");
  return `
    <div class="stats two">
      <div class="stat"><small>Suma limitów</small><b>${formatPln(totalLimit)}</b></div>
      <div class="stat"><small>Wydano (w limitach)</small><b class="${totalSpent > totalLimit && totalLimit ? "neg" : ""}">${formatPln(totalSpent)}</b></div>
    </div>
    <button class="btn" data-action="copy-budgets">Kopiuj limity z poprzedniego miesiąca</button>
    <div class="card list">${rows}</div>
    <p class="sub">Stuknij kategorię, żeby zobaczyć jej wydatki w tym miesiącu. Wpisz limit w złotych; puste pole lub 0 usuwa limit.</p>`;
}

function openCategoryEntries(categoryId) {
  const repo = state.repo;
  const category = repo.listCategories().find((c) => c.id === categoryId);
  if (!category) return;
  const entries = repo.categoryEntries(categoryId, monthStart(state.month), monthEnd(state.month));
  const spent = -entries.reduce((s, e) => s + e.amount, 0);
  let body = `<div class="sheet-amount">${formatPln(spent)}</div>
    <div class="sub center">${monthLabel(state.month)} · ${entries.length} ${plural(entries.length, "pozycja", "pozycje", "pozycji")}</div>`;
  if (!entries.length) {
    body += `<div class="empty">Brak wydatków w tej kategorii w tym miesiącu.</div>`;
  } else {
    let day = null;
    body += `<div class="card list">`;
    for (const e of entries) {
      if (e.date !== day) {
        day = e.date;
        body += `<div class="day">${dayHeader(e.date)}</div>`;
      }
      const meta = [e.part ? `<span class="chip">część podzielonej</span>` : "",
        e.note ? `<span class="note-ico">✎ ${h(e.note)}</span>` : ""].join("");
      body += `<button class="tx" data-action="tx" data-id="${e.id}">
        <div class="tx-main"><div class="desc">${h(e.description)}</div>${meta ? `<div class="meta">${meta}</div>` : ""}</div>
        <b class="${amountClass(e.amount)}">${formatPln(e.amount, true)}</b>
      </button>`;
    }
    body += `</div>`;
  }
  body += `<div class="row-buttons">
    <button class="btn" data-action="close-sheet">Zamknij</button>
    <button class="btn primary" data-action="filter-cat" data-cat="${categoryId}" data-month="${state.month}">Pokaż w Transakcjach</button>
  </div>`;
  openSheet(category.name, body);
}

const saveLimit = guarded(async (input) => {
  const value = parseUserAmount(input.value);
  if (value === null) { toast("Niepoprawna kwota.", "bad"); return; }
  state.repo.setBudgetLimit(Number(input.dataset.cat), state.month, value);
  await persist();
  render();
});

const copyBudgets = guarded(async () => {
  const count = state.repo.copyBudgetLimits(shiftMonth(state.month, -1), state.month);
  if (!count) { toast("Poprzedni miesiąc nie ma limitów."); return; }
  await persist();
  render();
  toast(`Skopiowano ${count} ${plural(count, "limit", "limity", "limitów")}.`, "good");
});

// ------------------------------------------------------------------ more
function renderMore() {
  const repo = state.repo;
  const count = repo.transactionCount();
  const first = repo.earliestDate();
  const last = repo.latestDate();
  const saved = state.meta.savedToFileAt ? new Date(state.meta.savedToFileAt).toLocaleString("pl-PL") : "nigdy";
  const rules = repo.listRules();
  const cats = repo.listCategories();
  return `
    ${!count ? `<div class="card help"><b>Witaj!</b><p>Możesz zacząć od pliku bazy z programu na komputerze
      (wtedy masz tu wszystkie transakcje, kategorie, reguły i budżety) albo od razu zaimportować wyciąg CSV.</p>
      <button class="btn primary" data-action="go" data-view="import">Importuj wyciąg CSV</button></div>` : ""}
    ${installCard()}
    <h2>Moduły</h2>
    <div class="card list">
      <button class="cat-row" data-action="go" data-view="accounts"><div class="cat-line"><span><b>Konta i kredyty</b></span><span class="cat-link">›</span></div>
        <div class="sub">Wartość netto, plan spłaty długów, cele oszczędnościowe</div></button>
      <button class="cat-row" data-action="go" data-view="planner"><div class="cat-line"><span><b>Kalendarz płatności</b></span><span class="cat-link">›</span></div>
        <div class="sub">Raty i rachunki w kalendarzu, przypomnienia o terminach</div></button>
      <button class="cat-row" data-action="go" data-view="cashflow"><div class="cat-line"><span><b>Cashflow</b></span><span class="cat-link">›</span></div>
        <div class="sub">Prognoza salda kont na kolejne miesiące, ostrzeżenie przed debetem</div></button>
      <button class="cat-row" data-action="go" data-view="shared"><div class="cat-line"><span><b>Wspólne wydatki</b></span><span class="cat-link">›</span></div>
        <div class="sub">Kto ile zapłacił, kto komu ile oddaje, rozliczenia</div></button>
    </div>
    <h2>Dom</h2>
    <div class="card list">
      <button class="cat-row" data-action="go" data-view="media"><div class="cat-line"><span><b>Media</b></span><span class="cat-link">›</span></div>
        <div class="sub">Odczyty liczników prądu, gazu i wody, zużycie i koszt</div></button>
      <button class="cat-row" data-action="go" data-view="vehicles"><div class="cat-line"><span><b>Pojazdy</b></span><span class="cat-link">›</span></div>
        <div class="sub">Tankowania, serwis, spalanie, terminy OC i przeglądu</div></button>
      <button class="cat-row" data-action="go" data-view="contracts"><div class="cat-line"><span><b>Umowy i dokumenty</b></span><span class="cat-link">›</span></div>
        <div class="sub">Koniec umowy, termin wypowiedzenia, gwarancje</div></button>
    </div>
    <h2>Synchronizacja z komputerem</h2>
    <div class="card">
      <div class="sub">W telefonie: ${count} ${plural(count, "transakcja", "transakcje", "transakcji")}${first ? ` (${displayDate(first)} – ${displayDate(last)})` : ""}.<br>
      Ostatni zapis do pliku: ${saved}${state.meta.dirty && count ? ` · <span class="bad">są niezapisane zmiany</span>` : ""}</div>
      ${repo.newerVersion ? `<div class="sub bad">Ta baza pochodzi z nowszej wersji programu – zaktualizuj aplikację.</div>` : ""}
      <button class="btn primary" data-action="export-db">Zapisz kopię bazy (budget.db)</button>
      <label class="btn file-btn">Wczytaj bazę z pliku<input type="file" id="db-file"></label>
      <details class="sub"><summary>Jak to działa</summary>
        <p>Obie wersje używają tego samego pliku bazy <b>budget.db</b>. Na komputerze leży on w folderze
        <code>.budzet_domowy</code> w Twoim katalogu użytkownika.</p>
        <p><b>Z komputera na telefon:</b> skopiuj budget.db do ${IS_IOS ? "iCloud Drive lub OneDrive" : "Google Drive lub OneDrive"} (albo przez kabel USB do folderu Pobrane), a tutaj stuknij „Wczytaj bazę z pliku”.</p>
        <p><b>Z telefonu na komputer:</b> stuknij „Zapisz kopię bazy”, wybierz ${IS_IOS ? "„Zachowaj w Plikach” (iCloud Drive/OneDrive)" : "Dysk Google lub OneDrive (albo plik trafi do Pobranych)"},
        a na komputerze zamknij program i podmień plik budget.db.</p>
        <p>Pracuj w jednym miejscu naraz – wczytanie pliku zastępuje dane w telefonie.</p>
      </details>
    </div>
    <h2>Reguły kategorii (${rules.length})</h2>
    <div class="card">
      <div class="inline-form">
        <input id="rule-keyword" placeholder="Słowo w opisie, np. ZABKA" autocapitalize="characters">
        <select id="rule-cat">${categoryOptions(null).replace(/<option value="-1"[^>]*>Bez kategorii<\/option>/, "")}</select>
        <button class="btn primary" data-action="add-rule">Dodaj</button>
      </div>
      <button class="btn" data-action="apply-rules">Zastosuj reguły do transakcji bez kategorii</button>
      <details><summary class="sub">Pokaż wszystkie reguły</summary>
        <div class="list">${rules.map((r) => `<div class="rule-row"><span><b>${h(r.keyword)}</b> → ${h(r.category_name)}</span>
          <button class="icon-btn" data-action="del-rule" data-id="${r.id}" aria-label="Usuń regułę ${h(r.keyword)}">✕</button></div>`).join("")}</div>
      </details>
    </div>
    <h2>Kategorie (${cats.length})</h2>
    <div class="card">
      <div class="inline-form">
        <input id="cat-name" placeholder="Nowa kategoria">
        <select id="cat-kind"><option value="expense">wydatek</option><option value="income">przychód</option><option value="transfer">przelew własny</option></select>
        <button class="btn primary" data-action="add-cat">Dodaj</button>
      </div>
      <div class="sub">${cats.map((c) => h(c.name)).join(" · ")}</div>
    </div>
    <h2>O aplikacji</h2>
    <div class="card sub">
      Budżet domowy na telefon (iPhone i Android), wersja ${APP_VERSION}. Dane są zapisane tylko w tym telefonie i nigdzie nie są wysyłane.
      Aplikacja działa także bez internetu.
      <button class="btn danger" data-action="wipe">Usuń wszystkie dane z telefonu</button>
    </div>`;
}

const exportDb = guarded(async () => {
  const bytes = state.repo.export();
  const file = new File([bytes], "budget.db", { type: "application/octet-stream" });
  let done = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "budget.db" });
      done = true;
    } catch (exc) {
      if (exc.name === "AbortError") return; // anulowano
    }
  }
  if (!done) {
    const url = URL.createObjectURL(file);
    const a = Object.assign(document.createElement("a"), { href: url, download: "budget.db" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  state.meta.dirty = false;
  state.meta.savedToFileAt = Date.now();
  await store.set("meta", state.meta);
  render();
  toast("Kopia bazy gotowa.", "good");
});

const loadDb = guarded(async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const repo = new Repository(state.SQL, bytes); // sprawdza, czy to właściwy plik
  const count = repo.transactionCount();
  const current = state.repo.transactionCount();
  if (current && !confirm(`Zastąpić dane w telefonie (${current} transakcji) zawartością pliku „${file.name}” (${count} transakcji)?`)) {
    repo.close();
    return;
  }
  state.repo.close();
  state.repo = repo;
  state.meta = { dirty: false, savedToFileAt: state.meta.savedToFileAt, openedFile: file.name };
  await persist(false);
  const latest = repo.latestDate();
  state.month = latest ? monthOf(latest) : currentMonth();
  state.view = "summary";
  render();
  toast(`Wczytano bazę: ${count} transakcji.`, "good");
});

const addRule = guarded(async () => {
  state.repo.addRule($("#rule-keyword").value, Number($("#rule-cat").value));
  await persist();
  render();
  toast("Dodano regułę.", "good");
});

const applyRules = guarded(async () => {
  const n = state.repo.applyRulesToUncategorized();
  if (n) await persist();
  render();
  toast(n ? `Przypisano kategorie ${n} transakcjom.` : "Żadna reguła nie pasuje do transakcji bez kategorii.");
});

const deleteRule = guarded(async (id) => {
  state.repo.deleteRule(id);
  await persist();
  render();
});

const addCategory = guarded(async () => {
  state.repo.addCategory($("#cat-name").value, $("#cat-kind").value);
  await persist();
  render();
  toast("Dodano kategorię.", "good");
});

const wipe = guarded(async () => {
  if (!confirm("Usunąć wszystkie dane z tego telefonu? Zapisz wcześniej kopię bazy, jeśli jej potrzebujesz.")) return;
  state.repo.close();
  state.repo = new Repository(state.SQL);
  state.meta = { dirty: false, savedToFileAt: null, openedFile: null };
  await persist(false);
  render();
  toast("Dane usunięte.");
});

async function install() {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  render();
}

// ----------------------------------------------------------------- sheet
// Okienko dodaje wpis do historii, więc przycisk Wstecz (Android) je zamyka.
function openSheet(title, body) {
  $("#sheet-title").textContent = title;
  $("#sheet-body").innerHTML = body;
  if ($("#sheet").hidden) history.pushState({ sheet: true }, "");
  $("#sheet").hidden = false;
  requestAnimationFrame(() => $("#sheet").classList.add("open"));
}

function hideSheet() {
  $("#sheet").classList.remove("open");
  $("#sheet").hidden = true;
}

function closeSheet() {
  if ($("#sheet").hidden) return;
  hideSheet();
  if (history.state?.sheet) history.back();
}

window.addEventListener("popstate", () => { if (!$("#sheet").hidden) hideSheet(); });

// ---------------------------------------------------------------- events
function bindView() {
  const cfStart = $("#cf-start");
  if (cfStart) {
    cfStart.addEventListener("change", () => {
      const value = parseUserAmount(cfStart.value);
      if (value === null) { toast("Niepoprawne saldo.", "bad"); return; }
      state.cashflow.start = value;
      render();
    });
    const threshold = $("#cf-threshold");
    threshold.addEventListener("change", () => {
      const value = parseUserAmount(threshold.value || "0");
      if (value === null) { toast("Niepoprawny próg.", "bad"); return; }
      state.cashflow.threshold = value;
      localStorage.setItem("cashflow.threshold", String(value));
      render();
    });
    const horizon = $("#cf-horizon");
    horizon.addEventListener("change", () => {
      state.cashflow.horizon = Number(horizon.value);
      localStorage.setItem("cashflow.horizon", horizon.value);
      render();
    });
  }
  const strategy = $("#plan-strategy");
  if (strategy) {
    strategy.addEventListener("change", () => { state.plan.strategy = strategy.value; render(); });
    const extra = $("#plan-extra");
    extra.addEventListener("change", () => {
      const value = parseUserAmount(extra.value);
      if (value === null) { toast("Niepoprawna kwota nadpłaty.", "bad"); return; }
      state.plan.extra = value;
      render();
    });
  }
  const search = $("#search");
  if (search) {
    search.addEventListener("input", () => {
      state.search = search.value;
      clearTimeout(bindView.timer);
      bindView.timer = setTimeout(() => {
        const pos = search.selectionStart;
        render();
        const s = $("#search");
        s.focus();
        s.setSelectionRange(pos, pos);
      }, 300);
    });
  }
  const catFilter = $("#cat-filter");
  if (catFilter) {
    catFilter.addEventListener("change", () => {
      state.category = catFilter.value === "" ? null : Number(catFilter.value);
      render();
    });
  }
  const csv = $("#csv-file");
  if (csv) csv.addEventListener("change", () => csv.files[0] && pickCsv(csv.files[0]));
  const dbFile = $("#db-file");
  if (dbFile) dbFile.addEventListener("change", () => dbFile.files[0] && loadDb(dbFile.files[0]));
  document.querySelectorAll(".limit-input").forEach((input) => {
    input.addEventListener("change", () => saveLimit(input));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
  });
}

function onClick(event) {
  const el = event.target.closest("[data-action], .tabbar button");
  if (!el) return;
  if (el.matches(".tabbar button")) {
    state.view = el.dataset.view;
    if (state.view === "import") state.lastImport = state.lastImport && null;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const { action } = el.dataset;
  const id = Number(el.dataset.id);
  if (action === "budget-cat" && event.target.closest("input")) return;
  switch (action) {
    case "prev-month": state.month = shiftMonth(state.month, -1); render(); break;
    case "next-month": state.month = shiftMonth(state.month, 1); render(); break;
    case "go": state.view = el.dataset.view; render(); break;
    case "month":
      state.month = el.dataset.month;
      if (el.dataset.view) state.view = el.dataset.view;
      render();
      break;
    case "filter-cat":
      closeSheet();
      state.category = Number(el.dataset.cat);
      if (el.dataset.month) state.month = el.dataset.month;
      state.search = "";
      state.view = "transactions";
      render();
      window.scrollTo(0, 0);
      break;
    case "tx": openTransaction(id); break;
    case "tx-save": saveTransaction(id); break;
    case "tx-delete": deleteTransaction(id); break;
    case "close-sheet": closeSheet(); break;
    case "import-cancel": state.pendingImport = null; render(); break;
    case "import-do": doImport(); break;
    case "copy-budgets": copyBudgets(); break;
    case "budget-cat": openCategoryEntries(Number(el.dataset.cat)); break;
    case "export-db": exportDb(); break;
    case "add-rule": addRule(); break;
    case "apply-rules": applyRules(); break;
    case "del-rule": deleteRule(id); break;
    case "add-cat": addCategory(); break;
    case "wipe": wipe(); break;
    case "edit-asset": openAsset(id || null); break;
    case "edit-loan": openLoan(id || null); break;
    case "edit-goal": openGoal(id || null); break;
    case "save-asset": saveWealth("asset", id || null); break;
    case "save-loan": saveWealth("loan", id || null); break;
    case "save-goal": saveWealth("goal", id || null); break;
    case "del-asset": deleteWealth("asset", id); break;
    case "del-loan": deleteWealth("loan", id); break;
    case "del-goal": deleteWealth("goal", id); break;
    case "install": install(); break;
    case "edit-shared": openShared(id || null); break;
    case "edit-contract": openContract(id || null); break;
    case "save-contract": saveContract(id || null); break;
    case "del-contract": deleteContract(id); break;
    case "contract-planner": contractToPlanner(id); break;
    case "pick-vehicle": state.vehicleId = id || null; render(); break;
    case "edit-vehicle": openVehicle(id || null); break;
    case "add-vcost": openVehicleCost(null, el.dataset.kind); break;
    case "edit-vcost": openVehicleCost(id); break;
    case "edit-deadline": openDeadline(id || null); break;
    case "deadline": openDeadlineActions(id); break;
    case "deadline-done": deadlineAction("done", id); break;
    case "deadline-planner": deadlineAction("planner", id); break;
    case "fuel-bank": openFuelCandidates(); break;
    case "save-vehicle": saveVehicleItem("vehicle", id || null); break;
    case "save-vcost": saveVehicleItem("vcost", id || null); break;
    case "save-deadline": saveVehicleItem("deadline", id || null); break;
    case "save-fuel-bank": saveVehicleItem("fuel-bank", null); break;
    case "del-vehicle": deleteVehicleItem("vehicle", id); break;
    case "del-vcost": deleteVehicleItem("vcost", id); break;
    case "del-deadline": deleteVehicleItem("deadline", id); break;
    case "pick-meter": state.meterId = id; render(); break;
    case "edit-meter": openMeter(id || null); break;
    case "edit-reading": openReading(id || null); break;
    case "save-meter": saveMediaItem("meter", id || null); break;
    case "save-reading": saveMediaItem("reading", id || null); break;
    case "del-meter": deleteMediaItem("meter", id); break;
    case "del-reading": deleteMediaItem("reading", id); break;
    case "edit-settlement": openSettlement(id || null); break;
    case "shared-config": openSharedConfig(); break;
    case "save-shared": saveSharedItem("shared", id || null); break;
    case "save-settlement": saveSharedItem("settlement", id || null); break;
    case "save-shared-config": saveSharedItem("config", null); break;
    case "del-shared": deleteSharedItem("shared", id); break;
    case "del-settlement": deleteSharedItem("settlement", id); break;
    case "settle": settleNow(); break;
    case "mark-shared": markShared(id); break;
    case "cf-accounts": state.cashflow.start = null; render(); break;
    case "planner-day": state.plannerDay = state.plannerDay === el.dataset.day ? null : el.dataset.day; render(); break;
    case "occ": openOccurrence(id, el.dataset.due); break;
    case "edit-planned": openPlanned(id || null); break;
    case "save-planned": savePlanned(id || null); break;
    case "del-planned": deletePlanned(id); break;
    case "paid": setPaid(id, el.dataset.due, true); break;
    case "unpaid": setPaid(id, el.dataset.due, false); break;
    default: break;
  }
}

// Nowa wersja aplikacji: przeładuj, gdy nowy service worker przejmie kontrolę.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloaded || !navigator.serviceWorker.controller) return;
    reloaded = true;
    if ($("#sheet").hidden && !state.pendingImport) location.reload();
  });
}

start();
