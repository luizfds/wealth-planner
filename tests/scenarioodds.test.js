import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { computeNetWorthSeries, recalcComputedItems, scenarioTotals } from "../src/calc/engine.js";
import { annualSuperContributions } from "../src/calc/tax.js";
import { cashLastsOdds, badStartSeries } from "../src/calc/outcomes.js";
import { compareScenario } from "../src/calc/compare.js";

function household(){
  return migrateState({
    scenarios: ["Today", "Stretched"], baselineScenario: "Today", activeScenario: "Today", scenarioModel: 2,
    projection: { horizonYears: 20, investReturnRate: 7, propertyAppreciationRate: 4, inflationRate: 2.5, incomeGrowthRate: 2.5, realTerms: false, investVolatility: 15 },
    income: [{ id: "pay", what: "Salary", person: "Alex", incomeType: "Gross", amount: 100000, freq: "Yearly" }],
    shared: [{ id: "r", what: "Rent", amount: 550, freq: "Weekly", category: "Housing", homeCost: true }],
    assets: [{ id: "a1", what: "Bank One saver", category: "Cash", amount: 20000 }, { id: "a2", what: "Fern Index Fund", category: "Shares", amount: 30000 }],
    home: { Today: [], Stretched: [] }, purchase: { Today: { enabled: false }, Stretched: { enabled: false } }, invest: { Today: { enabled: false }, Stretched: { enabled: false } },
    // $4,300 a month more: a little short each month, living on what the savings earn — a bad run drains them.
    scenarioChanges: { Stretched: [{ id: "c", kind: "cost", what: "Everything else", amount: 4300, freq: "Monthly", fromYear: 0 }] }
  });
}
function run(fn){ var keep = state; try { setState(household()); recalcComputedItems(); fn(); } finally { setState(keep); } }

test("a scenario with no slack keeps its cash in fewer runs than one with plenty", function(){
  run(function(){
    var plenty = cashLastsOdds("Today", 20), tight = cashLastsOdds("Stretched", 20);
    assert.equal(plenty.ofTen, 10);
    assert.ok(tight.lasted < plenty.lasted, tight.lasted + " < " + plenty.lasted);
    assert.equal(plenty.runs, 60);
    assert.deepEqual(cashLastsOdds("Stretched", 20), tight, "the same seed, the same answer");
  });
});

test("a bad first year lowers year 10, and the steady return comes back after it", function(){
  run(function(){
    var usual = computeNetWorthSeries("Today", 20), bad = badStartSeries("Today", 20);
    assert.ok(bad[1].y < usual[1].y && bad[10].y < usual[10].y);
    // From year 2 the same return: the gap grows only with what the loss would have earned, not by another fall.
    var gap1 = usual[1].y - bad[1].y, gap10 = usual[10].y - bad[10].y;
    assert.ok(gap10 > gap1 && gap10 < gap1 * Math.pow(1.07, 9) * 1.01, gap1 + " → " + gap10);
    var c = compareScenario("Today");
    assert.equal(c.badStart.vsUsual, Math.round(bad[10].y) - Math.round(usual[10].y));
  });
});


test("cash survival excludes property equity and super until funds can be accessed", function(){
  run(function(){
    state.income = [];
    state.shared = [{ id: "c", what: "Living costs", amount: 1000, freq: "Monthly" }];
    state.projection = { investReturnRate: 0, propertyAppreciationRate: 0, inflationRate: 0,
      incomeGrowthRate: 0, investVolatility: 0, propertyVolatility: 0 };
    state.fire = { currentAge: 59, preservationAge: 60 };
    state.assets = [{ id: "cash", what: "Savings", category: "Cash", amount: 60000 }];
    var odds = function(){ return cashLastsOdds("Today", 2, { runs: 4 }).lasted; };
    assert.equal(odds(), 4);

    state.assets = [{ id: "super", what: "Super", category: "Super", amount: 30000 }];
    state.properties = [{ id: "ip", kind: "IP", value: 30000, loans: [], income: [], expenses: [] }];
    assert.equal(computeNetWorthSeries("Today", 2)[0].y, 60000);
    assert.equal(odds(), 0, "preservation age next year cannot repair this year's cash gap");

    state.fire.currentAge = 60;
    assert.equal(odds(), 4, "super can fund spending from preservation age");
    state.fire = {};
    assert.equal(odds(), 0, "super is locked without a planning age");

    state.scenarioChanges.Stretched = [{ id: "sale", kind: "sell", propertyId: "ip", fromYear: 0 }];
    assert.equal(cashLastsOdds("Stretched", 2, { runs: 4 }).lasted, 4, "explicit sale funds spending");
  });
});

