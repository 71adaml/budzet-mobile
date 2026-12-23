// Test danych Pulpitu na prawdziwej bazie sql.js. Użycie: node tests/dashboard.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { monthRows, savingsRate, linePoints, historyMonths } from "../js/dashboard.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });
const repo = new Repository(SQL);

const rows = [];
let n = 0;
const add = (date, description, amount) => rows.push({ line: n++, date, description, amount, hash: `h${n}` });
for (const m of ["2026-08", "2026-09", "2026-10"]) {
  add(`${m}-10`, "FIRMA WYNAGRODZENIE", 800000);
  add(`${m}-12`, "BIEDRONKA 1234", -50000);
}
add("2026-10-15", "BIEDRONKA 1234", -30000);
repo.insertTransactions(rows, repo.categorizer(), "test");

assert.deepEqual(historyMonths("2026-01", 3), ["2025-11", "2025-12", "2026-01"]);
const history = monthRows(repo, "2026-10");
assert.equal(history.length, 6);
assert.equal(history[0].month, "2026-05");
const oct = history[5];
assert.equal(oct.income, 800000);
assert.equal(oct.expenses, 80000);
assert.equal(oct.operations, 3);
assert.equal(oct.savingsRate, 90);
assert.equal(history[5].cumulative, 750000 + 750000 + 720000);
assert.equal(history[2].operations, 0);
assert.equal(savingsRate(0, 100), null);
assert.equal(savingsRate(1000, 650), 35);
assert.equal(linePoints([0, 10], 100, 20, 0), "0,20 100,0");
assert.equal(linePoints([], 100, 20), "");
console.log("dashboard ok");

// Odłożone: zaokrąglenia i przelewy na oszczędności netto (1.12.0)
const savedRows = [];
const addS = (date, description, amount) => savedRows.push({ line: 1000 + savedRows.length, date, description, amount, hash: `s${savedRows.length}` });
addS("2026-10-21", "Zaokrąglenie przekazane z rachunku", -42);
addS("2026-10-21", "Zaokrąglenie przekazane z rachunku", -58);
addS("2026-10-22", "PRZELEW WLASNY NA RACHUNEK OSZCZEDNOSCIOWY", -99900);
addS("2026-10-28", "PRZELEW WLASNY Z RACHUNKU OSZCZEDNOSCIOWEGO", 20000);
repo.insertTransactions(savedRows, repo.categorizer(), "test");
assert.equal(repo.savedTotal("2026-10-01", "2026-10-31"), 80000);
assert.equal(repo.totals("2026-10-01", "2026-10-31").expenses, 80000);
console.log("dashboard saved OK");
