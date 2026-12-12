import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoHousehold } from "../src/calc/demo.js";
import { setState, migrateState, state, defaultState } from "../src/state.js";
import { recalcComputedItems, scenarioTotals, currentScenario } from "../src/calc/engine.js";
import { calculatorSeeds } from "../src/calc/calculatorseeds.js";
import { borrowingPowerProvenance } from "../src/calc/provenance.js";
import { goalEffectContext, goalEffect, goalEffectText } from "../src/calc/goaleffects.js";
import { goalStatus } from "../src/calc/savegoals.js";
import { calcQ, calcToolsHtml, calcSourceHtml, resetCalculatorField,
  borrowingModel, calculatorDecision } from "../src/components/calculators.js";

const TODAY = "2026-12-12";
function clearCalc(){
  Object.values(calcQ).forEach(function(o){
    Object.keys(o).forEach(function(k){ if(k[0] !== "_") o[k] = null; });
  });
}
function loadDemo(){
  setState(migrateState(demoHousehold(TODAY)));
  recalcComputedItems();
  clearCalc();
}

test("V4 slice 5: every calculator seeds from the demo household, labelled", function(){
  loadDemo();
  var html = calcToolsHtml();
  // Borrowing power to the cent (CA-1's sums, unrounded): take-home with rent at 80%,
  // budget + IP running costs, IP loan repayments, the loan's rate.
  assert.equal(calcQ.bp.income, 15864.25);
  assert.equal(calcQ.bp.living, 6886.47);
  assert.equal(calcQ.bp.other, 2210.83);
  assert.equal(calcQ.bp.rate, 6.24);
  assert.equal(calcQ.bp.adults, 2);
  assert.match(html, /your Money plan/);
  assert.match(html, /counted ✓/);
  assert.match(html, /from Accounts/);
  assert.match(html, /Buffer[\s\S]*3\.0%[\s\S]*lender standard/);
  // Stamp duty + LMI from the purchase being modelled; repayments from the real loan.
  assert.deepEqual([calcQ.sd.state, calcQ.sd.price, calcQ.sd.fhb], ["NSW", 1150000, "no"]);
  assert.deepEqual([calcQ.lmi.price, calcQ.lmi.deposit], [1150000, 20]);
  assert.deepEqual([calcQ.rep.loan, calcQ.rep.rate, calcQ.rep.term, calcQ.rep.type],
    [452000, 6.24, 30, "IO"]);
  assert.match(html, /Buy a house scenario/);
  assert.match(html, /Save as goal/);
  assert.match(html, /Open as scenario/);
  assert.match(html, /data-why="borrowing"/);
});

test("V4 slice 5: editing marks changed-from-household; reset returns the seed", function(){
  loadDemo();
  calcToolsHtml();
  calcQ.bp.income = 12000;
  var changed = calcSourceHtml("bp.income");
  assert.match(changed, /Changed from your Money plan \(\$15,864\.25\)/);
  assert.match(changed, /data-cq-reset="bp\.income"/);
  assert.equal(resetCalculatorField("bp.income"), true);
  assert.equal(calcQ.bp.income, 15864.25);
  assert.doesNotMatch(calcSourceHtml("bp.income"), /Changed/);
});

test("V4 slice 5: scenario mode seeds from the what-if and counts its mortgage", function(){
  loadDemo();
  state.scenarioMode = "Buy a house";
  state.activeScenario = "Buy a house";
  var html = calcToolsHtml();
  assert.match(html, /Seeded from Buy a house \(what-if\)/);
  assert.equal(calcQ.bp.living, 4168.13);
  // IP loan $2,210.83 + the what-if's mortgage $5,575.15.
  assert.equal(calcQ.bp.other, 7785.98);
  assert.equal(calcQ.bp.rate, 6.1);
  assert.equal(calcQ.rep.loan, 920000);
  assert.match(html, /Buy a house what-if/);
  state.scenarioMode = null;
});

