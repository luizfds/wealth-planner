import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCashStress } from "../src/calc/cashstress.js";

test("starts income changes in the chosen month and counts an expense once", () => {
  const months = [1, 2, 3, 4].map(month => ({ year: 2027, month, net: 100, items: [] }));
  const { baseline, trial, difference } = compareCashStress({
    months, startCash: 1000, reserveTarget: 800, today: "2027-01-05", loans: [{ balance: 120000 }]
  }, { rateRise: 1, incomeChange: -200, incomeStart: 1, expense: 300, expenseMonth: 2 });
  assert.deepEqual(baseline.months.map(m => m.balance), [1100, 1200, 1300, 1400]);
  assert.deepEqual(trial.months.map(m => m.balance), [1000, 800, 300, 100]);
  assert.deepEqual(compareCashStress({ months, startCash: 1000, loans: [{ balance: 120000 }] },
    { rateRise: 1, incomeChange: -200, incomeStart: 1, expense: 300, expenseMonth: 2 }).monthlyCashAdjustments, [-100, -300, -600, -300]);
  assert.equal(trial.monthsUnderReserve, 2);
  assert.equal(difference, -900);
  assert.ok(months.every(m => m.net === 100));
});

test("an unrecorded balance does not produce a lowest-cash comparison", () => {
  const result = compareCashStress({
    months: [{ year: 2027, month: 1, net: 100 }]
  }, { rateRise: 0, incomeChange: 100, incomeStart: 0, expense: 0, expenseMonth: 0 });
  assert.equal(result.difference, null);
});
