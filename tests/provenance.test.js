import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { netWorthProvenance, keptProvenance, essentialsProvenance, verdictProvenance } from "../src/calc/provenance.js";
import { todayVerdict } from "../src/calc/todayverdict.js";
import { needsTargetFor } from "../src/calc/needstarget.js";

var TODAY = "2026-12-12";
function sumRows(model){
  return Math.round(model.rows.filter(function(r){ return !r.total; })
    .reduce(function(s, r){ return s + (r.value || 0); }, 0) * 100) / 100;
}

test("provenance: net worth groups sum to the headline, tagged by where each came from", function(){
  var list = { total: 673837.71, groups: [
    { key: "cash", label: "Cash", total: 114118.45, rows: [] },
    { key: "invest", label: "Investments", total: 44958.30, rows: [] },
    { key: "super", label: "Super", total: 298955.96, rows: [] },
    { key: "property", label: "Property", total: 646000, rows: [] },
    { key: "other", label: "Other things", total: 21805, rows: [] },
    { key: "debts", label: "Debts", total: -452000, rows: [] } ] };
  var m = netWorthProvenance({ today: TODAY, total: 673837.71, list: list, recordedDates: [TODAY, "2026-11-03"] });
  assert.equal(m.value, 673837.71);
  assert.equal(sumRows(m), m.value);
  assert.deepEqual(m.rows.map(function(r){ return r.source; }),
    ["logged", "estimated", "logged", "estimated", "estimated", "logged", "calculated"]);
  assert.match(m.asOf, /oldest 3 Nov 2026/);
  assert.doesNotMatch(m.asOf, /updated/);
  assert.ok(m.usedIn.some(function(u){ return u.go === "networth"; }));
  assert.match(m.pipQuestion, /net worth \$673,838/);
});

test("provenance: no net worth yet, no sheet; a headline difference is its own row", function(){
  assert.equal(netWorthProvenance({ today: TODAY, total: 0, list: { total: 0, groups: [] } }), null);
  var m = netWorthProvenance({ today: TODAY, total: 1100,
    list: { total: 1000, groups: [{ key: "cash", label: "Cash", total: 1000, rows: [] }] }, recordedDates: [] });
  assert.equal(sumRows(m), 1100);
  assert.match(m.rows[1].label, /Difference to the headline/);
});

