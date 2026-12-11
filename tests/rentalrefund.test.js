import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { computePersonTax, rentalTaxSaving, rentalRefundFor, personTakeHomeParts, scenarioIncomeRows, REFUND_MONTH_DEFAULT, setDeductibleItemsProvider, mlsThresholds } from "../src/calc/tax.js";
import { recalcComputedItems } from "../src/calc/engine.js";
import { monthlyCashFlowForecast } from "../src/calc/cashflow.js";

// v3.145.0: a rental's tax loss comes back in the refund, not the payslip. An invented household.
var SALARY = { id: "s1", what: "Salary", person: "Alex", incomeType: "Gross", amount: 9000, freq: "Monthly", superMode: "On top", sacrificeMode: "none", sacrificeValue: 0 };
function lossMaker(){
  return { id: "r1", what: "9 Sample Ave", kind: "IP", ownership: { Alex: 100 },
    income: [{ what: "Rent", amount: 400, freq: "Weekly" }],
    expenses: [{ what: "Council rates", amount: 900, freq: "Quarterly" }, { what: "Interest", amount: 2600, freq: "Monthly" }],
    loans: [], acquisitionCosts: [], pmFee: { percent: 0, flat: 0 } };
}
function withHousehold(extra, fn){
  var keys = ["income", "properties", "tax", "incomeLog", "taxYears", "assets"];
  var keep = {}; keys.forEach(function(k){ keep[k] = state[k]; });
  try {
    state.income = [Object.assign({}, SALARY)];
    state.properties = [lossMaker()];
    state.assets = [];
    state.incomeLog = [];
    state.tax = Object.assign({}, state.tax, { privateHospitalCover:true, settings: { Alex: { dateOfBirth: "1990-01-01" } } });
    if(extra) extra();
    fn();
  } finally { keys.forEach(function(k){ state[k] = keep[k]; }); recalcComputedItems(); }
}

test("the rental's tax saving comes out of the monthly take-home and lands as a refund; the year adds up", function(){
  withHousehold(null, function(){
    var tax = computePersonTax("Alex");
    const saving = rentalTaxSaving("Alex");
    assert.equal(saving, 4480);
    var parts = personTakeHomeParts("Alex");
    // TX-2: the refund also carries the $1,000 standard deduction's tax saving — $320 at
    // Alex's 32% marginal rate — which settles at lodgement like the rental saving does.
    assert.ok(parts.refund && Math.abs(parts.refund.amount - saving - 320) <= 0.06);
    assert.equal(parts.refund.rental, saving);
    assert.equal(parts.refund.dueMonth, REFUND_MONTH_DEFAULT);
    assert.ok(Math.abs(parts.regularMonthly * 12 + parts.refund.amount - tax.netTakeHome) < 0.01, "the year still adds up");
    recalcComputedItems();
    var net = state.income.find(function(i){ return i.syntheticNetFor === "Alex"; });
    var refund = state.income.find(function(i){ return i.syntheticRefundFor === "Alex"; });
    assert.equal(net.amount, parts.regularMonthly);
    assert.ok(refund && refund.freq === "Yearly" && refund.irregular && refund.computed && refund.incomeType === "Net");
    var rows = scenarioIncomeRows({ scenario: state.activeScenario });
    assert.equal(rows.filter(function(r){ return r.syntheticRefundFor === "Alex"; }).length, 1, "once per scenario, not twice");
  });
});

test("the refund lands in the month the last one was logged", function(){
  withHousehold(function(){ state.incomeLog = [{ id: "l1", target: "refund:Alex", date: "2025-08-14", amount: 2000 }]; }, function(){
    assert.equal(rentalRefundFor("Alex").dueMonth, 8);
  });
});

