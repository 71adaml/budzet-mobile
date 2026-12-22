// Test wspólnych wydatków (te same przypadki co tests/test_shared.py). Użycie: node tests/shared.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { myPart, partnerPart, expenseBalance, settlementBalance, summarize, balanceText, settleUp, fromTransaction } from "../js/shared.js";
import { formatPln } from "../js/format.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });

const e = { amount: 10001, paid_by: "me", my_share: 50 };
assert.deepEqual([myPart(e), partnerPart(e), expenseBalance(e)], [5001, 5000, 5000]);
const p = { amount: 30000, paid_by: "partner", my_share: 60 };
assert.deepEqual([myPart(p), expenseBalance(p)], [18000, -18000]);
assert.equal(settlementBalance({ amount: 2000, paid_by: "partner" }), -2000);
assert.equal(settlementBalance({ amount: 2000, paid_by: "me" }), 2000);

const repo = new Repository(SQL);
assert.equal(repo.sharedConfig().myShare, 50);
repo.setSharedConfig("Adam", "Ewa", 50);
assert.equal(repo.sharedConfig().partnerName, "Ewa");
assert.throws(() => repo.setSharedConfig("A", "B", 101));
repo.saveShared({ date: "2026-11-20", description: "Czynsz", amount: 200000 });
repo.saveShared({ date: "2026-12-05", description: "Biedronka", amount: 342000 });
const pid = repo.saveShared({ date: "2026-12-08", description: "Rossmann", amount: 218000, paid_by: "partner" });
assert.throws(() => repo.saveShared({ date: "2026-12-08", description: "X", amount: 0 }));
const dec = repo.listShared("2026-12-01", "2026-12-31");
let s = summarize(dec, repo.listShared(), repo.listSettlements());
assert.deepEqual([s.paidMe, s.paidPartner, s.count], [342000, 218000, 2]);
assert.equal(s.monthBalance, 62000);
assert.equal(s.balance, 162000);
assert.equal(balanceText(s.balance, "Adam", "Ewa", formatPln), `Ewa → Adam: ${formatPln(162000)}`);
const st = settleUp(s.balance, "2026-12-22");
assert.deepEqual([st.paid_by, st.amount], ["partner", 162000]);
repo.saveSettlement(st);
s = summarize(dec, repo.listShared(), repo.listSettlements());
assert.equal(s.balance, 0);
assert.equal(settleUp(0, "2026-12-22"), null);
assert.ok(balanceText(-500, "Adam", "Ewa", formatPln).startsWith("Adam → Ewa"));
repo.deleteShared(pid);
repo.deleteSettlement(repo.listSettlements()[0].id);
assert.equal(repo.listShared().length, 2);
assert.equal(repo.schemaVersion(), 4);

const tx = fromTransaction({ id: 7, date: "2026-12-05", description: "BIEDRONKA", amount: -12050 }, 50);
assert.deepEqual([tx.amount, tx.paid_by, tx.transaction_id], [12050, "me", 7]);
assert.throws(() => fromTransaction({ id: 8, date: "2026-12-05", description: "PENSJA", amount: 100 }, 50));
console.log("shared ok");