test("provenance: kept is money in less spending by class less interest, split by source", function(){
  var reconcile = { moneyIn: 191852.71,
    spending: { needs: 61270.49, wants: 14320.93, other: 0, total: 75591.42 },
    interest: { total: 26529.98, charged: 10000, modelled: 16000, fees: 529.98, repaymentsAsSpending: false },
    kept: 89731.31, missing: { balances: [], months: [] }, complete: true };
  var m = keptProvenance({ window: { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" },
    reconcile: reconcile, today: TODAY });
  assert.equal(m.value, 89731.31);
  assert.equal(sumRows(m), m.value);
  assert.deepEqual(m.rows.map(function(r){ return r.label; }),
    ["Money in", "Essentials", "Lifestyle", "Loan interest charged", "Loan interest worked out", "Loan fees charged", "Kept"]);
  assert.deepEqual(m.rows.map(function(r){ return r.source; }),
    ["logged", "logged", "logged", "imported", "estimated", "imported", "calculated"]);
  assert.match(m.asOf, /^FY25\/26 · 1 Jul 2025 – 30 Jun 2026$/);
  assert.doesNotMatch(m.asOf, /updated/);
});

test("provenance: kept says when the year is incomplete, and is null when nothing was logged", function(){
  var base = { moneyIn: 1000, spending: { needs: 100, wants: 0, other: 0, total: 100 },
    interest: { total: 0, charged: 0, modelled: 0, fees: 0, repaymentsAsSpending: true },
    kept: 900, missing: { balances: ["Everyday — no balance recorded"], months: [{ ym: "2025-08", label: "Aug 2025" }] },
    complete: false };
  var m = keptProvenance({ window: { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" }, reconcile: base, today: TODAY });
  assert.match(m.asOf, /incomplete: nothing logged in Aug 2025; some balances/);
  assert.match(m.note, /already in Spending/);
  var empty = Object.assign({}, base, { moneyIn: 0, spending: { needs: 0, wants: 0, other: 0, total: 0 }, kept: 0 });
  assert.equal(keptProvenance({ window: { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" }, reconcile: empty }), null);
});

test("provenance: Essentials share shows Essentials, take-home, share and target", function(){
  var r = needsTargetFor({ needs: 7938.97, income: 15832.67 }, 50);
  var m = essentialsProvenance({ result: r });
  assert.equal(m.display, "50.1%");
  assert.deepEqual(m.rows.map(function(x){ return x.label; }),
    ["Essentials", "Take-home", "Essentials share", "Your target", "Take-home it would take"]);
  assert.equal(m.rows[0].display, "$7,939/mo");
  assert.equal(m.rows[1].display, "$15,833/mo");
  assert.equal(m.rows[3].display, "50%");
  assert.match(m.rows[4].note, /\$45\/mo more/);
  assert.ok(m.rows.every(function(x){ return x.source === "calculated"; }));
  assert.match(m.asOf, /normal month as planned today/);
  assert.equal(essentialsProvenance({ result: needsTargetFor({ needs: 0, income: 1000 }, 50) }), null);
  assert.equal(essentialsProvenance({ result: needsTargetFor({ needs: 100, income: 0 }, 50) }), null);
});

function verdictInputs(over){
  return Object.assign({ today: TODAY, empty: false, hasIncome: true, overdue: null, urgentTitle: null, urgent: null,
    forecast: { account: "Everyday", buffer: null, below: null, negativeDate: null, payFound: true,
      lowest: { date: "2026-12-20", balance: 1200 }, lowestBeforePay: { date: "2026-12-14", balance: 900 } },
    nextPay: { date: "2026-12-15", what: "Alex's pay" },
    nextBill: { what: "Rent", date: "2026-12-17", amount: 620 } }, over || {});
}

test("provenance: an overdue verdict lists each bill and they sum to its total", function(){
  var inputs = verdictInputs({ overdue: { count: 2, total: 2430.90, oldestDays: 37, bills: [
    { what: "Credit Card payment", due: "2026-12-05", amount: 294.66, daysLate: 7 },
    { what: "Credit Card payment", due: "2026-11-05", amount: 2136.24, daysLate: 37 } ] } });
  var m = verdictProvenance({ verdict: todayVerdict(inputs), inputs: inputs });
  assert.equal(m.value, 2430.90);
  assert.equal(sumRows(m), m.value);
  assert.match(m.rows[0].note, /Due 5 Nov 2026 · 37 days late/);
  assert.match(m.asOf, /As of today, 12 Dec 2026/);
});

test("provenance: fine until payday shows the low point, next bill and payday", function(){
  var inputs = verdictInputs();
  var m = verdictProvenance({ verdict: todayVerdict(inputs), inputs: inputs });
  assert.equal(m.title, "Fine until payday");
  assert.equal(m.display, "15 Dec 2026");
  assert.deepEqual(m.rows.map(function(r){ return r.label; }),
    ["Lowest projected balance before payday", "Next bill", "Payday"]);
  assert.equal(m.rows[0].value, 900);
  assert.equal(m.rows[0].source, "estimated");
});

test("provenance: a dipping forecast shows the low point and buffer, not fine-until", function(){
  var inputs = verdictInputs({ forecast: { account: "Everyday", buffer: 1000,
    below: { date: "2026-12-14", balance: 800 }, negativeDate: null, payFound: true,
    lowest: { date: "2026-12-14", balance: 800 }, lowestBeforePay: { date: "2026-12-14", balance: 800 } } });
  var verdict = todayVerdict(inputs);
  assert.match(verdict.headline, /dips under/);
  var m = verdictProvenance({ verdict: verdict, inputs: inputs });
  assert.equal(m.title, "Cash forecast");
  assert.equal(m.value, 800);
  assert.ok(m.rows.some(function(r){ return r.label === "Buffer you set" && r.value === 1000; }));
});

test("provenance: thin-data and no-cover verdicts offer no sheet", function(){
  var empty = verdictInputs({ empty: true, forecast: null, nextPay: null });
  assert.equal(verdictProvenance({ verdict: todayVerdict(empty), inputs: empty }), null);
  var noPay = verdictInputs({ hasIncome: false, forecast: null, nextPay: null });
  assert.equal(verdictProvenance({ verdict: todayVerdict(noPay), inputs: noPay }), null);
  var unseen = verdictInputs({ forecast: { account: "Everyday", buffer: null, below: null, negativeDate: null,
    payFound: false, lowest: { date: "2026-12-20", balance: 1200 }, lowestBeforePay: null } });
  assert.match(todayVerdict(unseen).headline, /^Payday is/);
  assert.equal(verdictProvenance({ verdict: todayVerdict(unseen), inputs: unseen }), null);
});
