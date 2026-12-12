import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  bracketDuty, standardStampDuty, calcStampDuty, calcLMI, calcRepaymentMonthly,
  loanRepaymentMonthly, propertyLoanRepaymentMonthly, propertyOffsetTotal,
  propertyIlliquidEquityToday, propertyEquityToday, propertyGearingAnnual,
  propertyCapitalGain, propertyYieldOnCost, propertyLVR, propertyNetLVR, propertiesTotalValue,
  propertiesTotalMortgageBalance, propertiesNetCashFlowMonthly, propertiesWeightedGrossYield,
  scenarioInflatableHomeItems, scenarioInflatableMonthly,
  propertyOwnershipPct, propertyOwnershipTotal, ipOwnershipMismatches, personIpResultAnnual,
  loanRepaymentAccount, homeMortgageBudgetRows
} from "../src/calc/property.js";
import { STAMP_DUTY_BRACKETS, FHB_RULES } from "../src/constants.js";
import { state } from "../src/state.js";

// Minimal fixture shared by the property-level tests below — just enough shape for each function
// under test (income/expenses/loans as plain {amount, freq} ledger items, same as the real app).
function makeProperty(overrides){
  var p = {
    value: 800000,
    purchasePrice: null,
    acquisitionCosts: [],
    income: [{ amount: 600, freq: "Weekly" }],
    expenses: [{ amount: 3000, freq: "Yearly" }],
    loans: [{ balance: 500000, rate: 6, termYears: 30, repaymentType: "PI", repaymentMode: "auto", offsetBalance: 20000 }]
  };
  return Object.assign(p, overrides);
}

test("bracketDuty is $0 at price $0, not a negative top-bracket extrapolation", function(){
  // Regression test: every bracket table's first row starts at from:0, so the original
  // "price > b.from" loop never matched at price===0 and fell through to the highest bracket's
  // formula, producing a large negative number instead of $0.
  assert.equal(bracketDuty(STAMP_DUTY_BRACKETS.NSW, 0), 0);
  assert.equal(bracketDuty(STAMP_DUTY_BRACKETS.VIC, 0), 0);
  assert.equal(standardStampDuty("NSW", 0), 0);
  assert.equal(standardStampDuty("VIC", 0), 0);
});

// Item 254: Revenue NSW's 2026–27 thresholds.
test("standardStampDuty NSW matches the bracket table at known price points", function(){
  assert.ok(Math.abs(standardStampDuty("NSW", 18000) - 225) < 1e-9);
  assert.ok(Math.abs(standardStampDuty("NSW", 500000) - (11602 + 113000 * 0.045)) < 1e-9);
  assert.ok(Math.abs(standardStampDuty("NSW", 700000) - (11602 + 313000 * 0.045)) < 1e-9);
});

test("standardStampDuty VIC switches to the flat-rate formulas above $960k", function(){
  assert.ok(Math.abs(standardStampDuty("VIC", 1500000) - 1500000 * 0.055) < 1e-9);
  assert.ok(Math.abs(standardStampDuty("VIC", 2500000) - (110000 + 500000 * 0.065)) < 1e-9);
});

test("standardStampDuty returns null for an unmodelled state (caller lets the user enter it manually)", function(){
  assert.equal(standardStampDuty("Other", 500000), null);
});

test("calcStampDuty applies the NSW first-home-buyer concession (Duties Act 1997 s78A(2))", function(){
  var rule = FHB_RULES.NSW;
  assert.equal(calcStampDuty("NSW", rule.exemptUpTo, true), 0);
  var standardAtConcessionCap = standardStampDuty("NSW", rule.concessionUpTo);
  assert.ok(Math.abs(calcStampDuty("NSW", rule.concessionUpTo, true) - standardAtConcessionCap) < 1e-9);
  // Revenue NSW worked examples (2026–27 rates): the *concession* tapers, not the duty —
  // Duty = N − [(1,000,000 − V) / 200,000 × D]. The old formula tapered the duty itself and
  // understated each of these (by $2,250 at $900k).
  assert.ok(Math.abs(calcStampDuty("NSW", 850000, true) - 9796.75) < 1e-9);
  assert.ok(Math.abs(calcStampDuty("NSW", 900000, true) - 19593.50) < 1e-9);
  assert.ok(Math.abs(calcStampDuty("NSW", 950000, true) - 29390.25) < 1e-9);
});