test("a PAYG withholding variation keeps it in the pay, and the refund row goes", function(){
  withHousehold(function(){ state.tax.settings.Alex.withholdingVariation = true; }, function(){
    assert.equal(rentalRefundFor("Alex"), null);
    recalcComputedItems();
    // TX-2: the rental refund goes, but one settlement row remains — the standard deduction's
    // $320 tax saving still settles at lodgement, carrying no rental saving.
    var refundRows = state.income.filter(function(i){ return i.syntheticRefundFor; });
    assert.equal(refundRows.length, 1);
    assert.ok(Math.abs(refundRows[0].amount - 320) < 0.06);
    var tax = computePersonTax("Alex");
    // TX-2: with a variation the rental saving is in the pay, but the standard deduction's
    // $320 tax saving still settles at lodgement, so the year adds up only with it included.
    var parts = personTakeHomeParts("Alex");
    assert.ok(Math.abs(parts.regularMonthly * 12 + (parts.refund ? parts.refund.amount : 0) - tax.netTakeHome) < 1);
  });
});

test("no rental, or one making a profit: nothing split", function(){
  withHousehold(function(){ state.properties = []; }, function(){ assert.equal(rentalRefundFor("Alex"), null); });
  withHousehold(function(){ state.properties[0].expenses = []; }, function(){ assert.equal(rentalRefundFor("Alex"), null); });
});

function otherTaxItems(){
  state.assets = [{category:"Shares", what:"Example Shares", quantity:100, dividendPerUnit:7, frankedPct:100, person:"Alex"}];
  setDeductibleItemsProvider(() => [{what:"Work tools", amount:1500, freq:"Yearly", deductible:true, deductiblePct:100, deductiblePerson:"Alex"}]);
}

test("dividends and deductions do not turn a saved PAYG variation into extra pay without a rental", async function(){
  const { peopleHtml } = await import("../src/components/people.js");
  try {
    withHousehold(() => { state.properties = []; otherTaxItems(); }, () => {
      const before = personTakeHomeParts("Alex");
      assert.ok(before.refund.amount > 0);
      assert.equal(before.refund.rental, 0);
      assert.equal(rentalTaxSaving("Alex"), 0);
      assert.doesNotMatch(peopleHtml(), /pp-var/);
      state.tax.settings.Alex.withholdingVariation = true;
      assert.deepEqual(personTakeHomeParts("Alex"), before);
      assert.match(peopleHtml(), /Estimated rental tax saving this year is \$0/);
    });
  } finally { setDeductibleItemsProvider(null); }
});

test("PAYG moves only the rental saving into forecast pay and leaves the other lodgement amounts", function(){
  try {
    withHousehold(otherTaxItems, () => {
      const estimate = computePersonTax("Alex");
      const before = personTakeHomeParts("Alex");
      const cashBefore = monthlyCashFlowForecast(12);
      assert.equal(rentalTaxSaving("Alex"), 4480);
      assert.equal(before.refund.rental, 4480);
      assert.ok(before.refund.amount > before.refund.rental);
      state.tax.settings.Alex.withholdingVariation = true;
      const after = personTakeHomeParts("Alex");
      const cashAfter = monthlyCashFlowForecast(12);
      const monthlySaving = after.regularMonthly - before.regularMonthly;
      assert.ok(Math.abs(monthlySaving - 4480 / 12) < 0.01);
      assert.ok(after.refund.amount > 0);
      assert.equal(after.refund.rental, 0);
      assert.ok(Math.abs(cashAfter.baselineNet - cashBefore.baselineNet - monthlySaving) < 0.01);
      const forecastRefund = cashAfter.months.flatMap(m => m.items).filter(e => e.what.includes("tax refund at lodgement"));
      assert.deepEqual(forecastRefund.map(e => e.amount), [after.refund.amount]);
      for(const parts of [before, after]){
        assert.ok(Math.abs(parts.regularMonthly * 12 + parts.refund.amount - estimate.netTakeHome) < 0.01);
      }
      assert.equal(computePersonTax("Alex").totalTax, estimate.totalTax);
    });
  } finally { setDeductibleItemsProvider(null); }
});

test("the rental counterfactual preserves the other person's rental share in a family surcharge tier", function(){
  withHousehold(() => {
    const amount = mlsThresholds(true)[2].from / 2 + 10000;
    state.income = [{...SALARY, amount, freq:"Yearly"}, {...SALARY, id:"s2", person:"Sam", amount, freq:"Yearly"}];
    state.properties.push({...lossMaker(), id:"r2", ownership:{Sam:100}});
    state.tax.privateHospitalCover = false;
    state.tax.familyThresholds = true;
  }, () => {
    const before = computePersonTax("Alex");
    const saving = rentalTaxSaving("Alex");
    state.properties = state.properties.filter(p => p.id !== "r1");
    const withoutAlexRental = computePersonTax("Alex");
    assert.equal(saving, Math.round((withoutAlexRental.totalTax - before.totalTax) * 100) / 100);
    assert.equal(withoutAlexRental.tierIncome - before.tierIncome, 14000);
    assert.notEqual(withoutAlexRental.mlsTier.rate, before.mlsTier.rate);
  });
});