test("V4 slice 5: an empty household gets blank manual fields, no fake seeds", function(){
  setState(migrateState(defaultState()));
  recalcComputedItems();
  clearCalc();
  var html = calcToolsHtml();
  assert.equal(calcQ.sd.price, null);
  assert.equal(calcQ.lmi.price, null);
  assert.equal(calcQ.rep.loan, null);
  assert.equal(calcQ.bp.income, null);
  assert.match(html, /enter yours/);
  assert.doesNotMatch(html, /750,000|600,000/);
  // The one labelled non-household default: an example rate, said as such.
  assert.match(html, /example rate — enter yours/);
});

test("V4 slice 5: seed builder labels manual and standard sources honestly", function(){
  var seeds = calculatorSeeds({ household: false, purchase: null, loan: null });
  assert.equal(seeds["bp.income"].value, null);
  assert.equal(seeds["bp.income"].kind, "manual");
  assert.equal(seeds["bp.rate"].kind, "standard");
  assert.match(seeds["bp.rate"].source, /example/);
});

test("V4 slice 5: borrowing provenance is the card's own object, stressed rate shown", function(){
  loadDemo();
  calcToolsHtml();
  var model = borrowingModel();
  var prov = borrowingPowerProvenance(model);
  assert.equal(prov.value, model.result.maxLoan);
  assert.equal(prov.value, 823000);
  var spare = prov.rows.find(function(r){ return r.label === "Spare a month"; });
  assert.equal(spare.value, 6766.95);
  assert.equal(Math.round((15864.25 - 6886.47 - 2210.83) * 100) / 100, spare.value);
  var assessed = prov.rows.find(function(r){ return r.label === "Assessed rate"; });
  assert.equal(assessed.value, 9.24);
  assert.match(prov.rows.find(function(r){ return r.label === "Lender buffer"; }).note, /Lender standard/);
  assert.match(prov.rows[0].note, /your Money plan/);
});

test("V4 slice 5: results end in a goal and a scenario, from the same figures", function(){
  loadDemo();
  calcToolsHtml();
  var decision = calculatorDecision("bp");
  assert.equal(decision.goal.target, 823000);
  assert.match(decision.goal.detail, /not an amount you need to save/);
  assert.equal(decision.scenario.price, 1028750); // 823,000 is 80% of the price
  assert.equal(decision.scenario.depositPct, 20);
  assert.equal(calculatorDecision("lmi").goal.target, 230000);
  assert.equal(calculatorDecision("sd").goal.name, "Stamp duty");
  assert.equal(calculatorDecision("rep").goal, null);
  assert.ok(calculatorDecision("rep").scenario.price > 0);
});

test("V4 slice 5: goal-effect maths recomputed by hand from surplus and left", function(){
  loadDemo();
  var surplus = scenarioTotals(currentScenario()).regularNetMonthly;
  var goal = goalStatus(state.savingsGoals[0], TODAY);
  assert.equal(goal.left, 72566);
  var context = goalEffectContext([goal], surplus);
  // Streambox $29/mo: 72,566/(6,735.37−29) − 72,566/6,735.37 months later.
  var effect = goalEffect(context, -29);
  var expected = 72566 / (6735.37 - 29) - 72566 / 6735.37;
  assert.ok(Math.abs(effect.deltaMonths - expected) < 1e-9);
  assert.equal(goalEffectText(effect), "less than a week later");
  // A lever big enough to read in weeks, and one in months.
  assert.match(goalEffectText(goalEffect(context, 500)), /weeks sooner/);
  assert.match(goalEffectText(goalEffect(context, 3000)), /months sooner/);
  // No honest date when the change swallows the surplus, or nothing is tracked.
  assert.equal(goalEffect(context, -7000), null);
  assert.equal(goalEffectContext([{ tracked: false, left: 10 }], 1000), null);
  assert.equal(goalEffectContext([goal], 0), null);
});