// Item 281 (M5): Victoria's principal-place-of-residence concession (SRO Victoria, Duties Act
// 2000 s57JA) — a home to live in valued up to $550,000 pays the lower PPR scale, not the
// general one: 5% instead of 6% on the $130,000–$440,000 slice, then a flat $3,100 off to
// $550,000. It is open to any owner-occupier, not only first home buyers, and it never beats
// the first-home exemption — a first home buyer under $600,000 already pays $0.
test("calcStampDuty applies the VIC PPR concession to a home to live in, up to $550,000", function(){
  // SRO's worked figures: $500,000 pays $21,970 (saving $3,100 on the general $25,070);
  // $550,000 pays $24,970 (saving $3,100 on the general $28,070 — the SRO's Amara example).
  assert.equal(calcStampDuty("VIC", 500000, false, true), 21970);
  assert.equal(calcStampDuty("VIC", 550000, false, true), 24970);
  assert.equal(calcStampDuty("VIC", 400000, false, true), 16370);
  assert.equal(calcStampDuty("VIC", 500000, false, false), 25070, "not a home to live in: the general scale");
  assert.equal(calcStampDuty("VIC", 600000, false, true), 31070, "above $550,000 the general scale applies to the whole value");
  assert.equal(calcStampDuty("VIC", 500000, true, true), 0, "the first-home exemption still beats the PPR scale");
  assert.equal(calcStampDuty("NSW", 500000, false, true), calcStampDuty("NSW", 500000, false, false), "no PPR concession outside Victoria");
});

test("calcStampDuty keeps the VIC first-home-buyer taper (duty × (value − 600,000) ÷ 150,000)", function(){
  // Duties Act 2000 (Vic) s57JA(3) tapers the duty itself, unlike NSW — $700,000 is
  // $37,070 × 100/150 = $24,713.33, and the SRO rounds the concession down to the dollar
  // (CA-7), so the figure is $24,713, not $24,713.33.
  assert.equal(calcStampDuty("VIC", 600000, true), 0);
  assert.equal(calcStampDuty("VIC", 700000, true), 24713);
  assert.ok(Math.abs(calcStampDuty("VIC", 750000, true) - standardStampDuty("VIC", 750000)) < 1e-9);
});

// Item 280: NSW premium transfer duty (Revenue NSW, 2026–27) — $194,137 + 7% over $3,870,000.
test("standardStampDuty NSW applies the premium band above $3,870,000", function(){
  assert.ok(Math.abs(standardStampDuty("NSW", 3870000) - 194137) < 1e-9, "the scale stays continuous across the threshold");
  assert.ok(Math.abs(standardStampDuty("NSW", 4000000) - 203237) < 1e-9, "Revenue NSW's own example");
  assert.ok(Math.abs(standardStampDuty("NSW", 5000000) - 273237) < 1e-9);
  assert.ok(Math.abs(calcStampDuty("NSW", 5000000, false) - 273237) < 1e-9);
});

test("calcLMI is $0 at or under 80% LVR, and scales up with the loan amount above it", function(){
  assert.equal(calcLMI(400000, 0.8), 0);
  assert.equal(calcLMI(400000, 0.75), 0);
  var lmi85 = calcLMI(400000, 0.85);
  var lmi90 = calcLMI(400000, 0.90);
  assert.ok(lmi85 > 0);
  assert.ok(lmi90 > lmi85, "LMI should increase as LVR climbs into a higher band");
});

test("calcRepaymentMonthly at 0% interest is a straight-line division of principal by term", function(){
  assert.equal(calcRepaymentMonthly(360000, 0, 30, "PI"), 1000);
});

test("calcRepaymentMonthly interest-only is exactly one month's simple interest", function(){
  assert.equal(calcRepaymentMonthly(500000, 6, 30, "IO"), 500000 * 0.06 / 12);
});

test("calcRepaymentMonthly P&I matches the standard amortization formula", function(){
  var principal = 500000, annualRatePct = 6, termYears = 30;
  var r = annualRatePct / 100 / 12;
  var n = termYears * 12;
  var expected = principal * r / (1 - Math.pow(1 + r, -n));
  assert.ok(Math.abs(calcRepaymentMonthly(principal, annualRatePct, termYears, "PI") - expected) < 1e-6);
});

test("calcRepaymentMonthly P&I increases monotonically with the interest rate", function(){
  var low = calcRepaymentMonthly(500000, 4, 30, "PI");
  var high = calcRepaymentMonthly(500000, 8, 30, "PI");
  assert.ok(high > low);
});

test("loanRepaymentMonthly in manual mode ignores balance/rate and just converts the entered amount", function(){
  var loan = { repaymentMode: "manual", manualRepaymentAmount: 1000, manualRepaymentFreq: "Monthly", balance: 999999, rate: 99 };
  assert.equal(loanRepaymentMonthly(loan), 1000);
});

test("loanRepaymentMonthly interest-only nets the offset balance off the interest-charged balance", function(){
  var loan = { repaymentType: "IO", repaymentMode: "auto", balance: 500000, rate: 6, offsetBalance: 100000 };
  // (500000 - 100000) * 6% / 12
  assert.ok(Math.abs(loanRepaymentMonthly(loan) - 400000 * 0.06 / 12) < 1e-9);
});

test("loanRepaymentMonthly P&I is unaffected by offset — the bank's fixed repayment doesn't change, only how much of it is interest vs. principal", function(){
  var withoutOffset = loanRepaymentMonthly({ repaymentType: "PI", repaymentMode: "auto", balance: 500000, rate: 6, termYears: 30, offsetBalance: 0 });
  var withOffset = loanRepaymentMonthly({ repaymentType: "PI", repaymentMode: "auto", balance: 500000, rate: 6, termYears: 30, offsetBalance: 100000 });
  assert.equal(withoutOffset, withOffset);
});