test("Tax → People offers the withholding-variation tick only to someone a rental's loss saves tax for", async function(){
  const { peopleHtml } = await import("../src/components/people.js");
  withHousehold(null, function(){ assert.match(peopleHtml("2026-10-29"), /class="pp-in pp-var" data-pp-person="Alex">/); });
  withHousehold(function(){ state.tax.settings.Alex.withholdingVariation = true; }, function(){ assert.match(peopleHtml("2026-10-29"), /pp-var" data-pp-person="Alex" checked>/); });
  withHousehold(function(){ state.properties = []; }, function(){ assert.doesNotMatch(peopleHtml("2026-10-29"), /pp-var/); });
});

// Item 284 (M8): the SAPTO tick is offered to everyone — unlike the variation tick it is a fact
// about the person, not about a rental — and it names the current year's higher thresholds.
test("Tax → People offers the SAPTO tick to everyone, and it sticks", async function(){
  const { peopleHtml, setPersonField } = await import("../src/components/people.js");
  withHousehold(null, function(){
    assert.match(peopleHtml("2026-10-29"), /class="pp-in pp-sapto" data-pp-person="Alex">/);
    assert.match(peopleHtml("2026-10-29"), /seniors and pensioners tax offset \(SAPTO\)/);
    assert.match(peopleHtml("2026-10-29"), /No levy to \$44,268 as a single/);
  });
  withHousehold(function(){ state.tax.settings.Alex.sapto = true; }, function(){
    assert.match(peopleHtml("2026-10-29"), /pp-sapto" data-pp-person="Alex" checked>/);
  });
  withHousehold(null, function(){
    setPersonField("Alex", "pp-sapto", true);
    assert.equal(state.tax.settings.Alex.sapto, true);
    setPersonField("Alex", "pp-sapto", false);
    assert.equal(state.tax.settings.Alex.sapto, undefined, "unticking deletes the flag, like the variation tick");
  });
});

test("the refund expected for last year is the return as lodged, when it's recorded", async function(){
  const { incomeTargets } = await import("../src/calc/received.js");
  const { todayTaxFy } = await import("../src/calc/tax.js");
  withHousehold(function(){ state.taxYears = Object.assign({}, state.taxYears, { [todayTaxFy() - 1]: { people: {}, lodged: { Alex: { refund: 1234.5 } } } }); }, function(){
    var t = incomeTargets().find(function(x){ return x.key === "refund:Alex"; });
    assert.ok(t && t.yearly === 1234.5 && t.lodged && !t.estimated);
  });
});

test("each pay row's after-tax share adds up to the take-home; a bonus is what it adds", async function(){
  const { personRowsAfterTax } = await import("../src/calc/tax.js");
  withHousehold(function(){
    state.income.push({ id: "a1", what: "Allowance", person: "Alex", incomeType: "Gross", amount: 500, freq: "Monthly", superMode: "On top", sacrificeMode: "none", sacrificeValue: 0 },
      { id: "b1", what: "Bonus", person: "Alex", incomeType: "Gross", amount: 9000, freq: "Yearly", irregular: true, dueMonth: 9, superMode: "On top", sacrificeMode: "none", sacrificeValue: 0 });
  }, function(){
    var by = personRowsAfterTax("Alex"), parts = personTakeHomeParts("Alex");
    assert.ok(Math.abs(by.s1.monthly + by.a1.monthly - parts.regularMonthly) < 0.02, "salary and allowance are the take-home");
    assert.ok(by.a1.monthly > 0 && by.a1.monthly < 500, "the allowance after tax");
    assert.ok(by.b1.oneOff && by.b1.dueMonth === 9 && Math.abs(by.b1.yearly - parts.oneOffs[0].net) < 0.01);
  });
});
