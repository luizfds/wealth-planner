import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { recalcComputedItems, scenarioTotals } from "../src/calc/engine.js";
import { setAmountChange, amountChangeFor } from "../src/calc/scenariochanges.js";
import { scenarioModeName, enterScenarioMode, exitScenarioMode, scenarioModeCandidate,
  scenarioDeltas, scenarioVerdict } from "../src/calc/scenariomode.js";

function withDemo(fn){
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    recalcComputedItems();
    return fn();
  } finally { setState(keep); }
}

test("mode state: only a real non-baseline scenario can be viewed", function(){
  withDemo(function(){
    assert.equal(scenarioModeName(), null);
    assert.equal(scenarioDeltas("2026-12-12"), null, "no deltas out of mode");
    assert.equal(enterScenarioMode("Renting"), null, "the baseline is not a what-if");
    assert.equal(enterScenarioMode("Nope"), null);
    assert.equal(enterScenarioMode("Draft · Buy a house"), null);
    assert.equal(enterScenarioMode("Buy a house"), "Buy a house");
    assert.equal(scenarioModeName(), "Buy a house");
    assert.equal(state.activeScenario, "Buy a house", "Plan's selection agrees with the bar");
    // A name that stops existing is no mode at all, never a ghost.
    state.scenarios = state.scenarios.filter(function(s){ return s !== "Buy a house"; });
    assert.equal(scenarioModeName(), null);
    state.scenarios.push("Buy a house");
    assert.equal(exitScenarioMode(), "Buy a house");
    assert.equal(scenarioModeName(), null);
    assert.equal(state.scenarioMode, null);
  });
});

test("mode candidate: the selected what-if, else the first, else none", function(){
  withDemo(function(){
    assert.equal(scenarioModeCandidate(), "Buy a house");
    state.activeScenario = "Buy an apartment";
    assert.equal(scenarioModeCandidate(), "Buy an apartment");
    state.scenarios = ["Renting"];
    assert.equal(scenarioModeCandidate(), null);
  });
});

test("deltas read the same objects the surfaces render, exact on the demo household", function(){
  withDemo(function(){
    enterScenarioMode("Buy a house");
    var d = scenarioDeltas("2026-12-12");
    assert.equal(d.baseline, "Renting");
    assert.equal(d.scenario, "Buy a house");
    // Money plan a month (scenarioTotals.expensesMonthly both sides).
    assert.equal(d.month.planBase, Math.round(scenarioTotals("Renting").expensesMonthly * 100) / 100);
    assert.equal(d.month.planScen, Math.round(scenarioTotals("Buy a house").expensesMonthly * 100) / 100);
    assert.ok(Math.abs(d.month.planBase - 9097.30) < 0.01, "baseline plan " + d.month.planBase);
    assert.ok(Math.abs(d.month.planScen - 12760.35) < 0.01, "scenario plan " + d.month.planScen);
    assert.ok(Math.abs(d.month.planDelta - 3663.05) < 0.01);
    assert.ok(Math.abs(d.month.leavesBase - 6735.37) < 0.01);
    assert.ok(Math.abs(d.month.leavesScen - 3072.32) < 0.01);
    // Essentials share of take-home.
    assert.ok(Math.abs(d.essentials.shareBase - 0.5014) < 0.0005, "share base " + d.essentials.shareBase);
    assert.ok(Math.abs(d.essentials.shareScen - 0.7328) < 0.0005, "share scen " + d.essentials.shareScen);
    // Tax: the same refund both sides on the demo household — said as no change.
    assert.equal(d.tax.base.total, 2495);
    assert.equal(d.tax.scen.total, 2495);
    assert.deepEqual(d.tax.base.people.map(function(p){ return p.amount; }), [687.74, 1807.26]);
    // Plan: cash lowest and the deposit goal at each surplus. The absolutes
    // drift a little with the wall clock (the demo car's value uses
    // Date.now()), so pin the identity exactly and the size approximately.
    assert.equal(d.plan.cashLowestDelta, d.plan.cashLowestScen - d.plan.cashLowestBase);
    assert.ok(Math.abs(d.plan.cashLowestBase - 154443) < 100, "cash lowest base " + d.plan.cashLowestBase);
    assert.ok(Math.abs(d.plan.cashLowestScen - -120126) < 100, "cash lowest scen " + d.plan.cashLowestScen);
    assert.equal(d.plan.deposit.name, "House deposit");
    assert.equal(d.plan.deposit.base.ym, "2027-11");
    assert.equal(d.plan.deposit.scen.ym, "2028-12");
    // Accounts: net worth in ten years (same wall-clock drift).
    assert.equal(d.accounts.nw10Delta, d.accounts.nw10Scen - d.accounts.nw10Base);
    assert.ok(Math.abs(d.accounts.nw10Base - 2473894) < 100, "nw10 base " + d.accounts.nw10Base);
    assert.ok(Math.abs(d.accounts.nw10Scen - 2478383) < 100, "nw10 scen " + d.accounts.nw10Scen);
    assert.ok(Math.abs(d.accounts.nw10Delta - 4489) < 100, "nw10 delta " + d.accounts.nw10Delta);
    var v = scenarioVerdict(d);
    assert.equal(v.tone, "warn");
    assert.match(v.headline, /Buy a house/);
    assert.match(v.headline, /cash runs out/);
  });
});

test("edit in mode edits the scenario, never baseline data; exit restores baseline exactly", function(){
  withDemo(function(){
    var line = state.shared.find(function(l){ return l && l.id && !l.computed && !l.homeCost; });
    var baselineAmount = line.amount;
    var before = scenarioTotals("Renting").expensesMonthly;
    enterScenarioMode("Buy a house");
    var scenBefore = scenarioTotals("Buy a house").expensesMonthly;
    // The Money delta card's edit: an amount change on the scenario (0005).
    setAmountChange("Buy a house", line.id, baselineAmount + 100, function(){ return "chg-test"; }, state);
    assert.equal(line.amount, baselineAmount, "the household row is untouched");
    assert.equal(amountChangeFor("Buy a house", line.id, state), baselineAmount + 100);
    assert.equal(scenarioTotals("Renting").expensesMonthly, before, "baseline total unchanged");
    assert.ok(scenarioTotals("Buy a house").expensesMonthly > scenBefore, "scenario total moved");
    exitScenarioMode();
    assert.equal(scenarioTotals("Renting").expensesMonthly, before, "baseline exact after exit");
    assert.equal(scenarioDeltas("2026-12-12"), null);
  });
});