test("propertyLoanRepaymentMonthly sums every loan on the property", function(){
  var p = makeProperty({ loans: [
    { repaymentMode: "manual", manualRepaymentAmount: 500, manualRepaymentFreq: "Monthly" },
    { repaymentMode: "manual", manualRepaymentAmount: 700, manualRepaymentFreq: "Monthly" }
  ]});
  assert.equal(propertyLoanRepaymentMonthly(p), 1200);
});

test("propertyOffsetTotal/propertyIlliquidEquityToday/propertyEquityToday split liquid vs. illiquid equity correctly", function(){
  var p = makeProperty();
  assert.equal(propertyOffsetTotal(p), 20000);
  assert.equal(propertyIlliquidEquityToday(p), 800000 - 500000); // value minus FULL balance, offset not netted here
  assert.equal(propertyEquityToday(p), (800000 - 500000) + 20000); // illiquid + offset
});

test("propertyGearingAnnual is annual rent minus annual expenses minus annual loan repayments", function(){
  var p = makeProperty({
    income: [{ amount: 600, freq: "Weekly" }],   // $31,200/yr
    expenses: [{ amount: 3000, freq: "Yearly" }], // $3,000/yr
    loans: [{ repaymentMode: "manual", manualRepaymentAmount: 2000, manualRepaymentFreq: "Monthly" }] // $24,000/yr
  });
  assert.ok(Math.abs(propertyGearingAnnual(p) - (31200 - 3000 - 24000)) < 1e-9);
});

test("propertyCapitalGain is null (not $0 or a misleading 100%) when no purchase price is set", function(){
  assert.equal(propertyCapitalGain(makeProperty({ purchasePrice: null })), null);
  assert.equal(propertyCapitalGain(makeProperty({ purchasePrice: 0 })), null);
});

test("propertyCapitalGain is current value minus purchase price + every itemized acquisition cost, as both $ and %", function(){
  var costs = [{ id: "ac1", what: "Stamp duty", amount: 20000 }, { id: "ac2", what: "Legal", amount: 5000 }];
  var gain = propertyCapitalGain(makeProperty({ value: 800000, purchasePrice: 500000, acquisitionCosts: costs }));
  assert.ok(gain);
  assert.equal(gain.gain, 800000 - 525000);
  assert.ok(Math.abs(gain.pct - (275000 / 525000)) < 1e-9);
});

test("propertyCapitalGain can be negative when the property has lost value", function(){
  var gain = propertyCapitalGain(makeProperty({ value: 400000, purchasePrice: 500000, acquisitionCosts: [] }));
  assert.equal(gain.gain, -100000);
  assert.ok(gain.pct < 0);
});

test("propertyYieldOnCost is null with no purchase price, and annual rent / (price + acquisition costs) once set", function(){
  assert.equal(propertyYieldOnCost(makeProperty({ purchasePrice: null })), null);
  var costs = [{ id: "ac1", what: "Stamp duty", amount: 25000 }];
  var p = makeProperty({ income: [{ amount: 600, freq: "Weekly" }], purchasePrice: 500000, acquisitionCosts: costs });
  assert.ok(Math.abs(propertyYieldOnCost(p) - (31200 / 525000)) < 1e-9);
});

test("propertyLVR is gross loan balance over value, not netted against offset, and null with no value set", function(){
  assert.equal(propertyLVR(makeProperty({ value: 0 })), null);
  // offsetBalance:20000 in the fixture must NOT reduce this — LVR is priced off the actual owed
  // balance, same basis as the Usable-equity tile, unlike propertyEquityToday which does net it.
  var p = makeProperty({ value: 800000, loans: [{ balance: 500000, offsetBalance: 20000 }] });
  assert.ok(Math.abs(propertyLVR(p) - (500000 / 800000)) < 1e-9);
});

test("propertyLVR sums every loan's balance against the one property value", function(){
  var p = makeProperty({ value: 1000000, loans: [{ balance: 400000 }, { balance: 200000 }] });
  assert.ok(Math.abs(propertyLVR(p) - 0.6) < 1e-9);
});

// ---- Portfolio-wide aggregates (Properties page's overview panel) — these read state.properties
// directly rather than taking a property argument, so each test sets it up and restores it after.
test("propertiesTotalValue and propertiesTotalMortgageBalance sum across every property, IP and PPOR alike", function(){
  var prev = state.properties;
  state.properties = [
    makeProperty({ kind: "IP", value: 800000, loans: [{ balance: 500000 }] }),
    makeProperty({ kind: "PPOR", value: 900000, loans: [{ balance: 300000 }, { balance: 100000 }] })
  ];
  assert.equal(propertiesTotalValue(), 1700000);
  assert.equal(propertiesTotalMortgageBalance(), 900000);
  state.properties = prev;
});

test("propertiesNetCashFlowMonthly only counts IPs (a PPOR has no rent to be cash flow)", function(){
  var prev = state.properties;
  state.properties = [
    makeProperty({ kind: "IP", income: [{ amount: 600, freq: "Weekly" }], expenses: [{ amount: 3000, freq: "Yearly" }], loans: [] }),
    makeProperty({ kind: "PPOR", income: [{ amount: 10000, freq: "Weekly" }], expenses: [], loans: [] })
  ];
  assert.ok(Math.abs(propertiesNetCashFlowMonthly() - ((31200 - 3000) / 12)) < 1e-9);
  state.properties = prev;
});

