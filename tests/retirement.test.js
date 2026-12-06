import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fireSettings, simulateRetirementAt, earliestWorkableRetirementAge, fireWealthSplit } from "../src/calc/fire.js";
import { scenarioPlanningAge, setPlanningAge } from "../src/calc/people.js";
import { recalcComputedItems } from "../src/calc/engine.js";
import { retirementInputs } from "../src/calc/retirement.js";
import { drawdownPlan } from "../src/calc/agepension.js";
import { drawdownInputs } from "../src/components/retirement.js";
import { state, setState, migrateState } from "../src/state.js";

// The plan's lever arithmetic rests on fire.js's simulation, given explicit inputs here.
var inp = { currentAge: 40, preservationAge: 60, split: { accessible: 200000, superValue: 300000 }, realReturn: 0.04, annualExpenses: 60000, annualSavings: 40000, superContributions: 20000 };

test("more saving, lower spending, more super and a better return each bring the age forward or leave it", function(){
  var base = earliestWorkableRetirementAge(inp);
  assert.ok(base != null && base > 40 && base < 75);
  var age = function(x){ return earliestWorkableRetirementAge(Object.assign({}, inp, x)); };
  assert.ok(age({ annualSavings: 46000 }) <= base);
  assert.ok(age({ annualExpenses: 54000 }) <= base);
  assert.ok(age({ superContributions: 28500 }) <= base);
  assert.ok(age({ realReturn: 0.05 }) <= base);
  var run = simulateRetirementAt(base, inp);
  assert.equal(run.passes, true);
  assert.equal(simulateRetirementAt(base - 1, inp).passes, false);
});

test("Retirement uses the selected person's birth date or their own saved age", function(){
  const keep = { income: state.income, tax: state.tax, fire: state.fire };
  try {
    state.income = [{ incomeType: "Gross", person: "Alex" }, { incomeType: "Gross", person: "Sam" }];
    state.tax = { settings: { Alex: { dateOfBirth: "1987-11-26" } } };
    state.fire = { person: "Alex", planningAges: { Alex: 41 }, scenarioAgePerson: "Alex" };
    assert.equal(fireSettings("2026-11-25").currentAge, 38);
    assert.equal(fireSettings("2026-11-26").currentAge, 39);
    state.fire.person = "Sam";
    assert.equal(fireSettings("2026-11-26").currentAge, null);
    assert.equal(scenarioPlanningAge(state), 41);
    setPlanningAge(state, "Sam", 43);
    assert.equal(fireSettings("2026-11-26").currentAge, 43);
    assert.equal(scenarioPlanningAge(state), 43);
    setPlanningAge(state, "Sam", null);
    assert.equal(fireSettings("2026-11-26").currentAge, null);
    state.fire.person = "Alex";
    delete state.tax.settings.Alex.dateOfBirth;
    assert.equal(fireSettings("2026-11-26").currentAge, 41);
  } finally { Object.assign(state, keep); }
});

// A rental makes $24,000 less $6,000 in expenses and $6,000 in loan payments.
function rentalHousehold(fn){
  const keep = state;
  try {
    setState(migrateState({
      scenarios: ["Today"], activeScenario: "Today", baselineScenario: "Today", scenarioModel: 2,
      income: [], shared: [], home: { Today: [] },
      projection: { investReturnRate: 0, propertyAppreciationRate: 0, inflationRate: 0 },
      fire: { currentAge: 58, preservationAge: 60 },
      assets: [{ id: "cash", category: "Cash", amount: 18000 }],
      properties: [{ id: "rental", kind: "IP", value: 500000, pmFee: { percent: 0, flat: 0 },
        income: [{ id: "rent", amount: 2000, freq: "Monthly" }],
        expenses: [{ id: "costs", amount: 500, freq: "Monthly" }],
        loans: [{ id: "loan", balance: 120000, rate: 5, termYears: 30, repaymentType: "IO" }] }]
    }));
    recalcComputedItems();
    fn();
  } finally { setState(keep); }
}

test("held investment equity stays outside the retirement pot while net rent funds spending", function(){
  rentalHousehold(function(){
    assert.equal(fireWealthSplit().accessible, 18000);
    const inputs = retirementInputs({ annualExpenses: 20000 });
    const run = simulateRetirementAt(58, inputs);
    assert.equal(run.accessibleAtRetire, 18000);
    assert.equal(run.bridgeNeeded, 16000);
    assert.equal(run.bridgeSurvives, true);
    const drawdown = drawdownPlan(drawdownInputs({ inputs }, run));
    assert.equal(drawdown.rows[0].outside, 10000);
    assert.equal(drawdown.rows[0].income, 20000);
    assert.equal(drawdown.rows[1].outside, 2000);
    assert.equal(drawdown.rows[2].short, 6000);

    const pension = drawdownPlan({ retireAge: 67, preservationAge: 60, annualExpenses: 20000,
      propertyByAge: inputs.propertyByAge }).rows[0];
    const noPropertyPension = drawdownPlan({ retireAge: 67, preservationAge: 60, annualExpenses: 20000 }).rows[0];
    assert.ok(pension.pension < noPropertyPension.pension, "held equity remains assessable for Age Pension");
  });
});

test("a scenario sale credits net proceeds once, at its scheduled age, and ends rent", function(){
  rentalHousehold(function(){
    state.scenarioChanges.Today = [{ id: "sell", kind: "sell", propertyId: "rental", fromYear: 1, sellingCostsPct: 2 }];
    const inputs = retirementInputs({ annualExpenses: 20000 });
    const run = simulateRetirementAt(58, { ...inputs, toAge: 62 });
    assert.equal(run.lastsTo, 62);
    const drawdown = drawdownPlan(drawdownInputs({ inputs }, run));
    assert.equal(drawdown.rows[0].outside, 10000);
    assert.equal(drawdown.rows[1].outside, 360000);
    assert.equal(drawdown.rows[2].outside, 340000);
    assert.equal(run.accessibleAtPreservation, drawdown.rows[1].outside);

    const retiringAfterSale = simulateRetirementAt(60, inputs);
    assert.equal(retiringAfterSale.accessibleAtRetire, 400000, "working savings include rent only while held");
  });
});
