import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { monthlyCashFlowForecast } from "../src/calc/cashflow.js";

// monthlyCashFlowForecast() is a module-level singleton consumer (imports { state } directly),
// same as calc/engine.js — see engine.test.js's own resetState() for why this resets every field
// it touches rather than constructing a fresh state object.
function resetState(){
  state.scenarios = ["Test"];
  state.baselineScenario = "Test";
  state.activeScenario = "Test";
  state.income = [];
  state.shared = [];
  state.home = { Test: [] };
  state.properties = [];
  state.transactions = [];
}
// The due month one full period from now (1-12) — guaranteed to land inside the 12-month window
// monthlyCashFlowForecast(12) returns starting at the current month, regardless of what "today"
// actually is when the test suite runs.
function nextMonthNum(){
  return (new Date().getMonth() + 1) % 12 + 1;
}

test("monthlyCashFlowForecast smooths plain Monthly items evenly across every month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Rent", amount: 1000, freq: "Monthly" }];
  var forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.baselineNet, 5000);
  assert.equal(forecast.months.length, 12);
  forecast.months.forEach(function(m){
    assert.equal(m.net, 5000);
    assert.equal(m.items.length, 0);
  });
});

test("monthlyCashFlowForecast places an explicit-dueMonth Yearly expense in that month only, full amount", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  var due = nextMonthNum();
  state.shared = [{ id: "s1", what: "House Insurance", amount: 1200, freq: "Yearly", dueMonth: due }];
  var forecast = monthlyCashFlowForecast(12);
  // Smoothed baseline excludes the lumpy item entirely — it's placed at full amount, not averaged.
  assert.equal(forecast.baselineNet, 6000);
  var hitMonths = forecast.months.filter(function(m){ return m.items.length > 0; });
  assert.equal(hitMonths.length, 1);
  assert.equal(hitMonths[0].month, due);
  assert.equal(hitMonths[0].net, 6000 - 1200);
  assert.equal(hitMonths[0].items[0].what, "House Insurance");
  assert.equal(hitMonths[0].items[0].side, "expense");
  // Every other month stays at the plain baseline, unaffected by the one-off.
  forecast.months.filter(function(m){ return m.month !== due; }).forEach(function(m){
    assert.equal(m.net, 6000);
  });
});

test("monthlyCashFlowForecast places a Quarterly item every third month from its due month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Council Rates", amount: 400, freq: "Quarterly", dueMonth: 1 }];
  var forecast = monthlyCashFlowForecast(12);
  var hitMonths = forecast.months.filter(function(m){ return m.items.length > 0; }).map(function(m){ return m.month; });
  // Jan, Apr, Jul, Oct — every 12-month window contains exactly 4 occurrences regardless of
  // which month it starts on.
  assert.equal(hitMonths.length, 4);
  hitMonths.forEach(function(m){ assert.equal((m - 1) % 3, 0); });
});

test("monthlyCashFlowForecast smooths an irregular item into every month regardless of its own frequency", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Extras / Misc", amount: 1200, freq: "Yearly", irregular: true }];
  var forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.reserveExpense, 100); // 1200/yr smoothed to $100/mo
  assert.equal(forecast.baselineNet, 6000 - 100);
  forecast.months.forEach(function(m){
    assert.equal(m.net, 5900);
    assert.equal(m.items.length, 0); // reserve items never appear as a one-off in any month
  });
});

test("monthlyCashFlowForecast falls back to smoothing a Yearly item with no resolvable due month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  // No dueMonth, no id/history/transactions to infer one from.
  state.shared = [{ what: "Something Yearly", amount: 1200, freq: "Yearly" }];
  var forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.baselineNet, 6000 - 100); // smoothed like any other baseline cost
  forecast.months.forEach(function(m){
    assert.equal(m.net, 5900);
    assert.equal(m.items.length, 0);
  });
});

test("monthlyCashFlowForecast infers a Yearly item's due month from its last linked transaction when unset", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Rego", amount: 600, freq: "Yearly" }];
  var due = nextMonthNum();
  var monthStr = (due < 10 ? "0" + due : "" + due);
  state.transactions = [{ date: "2024-" + monthStr + "-10", amount: 600, linkedExpenseId: "s1" }];
  var forecast = monthlyCashFlowForecast(12);
  var hitMonths = forecast.months.filter(function(m){ return m.items.length > 0; });
  assert.equal(hitMonths.length, 1);
  assert.equal(hitMonths[0].month, due);
});

test("monthlyCashFlowForecast doesn't double-count an investment property's rent via its raw income rows", function(){
  resetState();
  // No synthetic "<property> — Rent" row here (that's computed by calc/engine.js's
  // recalcComputedItems(), a separate side-effecting pass) — only the raw p.income row, so this
  // proves collectCashFlowEntries() doesn't also walk p.income directly.
  state.properties = [{ id: "p1", kind: "IP", loans: [], income: [{ what: "Rent", amount: 2000, freq: "Monthly" }], expenses: [] }];
  var forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.baselineNet, 0);
});