test("propertiesWeightedGrossYield is null with no IPs, and value-weighted (not a simple average) across several", function(){
  var prev = state.properties;
  state.properties = [makeProperty({ kind: "PPOR", income: [], value: 900000 })];
  assert.equal(propertiesWeightedGrossYield(), null);
  // Property A: $1,000/wk ($52,000/yr) on $500k = 10.4% yield. Property B: $200/wk ($10,400/yr)
  // on $1,000,000 = 1.04% yield. A simple average would be ~5.7%; weighted by value it should sit
  // much closer to B's low yield, since B's value dominates the pool.
  state.properties = [
    makeProperty({ kind: "IP", value: 500000, income: [{ amount: 1000, freq: "Weekly" }] }),
    makeProperty({ kind: "IP", value: 1000000, income: [{ amount: 200, freq: "Weekly" }] })
  ];
  var expected = (52000 + 10400) / 1500000;
  assert.ok(Math.abs(propertiesWeightedGrossYield() - expected) < 1e-9);
  assert.ok(propertiesWeightedGrossYield() < 0.057);
  state.properties = prev;
});


// ---------------- Which housing rows inflate in the projection ----------------
// The homeLoanRow is the one row whose meaning flips with the scenario's purchase leg, and
// getting that wrong is silent and large — see the function's own comment for the real case.
function withScenario(name, homeRows, purchase, invest, body){
  var savedHome = state.home, savedPurchase = state.purchase, savedInvest = state.invest, savedShared = state.shared;
  state.home = {}; state.home[name] = homeRows;
  state.purchase = {}; state.purchase[name] = purchase;
  state.invest = {}; state.invest[name] = invest;
  state.shared = [];
  try { body(); }
  finally { state.home = savedHome; state.purchase = savedPurchase; state.invest = savedInvest; state.shared = savedShared; }
}
var RENT_ROW = { id: "homeLoanRow", what: "Rent / Home Loan", amount: 810, freq: "Weekly" };
var RATES_ROW = { id: "x1", what: "Council Rates", amount: 600, freq: "Quarterly" };

test("purchase leg off: the homeLoanRow is rent, and it counts", function(){
  // The bug this covers: nothing else in the model paid this row, so a renting scenario's largest
  // expense vanished from the projection entirely.
  withScenario("Renting", [RENT_ROW, RATES_ROW], { enabled: false }, { enabled: false }, function(){
    var items = scenarioInflatableHomeItems("Renting");
    assert.equal(items.length, 2);
    assert.ok(items.some(function(i){ return i.id === "homeLoanRow"; }), "rent must be in the inflatable set");
    assert.ok(Math.abs(scenarioInflatableMonthly("Renting") - (810 * 52 / 12 + 600 * 4 / 12)) < 1e-9);
  });
});

test("purchase leg on: the homeLoanRow is the mortgage, paid by the purchase calculator instead", function(){
  withScenario("Buy", [RENT_ROW, RATES_ROW], { enabled: true }, { enabled: false }, function(){
    var items = scenarioInflatableHomeItems("Buy");
    assert.equal(items.length, 1);
    assert.equal(items[0].id, "x1");
    // Excluded here because computeNetWorthSeries() adds its own amortised repayment — counting
    // both would charge the same housing cost twice.
    assert.ok(Math.abs(scenarioInflatableMonthly("Buy") - 600 * 4 / 12) < 1e-9);
  });
});

test("invest leg beats the purchase leg, so the row counts again", function(){
  // Matches computeNetWorthSeries()'s own precedence: with the invest leg on there is no
  // purchase repayment, so nothing else is paying this row.
  withScenario("Invest", [RENT_ROW], { enabled: true }, { enabled: true }, function(){
    assert.equal(scenarioInflatableHomeItems("Invest").length, 1);
  });
});

test("scenarioInflatableHomeItems never hands back the live array", function(){
  // It's filtered in one branch and not the other — a caller mutating the result must not be
  // able to edit state.home through the unfiltered path.
  withScenario("Renting", [RENT_ROW], { enabled: false }, { enabled: false }, function(){
    var items = scenarioInflatableHomeItems("Renting");
    items.pop();
    assert.equal(state.home.Renting.length, 1);
  });
});

// ---------------- Depreciation (v2.86.0) ----------------

import {
  capitalWorksAnnual, plantDepreciationAnnual, propertyDepreciationAnnual,
  propertyTaxDeductibleResultAnnual, propertyCashResultAnnual, CAPITAL_WORKS_RATE,
  ipNetResultAnnual
} from "../src/calc/property.js";

