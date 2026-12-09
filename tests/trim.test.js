import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { payPerUseKey, spendingDrift, spendingDriftKey, trimReport, isFlexible, leanLevel, setLeanLevel, leanEffect } from "../src/calc/trim.js";
import { trimHtml } from "../src/components/trim.js";

// Trim (v3.100.0), invented household.
function withBudget(fn){
  var keys = ["shared", "transactions", "scenarios", "activeScenario", "home", "income", "properties", "purchase", "invest"];
  var keep = {}; keys.forEach(function(k){ keep[k] = state[k]; });
  try {
    state.scenarios = ["Now", "Buy"]; state.activeScenario = "Now";
    state.home = { Now: [], Buy: [] }; state.income = []; state.properties = []; state.purchase = {}; state.invest = {};
    state.shared = [
      { id: "tr", what: "Holidays", category: "Travel", classification: "Wants", irregular: true, amount: 6000, freq: "Yearly" },
      { id: "dn", what: "Dinners out", category: "Eating out", classification: "Wants", irregular: true, amount: 120, freq: "Fortnightly" },
      { id: "gr", what: "Groceries", category: "Groceries", classification: "Needs", amount: 200, freq: "Weekly" },
      { id: "st", what: "Stream One", category: "Subscriptions", classification: "Wants", amount: 12, freq: "Monthly" },
      { id: "s1", what: "iCloud", category: "Subscriptions", classification: "Wants", amount: 4.5, freq: "Monthly" },
      { id: "s2", what: "Google One", category: "Subscriptions", classification: "Wants", amount: 3, freq: "Monthly" }
    ];
    state.transactions = [];
    ["2025-10-25", "2025-11-11", "2025-12-11", "2026-01-11", "2026-02-11", "2026-03-11", "2026-04-11", "2026-05-11", "2026-06-11", "2026-07-11", "2026-08-11", "2026-09-11"].forEach(function(d){
      state.transactions.push({ linkedExpenseId: "gr", date: d, amount: 860 }, { linkedExpenseId: "dn", date: d, amount: 40 });
    });
    state.transactions.push({ linkedExpenseId: "tr", date: "2026-04-02", amount: 5800 });
    fn();
  } finally { keys.forEach(function(k){ state[k] = keep[k]; }); }
}

test("budgeted above what's spent, flexible lines, similar subscriptions", function(){
  withBudget(function(){
    var r = trimReport({ today: "2026-10-21" });
    assert.deepEqual(r.over.map(function(x){ return x.what; }), ["Dinners out"], "planned $3,120, spent $480");
    assert.equal(r.over[0].months, 12, "a year logged on the line");
    assert.ok(Math.abs(r.over[0].suggested - r.over[0].actual / 26) < 0.05, "the yearly actual, per fortnight");
    assert.ok(Math.abs(r.over[0].actual - 480) < 10);
    assert.deepEqual(r.flexible.map(function(f){ return f.what; }), ["Holidays", "Dinners out"]);
    assert.ok(!isFlexible(state.shared[2]) && !isFlexible(state.shared[3]), "needs and steady lines aren't flexible until marked");
    state.shared[3].flexible = true;
    assert.ok(isFlexible(state.shared[3]));
    state.shared[0].flexible = false;
    assert.ok(!isFlexible(state.shared[0]), "the person's mark wins");
    assert.deepEqual(r.duplicates.map(function(d){ return d.family; }), ["Cloud storage"]);
  });
});

test("a lean scenario: kept, halved or paused there only, and what it frees", function(){
  withBudget(function(){
    var hol = state.shared[0], din = state.shared[1];
    setLeanLevel(hol, "Buy", "half");
    setLeanLevel(din, "Buy", "pause");
    assert.equal(leanLevel(hol, "Buy"), "half");
    assert.equal(leanLevel(din, "Buy"), "pause");
    assert.equal(leanLevel(hol, "Now"), "keep", "the other scenario is untouched");
    assert.equal(hol.amount, 6000, "the budget itself is untouched");
    var e = leanEffect("Buy", { today: "2026-10-21" });
    assert.equal(e.freedMonthly, Math.round(3000 / 12 + 120 * 26 / 12));
    assert.equal(e.leanMonthly - e.fullMonthly, e.freedMonthly);
    setLeanLevel(hol, "Buy", "keep"); setLeanLevel(din, "Buy", "keep");
    assert.equal(hol.scenarioOverrides, undefined);
    var html = trimHtml(trimReport({ today: "2026-10-21" }), "Buy", "2026-10-21");
    assert.match(html, /Budgeted above what you spend/);
    assert.match(html, /data-trim-level="half" data-trim-line="tr"/);
    assert.match(html, /Similar subscriptions/);
    assert.match(html, /Which lines are flexible\?/);
  });
});

