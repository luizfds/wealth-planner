import { test } from "node:test";
import assert from "node:assert/strict";
import { cashStressResponses, compareCashStress, savedCashStressRisks } from "../src/calc/cashstress.js";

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

test("suggests the first expense month that preserves the reserve and a sufficient monthly saving", () => {
  const inputs = {
    months: [1, 2, 3, 4].map(month => ({ year: 2027, month, net: 200, items: [] })),
    startCash: 1000, reserveTarget: 800, today: "2027-01-05"
  };
  const changes = { rateRise: 0, incomeChange: 0, incomeStart: 0, expense: 750, expenseMonth: 0 };
  const { trial } = compareCashStress(inputs, changes);
  const options = cashStressResponses(inputs, changes, trial);
  assert.equal(options.monthlyExtra, 350);
  assert.equal(options.improvedLow, 800);
  assert.deepEqual(options.delay, { month: 2, lowest: 850, improvement: 400 });
  const revised = { ...changes, monthlyImprovement: options.monthlyImprovement };
  assert.equal(cashStressResponses(inputs, revised, compareCashStress(inputs, revised).trial), null);
  assert.equal(changes.expenseMonth, 0);
});

test("shows the current reserve gap independently of the month-end improvement", () => {
  const inputs = {
    months: [{ year: 2027, month: 1, net: -100, items: [] }],
    startCash: 750, reserveTarget: 800, today: "2027-01-05"
  };
  const changes = { rateRise: 0, incomeChange: 0, incomeStart: 0, expense: 0, expenseMonth: 0, monthlyImprovement: 20 };
  const options = cashStressResponses(inputs, changes, compareCashStress(inputs, changes).trial);
  assert.equal(options.openingGap, 50);
  assert.equal(options.monthlyExtra, 130);
  assert.equal(options.monthlyImprovement, 150);
  assert.equal(options.delay, null);
});

test("saved risks show the first worsened reserve breach and refresh with cash balances", () => {
  const inputs = {
    months: [1, 2, 3].map(month => ({ year: 2027, month, net: 100, items: [] })),
    startCash: 1000, reserveTarget: 800, today: "2027-01-05"
  };
  const assumptions = { rateRise: 0, incomeChange: 0, incomeStart: 0, expenseMonth: 1 };
  const rows = [
    { ...assumptions, id: "affordable", expense: 200 },
    { ...assumptions, id: "larger", expense: 500 },
    { ...assumptions, id: "earlier", expense: 400, expenseMonth: 0 }
  ];
  const risks = savedCashStressRisks(inputs, rows);
  assert.deepEqual(risks.map(r => [r.row.id, r.month.month, r.month.balance, r.baselineBalance]),
    [["earlier", 1, 700, 1100], ["larger", 2, 700, 1200]]);
  assert.deepEqual(savedCashStressRisks({ ...inputs, startCash: 1300 }, rows), []);
  assert.deepEqual(savedCashStressRisks({ ...inputs, startCash: null }, rows), []);
});