test("capital works is 2.5% of CONSTRUCTION cost, not the purchase price", function(){
  // Land isn't depreciable. Conflating build cost with purchase price is the commonest way this
  // gets overstated, which is why they're separate fields rather than a percentage of the price.
  assert.equal(CAPITAL_WORKS_RATE, 0.025);
  assert.equal(capitalWorksAnnual({ constructionCost: 400000 }, "2026-09-11"), 10000);
  assert.equal(capitalWorksAnnual({ constructionCost: 0, purchasePrice: 900000 }, "2026-09-11"), 0,
    "no construction cost means no claim, whatever the property is worth");
});

test("the capital works clock stops after 40 years", function(){
  assert.equal(capitalWorksAnnual({ constructionCost: 400000, constructionDate: "2000-01-01" }, "2026-09-11"), 10000);
  assert.equal(capitalWorksAnnual({ constructionCost: 400000, constructionDate: "1980-01-01" }, "2026-09-11"), 0);
  // Right on the boundary.
  assert.equal(capitalWorksAnnual({ constructionCost: 400000, constructionDate: "1986-09-12" }, "2026-09-11"), 10000);
  assert.equal(capitalWorksAnnual({ constructionCost: 400000, constructionDate: "1986-09-10" }, "2026-09-11"), 0);
});

test("an unknown construction date claims the full year", function(){
  // A blank date on a property someone has bothered to enter a construction cost for almost always
  // means "haven't filled this in", not "it's 41 years old".
  assert.equal(capitalWorksAnnual({ constructionCost: 400000, constructionDate: "" }, "2026-09-11"), 10000);
});

test("plant is straight-line over its effective life, defaulting to 10 years", function(){
  assert.equal(plantDepreciationAnnual({ plantValue: 30000, plantEffectiveLife: 10 }), 3000);
  assert.equal(plantDepreciationAnnual({ plantValue: 30000, plantEffectiveLife: 5 }), 6000);
  assert.equal(plantDepreciationAnnual({ plantValue: 30000 }), 3000, "default life");
  assert.equal(plantDepreciationAnnual({ plantValue: 0 }), 0);
  // A zero or missing life would divide by zero; floored at 1.
  assert.equal(plantDepreciationAnnual({ plantValue: 30000, plantEffectiveLife: 0 }), 3000);
});

test("depreciation reduces the TAX result but never the cash result", function(){
  // The whole reason it matters: it's the difference between what a property costs you and what it
  // costs you after tax, and the reason one can be cash-flow negative and still worth holding.
  var property = {
    kind: "IP",
    income: [{ amount: 600, freq: "Weekly" }],
    expenses: [{ amount: 4000, freq: "Yearly" }],
    loans: [{ balance: 500000, rate: 6, offsetBalance: 0, termYears: 30, repaymentType: "PI", repaymentMode: "auto" }],
    constructionCost: 400000,
    plantValue: 30000,
    plantEffectiveLife: 10
  };
  var cash = propertyCashResultAnnual(property);
  var taxed = propertyTaxDeductibleResultAnnual(property);
  assert.equal(propertyDepreciationAnnual(property, "2026-09-11"), 13000);
  assert.ok(Math.abs((cash - taxed) - 13000) < 0.01, "the tax result is lower by exactly the depreciation");
  assert.ok(taxed < cash);
});

test("a property with no depreciation entered behaves exactly as before", function(){
  var property = {
    kind: "IP",
    income: [{ amount: 600, freq: "Weekly" }],
    expenses: [{ amount: 4000, freq: "Yearly" }],
    loans: [{ balance: 500000, rate: 6, offsetBalance: 0, termYears: 30, repaymentType: "PI", repaymentMode: "auto" }]
  };
  assert.equal(propertyDepreciationAnnual(property, "2026-09-11"), 0);
  assert.equal(propertyTaxDeductibleResultAnnual(property), propertyCashResultAnnual(property));
});

// ---------------- Per-property ownership ----------------
// The model this replaced was one percentage per person in state.tax.ipOwnership, multiplied by
// the whole portfolio's result. These tests pin the two things it structurally could not do.

function withProperties(props, body){
  var saved = state.properties;
  state.properties = props;
  try { body(); } finally { state.properties = saved; }
}
function ipWithResult(ownership, rentWeekly){
  return makeProperty({
    kind: "IP", what: "IP", ownership: ownership || {},
    income: [{ amount: rentWeekly == null ? 600 : rentWeekly, freq: "Weekly" }],
    loans: []
  });
}

test("an unset ownership map still means an even split, exactly as the old global default did", function(){
  var p = ipWithResult(null);
  assert.equal(propertyOwnershipPct(p, "Sam", ["Sam", "Alex"]), 50);
  assert.equal(propertyOwnershipPct(p, "Alex", ["Sam", "Alex"]), 50);
  assert.equal(propertyOwnershipTotal(p), null, "null, not 100 — 'not told' is not the same answer as 'told, and it adds up'");
});

test("a person absent from a set map owns none of that property", function(){
  // The case the single global percentage could not express: one spouse's property.
  var p = ipWithResult({ Sam: 100 });
  assert.equal(propertyOwnershipPct(p, "Sam", ["Sam", "Alex"]), 100);
  assert.equal(propertyOwnershipPct(p, "Alex", ["Sam", "Alex"]), 0);
});

