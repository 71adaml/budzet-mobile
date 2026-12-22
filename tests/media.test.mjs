// Test mediów (te same przypadki co tests/test_media.py). Użycie: node tests/media.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { interpolate, monthUsage, meterStats, mediaStats } from "../js/media.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });
const TODAY = "2026-12-22";
const r = (date, v) => ({ date, value_milli: v * 1000 });

let rs = [r("2026-10-15", 1000), r("2026-11-14", 1300), r("2026-12-14", 1600)];
assert.equal(interpolate(rs, "2026-10-14"), null);
assert.equal(interpolate(rs, "2026-10-25"), 1100000);
assert.equal(interpolate(rs, "2026-12-14"), 1600000);
assert.equal(monthUsage(rs, "2026-11"), 300000);
assert.equal(monthUsage(rs, "2026-10"), null);
assert.equal(monthUsage(rs, "2026-12"), null);

const meter = { id: 1, name: "Prąd", kind: "electricity", unit: "kWh", price_x10000: 10500, fixed_monthly: 4500, keyword: "TAURON" };
rs = [r("2026-09-01", 0), r("2026-10-01", 300), r("2026-11-01", 610), r("2026-12-01", 1210)];
const expenses = [{ id: 1, date: "2026-11-20", description: "PRZELEW TAURON SPRZEDAZ", amount: 39900 },
  { id: 2, date: "2026-11-21", description: "BIEDRONKA", amount: 5000 }];
const s = meterStats(meter, rs, TODAY, expenses);
assert.equal(s.daily, 13.297);
assert.equal(s.recentDaily, 20);
assert.ok(s.warning);
assert.equal(s.change, 50);
const nov = s.months.find((m) => m.month === "2026-11");
assert.deepEqual([nov.usage, nov.cost, nov.paid], [600, 67500, 39900]);
assert.equal(s.daysSince, 21);
assert.equal(s.months.length, 12);

const repo = new Repository(SQL);
const mid = repo.saveMeter({ name: "Woda", kind: "water", unit: "m³", price_x10000: 145678, fixed_monthly: 0 });
assert.equal(repo.listMeters()[0].price_x10000, 145678);
repo.saveReading({ meter_id: mid, date: "2026-10-01", value_milli: 120500 });
const rid = repo.saveReading({ meter_id: mid, date: "2026-12-01", value_milli: 130250 });
assert.throws(() => repo.saveReading({ meter_id: mid, date: "2026-11-01", value_milli: 140000 }));
assert.throws(() => repo.saveReading({ meter_id: mid, date: "2026-12-10", value_milli: 100000 }));
assert.throws(() => repo.saveReading({ meter_id: mid, date: "2026-12-01", value_milli: 131000 }));
repo.saveReading({ id: rid, meter_id: mid, date: "2026-12-01", value_milli: 131000 });
assert.deepEqual(repo.listReadings(mid).map((x) => x.value_milli), [120500, 131000]);
assert.notEqual(mediaStats(repo, TODAY)[0].monthlyUsage, null);
repo.deleteMeter(mid);
assert.equal(repo.listMeters().length, 0);
assert.equal(repo.listReadings(mid).length, 0);
console.log("media OK");
