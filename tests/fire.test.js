import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { earliestWorkableRetirementAge, simulateRetirementAt } from "../src/calc/fire.js";

const bridge = {
  currentAge: 58, preservationAge: 60, realReturn: 0, annualExpenses: 20000,
  annualSavings: 0, superContributions: 0,
  propertyByAge: { 58: { rent: 2500, proceeds: 0 }, 59: { rent: 0, proceeds: 5000 } }
};

test("super can meet the retirement target while accessible money runs out before 60", () => {
  // Rent and sale proceeds cut the $40,000 bridge to $32,500, still above the $30,000 in cash.
  const run = simulateRetirementAt(58, { ...bridge, split: { accessible: 30000, superValue: 600000 } });
  assert.equal(run.bridgeYears, 2);
  assert.equal(run.bridgeNeeded, 32500);
  assert.equal(run.accessibleAtPreservation, 0);
  assert.equal(run.superAtPreservation, 600000);
  assert.equal(run.targetFI, 500000);
  assert.equal(run.potSustains, true);
  assert.equal(run.bridgeSurvives, false);
  assert.equal(run.passes, false);

  const funded = simulateRetirementAt(58, { ...bridge, split: { accessible: 40000, superValue: 600000 } });
  assert.equal(funded.accessibleAtPreservation, 7500);
  assert.equal(funded.potAtPreservation, 607500);
  assert.equal(funded.passes, true);
});

test("contributions arrive after the working year's return and drawdown starts before the next return", () => {
  const run = simulateRetirementAt(60, {
    currentAge: 59, preservationAge: 60, split: { accessible: 10, superValue: 20 },
    propertyByAge: {}, returns: [0.5, 1], realReturn: 0, annualSavings: 5,
    superContributions: 5, annualExpenses: 60, toAge: 61
  });
  assert.equal(run.accessibleAtRetire, 20);
  assert.equal(run.superAtRetire, 35);
  assert.equal(run.potAtPreservation, 55);
  assert.equal(run.lastsTo, 60, "$55 cannot fund a $60 withdrawal before the year's growth");
});

test("the earliest retirement age has to pass both tests", () => {
  const opts = { ...bridge, currentAge: 57, annualSavings: 10000, propertyByAge: {},
    split: { accessible: 12000, superValue: 600000 } };
  assert.equal(earliestWorkableRetirementAge({ ...opts, maxAge: 58 }), null);
  assert.equal(earliestWorkableRetirementAge({ ...opts, maxAge: 60 }), 59);
});
