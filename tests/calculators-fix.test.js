import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoHousehold } from "../src/calc/demo.js";
import { setState, migrateState, state } from "../src/state.js";
import { recalcComputedItems, currentScenario } from "../src/calc/engine.js";
import { scenarioIncomeMonthly } from "../src/calc/tax.js";
import { scenarioSharedItems } from "../src/calc/scenariochanges.js";
import { sumField } from "../src/calc/ledger.js";
import { ipProperties, ipExpensesMonthly, ipLoansMonthly } from "../src/calc/property.js";
import { stampDutyFigures, lmiFigures, repaymentFigures, borrowingPower } from "../src/calc/calculators.js";
import { calcQ, calcToolsHtml, calcOutHtml, buyInvestSummaryHtml } from "../src/components/calculators.js";

// The demo household, as the Calculators page sees it (today 2026-12-12). The prefill
// assertions below work the figures out from the same household instead of pinning absolutes,
// so a tax change elsewhere doesn't silently rebase them.
const TODAY = "2026-12-12";
function loadDemo(){
  setState(migrateState(demoHousehold(TODAY)));
  recalcComputedItems();
}
function freshPrefill(){
  calcQ.bp.income = calcQ.bp.living = calcQ.bp.other = calcQ.bp.adults = calcQ.bp.dependants = null;
  delete calcQ.bp._prefill;
}
function expectedPrefill(){
  var cs = currentScenario();
  var ipRent = ipProperties().reduce(function(s, p){ return s + sumField(p.income, "monthly"); }, 0);
  var sharedExcl = sumField(scenarioSharedItems(cs, state).filter(function(l){ return !/\b(loan|mortgage)\b/i.test(String(l.what || "")); }), "monthly");
  return {
    income: Math.round((scenarioIncomeMonthly({ scenario: cs }) - 0.2 * ipRent) * 100) / 100,
    living: Math.round((sharedExcl + ipExpensesMonthly()) * 100) / 100,
    other: Math.round(ipLoansMonthly() * 100) / 100,
    ipRent: ipRent, sharedExcl: sharedExcl
  };
}

test("CA-1: borrowing-power prefill counts investment rent at 80% and the IP's costs", function(){
  loadDemo();
  freshPrefill();
  calcToolsHtml();
  var want = expectedPrefill();
  assert.equal(calcQ.bp.income, want.income, "take-home less 20% of the IP rent");
  assert.equal(calcQ.bp.living, want.living, "budget plus the IP's running costs");
  assert.equal(calcQ.bp.other, want.other, "the IP's loan repayments sit in Other repayments");
  assert.ok(want.ipRent > 0 && want.other > 0, "the demo actually has IP rent and an IP loan to count");
  // The corrected loan is far below the old prefill's (rent in full, no IP costs at all).
  var oldMax = borrowingPower(Math.round(scenarioIncomeMonthly({ scenario: currentScenario() })), Math.round(want.sharedExcl), 0, 6, 30).maxLoan;
  var newMax = borrowingPower(calcQ.bp.income, calcQ.bp.living, calcQ.bp.other, calcQ.bp.rate, calcQ.bp.term).maxLoan;
  assert.ok(newMax <= oldMax - 400000, "corrected max loan " + newMax + " vs old prefill " + oldMax);
  assert.ok(calcOutHtml("bp").includes("$" + new Intl.NumberFormat("en-AU").format(newMax)), "the card shows the corrected loan");
});

test("CA-4: a prefilled field refreshes when the household changes; a typed one doesn't; a cleared one refills", function(){
  loadDemo();
  freshPrefill();
  calcToolsHtml();
  var want = expectedPrefill();
  assert.equal(calcQ.bp.income, want.income);
  // A field the user typed over is left alone when the household changes…
  calcQ.bp.income = 9999;
  state.dependants = 2;
  calcToolsHtml();
  assert.equal(calcQ.bp.income, 9999, "typed income kept");
  assert.equal(calcQ.bp.dependants, 2, "prefilled dependants followed the household");
  // …and a cleared prefilled field is filled again on the next render, not stranded at $0.
  calcQ.bp.income = null;
  state.dependants = 0;
  calcToolsHtml();
  assert.equal(calcQ.bp.income, want.income, "cleared income refilled");
  assert.equal(calcQ.bp.dependants, 0);
});

