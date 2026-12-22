// Test prognozy salda (te same przypadki co tests/test_cashflow.py). Użycie: node tests/cashflow.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { historyMonths, typicalPayday, simulate, assumptions, forecast } from "../js/cashflow.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });
const TODAY = "2026-12-22";

assert.deepEqual(historyMonths("2026-12-13"), ["2026-09", "2026-10", "2026-11"]);
assert.deepEqual(historyMonths("2026-11-30"), ["2026-09", "2026-10", "2026-11"]);
assert.equal(typicalPayday([{ date: "2026-09-10", total: 800000 }, { date: "2026-09-03", total: 5000 },
  { date: "2026-10-09", total: 800000 }, { date: "2026-11-10", total: 810000 }]), 10);
assert.equal(typicalPayday([]), 10);

// 304400 / 30,44 = 10000 groszy dziennie; wypłata 10. dnia
const a = { startBalance: 100000, accounts: 1, avgIncome: 304400, avgExpenses: 304400, avgFixed: 0, payday: 10, variable: 304400 };
const f = simulate(a, [{ due: "2026-12-20", amount: 5000 }, { due: "2027-01-05", amount: 50000 }], TODAY, 2, 20000);
assert.deepEqual(f.points[0], { date: TODAY, balance: 100000 });
assert.deepEqual(f.points[1], { date: "2026-12-23", balance: 85000 });
const [dec, jan] = f.months;
assert.equal(dec.endBalance, 5000);
assert.equal(dec.fixed, 5000);
assert.equal(jan.income, 304400);
assert.equal(jan.fixed, 50000);
assert.deepEqual(f.low, { date: "2027-01-09", balance: -135000 });
assert.deepEqual(f.firstBelow, { date: "2026-12-30", balance: 15000 });
assert.equal(f.end, -135000 + 304400 - 22 * 10000);

const repo = new Repository(SQL);
let n = 0;
const tx = (date, description, amount) => repo.run(
  "INSERT INTO transactions(date, description, amount, source, hash) VALUES (?, ?, ?, 'test', ?)",
  [date, description, amount, `h${n++}`]);
for (const [m, food] of [["09", -100000], ["10", -150000], ["11", -200000]]) {
  tx(`2026-${m}-10`, "WYNAGRODZENIE FIRMA", 800000);
  tx(`2026-${m}-12`, "PRZELEW CZYNSZ", -150000);
  tx(`2026-${m}-15`, "BIEDRONKA", food);
}
repo.saveAsset({ name: "Konto", kind: "account", balance: 500000, updated: TODAY });
repo.saveAsset({ name: "Lokata", kind: "savings", balance: 4000000, updated: TODAY });
repo.savePlanned({ name: "Czynsz", amount: 150000, due_date: "2027-01-12", repeat_months: 1, remind_days: 1, keyword: "CZYNSZ" });
const s = assumptions(repo, TODAY);
assert.deepEqual([s.startBalance, s.accounts, s.payday], [500000, 1, 10]);
assert.deepEqual(s.history, ["2026-08", "2026-09", "2026-10"]);
assert.equal(s.avgIncome, 800000);
assert.equal(s.avgFixed, 137500);
assert.equal(s.variable, 125000);
const g = forecast(repo, TODAY, { horizon: 6, threshold: 200000 });
assert.deepEqual(g.months.map((m) => m.month), ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
assert.equal(g.months[1].fixed, 150000);
assert.equal(g.months[1].income, 800000);
assert.ok(g.end > s.startBalance);
console.log("cashflow ok");
