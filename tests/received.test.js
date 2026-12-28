import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { incomeTargets, incomeActuals, logIncomeReceived, deleteIncomeReceived, receiptTargets, receivedFor, expectedReceived, salaryForecastReceipts, usualPayoutCreditRatio } from "../src/calc/received.js";
import { localDateStr } from "../src/lib/format.js";

function daysAgo(n){ var d = new Date(Date.parse(localDateStr() + "T00:00:00Z") - n * 86400000); return d.toISOString().slice(0, 10); }

// Income received (v3.46.0), on an invented household: one person's take-home, a Net side income,
// a quarterly bonus marked irregular, a rental paid net of a computed agent fee, and an ETF.
function household(){
  return {
    income: [
      { id: "inc1", what: "Pay", person: "Alex", incomeType: "Gross", amount: 96000, freq: "Yearly" },
      { syntheticNetFor: "Alex", computed: true, what: "Alex — Net income", incomeType: "Net", amount: 6000, freq: "Monthly" },
      { id: "inc2", what: "Tutoring", incomeType: "Net", amount: 100, freq: "Weekly" },
      { id: "inc3", what: "Bonus (net)", incomeType: "Net", amount: 3000, freq: "Yearly", irregular: true },
      { syntheticRentForProperty: "r1", computed: true, what: "9 Sample Ave — Rent", incomeType: "Net", amount: 2000, freq: "Monthly" }
    ],
    properties: [{ id: "r1", what: "9 Sample Ave", kind: "IP", income: [{ what: "Rent", amount: 2000, freq: "Monthly" }],
      expenses: [{ id: "pmFee7", computed: true, what: "Agent fee", amount: 140, freq: "Monthly" }, { what: "Rates", amount: 500, freq: "Quarterly" }] }],
    assets: [{ what: "Cash", category: "Cash" }, { what: "ETFX", category: "Shares", quantity: 200, dividendPerUnit: 1.5, payouts: [] }],
    incomeLog: [],
    yearBasis: "financial"
  };
}
function withState(fn){
  var keys = ["income", "properties", "assets", "incomeLog", "yearBasis"];
  var keep = {};
  keys.forEach(function(k){ keep[k] = state[k]; });
  try { Object.assign(state, household()); fn(); } finally { keys.forEach(function(k){ state[k] = keep[k]; }); }
}

test("a reimbursement included in one salary deposit shares the receipt target and preserves older entries", () => {
  withState(() => {
    state.income.push({ id:"phone",what:"Phone reimbursement",person:"Alex",incomeType:"Net",freq:"Monthly",amount:39,paidWithSalary:true });
    state.incomeLog.push({id:"old-pay",date:"2026-11-20",target:"net:Alex",amount:6000},
      {id:"old-extra",date:"2026-11-20",target:"income:phone",amount:39});
    assert.equal(receiptTargets("2026-11").some(row=>row.key==="income:phone"),false);
    const previous = incomeActuals("2026-11").find(row=>row.key==="net:Alex");
    assert.deepEqual([previous.planned,previous.received,previous.rows.length],[6039,6039,2]);
    const next = logIncomeReceived({ target:"net:Alex",amount:6039,date:"2026-12-20" });
    const current = incomeActuals("2026-12").find(row=>row.key==="net:Alex");
    assert.deepEqual([current.planned,current.received,current.rows[0].id],[6039,6039,next.id]);
    assert.deepEqual(salaryForecastReceipts(state).map(row=>row.amount),[6039,6039]);
    assert.equal(state.incomeLog.find(row=>row.id==="old-extra").target,"income:phone");
  });
});

test("targets: take-home per person, Net rows, rent after the agent's fee, holdings", function(){
  withState(function(){
    var t = incomeTargets();
    assert.deepEqual(t.map(function(x){ return x.key; }), ["net:Alex", "income:inc2", "income:inc3", "rent:r1", "payout:1"]);
    var by = {}; t.forEach(function(x){ by[x.key] = x; });
    assert.equal(by["net:Alex"].monthly, 6000);
    assert.ok(Math.abs(by["income:inc2"].monthly - 100 * 52 / 12) < 1e-9);
    assert.equal(by["rent:r1"].monthly, 1860, "rent less the computed fee, not less the rates");
    assert.equal(by["payout:1"].yearly, 300);
    assert.ok(by["income:inc3"].irregular && by["payout:1"].irregular);
  });
});

test("a regular line is judged on the month, an irregular one on the year", function(){
  withState(function(){
    logIncomeReceived({ target: "net:Alex", amount: 5900, date: "2026-10-02" });
    logIncomeReceived({ target: "net:Alex", amount: 6100, date: "2026-09-30" });
    logIncomeReceived({ target: "income:inc3", amount: 1500, date: "2026-08-15" });
    var rows = incomeActuals("2026-10");
    var net = rows.find(function(r){ return r.key === "net:Alex"; });
    assert.equal(net.received, 5900);
    assert.equal(net.planned, 6000);
    assert.equal(net.period, "this month");
    var bonus = rows.find(function(r){ return r.key === "income:inc3"; });
    assert.equal(bonus.planned, 3000);
    assert.match(bonus.period, /^FY/);
  });
});