test("monthlyCashFlowForecast includes an investment property's lumpy expenses at their due month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  var due = nextMonthNum();
  state.properties = [{
    id: "p1", kind: "IP", loans: [],
    income: [],
    expenses: [{ id: "e1", what: "Property Maintenance", amount: 2000, freq: "Yearly", dueMonth: due }]
  }];
  var forecast = monthlyCashFlowForecast(12);
  var hitMonths = forecast.months.filter(function(m){ return m.items.length > 0; });
  assert.equal(hitMonths.length, 1);
  assert.equal(hitMonths[0].month, due);
  assert.equal(hitMonths[0].items[0].what, "Property Maintenance");
});

test("monthlyCashFlowForecast places a Half-yearly item every sixth month from its due month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Car Insurance", amount: 600, freq: "Half-yearly", dueMonth: 2 }];
  var forecast = monthlyCashFlowForecast(12);
  var hits = forecast.months.filter(function(m){ return m.items.length > 0; });
  // Feb and Aug — every 12-month window contains exactly two occurrences, wherever it starts.
  assert.equal(hits.length, 2);
  hits.forEach(function(m){ assert.equal((m.month - 2) % 6, 0); });
  // Placed at the full bill, not a smoothed sixth of it.
  hits.forEach(function(m){ assert.equal(m.items[0].amount, 600); });
});

test("monthlyCashFlowForecast smooths a Half-yearly item with no resolvable due month", function(){
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [{ id: "s1", what: "Car Insurance", amount: 600, freq: "Half-yearly" }];
  var forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.months.filter(function(m){ return m.items.length > 0; }).length, 0,
    "nothing to anchor on, so it falls back to the smoothed baseline like any other frequency");
});

test("expected spending and the full budget use the same dates and preserve legacy costs", () => {
  resetState();
  state.income = [{ what: "Salary", incomeType: "Net", amount: 3000, freq: "Monthly" }];
  state.shared = [
    { id: "regular", what: "Groceries", amount: 800, expectedSpend: 650, freq: "Monthly" },
    { id: "zero", what: "Classes", amount: 60, expectedSpend: 0, freq: "Monthly" },
    { id: "legacy", what: "Rent", amount: 1200, freq: "Monthly" },
    { id: "pot", what: "Travel", amount: 150, expectedSpend: 0, freq: "Monthly", irregular: true },
    { id: "annual", what: "Annual activities", amount: 400, expectedSpend: 100, freq: "Yearly", dueMonth: nextMonthNum() }
  ];
  const forecast = monthlyCashFlowForecast(12);
  assert.equal(forecast.baselineNet, 1000);
  assert.equal(forecast.reserveExpense, 150);
  assert.equal(forecast.months[1].net, 900);
  assert.equal(forecast.fullBudgetMonths[1].net, 390);
  assert.deepEqual(forecast.months[1].items.map(item => item.amount), [100]);
  assert.deepEqual(forecast.fullBudgetMonths[1].items.map(item => item.amount), [400]);
  assert.equal(state.shared[0].amount, 800);
  assert.equal(state.shared[1].expectedSpend, 0);
});

test("a lower scenario budget caps the expected amount without editing the original line", () => {
  resetState();
  state.scenarios.push("Lean");
  state.home.Lean = [];
  state.shared = [{ id: "classes", amount: 60, expectedSpend: 40, freq: "Monthly", scenarioOverrides: { Lean: 20 } }];
  assert.equal(monthlyCashFlowForecast(1, "Test").baselineNet, -40);
  const lean = monthlyCashFlowForecast(1, "Lean");
  assert.equal(lean.baselineNet, -20);
  assert.equal(lean.fullBudgetMonths, null);
  assert.equal(state.shared[0].expectedSpend, 40);
});

test("a one-period estimate adjusts only its month and keeps the full budget intact", () => {
  resetState();
  const today = new Date();
  const month = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0");
  for(const freq of ["Weekly", "Fortnightly", "Monthly"]){
    const line = { what:"Classes", amount:60, expectedSpend:30, freq };
    state.shared = [line];
    const before = monthlyCashFlowForecast(2);
    line.usageOnce = { month, freq, price:10, quantity:0, kind:"visit" };
    const after = monthlyCashFlowForecast(2);
    assert.equal(after.months[0].net, before.months[0].net + 30);
    assert.deepEqual(after.months[1], before.months[1]);
    assert.deepEqual(after.fullBudgetMonths, before.fullBudgetMonths);
  }
});
