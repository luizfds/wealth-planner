import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffsets, billIncreases } from "../src/calc/offsetplanner.js";

const source = { id: "cash", balance: 30000, cost: amount => amount * .02 };
const home = { id: "home", fraction: 1, loan: { rate: 5.8, balance: 200000 } };
const rental = { id: "rental", fraction: 1, loan: { rate: 6.3, balance: 200000 } };
const run = options => compareOffsets({
  source, targets: [home, rental], amount: 10000, start: "2026-07-01", end: "2027-07-01",
  taxDelta: (_fy, changes) => (([...changes].find(([row]) => row.id === rental.id)?.[1] || 0) + (changes.get(source) || 0)) * .37, ...options
});

test("after-tax savings can favour the lower-rate loan and include lost deposit interest", () => {
  const rows = run();
  assert.equal(rows.best.allocations[0].target.id, "home");
  assert.equal(rows.best.net, 454);
  assert.equal(rows[2].avoided, 630);
  assert.equal(run({ taxDelta: () => 0 }).best.allocations[0].target.id, "rental");
  assert.equal(run({ taxDelta: () => null }).best, null);
});

test("a partial offset uses loan capacity and a planned offset begins at settlement", () => {
  const partial = { ...home, fraction: .5, start: "2027-01-01",
    loan: { rate: 5.8, balance: 4000, offsetBalance: 6000 } };
  const rows = run({ targets: [partial], taxDelta: () => 0 });
  assert.equal(rows[1].allocations[0].amount, 2000);
  assert.equal(rows[1].avoided, 28.76);
  assert.equal(rows[1].forgone, 19.84);
});

test("a bill increase needs two comparable charges and ignores ordinary variable spending", () => {
  const item = { id: "power", what: "Power", freq: "Monthly", billKind: "bill" };
  const history = [
    { linkedExpenseId: "power", date: "2026-10-12", amount: 150 },
    { linkedExpenseId: "power", date: "2026-11-12", amount: 180 },
    { linkedExpenseId: "power", date: "2026-11-20", amount: 1000, transferId: "internal" }
  ];
  assert.equal(billIncreases([item], history, "2026-11-25")[0].detail.annual, 360);
  assert.equal(billIncreases([{ ...item, billKind: "spending" }], history, "2026-11-25").length, 0);
});

test("a Friday debit limits a transfer until payday and a later dip still constrains it", async () => {
  const { transferTiming } = await import("../src/calc/offsetplanner.js");
  const points = [
    { date:"2026-12-09", balance:7000, events:[] },
    { date:"2026-12-11", balance:2900, events:[{ what:"Insurance", amount:-4100 }] },
    { date:"2026-12-14", balance:8400, events:[] },
    { date:"2026-12-15", balance:6600, events:[] }
  ];
  const forecast = { buffer:1000, points };
  const timing = transferTiming(forecast, 5000, 6000);
  assert.equal(timing.room, 1900);
  assert.equal(timing.first, "2026-12-14");
  assert.equal(timing.debit, "Insurance");
  assert.equal(transferTiming(forecast, 5000, 4000).first, null);
  assert.equal(transferTiming({ ...forecast, unpricedPurchaseBills:[{}] }, 5000, 6000), null);
});
