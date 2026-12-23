// Test umów (te same przypadki co tests/test_contracts.py). Użycie: node tests/contracts.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { effectiveEnd, noticeDeadline, status, summarize, addToPlanner } from "../js/contracts.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });
const TODAY = "2026-12-22";
const C = (id, name, kind, provider, end_date, notice_months = 1, renew_months = 0, amount = 0) =>
  ({ id, name, kind, provider, start_date: "", end_date, notice_months, renew_months, amount, document: "", note: "", planned_id: null });

const internet = C(1, "Internet + TV", "internet", "UPC", "2027-01-31", 1, 0, 8900);
const phone = C(2, "Telefon", "phone", "Play", "2027-09-15", 1, 0, 4500);
const warranty = C(3, "Gwarancja – pralka", "warranty", "", "2027-01-10", 1, 0, 0);
const old = C(4, "Siłownia", "subscription", "", "2026-11-30", 1, 0, 12000);
const renewing = C(5, "OC mieszkania", "insurance", "PZU", "2025-03-01", 1, 12, 2000);
const late = C(6, "Prąd", "energy", "", "2027-02-01", 3, 0, 0);
assert.equal(noticeDeadline(internet, TODAY), "2026-12-31");
assert.equal(status(internet, TODAY).state, "notice");
assert.equal(status(phone, TODAY).state, "active");
assert.equal(status(warranty, TODAY).state, "ending");
assert.equal(noticeDeadline(warranty, TODAY), null);
assert.equal(status(old, TODAY).state, "expired");
assert.equal(effectiveEnd(renewing, TODAY), "2027-03-01");
assert.equal(noticeDeadline(renewing, TODAY), "2027-02-01");
assert.equal(status(renewing, TODAY).state, "active");
assert.equal(status(late, TODAY).state, "late");
const s = summarize([internet, phone, warranty, old, renewing, late], TODAY);
assert.deepEqual(s.statuses.slice(0, 2).map((x) => x.contract.id), [1, 3]);
assert.deepEqual([s.monthly, s.active.length, s.alerts.length, s.nextNotice.contract.id], [15400, 5, 2, 1]);

const repo = new Repository(SQL);
assert.throws(() => repo.saveContract({ name: " " }));
assert.throws(() => repo.saveContract({ name: "X", start_date: "2027-01-01", end_date: "2026-01-01" }));
assert.throws(() => repo.saveContract({ name: "X", renew_months: 12 }));
const cid = repo.saveContract({ name: "Internet", kind: "internet", provider: "UPC", start_date: "2025-03-05", end_date: "2027-03-04", amount: 8999, document: "C:/Umowy/upc.pdf" });
const c = repo.listContracts()[0];
assert.deepEqual([c.id, c.amount, c.document], [cid, 8999, "C:/Umowy/upc.pdf"]);
addToPlanner(repo, c, TODAY);
const p = repo.listPlanned()[0];
assert.deepEqual([p.name, p.amount, p.due_date, p.end_date], ["Internet (UPC)", 8999, "2027-01-05", "2027-03-04"]);
assert.equal(repo.listContracts()[0].planned_id, p.id);
repo.deleteContract(cid);
assert.equal(repo.listContracts().length, 0);
console.log("contracts OK");