test("a distribution is written to the holding's payouts, and deleting it takes it back off", function(){
  withState(function(){
    var rec = logIncomeReceived({ target: "payout:1", amount: 72.5, date: "2026-07-16", what: "Q4 distribution" });
    assert.equal(state.assets[1].payouts.length, 1);
    assert.equal(state.assets[1].payouts[0].cash, 72.5);
    assert.equal(state.incomeLog.length, 0, "not recorded twice");
    assert.equal(receivedFor("payout:1", "2026-07-01", "2027-06-30")[0].amount, 72.5);
    var restore = deleteIncomeReceived(rec.id);
    assert.equal(state.assets[1].payouts.length, 0);
    restore();
    assert.equal(state.assets[1].payouts.length, 1);
  });
});

test("MO-14: a distribution records its franking credit, and the usual ratio comes from past payouts", function(){
  withState(function(){
    logIncomeReceived({ target: "payout:1", amount: 72.5, date: "2026-07-16", credit: 21.75 });
    assert.equal(state.assets[1].payouts[0].credit, 21.75);
    assert.deepEqual(usualPayoutCreditRatio(state.assets[1]), { ratio: 0.3, lastCash: 72.5, lastCredit: 21.75 });
    // Blank credit stays 0 for unfranked income.
    logIncomeReceived({ target: "payout:1", amount: 10, date: "2026-08-16" });
    assert.equal(state.assets[1].payouts[1].credit, 0);
  });
});

test("MO-16: a planned tax refund has a Received target, labelled with its year", function(){
  withState(function(){
    state.income.push({ syntheticRefundFor: "Alex", computed: true, what: "Alex — Tax refund", incomeType: "Net", amount: 1200, freq: "Yearly" });
    var t = incomeTargets().find(function(x){ return x.key === "refund:Alex"; });
    assert.ok(t);
    assert.equal(t.kind, "refund");
    assert.equal(t.yearly, 1200);
    assert.equal(t.monthly, 100);
    assert.match(t.label, /Alex — tax refund \(FY\d{2}\/\d{2}\)/);
  });
});

test("nothing is logged without an amount or a target, and amounts are stored positive", function(){
  withState(function(){
    assert.equal(logIncomeReceived({ target: "net:Alex", amount: 0 }), null);
    assert.equal(logIncomeReceived({ target: "", amount: 10 }), null);
    assert.equal(logIncomeReceived({ target: "payout:9", amount: 10 }), null);
    var r = logIncomeReceived({ target: "rent:r1", amount: -1860, date: "2026-10-05" });
    assert.equal(r.amount, 1860);
    assert.equal(deleteIncomeReceived("nope"), null);
  });
});

// Item 276: the received sheet offers the expected amount, so logging a pay is confirming it.
test("a pay is predicted from the plan's monthly take-home", function(){
  withState(function(){
    assert.deepEqual(expectedReceived("net:Alex"), { amount: 6000, why: "the plan's take-home for the month" });
    assert.deepEqual(expectedReceived("rent:r1"), { amount: 1860, why: "rent less the manager's fee" });
    assert.deepEqual(expectedReceived("income:inc2"), { amount: 100, why: "the line's usual weekly amount" });
    assert.equal(expectedReceived("income:inc3"), null, "an irregular bonus has no usual amount");
    assert.equal(expectedReceived("payout:1"), null, "a distribution has no usual amount");
    assert.equal(expectedReceived("net:Nobody"), null);
  });
});

test("the last two equal pays win over the plan — and only when they are recent", function(){
  withState(function(){
    logIncomeReceived({ target: "net:Alex", amount: 5900, date: daysAgo(14) });
    logIncomeReceived({ target: "net:Alex", amount: 5900, date: daysAgo(28) });
    assert.deepEqual(expectedReceived("net:Alex"), { amount: 5900, why: "what your last two pays were" });
    logIncomeReceived({ target: "net:Alex", amount: 6100, date: daysAgo(1) });
    assert.deepEqual(expectedReceived("net:Alex"), { amount: 6000, why: "the plan's take-home for the month" },
      "pays that disagree say nothing — the plan figure is the offer");
  });
  withState(function(){
    logIncomeReceived({ target: "net:Alex", amount: 5900, date: daysAgo(90) });
    logIncomeReceived({ target: "net:Alex", amount: 5900, date: daysAgo(104) });
    assert.deepEqual(expectedReceived("net:Alex"), { amount: 6000, why: "the plan's take-home for the month" },
      "an agreed pair from three months ago is stale — the plan figure is the offer");
  });
});
