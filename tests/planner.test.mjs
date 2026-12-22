// Test planera płatności (logika + baza sql.js). Użycie: node tests/planner.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { addMonths, dueDates, keywordMatches, plannerOccurrences, upcoming, reminders, status, summarize } from "../js/planner.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });

// Te same przypadki co tests/test_planner.py w programie na komputerze.
assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
assert.equal(addMonths("2026-01-31", 2), "2026-03-31");
assert.equal(addMonths("2026-11-15", 3), "2027-02-15");
assert.deepEqual(dueDates({ due_date: "2026-01-10", repeat_months: 1 }, "2026-12-01", "2026-12-31"), ["2026-12-10"]);
assert.deepEqual(dueDates({ due_date: "2026-02-05", repeat_months: 3 }, "2026-01-01", "2026-12-31"),
  ["2026-02-05", "2026-05-05", "2026-08-05", "2026-11-05"]);
assert.deepEqual(dueDates({ due_date: "2026-12-28", repeat_months: 0 }, "2026-12-01", "2027-12-31"), ["2026-12-28"]);
assert.deepEqual(dueDates({ due_date: "2026-10-01", repeat_months: 1, end_date: "2026-11-30" }, "2026-10-01", "2027-01-31"),
  ["2026-10-01", "2026-11-01"]);
assert.ok(keywordMatches("netflix", "PLATNOSC KARTA NETFLIX.COM 123"));
assert.ok(keywordMatches("Rata hipoteki", "PRZELEW RATA KREDYTU HIPOTEKI NR 5"));
assert.ok(!keywordMatches("NET", "NETFLIX"));
assert.ok(!keywordMatches("", "COKOLWIEK"));

const TODAY = "2026-12-22";
const repo = new Repository(SQL);
let n = 0;
const tx = (date, description, amount) => repo.run(
  "INSERT INTO transactions(date, description, amount, source, hash) VALUES (?, ?, ?, 'test', ?)",
  [date, description, amount, `h${n++}`]);
tx("2026-12-09", "PRZELEW CZYNSZ WSPOLNOTA GRUDZIEN", -82000);
tx("2026-12-01", "BIEDRONKA", -5000);
repo.savePlanned({ name: "Czynsz", amount: 80000, due_date: "2026-01-10", repeat_months: 1, remind_days: 1, keyword: "CZYNSZ" });
const loan = repo.savePlanned({ name: "Hipoteka", amount: 238000, due_date: "2026-12-23", repeat_months: 1, remind_days: 2 });
repo.savePlanned({ name: "Prąd", amount: 21400, due_date: "2026-12-27", repeat_months: 0, remind_days: 1 });
const phone = repo.savePlanned({ name: "Telefon", amount: 8900, due_date: "2026-01-15", repeat_months: 1, remind_days: 1 });
assert.throws(() => repo.savePlanned({ name: "X", amount: 1, due_date: "2026-01-01", repeat_months: 5 }));
assert.throws(() => repo.savePlanned({ name: " ", amount: 1, due_date: "2026-01-01" }));

let month = plannerOccurrences(repo, "2026-12-01", "2026-12-31");
const by = Object.fromEntries(month.map((o) => [o.name, o]));
assert.equal(by.Czynsz.paidOn, "2026-12-09");
assert.ok(by.Czynsz.auto);
assert.equal(by.Czynsz.amount, 82000);
assert.equal(status(by.Telefon, TODAY), "overdue");
assert.equal(status(by.Hipoteka, TODAY), "remind");
assert.equal(status(by["Prąd"], TODAY), "upcoming");
repo.setPlannedPaid(phone, "2026-12-15", "2026-12-16");
month = plannerOccurrences(repo, "2026-12-01", "2026-12-31");
const soon = upcoming(repo, TODAY);
const s = summarize(month, soon, TODAY);
assert.deepEqual([s.paid, s.paidCount, s.totalCount], [90900, 2, 4]);
assert.deepEqual([s.left, s.leftCount], [259400, 2]);
assert.deepEqual(soon.map((o) => o.name), ["Hipoteka", "Prąd"]);
assert.deepEqual(reminders(repo, TODAY).map((o) => o.name), ["Hipoteka"]);
assert.equal(s.dueSoon, 259400);

repo.setPlannedPaid(phone, "2026-12-15", null);
assert.equal(repo.plannedPaid().size, 0);
repo.deletePlanned(loan);
assert.equal(repo.listPlanned().length, 3);
assert.equal(repo.schemaVersion(), 4);
const again = new Repository(SQL, repo.export());
assert.equal(again.listPlanned()[0].name, "Czynsz");
console.log("planner ok");