// Item 282 (M6): the "cash lasts" odds path used to grow debts at the investment return and
// never add super contributions — the two errors partly cancelled, so no single figure looked
// absurd. A $10,000 card balance against a household whose only loan runs at 20% (an invented
// rate, chosen so the loan rate and the 7% investment return are far apart): cash compounds at
// 7%, the debt at 20%, so year 2 opens at $50,000×1.07 − $10,000×1.20 = $41,500. The old code
// grew the debt at 7% too and opened year 2 at $42,800.
test("cash survival grows debts at the loan rate, not the investment return", function(){
  run(function(){
    state.income = [];
    state.shared = [];
    state.projection = { investReturnRate: 7, propertyAppreciationRate: 0, inflationRate: 0,
      incomeGrowthRate: 0, investVolatility: 0, propertyVolatility: 0 };
    state.assets = [{ id: "cash", what: "Savings", category: "Cash", amount: 50000 }];
    state.debts = [{ id: "card", what: "Card", balance: 10000 }];
    state.properties = [{ id: "home", kind: "PPOR", what: "Home", state: "NSW", value: 800000, purchasePrice: 700000, acquisitionCosts: [], landValue: 0, income: [], expenses: [],
      loans: [{ id: "m", balance: 100000, rate: 20, termYears: 30, repaymentType: "PI", repaymentMode: "auto" }] }];
    var spendable = { debts: 10000, superValue: 0, currentAge: 40, preservationAge: 60 };
    var pts = computeNetWorthSeries("Today", 2, { realTerms: false, spendable: spendable });
    assert.ok(Math.abs(pts[1].lowestSpendable - 40000) < 1, "year 1 opens at cash less the debt: " + pts[1].lowestSpendable);
    assert.ok(Math.abs(pts[2].lowestSpendable - 41500) < 1, "year 2: cash at 7%, debt at 20%: " + pts[2].lowestSpendable);
  });
});

// Item 282 (M6): the super balance in the cash-survival path never grew — the contributions
// M1 added to the portfolio never reached it. A $100,000 salary (SG $12,000, $10,200 after the
// 15% contributions tax) and $50,000 of super, spending exactly the take-home so cash is flat:
// super is still locked in year 1, and opens in year 2 with the first year's contribution in
// it — $60,200, not the $50,000 the old path showed.
test("cash survival counts super contributions once preservation age is reached", function(){
  run(function(){
    state.income = [{ id: "pay", what: "Salary", person: "Alex", incomeType: "Gross", amount: 100000, freq: "Yearly" }];
    state.shared = [];
    state.assets = [{ id: "super", what: "Super", category: "Super", amount: 50000 }];
    state.properties = [];
    state.debts = [];
    state.projection = { investReturnRate: 0, propertyAppreciationRate: 0, inflationRate: 0,
      incomeGrowthRate: 0, investVolatility: 0, propertyVolatility: 0 };
    state.fire = { currentAge: 59, preservationAge: 60 };
    // Spend exactly the take-home, so cash is flat and only super moves.
    var netMonthly = scenarioTotals("Today").netMonthly;
    state.shared = [{ id: "c", what: "Living costs", amount: netMonthly, freq: "Monthly" }];
    assert.ok(Math.abs(annualSuperContributions() - 10200) < 1e-6, "one year's net contribution");
    var spendable = { debts: 0, superValue: 50000, currentAge: 59, preservationAge: 60 };
    var pts = computeNetWorthSeries("Today", 2, { realTerms: false, spendable: spendable });
    assert.ok(Math.abs(pts[1].lowestSpendable - 0) < 1, "super locked in year 1: " + pts[1].lowestSpendable);
    assert.ok(Math.abs(pts[2].lowestSpendable - 60200) < 1, "super opens in year 2 with the contribution in it: " + pts[2].lowestSpendable);
  });
});
