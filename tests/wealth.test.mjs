// Test kont, kredytów i celów (logika + baza sql.js). Użycie: node tests/wealth.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { simulate, baseline, wealthSummary, monthAfter, monthlyNeeded, SNOWBALL, AVALANCHE } from "../js/wealth.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });

const repo = new Repository(SQL);
const a = repo.saveAsset({ name: "Konto", kind: "account", balance: 1248055, updated: "2026-12-01" });
repo.saveAsset({ name: "Mieszkanie", kind: "property", balance: 20000000, updated: "2026-12-01" });
const l = repo.saveLoan({ name: "Hipoteka", balance: 17860000, payment: 238000, rate_bp: 710, end_date: "2049-05-01" });
repo.saveGoal({ name: "Wakacje", target: 1000000, saved: 620000, deadline: "2027-06-30" });
assert.deepEqual(repo.listAssets().map((x) => x.name), ["Mieszkanie", "Konto"]);
repo.saveAsset({ id: a, name: "Konto CA", kind: "account", balance: 100, updated: "2026-12-02" });
assert.equal(repo.listAssets()[1].name, "Konto CA");
assert.equal(repo.listLoans()[0].rate_bp, 710);
repo.deleteLoan(l);
assert.equal(repo.listLoans().length, 0);
assert.throws(() => repo.saveGoal({ name: "x", target: 0 }));
assert.equal(repo.schemaVersion(), 4);

// Baza z programu na komputerze (te same tabele) otwiera się bez zmian.
const again = new Repository(SQL, repo.export());
assert.equal(again.listGoals()[0].name, "Wakacje");

const s = wealthSummary([{ balance: 10000 }, { balance: 5000 }], [{ balance: 8000, payment: 1000 }, { balance: 0, payment: 700 }]);
assert.deepEqual(s, { assets: 15000, debts: 8000, netWorth: 7000, monthlyPayments: 1000 });

const zero = [{ name: "A", balance: 100000, payment: 10000, rate_bp: 0 }, { name: "B", balance: 30000, payment: 10000, rate_bp: 0 }];
assert.deepEqual(baseline(zero).results.map((r) => [r.loan.name, r.months]), [["B", 3], ["A", 10]]);
assert.deepEqual(simulate(zero, 0, SNOWBALL).results.map((r) => [r.loan.name, r.months]), [["B", 3], ["A", 7]]);

const real = [{ name: "Karta", balance: 300000, payment: 15000, rate_bp: 1800 },
  { name: "Raty", balance: 500000, payment: 50000, rate_bp: 0 },
  { name: "Hipoteka", balance: 15000000, payment: 150000, rate_bp: 700 }];
const base = baseline(real);
const fast = simulate(real, 50000, AVALANCHE);
assert.ok(fast.months < base.months && fast.interest < base.interest);
assert.equal(fast.results[0].loan.name, "Karta");
assert.equal(baseline([{ name: "Zła", balance: 1000000, payment: 1000, rate_bp: 2000 }]).months, null);

assert.equal(monthAfter("2026-12", 3), "2027-03");
assert.equal(monthlyNeeded({ target: 1000000, saved: 620000, deadline: "2027-06-30" }, "2026-12-22"), 63400);
assert.equal(monthlyNeeded({ target: 100, saved: 100, deadline: "2027-01-01" }, "2026-01-01"), null);
console.log("wealth ok");

// Stan kont z doliczaniem przelewów własnych z wyciągu (1.12.0) – jak test_wealth.py
{
  const r2 = new Repository(SQL);
  const items = [
    ["2026-12-10", "Zaokrąglenie przekazane z rachunku", -40],
    ["2026-12-21", "Zaokrąglenie przekazane z rachunku", -42],
    ["2026-12-21", "Zaokrąglenie przekazane z rachunku", -58],
    ["2026-12-22", "ZLECENIE STALE PRZELEW WLASNY NA RACHUNEK OSZCZEDNOSCIOWY", -50000],
    ["2026-12-23", "PRZELEW WLASNY Z RACHUNKU OSZCZEDNOSCIOWEGO", 10000],
    ["2026-12-23", "BIEDRONKA", -5000],
  ];
  r2.insertTransactions(items.map(([date, description, amount], i) => ({ line: i + 1, date, description, amount, hash: `t${i}` })),
    r2.categorizer(), "test");
  r2.saveAsset({ name: "Konto oszczędnościowe", kind: "savings", balance: 100000, updated: "2026-12-15", track: 1 });
  r2.saveAsset({ name: "CashSaver", kind: "savings", balance: 0, updated: "2026-12-15", track: 1, keyword: "zaokrąglenie" });
  r2.saveAsset({ name: "Lokata", kind: "savings", balance: 30000, updated: "2026-12-01" });
  const by = Object.fromEntries(r2.listAssets().map((a) => [a.name, a]));
  assert.equal(by["Konto oszczędnościowe"].tracked, 40000);
  assert.equal(by["Konto oszczędnościowe"].current, 140000);
  assert.equal(by["CashSaver"].current, 100);
  assert.equal(by["Lokata"].current, 30000);
  assert.equal(wealthSummary(Object.values(by), []).assets, 170100);
  console.log("tracked savings OK");
}
