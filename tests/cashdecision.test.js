import { test } from "node:test";
import assert from "node:assert/strict";
import { monthlyGoalScenario, cashDecision } from "../src/calc/cashdecision.js";

test("compares cash reserve protection and the date a lump sum can bring a goal forward", () => {
  const rows = cashDecision({
    amount: 5000, minimum: 22000, reserve: 20000, today: "2026-12-08",
    goal: { left: 7000, monthly: 500 }, mortgage: { balance: 300000, rate: 6, termYears: 30 },
    offset: { net: 270 }
  });
  assert.deepEqual(rows.map(row => [row.kind, row.cash, row.reserveGap]), [
    ["reserve", 22000, 0], ["goal", 17000, 3000], ["debt", 17000, 3000], ["offset", 22000, 0]
  ]);
  assert.equal(rows[1].originalDate, "2028-02");
  assert.equal(rows[1].goalDate, "2027-04");
  assert.ok(rows[2].interest > 0);
});

test("caps commitments at the amount owed or still needed and preserves an unknown forecast", () => {
  const rows = cashDecision({
    amount: 5000, minimum: null, reserve: 1000, today: "2026-12-08",
    goal: { left: 3000, monthly: 0 }, mortgage: { balance: 1000, rate: 5, termYears: 10 }
  });
  assert.equal(rows[1].amount, 3000);
  assert.equal(rows[1].originalDate, null);
  assert.equal(rows[1].goalDate, "2026-12");
  assert.equal(rows[2].amount, 1000);
  assert.ok(rows.every(row => row.cash == null && row.reserveGap == null));
});

test("a savings what-if uses the goal's pace and cannot model an incomplete balance", () => {
  const goal = { tracked:true, missing:[], left:12000, pace:2000 };
  assert.deepEqual(monthlyGoalScenario(goal, 400, "2026-12-14"), {
    baseline:"2027-06", scenario:"2027-05", pace:2000, additional:400
  });
  assert.equal(monthlyGoalScenario({ ...goal, missing:["Saver"] }, 400, "2026-12-14"), null);
  assert.equal(monthlyGoalScenario(goal, 0, "2026-12-14"), null);
});
