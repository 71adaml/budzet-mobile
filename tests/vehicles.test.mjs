// Test pojazdów (te same przypadki co tests/test_vehicles.py). Użycie: node tests/vehicles.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Repository } from "../js/db.js";
import { consumption, summarize, complete, describe, isFuel, candidates, fromTransaction, addToPlanner, markDone, vehicleSummary } from "../js/vehicles.js";

const require = createRequire(import.meta.url);
const initSqlJs = require("../vendor/sql-wasm.js");
const SQL = await initSqlJs({ locateFile: (f) => new URL(`../vendor/${f}`, import.meta.url).pathname });
const TODAY = "2026-12-22";
const CAR = { id: 1, name: "Auto", kind: "car", plate: "WR 12345", odometer: 100000 };
const fuel = (date, amount, odometer, liters) => ({ vehicle_id: 1, date, kind: "fuel", amount: amount * 100, odometer, liters_x100: liters ? liters * 100 : null });

let costs = [fuel("2026-10-01", 300, 100000, 45), fuel("2026-10-20", 260, 100600, 39), fuel("2026-11-10", 280, 101200, 42),
  { vehicle_id: 1, date: "2026-11-15", kind: "service", amount: 64000, odometer: 101300, liters_x100: null },
  { vehicle_id: 1, date: "2026-12-01", kind: "insurance", amount: 120000, odometer: null, liters_x100: null }];
assert.equal(consumption(costs), 6.8);
let s = summarize([CAR], costs, [], TODAY);
assert.deepEqual([s.cost12m, s.km12m, s.costPerKm, s.consumption], [268000, 1300, 114, 6.8]);
const nov = s.months.find((m) => m.month === "2026-11");
assert.deepEqual([nov.byKind.fuel, nov.byKind.service, nov.total], [28000, 64000, 92000]);
assert.equal(s.months.length, 12);

const oc = { id: 1, vehicle_id: 1, name: "OC", due_date: "2026-12-31", due_km: null, repeat_months: 12, repeat_km: 0, amount: 120000 };
const oil = { id: 2, vehicle_id: 1, name: "Olej", due_date: "", due_km: 101000, repeat_months: 0, repeat_km: 15000, amount: 0 };
const tires = { id: 3, vehicle_id: 1, name: "Opony", due_date: "2027-04-01", due_km: null, repeat_months: 0, repeat_km: 0, amount: 0 };
s = summarize([CAR], [fuel("2026-12-01", 250, 100200, 40)], [oc, oil, tires], TODAY);
assert.deepEqual(Object.fromEntries(s.deadlines.map((d) => [d.deadline.name, d.state])), { OC: "soon", Olej: "soon", Opony: "ok" });
assert.equal(s.alerts.length, 2);
const oilStatus = s.deadlines.find((d) => d.deadline.name === "Olej");
assert.equal(oilStatus.kmLeft, 800);
assert.ok(describe(oilStatus).includes("800 km"));
assert.equal(complete(oc, 100200).due_date, "2027-12-31");
const n = complete(oil, 101050);
assert.equal(n.due_km, 116050); assert.equal(n.due_date, "");
assert.equal(complete(tires, 0), null);

const repo = new Repository(SQL);
const vid = repo.saveVehicle({ name: "Skoda", plate: "wr 1", odometer: 50000 });
assert.equal(repo.listVehicles()[0].plate, "WR 1");
repo.run("INSERT INTO transactions(date, description, amount, source, hash) VALUES ('2026-12-10', 'ORLEN STACJA NR 123 WROCLAW', -25000, 't', 'a')");
repo.run("INSERT INTO transactions(date, description, amount, source, hash) VALUES ('2026-12-11', 'BIEDRONKA', -5000, 't', 'b')");
const c = candidates(repo, TODAY);
assert.deepEqual(c.map((t) => t.description), ["ORLEN STACJA NR 123 WROCLAW"]);
const cost = fromTransaction(c[0], vid);
assert.equal(cost.kind, "fuel"); assert.equal(cost.amount, 25000);
repo.saveVehicleCost(cost);
assert.equal(candidates(repo, TODAY).length, 0);
assert.throws(() => repo.saveVehicleCost({ vehicle_id: vid, date: TODAY, amount: 0 }));
assert.throws(() => repo.saveDeadline({ vehicle_id: vid, name: "X" }));
repo.saveDeadline({ vehicle_id: vid, name: "OC", due_date: "2027-01-05", repeat_months: 12, amount: 98000 });
const pid = addToPlanner(repo, repo.listDeadlines()[0]);
assert.equal(repo.listDeadlines()[0].planned_id, pid);
assert.equal(repo.listPlanned()[0].name, "OC – Skoda");
assert.equal(vehicleSummary(repo, TODAY).alerts.length, 1);
markDone(repo, repo.listDeadlines()[0]);
assert.equal(repo.listDeadlines()[0].due_date, "2028-01-05");
assert.equal(vehicleSummary(repo, TODAY).alerts.length, 0);
assert.ok(isFuel("SHELL 1234")); assert.ok(!isFuel("SHELLAC"));
repo.deleteVehicle(vid);
assert.equal(repo.listVehicleCosts().length + repo.listDeadlines().length, 0);
console.log("vehicles OK");