test("CA-6: NSW stamp duty has Revenue NSW's $20 minimum under $1,600", function(){
  // https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/transfer-duty/understanding-transfer-duty
  assert.deepEqual(stampDutyFigures("NSW", 100, false), { duty: 20, saving: 0 });
  assert.deepEqual(stampDutyFigures("NSW", 1000, false), { duty: 20, saving: 0 });
  assert.deepEqual(stampDutyFigures("NSW", 1599, false), { duty: 20, saving: 0 });
  assert.deepEqual(stampDutyFigures("NSW", 1600, false), { duty: 20, saving: 0 });
  assert.deepEqual(stampDutyFigures("NSW", 0, false), { duty: 0, saving: 0 }, "a $0 price still pays $0");
  assert.deepEqual(stampDutyFigures("NSW", 10000, false), { duty: 125, saving: 0 }, "above the minimum the table rules");
});

test("CA-7: VIC first-home-buyer duty is floored to whole dollars, as the SRO rounds it", function(){
  // https://www.sro.vic.gov.au/buying-property/land-transfer-stamp-duty/concessions-exemptions-and-waivers/first-home-buyers/first-home-buyer-duty-exemption-or-concession
  assert.deepEqual(stampDutyFigures("VIC", 650000, true), { duty: 11356, saving: 22714 });
  assert.deepEqual(stampDutyFigures("VIC", 625000, true), { duty: 5428, saving: 27142 });
  assert.deepEqual(stampDutyFigures("VIC", 675000, true), { duty: 17785, saving: 17785 }, "already whole, unchanged");
});

test("CA-3: the standalone figures refuse nonsense instead of printing it", function(){
  assert.equal(repaymentFigures(-100000, 6, 30, "PI").totalInterest, 0, "a negative loan is $0 of interest, not $100,000");
  assert.equal(repaymentFigures(-100000, 6, 30, "PI").monthly, 0);
  assert.deepEqual(lmiFigures(-500000, 10), { deposit: 0, loan: 0, lvr: 0, lmi: 0, depositFor80: 0 });
  assert.equal(repaymentFigures(600000, 6, 0, "PI").monthly, 3597.3, "term 0 still falls back to 30 years");
});

test("CA-10: with State = Other the stamp-duty card hides the first-home switch and takes a manual duty", function(){
  calcQ.sd.state = "Other";
  calcQ.sd.manualDuty = null;
  var html = calcToolsHtml();
  assert.match(html, /data-cq="sd\.manualDuty"/);
  assert.match(html, /<div class="cq-field cq-field-wide" style="display:none">[\s\S]*?data-cq="sd\.fhb"/, "first-home switch hidden for Other");
  assert.match(calcOutHtml("sd"), /Not worked out for Other — enter the duty above\./);
  calcQ.sd.manualDuty = 12345;
  assert.match(calcOutHtml("sd"), /\$12,345/, "the typed duty is the figure shown");
  assert.match(calcOutHtml("sd"), /as typed/);
  calcQ.sd.state = "NSW";
  calcQ.sd.manualDuty = null;
  html = calcToolsHtml();
  assert.doesNotMatch(html, /<div class="cq-field cq-field-wide" style="display:none">[\s\S]*?data-cq="sd\.fhb"/, "first-home switch back for NSW");
});

test("CA-8: a $0-price purchase shows no upfront-cash figure in its summary", function(){
  loadDemo();
  var was = { purchase: state.purchase, invest: state.invest };
  state.purchase = Object.assign({}, state.purchase, { "Draft · Buy": { enabled: true, price: 0, depositPct: 20, rate: 6, ioRate: 6, termYears: 30, state: "NSW", repaymentType: "PI", otherCosts: [
    { what: "Conveyancing / Legal Fees", amount: 1800 }, { what: "Building & Pest Inspection", amount: 500 }, { what: "Loan Application Fee", amount: 600 },
    { what: "Transfer Fee", amount: 182.73, fee: "transfer" }, { what: "Mortgage Registration Fee", amount: 182.73, fee: "mortgage" }
  ] } });
  state.invest = Object.assign({}, state.invest, { "Draft · Buy": { enabled: false } });
  var sum = buyInvestSummaryHtml("Draft · Buy");
  assert.match(sum, /At settlement<\/small><b>—<\/b>/, "no $3,265 of costs for a home that costs nothing");
  assert.doesNotMatch(sum, /\$3,265/, "the costs-only total isn't shown as a real figure");
  state.purchase = was.purchase; state.invest = was.invest;
});