test("new bills compare the cost per charge, with enough recent payments at their cadence", function(){
  const shared = [
    { id: "new", what: "Example service", amount: 35, freq: "Monthly" },
    { id: "rate", what: "Example software", category: "Subscriptions", amount: 30, freq: "Monthly" },
    { id: "annual", what: "Example insurance", amount: 1000, freq: "Yearly", billKind: "bill" }
  ];
  const tx = (id, dates, amount) => dates.map(date => ({ linkedExpenseId: id, date, amount }));
  const state = { shared, transactions: [
    ...tx("new", ["2026-09-02", "2026-10-02"], 35),
    ...tx("rate", ["2026-08-03", "2026-09-03", "2026-10-03"], 37.25),
    ...tx("annual", ["2026-07-01"], 840),
    ...tx("other", ["2025-11-04", "2026-01-04", "2026-10-04"], 500)
  ] };
  const r = trimReport({ state, today: "2026-11-05" });
  assert.deepEqual(r.over, [], "two new charges and one annual renewal cannot justify a cut");
  assert.deepEqual(r.under.map(x => [x.id, x.suggested, x.payments]), [["rate", 37.25, 3]]);
  state.tidyOk = { [spendingDriftKey("rate")]: true };
  assert.deepEqual(spendingDrift(trimReport({ state, today: "2026-11-05" })), [], "Checks respects Keep the plan");
});

test("spending comparisons use completed months for the line and require recent, repeated spending", function(){
  const line = (id, extra) => ({ id, what: id, amount: 100, freq: "Monthly", billKind: "spending", ...extra });
  const state = {
    shared: [line("started", { startDate: "2026-08-15" }), line("sparse"), line("stale"), line("refunds"), line("spike")],
    transactions: []
  };
  const log = (id, dates, amount) => { state.transactions.push(...dates.map(date => ({ linkedExpenseId: id, date, amount }))); };
  log("started", ["2026-08-05", "2026-08-20", "2026-12-02"], 1000);
  log("started", ["2026-09-03", "2026-10-03", "2026-11-03"], 180);
  log("spike", ["2026-09-03", "2026-10-03", "2026-11-03"], 80);
  log("spike", ["2026-10-12"], 400);
  log("sparse", ["2025-12-05", "2026-06-05", "2026-10-05"], 20);
  log("stale", ["2026-06-05", "2026-07-05", "2026-08-05"], 20);
  log("refunds", ["2026-08-05", "2026-09-05", "2026-10-05"], -50);
  const drift = spendingDrift(trimReport({ state, today: "2026-12-05" }));
  assert.deepEqual(drift.map(x => [x.id, x.suggested, x.months, x.monthsSpent]), [["started", 180, 3, 3]]);
});

test("repeated matching debits ask for review instead of increasing the budget", () => {
  const line = { id: "classes", what: "Exercise classes", amount: 30, freq: "Monthly", billKind: "spending" };
  const transactions = ["2026-07-07", "2026-08-07", "2026-09-07", "2026-10-07", "2026-11-07"].flatMap((date, i) =>
    [0, 1].map(copy => ({ id: "x" + i + copy, date, amount: 45, account: "Example account", what: "Example activity", linkedExpenseId: line.id })));
  const report = trimReport({ state: { shared: [line], transactions }, today: "2026-12-05" });
  assert.deepEqual(report.under, []);
  assert.deepEqual(report.reviews.map(row => [row.id, row.count, row.dates]), [["classes", 5, 5]]);
  assert.deepEqual([report.reviews[0].typicalPayment, report.reviews[0].last], [45, "2026-11-07"]);
  const accepted = trimReport({ state: { shared: [line], transactions, tidyOk: { [payPerUseKey(line.id)]: true } }, today: "2026-12-05" });
  assert.deepEqual(spendingDrift(accepted), []);
  assert.deepEqual(accepted.reviews, []);
  assert.equal(line.amount, 30);
  assert.equal(transactions.length, 10);
  const occasional = trimReport({ state: { shared: [line], transactions: transactions.slice(1).filter((_, i) => i < 2 || i % 2 === 0) }, today: "2026-12-05" });
  assert.deepEqual(occasional.reviews, []);
});

test("a proposed increase requires support from recent spending on regular budget lines", () => {
  const shared = [{ id: "supplies", what: "Household supplies", amount: 100, freq: "Monthly", billKind: "spending" }];
  const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11"];
  const transactions = months.map((m, i) => ({ linkedExpenseId: "supplies", date: "2026-" + m + "-15", amount: i < 8 ? 500 : 80 }));
  assert.deepEqual(trimReport({ state: { shared, transactions }, today: "2026-12-05" }).under, []);
  transactions.slice(-3).forEach(row => { row.amount = 175; });
  const [suggestion] = trimReport({ state: { shared, transactions }, today: "2026-12-05" }).under;
  assert.equal(suggestion.suggested, 175);
  assert.equal(suggestion.months, 3);
});

test("costs with a recent gap can prompt a usage review even without matching debits", () => {
  const line = { id: "drop-in", what: "Drop-in activity", amount: 20, freq: "Monthly", billKind: "spending" };
  const transactions = ["2026-07-07", "2026-08-16", "2026-09-12", "2026-10-20"].map((date, i) =>
    ({ id: "drop-in-" + i, date, amount: 100 + 10 * i, linkedExpenseId: line.id }));
  const report = trimReport({ state: { shared: [line], transactions }, today: "2026-12-05" });
  assert.deepEqual(spendingDrift(report), []);
  assert.deepEqual(report.reviews, [{ id: line.id, what: line.what, last: "2026-10-20", typicalPayment: 115 }]);
});