test("two properties can be owned differently, and each person's share adds up across them", function(){
  var solo = ipWithResult({ Sam: 100 }, 600);
  var joint = ipWithResult({ Sam: 50, Alex: 50 }, 400);
  withProperties([solo, joint], function(){
    var people = ["Sam", "Alex"];
    var soloResult = propertyTaxDeductibleResultAnnual(solo);
    var jointResult = propertyTaxDeductibleResultAnnual(joint);
    assert.ok(Math.abs(personIpResultAnnual("Sam", people) - (soloResult + jointResult * 0.5)) < 1e-9);
    assert.ok(Math.abs(personIpResultAnnual("Alex", people) - (jointResult * 0.5)) < 1e-9);
    // And the two shares still reconstruct the portfolio total, which is the invariant the old
    // model broke the moment anyone touched a percentage.
    assert.ok(Math.abs(personIpResultAnnual("Sam", people) + personIpResultAnnual("Alex", people) - ipNetResultAnnual()) < 1e-9);
  });
});

test("shares that don't add to 100% are reported, not silently rescaled", function(){
  // The old model's worst failure: both people at 100% deducted the same loss twice with no
  // warning anywhere. The result here is still double-counted — that's the honest consequence of
  // what was entered — but ipOwnershipMismatches() names the property so the UI can say so.
  var p = ipWithResult({ Sam: 100, Alex: 100 });
  withProperties([p], function(){
    assert.equal(propertyOwnershipTotal(p), 200);
    assert.deepEqual(ipOwnershipMismatches(), [p]);
    var people = ["Sam", "Alex"];
    assert.ok(Math.abs(personIpResultAnnual("Sam", people) + personIpResultAnnual("Alex", people) - ipNetResultAnnual() * 2) < 1e-9);
  });
});

test("an even-split property is never flagged as a mismatch", function(){
  withProperties([ipWithResult(null)], function(){
    assert.deepEqual(ipOwnershipMismatches(), [], "'not told' is not the same as 'wrong'");
  });
});

test("a PPOR never reaches the ownership split — it has no taxable result to share", function(){
  var ppor = makeProperty({ kind: "PPOR", ownership: { Sam: 100, Alex: 100 } });
  withProperties([ppor], function(){
    assert.deepEqual(ipOwnershipMismatches(), []);
    assert.equal(personIpResultAnnual("Sam", ["Sam", "Alex"]), 0);
  });
});

// ---------------- Borrowing costs (v3.17.0) ----------------

import { borrowingCostsSchedule, borrowingCostsDeduction, propertyTaxDeductibleResultAnnual as taxResult } from "../src/calc/property.js";

// An invented loan: $9,800 of borrowing costs, settled 15 November 2024. The day-count and the
// rounding rule (the lost cent goes in year one) follow the ATO's deductible borrowing expenses
// calculator, which this schedule was originally checked against.
var EXAMPLE_LOAN = { balance: 0, rate: 0, borrowingCosts: 9800, settlementDate: "2024-11-15" };

test("borrowing costs over $100 are spread over five years by days, exactly as the ATO calculator does", function(){
  var sched = borrowingCostsSchedule(EXAMPLE_LOAN);
  assert.deepEqual(sched.map(function(r){ return r.fy; }), [2024, 2025, 2026, 2027, 2028, 2029]);
  assert.deepEqual(sched.map(function(r){ return r.days; }), [228, 365, 365, 366, 365, 137]);
  // The first year carries the cent lost to rounding, so the schedule adds back to what was paid.
  assert.deepEqual(sched.map(function(r){ return r.amount; }), [1223.66, 1958.93, 1958.93, 1964.29, 1958.93, 735.26]);
  var sum = sched.reduce(function(s, r){ return s + r.amount; }, 0);
  assert.equal(Math.round(sum * 100) / 100, 9800);
});

test("a financial-year window takes exactly that year's line", function(){
  assert.equal(borrowingCostsDeduction(EXAMPLE_LOAN, { start: "2025-07-01", end: "2026-06-30" }), 1958.93);
  assert.equal(borrowingCostsDeduction(EXAMPLE_LOAN, { start: "2030-07-01", end: "2031-06-30" }), 0);
});

test("$100 or less is deducted in full in the year it was paid", function(){
  var small = { borrowingCosts: 100, settlementDate: "2024-11-15" };
  assert.equal(borrowingCostsDeduction(small, { start: "2024-07-01", end: "2025-06-30" }), 100);
  assert.equal(borrowingCostsDeduction(small, { start: "2025-07-01", end: "2026-06-30" }), 0);
});

test("a loan term shorter than five years shortens the spread", function(){
  var short = { borrowingCosts: 3000, settlementDate: "2025-07-01", borrowingTermYears: 3 };
  var sched = borrowingCostsSchedule(short);
  assert.equal(sched.length, 3);
  assert.equal(Math.round(sched.reduce(function(s, r){ return s + r.amount; }, 0) * 100) / 100, 3000);
});

test("nothing is spread without a settlement date to spread it from", function(){
  assert.deepEqual(borrowingCostsSchedule({ borrowingCosts: 5000 }), []);
  assert.deepEqual(borrowingCostsSchedule({ borrowingCosts: 0, settlementDate: "2024-11-15" }), []);
});

