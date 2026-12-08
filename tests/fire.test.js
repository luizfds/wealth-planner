import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { earliestWorkableRetirementAge, simulateRetirementAt, retirementPropertyByAge } from "../src/calc/fire.js";
import { addYearsIso } from "../src/calc/property.js";
import { localDateStr } from "../src/lib/format.js";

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

// Item 283 (M7): after retirement the rent grows with rent growth and the loan repayment stops
// at the loan's end date — the old version held rent flat at today's level and deducted the full
// repayment to age 95 even after the loan was paid off, which understated both.
test("retirement rent grows with rent growth and stops deducting the loan once it ends", () => {
  var keep = state;
  try {
    // An invented IP: $1,000 a week rent, $8,000 a year of costs, a $300,000 P&I loan at 6% over
    // 10 years, settled 4 years ago — so it ends 6 years from today, when the owner is 46.
    var settled = addYearsIso(localDateStr(), -4);
    setState(migrateState({
      scenarios: ["Today"], baselineScenario: "Today", activeScenario: "Today", scenarioModel: 2,
      projection: { horizonYears: 20, investReturnRate: 7, propertyAppreciationRate: 5, inflationRate: 3, incomeGrowthRate: 3, realTerms: true, investVolatility: 12, propertyVolatility: 6 },
      income: [], shared: [], assets: [],
      properties: [{ id: "ip1", kind: "IP", what: "Unit", state: "NSW", value: 700000, purchasePrice: 600000, acquisitionCosts: [], landValue: 400000,
        income: [{ amount: 1000, freq: "Weekly" }], expenses: [{ amount: 8000, freq: "Yearly" }],
        loans: [{ id: "l1", balance: 300000, rate: 6, termYears: 10, repaymentType: "PI", repaymentMode: "auto", settlementDate: settled }] }]
    }));
    var byAge = retirementPropertyByAge(40, "Today", 95);
    // $52,000 rent − $8,000 costs − $39,967.38 a year of repayments ($3,330.62 a month on
    // $300,000 at 6% over 10 years) while the loan runs; $44,000 once it has ended.
    assert.ok(Math.abs(byAge[40].rent - 4032.62) < 0.05, "rent at 40: " + byAge[40].rent);
    assert.ok(Math.abs(byAge[46].rent - byAge[40].rent) < 0.01, "the loan runs through its end date");
    assert.ok(Math.abs(byAge[47].rent - 44000) < 0.01, "no repayment after the loan ends: " + byAge[47].rent);
    // Rent growth: income growth 5% against inflation 3% is ~1.94% real a year.
    state.projection.incomeGrowthRate = 5;
    var grown = retirementPropertyByAge(40, "Today", 95);
    var gross45 = 52000 * Math.pow(1.05 / 1.03, 5);
    assert.ok(Math.abs(grown[45].rent - (gross45 - 8000 - 39967.38)) < 0.05, "rent grows while the loan runs: " + grown[45].rent);
    var gross47 = 52000 * Math.pow(1.05 / 1.03, 7);
    assert.ok(Math.abs(grown[47].rent - (gross47 - 8000)) < 0.05, "rent grows after the loan ends: " + grown[47].rent);
  } finally { setState(keep); }
});

test("a first-year cash shock reaches accessible retirement money without reducing super", () => {
  const opts = { currentAge: 55, preservationAge: 60, split: { accessible: 50000, superValue: 100000 },
    annualExpenses: 10000, annualSavings: 5000, superContributions: 4000, realReturn: 0, propertyByAge: {} };
  const base = simulateRetirementAt(57, opts);
  const trial = simulateRetirementAt(57, { ...opts, firstYearCashAdjustment: -6000 });
  assert.equal(trial.accessibleAtRetire, base.accessibleAtRetire - 6000);
  assert.equal(trial.superAtRetire, base.superAtRetire);
  assert.equal(simulateRetirementAt(55, opts).bridgeSurvives, true);
  assert.equal(simulateRetirementAt(55, { ...opts, firstYearCashAdjustment: -6000 }).bridgeSurvives, false);
  const retired = simulateRetirementAt(60, { ...opts, currentAge: 60, firstYearCashAdjustment: -6000 });
  assert.equal(retired.potAtPreservation, 144000);
});