test("borrowing costs reduce the property's taxable result, not its cash result", function(){
  var p = { kind: "IP", income: [], expenses: [], loans: [Object.assign({}, EXAMPLE_LOAN)] };
  var without = { kind: "IP", income: [], expenses: [], loans: [{ balance: 0, rate: 0 }] };
  var fy = borrowingCostsDeduction(EXAMPLE_LOAN);
  assert.equal(Math.round((taxResult(without) - taxResult(p)) * 100) / 100, fy);
});

// ---------------- Second-hand plant (v3.18.0) ----------------

import { plantIsClaimable } from "../src/calc/property.js";

test("second-hand plant claims nothing, but keeps its value", function(){
  // A QS report values $12,600 of existing plant on a property bought second-hand. Not claimable by
  // a second owner; the straight-line pool would have deducted $1,260 a year.
  var p = { plantValue: 12600, plantEffectiveLife: 10, plantSecondHand: true };
  assert.equal(plantIsClaimable(p), false);
  assert.equal(plantDepreciationAnnual(p), 0);
  assert.equal(p.plantValue, 12600);
  assert.equal(plantDepreciationAnnual(Object.assign({}, p, { plantSecondHand: false })), 1260);
});

// ---------------- Depreciation for a year, and the QS schedule (v3.19.0) ----------------

import { propertyDepreciationForFy, propertyDepreciationForWindow, fyLabel } from "../src/calc/property.js";

test("a quantity surveyor's schedule is taken verbatim for the years it lists", function(){
  // An invented report: building $2,150 + renovation $750 = $2,900 a year, first year $1,810.
  var p = { purchaseDate: "2024-11-15", plantSecondHand: true, depreciationSchedule: [
    { fy: 2024, capitalWorks: 1810, plant: 0 }, { fy: 2025, capitalWorks: 2900, plant: 0 }, { fy: 2033, capitalWorks: 640, plant: 0 }
  ] };
  assert.deepEqual(propertyDepreciationForFy(p, 2024), { capitalWorks: 1810, plant: 0, source: "schedule" });
  assert.equal(propertyDepreciationForWindow(p, { start: "2025-07-01", end: "2026-06-30" }).total, 2900);
  assert.equal(propertyDepreciationForFy(p, 2033).capitalWorks, 640);
});

test("schedule plant is still zeroed when the plant was second-hand", function(){
  var p = { plantSecondHand: true, depreciationSchedule: [{ fy: 2025, capitalWorks: 3000, plant: 1200 }] };
  assert.equal(propertyDepreciationForFy(p, 2025).plant, 0);
});

test("without a schedule, the first year runs from the purchase date", function(){
  // $118,000 of construction at 2.5% = $2,950 a year; bought 15 Nov 2024 = 228 of 365 days.
  var p = { purchaseDate: "2024-11-15", constructionCost: 118000, constructionDate: "1993-06-01" };
  assert.equal(propertyDepreciationForFy(p, 2024).capitalWorks, Math.round(2950 * 228 / 365 * 100) / 100);
  assert.equal(propertyDepreciationForFy(p, 2025).capitalWorks, 2950);
  assert.equal(propertyDepreciationForFy(p, 2023).capitalWorks, 0, "before it was bought");
});

test("the capital works year that crosses the 40th anniversary is pro-rated", function(){
  // Completed 1 June 1993: the last claimable day is 31 May 2033. FY31/32 is whole, FY32/33 claims
  // 1 Jul 2032 - 31 May 2033 (335 of 365 days), and FY33/34 claims nothing.
  var p = { constructionCost: 100000, constructionDate: "1993-06-01" };
  assert.equal(propertyDepreciationForFy(p, 2031).capitalWorks, 2500);
  assert.equal(propertyDepreciationForFy(p, 2032).capitalWorks, Math.round(2500 * 335 / 365 * 100) / 100);
  assert.equal(propertyDepreciationForFy(p, 2033).capitalWorks, 0);
});

test("a calendar-year window takes half of each financial year it straddles", function(){
  var p = { depreciationSchedule: [{ fy: 2024, capitalWorks: 3650, plant: 0 }, { fy: 2025, capitalWorks: 7300, plant: 0 }] };
  var cal = propertyDepreciationForWindow(p, { start: "2025-01-01", end: "2025-12-31" });
  // 181 days of FY24/25 (Jan-Jun 2025) + 184 of FY25/26 (Jul-Dec 2025).
  assert.equal(cal.capitalWorks, Math.round((3650 * 181 / 365 + 7300 * 184 / 365) * 100) / 100);
  assert.equal(fyLabel(2025), "FY25/26");
});

// ---------------- Capital works off the CGT cost base (v3.20.0) ----------------

import { capitalWorksClaimedToDate } from "../src/calc/property.js";

test("capital works claimed since purchase come off the cost base", function(){
  // Bought 15 Nov 2024 for $540,000 + $29,000 costs; QS schedule FY24/25 $1,810, FY25/26 $2,900,
  // FY26/27 $2,900. On 31 Dec 2026: 1,810 + 2,900 + 2,900 x 184/365.
  var p = { kind: "IP", value: 650000, purchasePrice: 540000, purchaseDate: "2024-11-15",
    acquisitionCosts: [{ amount: 29000 }],
    depreciationSchedule: [{ fy: 2024, capitalWorks: 1810 }, { fy: 2025, capitalWorks: 2900 }, { fy: 2026, capitalWorks: 2900 }] };
  var claimed = Math.round((1810 + 2900 + 2900 * 184 / 365) * 100) / 100;
  assert.equal(capitalWorksClaimedToDate(p, "2026-12-31"), claimed);
  var g = propertyCapitalGain(p, "2026-12-31");
  assert.equal(g.capitalWorksReduction, claimed);
  assert.equal(Math.round(g.costBase * 100) / 100, Math.round((569000 - claimed) * 100) / 100);
  assert.equal(Math.round(g.gain * 100) / 100, Math.round((650000 - 569000 + claimed) * 100) / 100);
  // The growth percentage stays measured against what was actually paid.
  assert.equal(g.pct, g.gain / 569000);
});

test("no reduction before 13 May 1997, or without a purchase date", function(){
  var cw = { constructionCost: 100000, value: 500000, purchasePrice: 200000, acquisitionCosts: [] };
  assert.equal(capitalWorksClaimedToDate(Object.assign({ purchaseDate: "1996-01-01" }, cw), "2026-01-01"), 0);
  assert.equal(capitalWorksClaimedToDate(cw, "2026-01-01"), 0);
});

// ---------------- Borrowing costs written off on payout (v3.27.0) ----------------

test("a loan paid out mid-spread deducts the rest in that financial year", function(){
  // The example loan, refinanced on 1 March 2027: FY24/25-FY25/26 as scheduled, then FY26/27 takes
  // everything left ($9,800 - $1,223.66 - $1,958.93), and nothing after.
  var loan = Object.assign({}, EXAMPLE_LOAN, { endedOn: "2027-03-01" });
  var sched = borrowingCostsSchedule(loan);
  assert.deepEqual(sched.map(function(r){ return r.fy; }), [2024, 2025, 2026]);
  assert.equal(sched[2].amount, Math.round((9800 - 1223.66 - 1958.93) * 100) / 100);
  assert.equal(sched[2].writtenOff, true);
  assert.equal(Math.round(sched.reduce(function(s, r){ return s + r.amount; }, 0) * 100) / 100, 9800);
  assert.equal(borrowingCostsDeduction(loan, { start: "2027-07-01", end: "2028-06-30" }), 0);
});

test("a payout date after the spread has ended changes nothing", function(){
  var loan = Object.assign({}, EXAMPLE_LOAN, { endedOn: "2031-01-01" });
  assert.equal(borrowingCostsSchedule(loan).length, 6);
});

test("LVR net of offset: each loan less what its offset holds, never below nothing", () => {
  const p = { value: 800000, loans: [{ balance: 500000, offsetBalance: 100000 }, { balance: 100000, offsetBalance: 150000 }] };
  assert.equal(propertyLVR(p), 0.75);
  assert.equal(propertyNetLVR(p), 0.5);
  assert.equal(propertyNetLVR({ value: 0, loans: [] }), null);
});

// MO-9/MO-10: a loan repayment is charged to its linked offset account, and the PPOR
// mortgage row carries that account so the by-account panel can show it.
test("loanRepaymentAccount: the linked offset, else the transfer trail, else nothing", function(){
  var loan = { id: "ip-loan", what: "IP loan", rate: 6, termYears: 30, balance: 500000 };
  var st = {
    accounts: [
      { name: "Everyday", type: "everyday" },
      { name: "Offset", type: "offset", link: "offset:ip-loan" },
      { name: "IP loan", type: "loan", link: "loan:ip-loan" }
    ],
    transfers: [{ from: "Everyday", to: "IP loan", date: "2026-11-01", amount: 2000 }],
    properties: [
      { id: "ppor", what: "1 Home St", kind: "PPOR", loans: [{ id: "ppor-loan", what: "Home loan", rate: 6, termYears: 30, balance: 600000, budgetRepayment: true, settlementDate: "2025-01-15" }] }
    ]
  };
  assert.equal(loanRepaymentAccount(loan, st), "Offset", "the linked offset account wins over the transfer trail");
  var noOffset = Object.assign({}, st, { accounts: st.accounts.filter(function(a){ return a.link !== "offset:ip-loan"; }) });
  assert.equal(loanRepaymentAccount(loan, noOffset), "Everyday", "else the most recent transfer into the loan account names the source");
  assert.equal(loanRepaymentAccount(loan, { accounts: [], transfers: [] }), "", "with no trail it says nothing rather than guessing");
  var st3 = Object.assign({}, st, { accounts: [{ name: "Home Offset", type: "offset", link: "offset:ppor-loan" }] });
  var rows = homeMortgageBudgetRows(st3, null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].what, "1 Home St mortgage");
  assert.equal(Math.round(rows[0].amount * 100) / 100, 3597.3);
  assert.equal(rows[0].account, "Home Offset");
});
