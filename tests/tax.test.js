import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { incomeTaxAU, marginalRateAU, medicareLevyAU, currentTaxFy, personSuperRows, maximumSuperBase, statutorySuperGuaranteeRate, superGuaranteeRate, statutoryConcessionalCap } from "../src/calc/tax.js";

// Expected figures pinned to the AU_TAX_BRACKETS table in src/constants.js — update alongside
// it if the brackets are re-indexed for a new financial year.

test("incomeTaxAU is $0 up to the tax-free threshold", function(){
  assert.equal(incomeTaxAU(0), 0);
  assert.equal(incomeTaxAU(18200), 0);
});

test("incomeTaxAU applies each bracket's base + marginal rate at its boundaries", function(){
  // FY24/25 (the 16% table, unchanged in FY25/26).
  assert.ok(Math.abs(incomeTaxAU(45000, 2024) - 4288) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(135000, 2024) - 31288) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(190000, 2024) - 51638) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(200000, 2024) - 56138) < 1e-9);
});

test("incomeTaxAU treats negative/non-numeric input as $0 taxable income", function(){
  assert.equal(incomeTaxAU(-500), 0);
  assert.equal(incomeTaxAU("not a number"), 0);
});

test("marginalRateAU returns the rate for the bracket the income falls in", function(){
  assert.equal(marginalRateAU(10000, 2024), 0);
  assert.equal(marginalRateAU(30000, 2024), 0.16);
  assert.equal(marginalRateAU(100000, 2024), 0.30);
  assert.equal(marginalRateAU(160000, 2024), 0.37);
  assert.equal(marginalRateAU(300000, 2024), 0.45);
});

test("medicareLevyAU shades in between the low-income thresholds, then flat 2%", function(){
  // FY24/25 singles thresholds from the ATO's M1 instructions: $27,222 and $34,027. (The table
  // before v3.25.0 used approximate $26,000/$32,500 figures, which put $30,000 at $400.)
  assert.equal(medicareLevyAU(20000, 2024), 0);
  assert.ok(Math.abs(medicareLevyAU(30000, 2024) - 277.8) < 1e-9);
  assert.ok(Math.abs(medicareLevyAU(40000, 2024) - 800) < 1e-9);
});

// Item 284 (M8): the Medicare levy thresholds for a person entitled to the seniors and
// pensioners tax offset (SAPTO) — ATO, 2025–26: no levy to $44,268, full 2% above $55,335
// (family $61,623); the standard thresholds that year are $28,011 / $35,013. The taper is the
// same 10c shade-in, to the higher full-levy point. (The review's "$43,500" is the 2024–25
// figure, $43,020 — the ATO raised it to $44,268 for 2025–26.)
test("medicareLevyAU uses the SAPTO thresholds for a person entitled to the offset", function(){
  assert.equal(medicareLevyAU(40000, 2025, true), 0, "a $40,000 SAPTO income owes no levy");
  assert.equal(medicareLevyAU(40000, 2025), 800, "the same income without the offset owes the full 2%");
  assert.ok(Math.abs(medicareLevyAU(50000, 2025, true) - 573.20) < 1e-9, "10c over the $44,268 threshold");
  assert.equal(medicareLevyAU(60000, 2025, true), 1200, "above $55,335 the full 2%");
  assert.equal(medicareLevyAU(30000, 2024, true), 0, "2024–25 SAPTO threshold is $43,020");
  assert.ok(Math.abs(medicareLevyAU(44000, 2024, true) - 98) < 1e-9, "10c over the 2024–25 threshold");
});

test("the SAPTO flag on a person moves their levy to the higher thresholds", function(){
  withIncome([grossRow("Sam", 40000)], function(){
    // $40,000 less the $1,000 standard deduction (TX-2, from FY26/27) is $39,000 taxable,
    // so the levy is 2% of $39,000, not of $40,000.
    assert.equal(computePersonTax("Sam").medicare, 780, "no flag: the standard thresholds");
    state.tax.settings.Sam = { sapto: true };
    assert.equal(computePersonTax("Sam").medicare, 0, "flagged: no levy to $44,268");
  });
});

// Item 285 (M9): the 15% rate becomes 14% from 1 July 2027 — Treasury Laws Amendment (More
// Cost of Living Relief) Act 2025, Sch 1 (legislated). Tax on $45,000 is $3,752, $268 less
// than 2026–27's $4,020, and the higher bands' bases move with it.
test("FY2027/28 taxes the $18,201–$45,000 bracket at 14%, not 15%", function(){
  assert.equal(taxTablesFor(2027).brackets[1].rate, 0.14);
  assert.ok(Math.abs(incomeTaxAU(45000, 2027) - 3752) < 1e-9, "$26,800 at 14%");
  assert.ok(Math.abs(incomeTaxAU(45000, 2026) - 4020) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(100000, 2027) - (3752 + 0.30 * 55000)) < 1e-9, "the $268 difference carries above $45,000");
  assert.ok(Math.abs(incomeTaxAU(135000, 2027) - 30752) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(190000, 2027) - 51102) < 1e-9);
});

// Item 286 (M10): Division 293 income is taxable income plus concessional contributions, with
// net investment losses added back (ATO: income for surcharge purposes). The model path used
// to omit the add-back the live path applies, so a negatively-geared scenario near the line
// understated the tax the lodged return would charge. (The review's narrative had the
// direction backwards — the model showed *less* Div 293 tax, not a spurious extra warning —
// but the fix is the same either way: the two paths now agree.)
test("Division 293 adds back a rental loss in model mode, as the lodged return does", function(){
  withIncome([grossRow("Sam", 240000)], function(){
    state.properties = [{ id: "ip", kind: "IP", what: "Unit", state: "NSW", value: 600000, purchasePrice: 500000, acquisitionCosts: [], landValue: 300000,
      income: [], expenses: [{ amount: 15000, freq: "Yearly" }], loans: [], depreciationYearly: 0 }];
    var r = computePersonTax("Sam");
    // Taxable $224,000 ($240,000 − $15,000 loss − $1,000 standard deduction, TX-2); SG
    // $28,800, within the cap. Income for surcharge purposes is $224,000 + $28,800 + $15,000
    // added back = $267,800 — $17,800 over the $250,000 line, so Div 293 is 15% of the
    // $17,800 excess = $2,670. The old model path omitted the add-back and charged 15% of
    // $3,800 = $570.
    assert.equal(r.taxable, 224000);
    assert.equal(r.div293Income, 267800);
    assert.equal(r.div293Tax, 2670);
  });
});

// ---------------- Per-scenario income (v2.79.0) ----------------
//
// An income row can carry the same sparse scenarioOverrides map a shared expense can. The reason
// this needs its own tests rather than reusing resolveSharedAmount's: a Gross row's amount is an
// *input to the tax engine*, so an override has to move the marginal rate, the Medicare levy and
// the SG with it — not just subtract from a total at the end.

import { state } from "../src/state.js";
import {
  scenarioIncomeMonthly, scenarioIncomeRows, computePersonTax, effectiveIncomeItems
} from "../src/calc/tax.js";

function withIncome(rows, body){
  var savedIncome = state.income, savedTax = state.tax, savedProps = state.properties;
  state.income = rows;
  state.tax = { sgRate: 12, settings: {} };
  state.properties = [];
  try { body(); }
  finally { state.income = savedIncome; state.tax = savedTax; state.properties = savedProps; }
}
function grossRow(person, amount, overrides){
  return {
    what: person + " salary", person: person, incomeType: "Gross", amount: amount, freq: "Yearly",
    superMode: "On top", sacrificeMode: "none", scenarioOverrides: overrides
  };
}

test("a Gross row's override moves the tax, not just the total", function(){
  withIncome([grossRow("Sam", 180000, { "Part time": 90000 })], function(){
    var full = computePersonTax("Sam");
    var part = computePersonTax("Sam", { scenario: "Part time" });
    assert.equal(full.gross, 180000);
    assert.equal(part.gross, 90000);
    // Halving the salary must more than halve the tax — that's the whole point of running it
    // through the brackets rather than scaling the net figure.
    assert.ok(part.totalTax < full.totalTax / 2,
      "progressive brackets: " + part.totalTax + " should be well under half of " + full.totalTax);
    assert.ok(part.netTakeHome > full.netTakeHome / 2, "and net take-home more than halves");
  });
});

test("employer super follows the override too", function(){
  withIncome([grossRow("Sam", 180000, { "Part time": 90000 })], function(){
    var full = computePersonTax("Sam");
    var part = computePersonTax("Sam", { scenario: "Part time" });
    assert.ok(Math.abs(part.sg - full.sg / 2) < 1e-6, "SG is a flat rate, so it halves exactly");
  });
});

test("a scenario with no override for a row falls back to its plain amount", function(){
  withIncome([grossRow("Sam", 180000, { "Part time": 90000 })], function(){
    assert.equal(computePersonTax("Sam", { scenario: "Renting" }).gross, 180000);
    assert.equal(computePersonTax("Sam", {}).gross, 180000);
    assert.equal(computePersonTax("Sam").gross, 180000, "no opts at all behaves as before");
  });
});

test("scenarioIncomeMonthly combines typed net rows with recomputed take-home", function(){
  withIncome([
    grossRow("Sam", 120000),
    { what: "Dividends", incomeType: "Net", amount: 500, freq: "Monthly", scenarioOverrides: { Lean: 0 } }
  ], function(){
    var base = scenarioIncomeMonthly({ scenario: "Renting" });
    var lean = scenarioIncomeMonthly({ scenario: "Lean" });
    assert.ok(Math.abs((base - lean) - 500) < 1e-6, "only the dividend row differs");
    // Cent tolerance, not 1e-6: the synthetic row is rounded to cents, same as the stored one
    // recalcComputedItems() writes — deliberately, so the two never disagree by a fraction.
    assert.ok(Math.abs(base - (computePersonTax("Sam").netTakeHome / 12 + 500)) < 0.01);
  });
});

test("scenarioIncomeRows never hands back a live state object it has altered", function(){
  // These are the user's own rows; a caller summing them must not be able to edit their data.
  withIncome([{ what: "Dividends", incomeType: "Net", amount: 500, freq: "Monthly", scenarioOverrides: { Lean: 0 } }], function(){
    var rows = scenarioIncomeRows({ scenario: "Lean" });
    var dividends = rows.find(function(r){ return r.what === "Dividends"; });
    assert.equal(dividends.amount, 0);
    assert.notEqual(dividends, state.income[0], "must be a copy when an override applies");
    assert.equal(state.income[0].amount, 500, "the stored row is untouched");
  });
});

test("scenarioIncomeRows skips state.income's own synthetic rows and emits its own", function(){
  // Otherwise the baseline synthetic row (computed from plain amounts) would be counted alongside
  // the per-scenario one derived from the same gross salary — double-counting an entire income.
  withIncome([
    grossRow("Sam", 120000),
    { what: "Sam — net income", amount: 7000, freq: "Monthly", computed: true, syntheticNetFor: "Sam" }
  ], function(){
    var rows = scenarioIncomeRows({ scenario: "Renting" });
    var forSam = rows.filter(function(r){ return r.syntheticNetFor === "Sam"; });
    assert.equal(forSam.length, 1);
    assert.notEqual(forSam[0].amount, 7000, "recomputed, not the stale stored figure");
  });
});

test("a person who stops working keeps a row, at $0", function(){
  // Dropping the row entirely would make "took the year off" indistinguishable from "this person
  // isn't in the plan", which are different answers.
  withIncome([grossRow("Sam", 120000, { "Year off": 0 })], function(){
    var rows = scenarioIncomeRows({ scenario: "Year off" });
    var sam = rows.find(function(r){ return r.syntheticNetFor === "Sam"; });
    assert.ok(sam, "row still present");
    assert.equal(sam.amount, 0);
    assert.equal(scenarioIncomeMonthly({ scenario: "Year off" }), 0);
  });
});

test("includeRow reaches inside the tax chain, not just its output", function(){
  // The projection uses this to honour endDate. Filtering afterwards would leave a salary that
  // has ended still paying tax, so the remaining income would come out too low.
  withIncome([grossRow("Sam", 120000), grossRow("Alex", 60000)], function(){
    var both = scenarioIncomeMonthly({});
    var samOnly = scenarioIncomeMonthly({ includeRow: function(r){ return r.person !== "Alex"; } });
    assert.ok(samOnly < both);
    assert.ok(Math.abs(samOnly - computePersonTax("Sam").netTakeHome / 12) < 0.01,
      "Alex's row is gone from the tax computation entirely, not netted off afterwards");
  });
});

test("effectiveIncomeItems stays the baseline view", function(){
  // Deliberately unchanged: it's what the Income page's own list and total show, and that page
  // has no scenario selector.
  withIncome([grossRow("Sam", 120000, { Lean: 1 }), { what: "Dividends", incomeType: "Net", amount: 500, freq: "Monthly" }], function(){
    var items = effectiveIncomeItems();
    assert.equal(items.length, 1);
    assert.equal(items[0].what, "Dividends");
  });
});

// ---------------- HELP / HECS (v2.81.0) ----------------

import { helpRepaymentRate, helpRepaymentAnnual, helpNextThreshold } from "../src/calc/tax.js";

test("the HELP rate is a flat percentage of the whole income, not marginal", function(){
  // This is the thing people get wrong about it, and the reason the panel names the next
  // threshold: at $54,435 you repay 1% of all of it, not 1% of the dollar above the threshold.
  // FY24/25, the last year of the flat system.
  assert.equal(helpRepaymentRate(54434, 2024), 0);
  assert.equal(helpRepaymentRate(54435, 2024), 0.01);
  assert.ok(Math.abs(helpRepaymentAnnual(54435, 50000, 2024) - 544.35) < 0.01);
  // One dollar of income either side of a threshold, and the repayment jumps by the whole band.
  assert.equal(helpRepaymentAnnual(54434, 50000, 2024), 0);
});

test("the top band applies to everything above it", function(){
  assert.equal(helpRepaymentRate(159664, 2024), 0.10);
  assert.equal(helpRepaymentRate(1000000, 2024), 0.10);
  assert.equal(helpRepaymentAnnual(200000, 999999, 2024), 20000);
});

test("no balance means no repayment, whatever the income", function(){
  assert.equal(helpRepaymentAnnual(200000, 0), 0);
  assert.equal(helpRepaymentAnnual(200000, null), 0);
});

test("a repayment never exceeds what's left owing", function(){
  // The final year's repayment is whatever remains, not a full year's percentage — without this
  // the app would go on "repaying" a debt that's already cleared.
  assert.equal(helpRepaymentAnnual(200000, 500), 500);
  assert.equal(helpRepaymentAnnual(200000, 25000), 20000, "and is not capped when the balance is larger");
});

test("helpNextThreshold names what crossing it actually costs", function(){
  var next = helpNextThreshold(54000, 2024);
  assert.equal(next.at, 54435);
  assert.equal(next.away, 435);
  // The cost is the jump in the whole-income repayment (1% of $54,435), not the rate difference.
  assert.ok(Math.abs(next.stepCost - 544.35) < 0.01);
  assert.equal(helpNextThreshold(200000, 2024), null, "nothing above the top band");
});

test("repayment income adds back salary sacrifice and ignores a rental loss", function(){
  // The two traps: sacrificing into super does NOT reduce what you repay, and neither does
  // negative gearing. Both reduce taxable income, so inferring the repayment from that figure
  // understates it — which is exactly why this is computed and shown separately.
  withIncome([grossRow("Sam", 120000)], function(){
    state.tax.settings.Sam = { superSacrificeAnnual: 20000, concessionalCap: 30000, carryForward: 5000, helpBalance: 50000 };
    var t = computePersonTax("Sam", { fy: 2024 });
    assert.ok(t.taxable < 120000, "sacrifice reduced taxable income");
    assert.equal(t.repaymentIncome, 120000, "but not repayment income");
    assert.ok(Math.abs(t.helpRepayment - 120000 * helpRepaymentRate(120000, 2024)) < 0.01);
  });
});

test("a HELP repayment comes out of take-home but is not counted as tax", function(){
  // It's a debt repayment, not a tax: folding it into totalTax would overstate the effective rate.
  // It still leaves the same pay, so every net figure downstream has to see it.
  withIncome([grossRow("Sam", 120000)], function(){
    state.tax.settings.Sam = { superSacrificeAnnual: 0, concessionalCap: 30000, carryForward: 0, helpBalance: 0 };
    var without = computePersonTax("Sam");
    state.tax.settings.Sam.helpBalance = 50000;
    var withDebt = computePersonTax("Sam");
    assert.equal(withDebt.totalTax, without.totalTax, "tax is unchanged");
    assert.equal(withDebt.effectiveRate, without.effectiveRate, "and so is the effective tax rate");
    assert.ok(Math.abs((without.netTakeHome - withDebt.netTakeHome) - withDebt.helpRepayment) < 0.01,
      "take-home drops by exactly the repayment");
    assert.equal(withDebt.helpBalanceAfter, 50000 - withDebt.helpRepayment);
  });
});

test("a person with no HELP settings behaves exactly as before", function(){
  withIncome([grossRow("Sam", 120000)], function(){
    delete state.tax.settings.Sam;
    var t = computePersonTax("Sam");
    assert.equal(t.helpBalance, 0);
    assert.equal(t.helpRepayment, 0);
    assert.equal(t.helpNext, null, "no next-threshold nudge for someone with no debt");
  });
});

// ---------------- Medicare levy surcharge (v2.82.0) ----------------

import { medicareSurchargeAnnual, mlsTierFor, mlsNextTier, mlsThresholds } from "../src/calc/tax.js";

test("holding private hospital cover means no surcharge at any income", function(){
  // The whole point of the levy: it's a charge for *not* holding cover.
  assert.equal(medicareSurchargeAnnual(500000, true, false), 0);
  assert.equal(medicareSurchargeAnnual(97000, true, false), 0);
});

test("the surcharge is flat on the whole income, not marginal", function(){
  // FY24/25: "$97,000 or less" is the base tier, so Tier 1 starts at $97,001.
  assert.equal(medicareSurchargeAnnual(97000, false, false, 2024), 0);
  assert.equal(medicareSurchargeAnnual(97001, false, false, 2024), 970.01, "1% of all of it, not of the excess");
  assert.equal(medicareSurchargeAnnual(113001, false, false, 2024), 1412.51);
  assert.equal(medicareSurchargeAnnual(151001, false, false, 2024), 2265.02);
});

test("family thresholds are the singles ones doubled", function(){
  assert.deepEqual(mlsThresholds(true, 2024).map(function(t){ return t.from; }), [0, 194000, 226000, 302000]);
  // $150k: tier 2 as a single, below the first family threshold entirely.
  assert.equal(mlsTierFor(150000, false, 2024).label, "Tier 2");
  assert.equal(mlsTierFor(150000, true, 2024).label, "Base tier");
  assert.equal(medicareSurchargeAnnual(150000, false, true, 2024), 0);
});

test("mlsNextTier names the step, because crossing one is not a slope", function(){
  var next = mlsNextTier(96000, false, 2024);
  assert.equal(next.at, 97001);
  assert.equal(next.away, 1001);
  assert.equal(next.stepCost, 970.01, "$1,001 more income costs $970, not $10");
  assert.equal(mlsNextTier(500000, false, 2024), null);
});

test("the surcharge is a tax — it lands in totalTax and the effective rate", function(){
  // Unlike the HELP repayment, which is a debt repayment and deliberately isn't.
  withIncome([grossRow("Sam", 150000)], function(){
    state.tax.privateHospitalCover = true;
    var covered = computePersonTax("Sam");
    state.tax.privateHospitalCover = false;
    var uncovered = computePersonTax("Sam");
    assert.equal(covered.medicareSurcharge, 0);
    assert.ok(uncovered.medicareSurcharge > 0);
    assert.ok(Math.abs((uncovered.totalTax - covered.totalTax) - uncovered.medicareSurcharge) < 0.01);
    assert.ok(uncovered.effectiveRate > covered.effectiveRate, "and it does move the effective rate");
    state.tax.privateHospitalCover = false;
  });
});

test("surcharge income adds back salary sacrifice", function(){
  // Sacrificing into super does not get you under a surcharge threshold — the same trap as HELP.
  withIncome([grossRow("Sam", 110000)], function(){
    state.tax.settings.Sam = { superSacrificeAnnual: 20000, concessionalCap: 30000, carryForward: 0, helpBalance: 0 };
    state.tax.privateHospitalCover = false;
    var t = computePersonTax("Sam");
    assert.ok(t.taxable < 97000, "sacrifice took taxable income under the first threshold");
    assert.ok(t.surchargeIncome >= 97000, "but not surcharge income");
    assert.ok(t.medicareSurcharge > 0, "so the surcharge still applies");
  });
});

test("mlsIfUncovered says what cover is worth even when it is held", function(){
  // The panel has to be able to answer "is this policy worth it", which needs the number you'd
  // pay without it — not just the zero you pay with it.
  withIncome([grossRow("Sam", 150000)], function(){
    state.tax.privateHospitalCover = true;
    var t = computePersonTax("Sam");
    assert.equal(t.medicareSurcharge, 0);
    assert.ok(t.mlsIfUncovered > 0, "what you'd pay without cover: " + t.mlsIfUncovered);
    state.tax.privateHospitalCover = false;
  });
});


test("family thresholds set the tier from COMBINED income, then charge each person's own", function(){
  // The bug this exists to prevent: testing each person's income against the doubled threshold
  // separately. Two people on $150k each are a $300k household — comfortably Tier 3 — but neither
  // reaches the $194k family Tier 1 alone, so the naive reading reports a $0 surcharge for a
  // household that owes thousands.
  withIncome([grossRow("Sam", 150000), grossRow("Alex", 150000)], function(){
    state.tax.privateHospitalCover = false;
    state.tax.familyThresholds = true;
    var sam = computePersonTax("Sam");
    // Each person's own income is $149,000 after the $1,000 standard deduction (TX-2), so
    // the charge is on $149,000 — but the tier income is still $300,000, because the
    // household figure is built from personSurchargeIncome, which never deducts work
    // expenses at all (pre-existing gap, out of TX-2's scope: the floor only widens it by
    // $2,000). Either way the household is Tier 2, which starts below $302k.
    assert.equal(sam.tierIncome, 300000, "the tier is set by the household");
    assert.equal(sam.surchargeIncome, 149000, "but the charge is on this person's own income");
    // $300k is Tier 2 on family thresholds — Tier 3 starts at $302k, which is a good illustration
    // of why the tier has to be read off the table rather than guessed at.
    assert.equal(sam.mlsTier.label, "Tier 2");
    assert.equal(sam.medicareSurcharge, 149000 * 0.0125);
    // ...and the naive per-person reading would have charged nothing at all here.
    assert.equal(medicareSurchargeAnnual(150000, false, true), 0, "$150k alone is below the family Tier 1");
    state.tax.familyThresholds = false;
  });
});

test("on singles thresholds the tier income is just this person's own", function(){
  withIncome([grossRow("Sam", 150000), grossRow("Alex", 150000)], function(){
    state.tax.privateHospitalCover = false;
    state.tax.familyThresholds = false;
    var sam = computePersonTax("Sam");
    assert.equal(sam.tierIncome, sam.surchargeIncome);
    assert.equal(sam.mlsTier.label, "Tier 2");
  });
});

// ---------------- Work-related deductions (v2.83.0) ----------------

import { deductionRows, rowDeductionAnnual, personDeductionsAnnual } from "../src/calc/tax.js";

function deductibleRow(what, amount, freq, extra){
  return Object.assign({ what: what, amount: amount, freq: freq, deductible: true, deductiblePct: 100 }, extra || {});
}

test("a row's claim is its annual cost times its work-related share", function(){
  // The share is the point: a phone bill is rarely 100% work, and a flag alone would either
  // overstate the claim or push people to keep a second set of numbers elsewhere.
  // Tolerance, not equality: a Monthly amount round-trips through weekly inside periodsOf().
  assert.ok(Math.abs(rowDeductionAnnual(deductibleRow("Phone", 100, "Monthly", { deductiblePct: 40 })) - 480) < 1e-9);
  assert.equal(rowDeductionAnnual(deductibleRow("Union fees", 600, "Yearly")), 600);
  // Missing pct means the whole thing, which is what an un-edited flagged row should claim.
  assert.equal(rowDeductionAnnual({ amount: 600, freq: "Yearly", deductible: true }), 600);
});

test("a claim share is clamped to 0-100", function(){
  assert.equal(rowDeductionAnnual(deductibleRow("X", 1000, "Yearly", { deductiblePct: 150 })), 1000);
  assert.equal(rowDeductionAnnual(deductibleRow("X", 1000, "Yearly", { deductiblePct: -20 })), 0);
});

test("an unattributed row belongs to the only person, and to nobody when there are two", function(){
  // Silently loading an ambiguous claim onto whoever happens to be first would be worse than
  // leaving it out — it's someone's tax return.
  var rows = [deductibleRow("Laptop", 2000, "Yearly")];
  withIncome([grossRow("Sam", 100000)], function(){
    assert.equal(deductionRows(rows, "Sam").length, 1);
  });
  withIncome([grossRow("Sam", 100000), grossRow("Alex", 100000)], function(){
    assert.equal(deductionRows(rows, "Sam").length, 0);
    assert.equal(deductionRows(rows, "Alex").length, 0);
    // ...until it's attributed.
    var attributed = [deductibleRow("Laptop", 2000, "Yearly", { deductiblePerson: "Alex" })];
    assert.equal(deductionRows(attributed, "Sam").length, 0);
    assert.equal(deductionRows(attributed, "Alex").length, 1);
  });
});

test("rows that aren't flagged are ignored entirely", function(){
  var rows = [{ what: "Groceries", amount: 200, freq: "Weekly" }, deductibleRow("Union fees", 600, "Yearly")];
  withIncome([grossRow("Sam", 100000)], function(){
    assert.equal(personDeductionsAnnual("Sam", rows), 600);
  });
});

test("deductions reduce taxable income, and cascade into the levy, the surcharge and HELP", function(){
  // The cascade is why this is computed inside the tax chain rather than shown as a standalone
  // "you could claim $X" note: surcharge income and repayment income are both built on taxable.
  withIncome([grossRow("Sam", 100000)], function(){
    state.tax.settings.Sam = { superSacrificeAnnual: 0, concessionalCap: 30000, carryForward: 0, helpBalance: 50000 };
    state.tax.privateHospitalCover = false;
    state.tax.familyThresholds = false;
    var without = computePersonTax("Sam");
    var withDeductions = computePersonTax("Sam", { deductibleItems: [deductibleRow("Tools", 8000, "Yearly")] });
    assert.equal(withDeductions.deductions, 8000);
    // The $8,000 claim replaces the $1,000 standard deduction (TX-2) rather than stacking on
    // it, so taxable falls by $7,000, not $8,000.
    assert.equal(withDeductions.taxable, without.taxable - 7000);
    assert.ok(withDeductions.incomeTax < without.incomeTax);
    assert.ok(withDeductions.medicare < without.medicare, "the levy follows taxable income down");
    assert.ok(withDeductions.surchargeIncome < without.surchargeIncome, "and so does surcharge income");
    assert.equal(withDeductions.repaymentIncome, without.repaymentIncome - 7000);
    assert.ok(withDeductions.helpRepayment < without.helpRepayment);
  });
});

test("deductionsWorth is the tax saved, not the deduction", function(){
  // "I claimed $2,000" and "I got $2,000 back" is the most common confusion about deductions, and
  // the panel exists not to repeat it.
  withIncome([grossRow("Sam", 100000)], function(){
    state.tax.settings.Sam = { superSacrificeAnnual: 0, concessionalCap: 30000, carryForward: 0, helpBalance: 0 };
    var t = computePersonTax("Sam", { deductibleItems: [deductibleRow("Tools", 2000, "Yearly")] });
    assert.equal(t.deductions, 2000);
    assert.ok(t.deductionsWorth < t.deductions, "worth less than it cost, always");
    assert.ok(Math.abs(t.deductionsWorth - 2000 * 0.30) < 1, "at the 30% marginal rate: " + t.deductionsWorth);
  });
});

test("no provider and no opts means no deductions, exactly as before", function(){
  withIncome([grossRow("Sam", 100000)], function(){
    // Pinned to FY25/26: from FY26/27 the $1,000 standard deduction (TX-2) applies even with
    // no provider and no claims — see tests/tax-fix.test.js for the floor itself.
    assert.equal(computePersonTax("Sam", { fy: 2025 }).deductions, 0);
  });
});

// ---------------- Dividends & franking (v2.84.0) ----------------

import { frankingCredit, holdingDividend, personDividends, COMPANY_TAX_RATE } from "../src/calc/tax.js";

function withAssets(assets, body){
  var saved = state.assets;
  state.assets = assets;
  try { body(); } finally { state.assets = saved; }
}
function holding(person, units, perUnit, frankedPct){
  return { category: "Shares", person: person, quantity: units, price: 10, dividendPerUnit: perUnit, frankedPct: frankedPct };
}

test("the franking credit grosses up, it is not a percentage of the cash", function(){
  // cash * rate/(1-rate), not cash * rate: the cash is what's left AFTER the company paid 30%, so
  // a $700 fully franked dividend carries a $300 credit — $1,000 of pre-tax profit.
  assert.equal(frankingCredit(700, 100), 300);
  assert.notEqual(frankingCredit(700, 100), 700 * COMPANY_TAX_RATE);
});

test("partial and zero franking scale the credit", function(){
  assert.equal(frankingCredit(700, 50), 150);
  assert.equal(frankingCredit(700, 0), 0, "unfranked: nothing was paid, nothing to credit");
  assert.equal(frankingCredit(0, 100), 0);
});

test("a holding's dividend follows its unit count, not a stored total", function(){
  // Per-unit is the point: a total would silently become wrong the moment units are bought or
  // sold, which is exactly when nobody thinks to revisit it.
  var d = holdingDividend({ quantity: 1000, dividendPerUnit: 0.7, frankedPct: 100 });
  assert.equal(d.cash, 700);
  assert.equal(d.credit, 300);
  assert.equal(d.grossedUp, 1000);
  assert.equal(holdingDividend({ quantity: 2000, dividendPerUnit: 0.7, frankedPct: 100 }).cash, 1400);
});

test("only Shares holdings with a dividend count, and attribution follows the deduction rule", function(){
  withIncome([grossRow("Sam", 100000), grossRow("Alex", 100000)], function(){
    withAssets([
      holding("Sam", 1000, 0.7, 100),
      holding("Alex", 500, 0.7, 100),
      holding("", 9999, 0.7, 100),                                    // unattributed, two people
      { category: "Cash", person: "Sam", quantity: 1, dividendPerUnit: 5 },  // not shares
      holding("Sam", 1000, 0, 100)                                    // shares, but pays nothing
    ], function(){
      assert.equal(personDividends("Sam").cash, 700, "the unattributed one is claimed by nobody");
      assert.equal(personDividends("Alex").cash, 350);
    });
  });
});

test("dividends enter taxable income grossed up, and the credit comes off the tax bill", function(){
  withIncome([grossRow("Sam", 100000)], function(){
    // Cover on, to isolate this from the surcharge — the extra income moves that too, which is
    // the subject of the next test rather than this one.
    state.tax.privateHospitalCover = true;
    withAssets([holding("Sam", 10000, 0.7, 100)], function(){   // $7,000 cash, $3,000 credit
      var t = computePersonTax("Sam");
      assert.equal(t.dividendCash, 7000);
      assert.equal(t.frankingCredit, 3000);
      assert.equal(t.dividendGrossedUp, 10000);
      var noDividends = (function(){
        var r;
        withAssets([], function(){ r = computePersonTax("Sam"); });
        return r;
      })();
      assert.equal(t.taxable, noDividends.taxable + 10000, "grossed up, not just the cash");
      assert.ok(Math.abs((t.totalTax - noDividends.totalTax) - (10000 * 0.30 + 10000 * 0.02 - 3000)) < 1,
        "tax on the grossed-up amount at 30% + levy, less the credit");
      state.tax.privateHospitalCover = false;
    });
  });
});

test("grossed-up dividend income cascades into the Medicare levy surcharge", function(){
  // Caught by a test expectation of mine that forgot it: $10,000 of grossed-up dividend income
  // pushed the surcharge up $100 on top of the tax and the credit. Dividends aren't a sidecar —
  // they move every figure built on taxable income.
  withIncome([grossRow("Sam", 100000)], function(){
    state.tax.privateHospitalCover = false;
    state.tax.familyThresholds = false;
    var before, after;
    withAssets([], function(){ before = computePersonTax("Sam", { fy: 2024 }); });
    withAssets([holding("Sam", 10000, 0.7, 100)], function(){ after = computePersonTax("Sam", { fy: 2024 }); });
    assert.ok(after.medicareSurcharge > before.medicareSurcharge);
    assert.ok(Math.abs((after.medicareSurcharge - before.medicareSurcharge) - 100) < 1);
  });
});

test("the franking credit is refundable — the tax bill can go below zero", function(){
  // The case that matters most and the one clamping at zero would quietly delete: a low- or
  // no-income shareholder gets the credit paid out.
  withIncome([grossRow("Sam", 0)], function(){
    withAssets([holding("Sam", 10000, 0.7, 100)], function(){
      var t = computePersonTax("Sam");
      assert.ok(t.totalTax < 0, "a refund, not a bill: " + t.totalTax);
      assert.ok(t.netTakeHome > t.dividendCash, "so more arrives than the company distributed");
    });
  });
});

test("above a 30% marginal rate a fully franked dividend still costs a top-up", function(){
  withIncome([grossRow("Sam", 200000)], function(){
    withAssets([holding("Sam", 10000, 0.7, 100)], function(){
      var t = computePersonTax("Sam");
      assert.ok(t.dividendNet < t.dividendCash, "worth less than the cash: " + t.dividendNet);
      assert.ok(t.dividendNet > 0, "but still worth having");
    });
  });
});

test("dividend cash lands in take-home once, not twice", function(){
  // The credit is settled through the tax bill; adding the grossed-up figure to take-home as well
  // would count it a second time.
  withIncome([grossRow("Sam", 100000)], function(){
    var before;
    withAssets([], function(){ before = computePersonTax("Sam"); });
    withAssets([holding("Sam", 10000, 0.7, 100)], function(){
      var after = computePersonTax("Sam");
      var expected = before.netTakeHome + 7000 - (after.totalTax - before.totalTax);
      assert.ok(Math.abs(after.netTakeHome - expected) < 0.01);
    });
  });
});

// ---------------- Capital gains (v2.85.0) ----------------

import {
  saleCapitalGain, cgtDiscountFrom, qualifiesForCgtDiscount, heldDays, personCapitalGains
} from "../src/calc/tax.js";

test("the CGT discount needs MORE than 12 months, not 12 months to the day", function(){
  // A sale one day early costs half the discount. Precision here is the whole point of modelling it.
  assert.equal(heldDays("2025-07-01", "2026-07-01"), 365);
  assert.equal(qualifiesForCgtDiscount("2025-07-01", "2026-07-01"), false, "365 days is not enough");
  assert.equal(qualifiesForCgtDiscount("2025-07-01", "2026-07-02"), true, "366 is");
  assert.equal(heldDays("2023-07-01", "2024-07-01"), 366);
  assert.equal(qualifiesForCgtDiscount("2023-07-01", "2024-07-01"), false, "366 days includes the leap day");
  assert.equal(qualifiesForCgtDiscount("2023-07-01", "2024-07-02"), true);
  assert.equal(cgtDiscountFrom("2023-02-28"), "2024-03-01");
  assert.equal(cgtDiscountFrom("2024-02-28"), "2025-03-01", "the holding period starts on 29 February");
  assert.equal(cgtDiscountFrom("2024-02-29"), "2025-03-01", "the holding period starts on 1 March");
  assert.equal(cgtDiscountFrom("2025-02-29"), "", "an invalid acquisition cannot qualify");
  assert.equal(qualifiesForCgtDiscount("2023-02-01", "2025-02-29"), false, "an invalid disposal cannot qualify");
  assert.equal(cgtDiscountFrom(""), "");
});

test("a qualifying gain is halved; a short-held one is not", function(){
  var quick = saleCapitalGain({ acquired: "2026-01-01", date: "2026-06-01", proceeds: 15000, costBase: 5000 });
  assert.equal(quick.raw, 10000);
  assert.equal(quick.assessable, 10000);
  assert.equal(quick.discountApplied, false);
  var held = saleCapitalGain({ acquired: "2024-01-01", date: "2026-06-01", proceeds: 15000, costBase: 5000 });
  assert.equal(held.raw, 10000);
  assert.equal(held.assessable, 5000);
  assert.equal(held.discountApplied, true);
});

test("a capital loss is never discounted", function(){
  // Halving a loss would understate a real offset. The discount only ever applies to a gain.
  var loss = saleCapitalGain({ acquired: "2020-01-01", date: "2026-06-01", proceeds: 3000, costBase: 8000 });
  assert.equal(loss.raw, -5000);
  assert.equal(loss.assessable, -5000);
  assert.equal(loss.isLoss, true);
  assert.equal(loss.discountApplied, false);
});

test("capital gains are bounded to the household year", function(){
  // A CGT event belongs to the year it happened in. Unlike every other figure in this engine —
  // which is a rate — a sale is a one-off, so carrying last year's into this year's estimate
  // would be plainly wrong.
  withIncome([grossRow("Sam", 100000)], function(){
    withAssets([{
      category: "Shares", person: "Sam", quantity: 0, price: 0,
      sales: [
        { date: "2026-08-01", proceeds: 15000, costBase: 5000, acquired: "2024-01-01" },  // this FY
        { date: "2025-08-01", proceeds: 15000, costBase: 5000, acquired: "2023-01-01" }   // last FY
      ]
    }], function(){
      var thisYear = personCapitalGains("Sam", { from: "2026-07-01", to: "2027-06-30" });
      assert.equal(thisYear.sales.length, 1);
      assert.equal(thisYear.assessable, 5000);
      assert.equal(personCapitalGains("Sam").sales.length, 2, "unbounded gets both");
    });
  });
});

test("an assessable gain lands in taxable income and cascades like any other income", function(){
  withIncome([grossRow("Sam", 100000)], function(){
    state.tax.privateHospitalCover = true;
    var before, after;
    withAssets([], function(){ before = computePersonTax("Sam"); });
    withAssets([{
      category: "Shares", person: "Sam", quantity: 0, price: 0,
      sales: [{ date: "2026-08-01", proceeds: 25000, costBase: 5000, acquired: "2024-01-01" }]
    }], function(){ after = computePersonTax("Sam"); });
    assert.equal(after.capitalGainsRaw, 20000);
    assert.equal(after.capitalGains, 10000, "halved by the discount");
    assert.equal(after.capitalGainsDiscount, 10000, "and the saving is reported");
    assert.equal(after.taxable, before.taxable + 10000);
    assert.ok(after.totalTax > before.totalTax);
    state.tax.privateHospitalCover = false;
  });
});

test("an asset with no sales contributes nothing", function(){
  withIncome([grossRow("Sam", 100000)], function(){
    withAssets([{ category: "Shares", person: "Sam", quantity: 100, price: 10 }], function(){
      assert.equal(computePersonTax("Sam").capitalGains, 0);
    });
  });
});

// ---------------- Claims that stop or start partway through a tax year (v3.16.1) ----------------

import { deductionYearFraction } from "../src/calc/tax.js";

var FY2526 = { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" };

test("home-office rent claimable only until an employer office became available", function(){
  // Invented: $610/wk rent, an 8% dedicated office, claimable from 1 July until the employer opened
  // a local office on 1 December 2025. The rent carried on — only the claim stopped — so it's
  // deductibleUntil, not endDate. 153 of 365 days: $31,720 x 8% x 153/365.
  var rent = deductibleRow("Rent", 610, "Weekly", { deductiblePct: 8, deductibleUntil: "2025-11-30" });
  assert.equal(Math.round(rowDeductionAnnual(rent, FY2526) * 100) / 100, 1063.71);
});

test("a row that ended during the tax year still claims the part of the year it ran", function(){
  // Before v3.16.1 this returned $0 the moment the end date passed — including when looking at the
  // very year it ended in, which is the year anyone lodging would be looking at.
  var sub = deductibleRow("Software", 1200, "Yearly", { endDate: "2025-12-31" });
  // 1 Jul - 31 Dec 2025 is 184 of 365 days.
  assert.ok(Math.abs(rowDeductionAnnual(sub, FY2526) - 1200 * 184 / 365) < 1e-9);
});

test("a row that ended before the tax year claims nothing in it", function(){
  var sub = deductibleRow("Software", 1200, "Yearly", { endDate: "2025-06-30" });
  assert.equal(rowDeductionAnnual(sub, FY2526), 0);
});

test("a claim that started partway through the year counts from that day", function(){
  var row = deductibleRow("Course", 3650, "Yearly", { deductibleFrom: "2026-06-01" });
  // 1-30 June is 30 days.
  assert.ok(Math.abs(rowDeductionAnnual(row, FY2526) - 3650 * 30 / 365) < 1e-9);
});

test("the earlier of the expense's end and the claim's end wins", function(){
  var row = { endDate: "2026-03-31", deductibleUntil: "2025-09-30" };
  assert.equal(deductionYearFraction(row, FY2526), 92 / 365);
  assert.equal(deductionYearFraction({ endDate: "2025-09-30", deductibleUntil: "2026-03-31" }, FY2526), 92 / 365);
});

test("a row with no dates claims the whole year, as before", function(){
  assert.equal(deductionYearFraction({}, FY2526), 1);
  assert.equal(rowDeductionAnnual(deductibleRow("Union fees", 600, "Yearly"), FY2526), 600);
});

test("a leap tax year is counted in its own 366 days", function(){
  var FY2728 = { start: "2027-07-01", end: "2028-06-30" };
  // 1 Jul - 31 Dec 2027 is 184 of the 366 days that include 29 Feb 2028.
  assert.equal(deductionYearFraction({ deductibleUntil: "2027-12-31" }, FY2728), 184 / 366);
});

// ---------------- Purchase lots and per-parcel discount (v3.21.0) ----------------

import { fifoParcels, lotsAverageCost, saleCapitalGain as saleGain } from "../src/calc/tax.js";

// Six invented buys over four months, all sold in two lots more than a year later.
function exampleLots(){
  return [
    { id: "a", date: "2023-02-10", units: 500, price: 2.10, brokerage: 5, soldUnits: 0 },
    { id: "b", date: "2023-02-10", units: 300, price: 2.05, brokerage: 5, soldUnits: 0 },
    { id: "c", date: "2023-03-15", units: 650, price: 1.80, brokerage: 5, soldUnits: 0 },
    { id: "d", date: "2023-04-20", units: 900, price: 1.95, brokerage: 5, soldUnits: 0 },
    { id: "e", date: "2023-05-02", units: 40, price: 1.60, brokerage: 5, soldUnits: 0 },
    { id: "f", date: "2023-05-30", units: 610, price: 1.55, brokerage: 5, soldUnits: 0 }
  ];
}

test("a FIFO sale uses the oldest parcels first, brokerage included in each parcel's cost", function(){
  var asset = { lots: exampleLots() };
  var first = fifoParcels(asset, 1500);
  assert.deepEqual(first.parcels.map(function(p){ return [p.lotId, p.units]; }), [["a", 500], ["b", 300], ["c", 650], ["d", 50]]);
  // 1,055 + 620 + 1,175 + 50/900 of (1,755 + 5)
  assert.equal(Math.round(first.parcels.reduce(function(s, p){ return s + p.costBase; }, 0) * 100) / 100, 2947.78);
});

test("two sales of the example lots: $1,432.22 and $578.78, every parcel discounted", function(){
  var asset = { lots: exampleLots() };
  var p1 = fifoParcels(asset, 1500).parcels;
  var g1 = saleGain({ date: "2024-06-12", units: 1500, proceeds: 4380.00, parcels: p1 });
  assert.equal(g1.raw, 1432.22);
  assert.equal(g1.discountableGain, 1432.22);
  assert.equal(g1.otherGain, 0);
  // Mark them sold, as recordAssetSale does, and sell the rest.
  p1.forEach(function(p){ var l = asset.lots.find(function(x){ return x.id === p.lotId; }); l.soldUnits += p.units; });
  var p2 = fifoParcels(asset, 1500).parcels;
  assert.deepEqual(p2.map(function(p){ return [p.lotId, p.units]; }), [["d", 850], ["e", 40], ["f", 610]]);
  var g2 = saleGain({ date: "2024-08-20", units: 1500, proceeds: 3260.50, parcels: p2 });
  assert.equal(g2.raw, 578.78);
  assert.equal(Math.round((g1.raw + g2.raw) * 100) / 100, 2011);
  assert.equal(g2.parts.every(function(pt){ return pt.discountApplied; }), true);
});

test("the discount is decided parcel by parcel", function(){
  // A sale on 1 March 2024 of a February 2023 parcel and a May 2023 one: only the first is over 12 months.
  var parcels = [
    { acquired: "2023-02-10", units: 100, costBase: 150 },
    { acquired: "2023-05-30", units: 100, costBase: 92 }
  ];
  var g = saleGain({ date: "2024-03-01", units: 200, proceeds: 1280, parcels: parcels });
  assert.deepEqual(g.parts.map(function(p){ return p.discountApplied; }), [true, false]);
  assert.equal(g.discountableGain, 490);
  assert.equal(g.otherGain, 548);
  assert.equal(g.assessable, 245 + 548);
});

test("FIFO says so when the lots don't hold enough units", function(){
  assert.ok(fifoParcels({ lots: [{ id: "x", date: "2025-01-01", units: 10, price: 1 }] }, 11).error);
});

test("average cost follows the unsold lots", function(){
  var asset = { lots: [{ units: 100, price: 1, brokerage: 0, soldUnits: 100 }, { units: 100, price: 3, brokerage: 10, soldUnits: 0 }] };
  assert.equal(lotsAverageCost(asset), 3.1);
});

// ---------------- Annual tax statements for ETFs (v3.22.0) ----------------

import { personFundStatements, personDividends as personDivs, amitCostBaseAdjustmentPerUnit } from "../src/calc/tax.js";

// Two invented FY25/26 statements: an overseas-shares ETF and an Australian dividend ETF, 210 and
// 480 units.
function etfAssets(){
  return [
    { category: "Shares", what: "ETFA", person: "", quantity: 210, dividendPerUnit: 0.7, frankedPct: 0, taxStatements: [
      { fy: 2025, u13: 0.10, c13: 0, q13: 0, h18: 88.40, discount18: 44.20, other18: 0, e20: 205.30, m20: 205.30, o20: 30.80, cash: 190.15, cbIncrease: 61.20, cbDecrease: 0, units: 210 }] },
    { category: "Shares", what: "ETFB", person: "", quantity: 480, dividendPerUnit: 0.7, frankedPct: 80, taxStatements: [
      { fy: 2025, u13: 41.60, c13: 352.70, q13: 115.30, h18: 0, discount18: 0, other18: 0, e20: 12.40, m20: 12.40, o20: 0.90, cash: 318.20, cbIncrease: 0, cbDecrease: 9.45, units: 480 }] }
  ];
}
function withEtfAssets(assets, body){
  var saved = state.assets;
  state.assets = assets;
  try { withIncome([grossRow("Sam", 100000)], body); } finally { state.assets = saved; }
}

test("fund statements put each myTax label where it belongs", function(){
  withEtfAssets(etfAssets(), function(){
    var f = personFundStatements("Sam", { start: "2025-07-01", end: "2026-06-30" });
    assert.equal(f.nonPrimary, 41.7);    // 13U
    assert.equal(f.franked, 352.7);      // 13C
    assert.equal(f.credit, 115.3);       // 13Q
    assert.equal(f.foreign, 217.7);      // 20M
    assert.equal(f.fito, 31.7);          // 20O, $30.80 + $0.90
    assert.equal(f.capitalGainGross, 88.4);        // 18H
    assert.equal(f.capitalGainDiscountable, 88.4);
    assert.equal(f.capitalGainNet, 44.2);          // 18A
    assert.equal(f.income, Math.round((41.7 + 352.7 + 115.3 + 217.7) * 100) / 100);
    assert.deepEqual(f.funds, ["ETFA", "ETFB"]);
  });
});

test("a year with a statement drops that holding's dividend estimate", function(){
  withEtfAssets(etfAssets(), function(){
    assert.equal(personDivs("Sam", { start: "2025-07-01", end: "2026-06-30" }).cash, 0);
    // A year with no statement still uses the estimate.
    assert.ok(personDivs("Sam", { start: "2026-07-01", end: "2027-06-30" }).cash > 0);
  });
});

test("the AMIT cost base adjustment is spread per unit, for sales after the statement's year", function(){
  var ivv = etfAssets()[0];
  assert.equal(amitCostBaseAdjustmentPerUnit(ivv, "2026-06-30"), 0, "not until the year has closed");
  assert.ok(Math.abs(amitCostBaseAdjustmentPerUnit(ivv, "2026-08-01") - 61.20 / 210) < 1e-12);
  assert.ok(Math.abs(amitCostBaseAdjustmentPerUnit(etfAssets()[1], "2026-08-01") + 9.45 / 480) < 1e-12);
});

// ---------------- Capital losses netted before the discount, and carried forward (v3.23.0) ----------------

function withSales(sales, priorLosses, body){
  var saved = state.assets;
  state.assets = [{ category: "Shares", what: "X", person: "", sales: sales }];
  try {
    withIncome([grossRow("Sam", 100000)], function(){
      state.tax.settings.Sam = { capitalLossCarriedForward: priorLosses || 0 };
      body();
    });
  } finally { state.assets = saved; }
}
var Y = { from: "2025-07-01", to: "2026-06-30" };

test("losses come off undiscounted gains first, then the discount applies to what's left", function(){
  // $10,000 discountable gain, $4,000 undiscounted gain, $5,000 loss. Losses clear the $4,000 first,
  // $1,000 comes off the discountable gain, and the remaining $9,000 is halved: $4,500.
  withSales([
    { date: "2025-10-01", acquired: "2023-01-01", units: 1, proceeds: 20000, costBase: 10000 },
    { date: "2025-11-01", acquired: "2025-08-01", units: 1, proceeds: 9000, costBase: 5000 },
    { date: "2026-01-01", acquired: "2024-01-01", units: 1, proceeds: 1000, costBase: 6000 }
  ], 0, function(){
    var g = personCapitalGains("Sam", Y);
    assert.equal(g.totalGains, 14000);
    assert.equal(g.currentLosses, 5000);
    assert.equal(g.discounted, 4500);
    assert.equal(g.assessable, 4500);
    assert.equal(g.lossCarriedForward, 0);
  });
});

test("discounting each sale before netting understated the gain", function(){
  // $10,000 discountable gain and a $4,000 loss. The return nets first: (10,000 - 4,000) / 2 =
  // $3,000. The old per-sale approach halved the gain and then took the whole loss off it,
  // 5,000 - 4,000 = $1,000 — counting the loss at full value against a gain only taxed at half.
  withSales([
    { date: "2025-10-01", acquired: "2023-01-01", units: 1, proceeds: 20000, costBase: 10000 },
    { date: "2026-01-01", acquired: "2024-01-01", units: 1, proceeds: 1000, costBase: 5000 }
  ], 0, function(){
    assert.equal(personCapitalGains("Sam", Y).assessable, 3000);
  });
});

test("carried-forward losses are used after this year's, and what's left carries on", function(){
  withSales([{ date: "2025-10-01", acquired: "2023-01-01", units: 1, proceeds: 12000, costBase: 10000 }], 5000, function(){
    var g = personCapitalGains("Sam", Y);
    assert.equal(g.priorLossesApplied, 2000);
    assert.equal(g.assessable, 0);
    assert.equal(g.lossCarriedForward, 3000);
  });
});

test("a net capital loss is never negative income", function(){
  withSales([{ date: "2025-10-01", acquired: "2023-01-01", units: 1, proceeds: 1000, costBase: 9000 }], 0, function(){
    var g = personCapitalGains("Sam", Y);
    assert.equal(g.assessable, 0);
    assert.equal(g.lossCarriedForward, 8000);
  });
});

test("share sales and a fund's gain together: $4,600 discountable + $88.40 = 18H $4,688, 18A $2,344", function(){
  withSales([
    { date: "2025-09-12", acquired: "2024-05-02", units: 2000, proceeds: 6200.00, costBase: 3100.00 },
    { date: "2025-12-03", acquired: "2024-06-20", units: 1000, proceeds: 2950.00, costBase: 1450.00 }
  ], 0, function(){
    var g = personCapitalGains("Sam", Object.assign({ funds: { capitalGainDiscountable: 88.40, capitalGainOther: 0 } }, Y));
    assert.equal(Math.floor(g.totalGains), 4688);
    assert.equal(Math.floor(g.assessable), 2344);
  });
});

// ---------------- Deduction labels and the working-from-home fixed rate (v3.24.0) ----------------

import { deductionsByLabel, wfhDeduction, wfhRateForFy, wfhOverlapRows } from "../src/calc/tax.js";

test("claims are totalled by return label, unlabelled lines on D5", function(){
  // Invented: D2 $1,450, a $140 headset on D5, D10 $330, plus 8% of rent for July to November.
  var rows = [
    deductibleRow("Work travel", 1450, "Yearly", { deductionLabel: "D2" }),
    deductibleRow("Headset", 140, "Yearly"),
    deductibleRow("Tax agent", 330, "Yearly", { deductionLabel: "D10" }),
    deductibleRow("Rent", 610, "Weekly", { deductiblePct: 8, deductibleUntil: "2025-11-30" })
  ];
  withIncome([grossRow("Sam", 170000)], function(){
    var by = deductionsByLabel("Sam", rows, FY2526);
    assert.equal(by.D2, 1450);
    assert.equal(by.D10, 330);
    // $610 x 52 x 8% for 153 of 365 days.
    assert.equal(by.D5, Math.round((140 + Math.round(610 * 52 * 0.08 * 153 / 365 * 100) / 100) * 100) / 100);
  });
});

test("working from home: hours x the year's fixed rate", function(){
  // 1,240 hours in FY25/26 at 70c = $868.
  withIncome([grossRow("Sam", 170000)], function(){
    state.tax.settings.Sam = { wfhHours: { 2025: 1240 } };
    var w = wfhDeduction("Sam", FY2526);
    assert.equal(w.amount, 868);
    assert.equal(w.assumed, false);
    assert.equal(wfhDeduction("Sam", { start: "2026-07-01", end: "2027-06-30" }).amount, 0, "hours are a year's record");
  });
  assert.equal(wfhRateForFy(2023).rate, 0.67);
  assert.deepEqual(wfhRateForFy(2030), { rate: 0.70, assumed: true });
});

test("lines the fixed rate already covers are picked out as possible double claims", function(){
  var rows = [deductibleRow("NBN internet", 90, "Monthly"), deductibleRow("Mobile phone", 60, "Monthly"), deductibleRow("Headset", 140, "Yearly")];
  withIncome([grossRow("Sam", 170000)], function(){
    assert.deepEqual(wfhOverlapRows("Sam", rows).map(function(r){ return r.what; }), ["NBN internet", "Mobile phone"]);
  });
});

// ---------------- Tax tables by financial year (v3.25.0) ----------------

import { taxTablesFor, phiRebateAdjustment, phiRebateRate, mlsTierIndex } from "../src/calc/tax.js";

test("FY26/27 has the 15% rate; FY25/26 still 16%", function(){
  assert.ok(Math.abs(incomeTaxAU(45000, 2026) - 4020) < 1e-9);
  assert.ok(Math.abs(incomeTaxAU(200000, 2026) - (51370 + 4500)) < 1e-9);
  // $152,400 taxable in FY25/26: $4,288 + $27,000 + 37% of $17,400.
  assert.ok(Math.abs(incomeTaxAU(152400, 2025) - 37726) < 0.005);
  assert.equal(marginalRateAU(30000, 2026), 0.15);
});

test("a year past the newest table borrows it and says so", function(){
  var t = taxTablesFor(2031);
  assert.equal(t.assumed, true);
  assert.equal(t.borrowedFrom, 2027);
  assert.equal(taxTablesFor(2025).assumed, false);
});

test("HELP from FY25/26 is marginal: 15c over $67,000, then $8,700 + 17c over $125,000, then 10% of all", function(){
  assert.equal(helpRepaymentAnnual(67000, 1e6, 2025), 0);
  assert.equal(helpRepaymentAnnual(100000, 1e6, 2025), 4950);
  assert.equal(helpRepaymentAnnual(150000, 1e6, 2025), 8700 + 4250);
  assert.equal(helpRepaymentAnnual(200000, 1e6, 2025), 20000);
  // Continuous at the top threshold, unlike the old flat bands.
  assert.ok(Math.abs(helpRepaymentAnnual(179285, 1e6, 2025) - helpRepaymentAnnual(179286, 1e6, 2025)) < 1);
  var next = helpNextThreshold(100000, 2025);
  assert.equal(next.at, 125001);
  assert.equal(next.marginal, true);
  // FY26/27 thresholds.
  assert.equal(helpRepaymentAnnual(129717, 1e6, 2026), Math.round((129717 - 69528) * 0.15 * 100) / 100);
});

test("surcharge tiers move each year", function(){
  assert.equal(mlsTierFor(101000, false, 2025).label, "Base tier");
  assert.equal(mlsTierFor(101001, false, 2025).label, "Tier 1");
  assert.equal(mlsTierFor(160000, false, 2026).label, "Tier 2");
  assert.equal(mlsTierIndex(281000, true, 2025), 2);
});

test("the private health rebate clawback: Tier 1 claimed, Tier 2 family income — $126 each", function(){
  // An invented couple: $152,400 + $108,600 (family Tier 2, $236,001-$316,000), premiums of $3,120
  // for the policy with the rebate taken at Tier 1, so part of it comes back at tax time.
  withIncome([grossRow("Alex", 152400), grossRow("Sam", 108600)], function(){
    state.tax.familyThresholds = true;
    state.tax.privateHospitalCover = true;
    state.tax.phiPremiums = 3120;
    state.tax.phiTierClaimed = 1;
    var a = phiRebateAdjustment({ fy: 2025 });
    assert.equal(a.actualTier, 2);
    assert.equal(a.claimedTier, 1);
    // $3,120 x the Tier 1 - Tier 2 rate gap (about 8.08%).
    assert.equal(Math.round(a.adjustment), 252);
    // Split evenly between the two returns.
    var alex = computePersonTax("Alex", { fy: 2025 });
    assert.equal(Math.round(alex.phiAdjustment), 126);
  });
  assert.ok(Math.abs(phiRebateRate(1, 2025) - (0.75 * 0.16192 + 0.25 * 0.16079)) < 1e-12);
});

// ---------------- Low Income Tax Offset (LITO) ----------------
//
// ATO, "Low income tax offset" (ato.gov.au): $700 at taxable income $37,500 or less,
// $700 less 5c per $1 over $37,500 to $45,000, then $325 less 1.5c per $1 over $45,000,
// nil at $66,667. Unchanged since 2020-21, the same schedule in every modelled year.
// Non-refundable: it reduces income tax payable but not below zero, and never reduces the
// Medicare levy. It is applied at assessment, not in withholding — so it lands in take-home
// as a refund at lodgement, not in the monthly pay.

import { litoAU, personTakeHomeParts } from "../src/calc/tax.js";

test("LITO is $700 up to $37,500, then phases out at 5c and 1.5c to nil at $66,667", function(){
  assert.equal(litoAU(0, 2025), 700);
  assert.equal(litoAU(30000, 2025), 700);
  assert.equal(litoAU(37500, 2025), 700);
  assert.equal(litoAU(37501, 2025), 699.95, "one dollar over, 5c gone");
  assert.equal(litoAU(40000, 2025), 575);
  assert.equal(litoAU(45000, 2025), 325);
  assert.equal(litoAU(45001, 2025), 324.99, "one dollar over, 1.5c gone");
  assert.equal(litoAU(50000, 2025), 250);
  assert.equal(litoAU(66666, 2025), 0.01, "one cent left at the last dollar");
  assert.equal(litoAU(66667, 2025), 0);
  assert.equal(litoAU(80000, 2025), 0);
});

test("LITO treats negative or non-numeric income as $0 taxable income", function(){
  assert.equal(litoAU(-500, 2025), 700);
  assert.equal(litoAU("not a number", 2025), 700);
});

test("the LITO schedule is the same in every modelled year", function(){
  [2024, 2025, 2026].forEach(function(fy){
    assert.equal(litoAU(30000, fy), 700);
    assert.equal(litoAU(50000, fy), 250);
    assert.equal(litoAU(80000, fy), 0);
  });
  // A year past the newest table borrows it, LITO included.
  assert.equal(litoAU(40000, 2031), 575);
});

test("LITO cuts a $30,000 earner's tax by $700 and leaves the Medicare levy alone", function(){
  withIncome([grossRow("Sam", 30000)], function(){
    var t = computePersonTax("Sam", { fy: 2025 });
    assert.equal(t.taxable, 30000);
    assert.equal(t.lito, 700);
    assert.equal(t.litoApplied, 700);
    // FY25/26: 16% on the $11,800 above the threshold.
    assert.ok(Math.abs(t.incomeTax - 1888) < 0.01);
    // Medicare levy shade-in: 10c per $ over $28,011 — LITO doesn't touch it.
    assert.ok(Math.abs(t.medicare - 198.90) < 0.01);
    assert.ok(Math.abs(t.totalTax - (1888 + 198.90 - 700)) < 0.01);
    // Without LITO the take-home would be $27,913.10; with it, $28,613.10.
    assert.ok(Math.abs(t.netTakeHome - 28613.10) < 0.01, "take-home rises by the full $700");
  });
});

test("LITO can't take the tax below zero — the excess is lost, not refunded", function(){
  withIncome([grossRow("Sam", 20000)], function(){
    var t = computePersonTax("Sam", { fy: 2025 });
    assert.equal(t.lito, 700, "the entitlement is still $700");
    assert.ok(Math.abs(t.incomeTax - 288) < 0.01, "16% on the $1,800 above the threshold");
    assert.ok(Math.abs(t.litoApplied - 288) < 0.01, "only $288 of it can be used");
    assert.equal(t.medicare, 0);
    assert.ok(Math.abs(t.totalTax) < 0.01, "nothing left to pay, and nothing refunded");
    assert.ok(Math.abs(t.netTakeHome - 20000) < 0.01);
  });
});

test("the model and the year worksheet agree on LITO", function(){
  // The offset is computed from taxable income and the year's table after the model/year
  // branch, so the two modes can't disagree — but a future edit to either path could
  // break that, and this is the test that would catch it. Both sides are FY26/27 here:
  // comparing against FY25/26 would now differ by design, because the $1,000 standard
  // deduction (TX-2) applies from FY26/27 and lowers the model year's taxable income to
  // $39,000 — LITO $625, not the $575 a $40,000 taxable income gives.
  withIncome([grossRow("Sam", 40000)], function(){
    var model = computePersonTax("Sam");            // current year, FY26/27 tables
    var year = computePersonTax("Sam", { fy: 2026 }); // the worksheet for FY26/27
    assert.equal(model.lito, 625);
    assert.equal(year.lito, 625, "same schedule, same year");
    assert.equal(model.litoApplied, 625);
    assert.equal(year.litoApplied, 625);
  });
});

test("LITO lands as a refund at lodgement, not in the payslip", function(){
  // Withholding doesn't apply LITO — the ATO applies it at assessment — so the monthly pay
  // is the same as without it, and the year's difference settles as the refund.
  withIncome([grossRow("Sam", 30000)], function(){
    var parts = personTakeHomeParts("Sam", { fy: 2025 });
    assert.ok(Math.abs(parts.regularMonthly - 27913.10 / 12) < 0.01,
      "the payslip is unchanged: " + parts.regularMonthly);
    assert.ok(parts.refund && Math.abs(parts.refund.amount - 700) < 0.05,
      "the refund carries the offset: " + (parts.refund && parts.refund.amount));
  });
});

// ---------------- Age-based private health rebate (v3.30.0) ----------------

import { phiAgeBand, ageOnDate } from "../src/calc/tax.js";

test("the rebate follows the oldest person's age at 1 July", function(){
  assert.equal(ageOnDate("1960-07-02", "2025-07-01"), 64);
  assert.equal(ageOnDate("1960-07-01", "2025-07-01"), 65);
  withIncome([grossRow("A", 90000), grossRow("B", 40000)], function(){
    assert.deepEqual(phiAgeBand(2025), { band: "u65", oldestAge: null, known: false });
    state.tax.settings.A = { dateOfBirth: "1990-02-19" };
    state.tax.settings.B = { dateOfBirth: "1958-03-01" };
    assert.equal(phiAgeBand(2025).band, "a65");   // 67 on 1 July 2025
    assert.equal(phiAgeBand(2028).band, "a70");   // 70 on 1 July 2028
  });
});

test("65-69 rates are higher than under-65 at every tier but the top", function(){
  // FY25/26, Tier 1: under 65 = 0.75 x 16.192% + 0.25 x 16.079%; 65-69 = 0.75 x 20.240% + 0.25 x 20.098%.
  assert.ok(Math.abs(phiRebateRate(1, 2025, "a65") - (0.75 * 0.20240 + 0.25 * 0.20098)) < 1e-12);
  assert.ok(phiRebateRate(1, 2025, "a65") > phiRebateRate(1, 2025, "u65"));
  assert.equal(phiRebateRate(3, 2025, "a70"), 0);
});

test("a deduction can't be claimed before its line starts", function(){
  var row = deductibleRow("Course", 3650, "Yearly", { startDate: "2026-06-01" });
  assert.ok(Math.abs(rowDeductionAnnual(row, FY2526) - 3650 * 30 / 365) < 1e-9);
  // The later of the line's start and the claim's own start wins.
  assert.equal(deductionYearFraction({ startDate: "2026-06-01", deductibleFrom: "2026-06-16" }, FY2526), 15 / 365);
});

test("the ATO's general super guarantee rate follows the financial year", () => {
  const rates = [[2002, 9], [2012, 9], [2013, 9.25], [2014, 9.5], [2020, 9.5], [2021, 10],
    [2022, 10.5], [2023, 11], [2024, 11.5], [2025, 12], [2026, 12], [2027, 12]];
  for(const [fy, rate] of rates) assert.equal(statutorySuperGuaranteeRate(fy), rate, String(fy));
});

test("salary estimates use the year's super rate while preserving saved overrides, including zero", () => {
  const previous = { tax: state.tax, income: state.income };
  try {
    state.tax = { ...state.tax, sgRate: null };
    state.income = [{ person: "Sam", incomeType: "Gross", amount: 100000, freq: "Yearly", superMode: "On top" }];
    assert.equal(personSuperRows("Sam", { fy: 2024 }).rows[0].sg, 11500);
    assert.equal(personSuperRows("Sam", { fy: 2025 }).rows[0].sg, 12000);
    assert.equal(superGuaranteeRate(), statutorySuperGuaranteeRate(currentTaxFy()));
    state.tax.sgRate = 13;
    assert.equal(personSuperRows("Sam", { fy: 2024 }).rows[0].sg, 13000);
    state.tax.sgRate = 0;
    assert.equal(personSuperRows("Sam", { fy: 2025 }).rows[0].sg, 0);
    state.tax.sgRate = "";
    assert.equal(personSuperRows("Sam", { fy: 2025 }).rows[0].sg, 12000);
  } finally {
    Object.assign(state, previous);
  }
});

test("the family Medicare thresholds follow the selected year and count each eligible child", () => {
  withIncome([grossRow("Sam", 50000)], () => {
    assert.equal(computePersonTax("Sam", { fy: 2024 }).medicare, 1000);
    state.tax.familyThresholds = true;
    assert.equal(computePersonTax("Sam", { fy: 2024 }).medicare, 409.30);
    assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 276.20);
    // FY26/27 is $176.20, not $276.20: the $1,000 standard deduction (TX-2) takes taxable
    // income to $49,000, and the levy shades in at 10% — $100 less.
    assert.equal(computePersonTax("Sam", { fy: 2026 }).medicare, 176.20);
    state.tax.medicareDependentChildren = 1;
    assert.equal(computePersonTax("Sam", { fy: 2024 }).medicare, 0);
    assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 0);
  });
});

test("a spouse below the individual threshold leaves the full Medicare levy reduction to the other", () => {
  withIncome([grossRow("Sam", 43000), grossRow("Alex", 12000)], () => {
    state.tax.familyThresholds = true;
    assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 536.20);
    assert.equal(computePersonTax("Alex", { fy: 2025 }).medicare, 0);
    state.income[1].amount = 4000;
    assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 0, "family income is below $47,238");
  });
});

test("when both spouses owe levy, the unused share of the family reduction can transfer", () => {
  withIncome([grossRow("Sam", 31200), grossRow("Alex", 28800)], () => {
    state.tax.familyThresholds = true;
    state.tax.medicareDependentChildren = 1;
    assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 40.20);
    assert.equal(computePersonTax("Alex", { fy: 2025 }).medicare, 0);
  });
});

test("an excess is assessable, gets the 15% income tax offset and still incurs 15% in the fund", () => {
  withIncome([grossRow("Sam", 100000)], () => {
    state.tax.privateHospitalCover = true;
    state.tax.settings.Sam = { superSacrificeAnnual: 25000 };
    const r = computePersonTax("Sam", { fy: 2025 });
    assert.equal(r.capAvailable, 30000);
    assert.equal(r.capExceeded, 7000);
    assert.equal(r.taxable, 82000);
    assert.equal(r.incomeTax, 15388);
    assert.equal(r.medicare, 1640);
    assert.equal(r.excessSuperOffset, 1050);
    assert.equal(r.totalTax, 15978);
    assert.equal(r.netTakeHome, 59022);
    assert.equal(r.contributionsTax, 5550);
    assert.equal(r.superNet, 31450);
    assert.equal(computePersonTax("Sam", { fy: 2026 }).capExceeded, 4500);
    state.tax.settings.Sam.carryForward = 7000;
    assert.equal(computePersonTax("Sam", { fy: 2025 }).capExceeded, 0);
    assert.equal(computePersonTax("Sam", { fy: 2025 }).taxable, 75000);
  });
});

test("a year's statement supplies reportable contributions without subtracting salary sacrifice twice", () => {
  withIncome([grossRow("Sam", 100000), grossRow("Alex", 12000)], () => {
    const prev = state.taxYears;
    try {
      state.taxYears = { 2025: { people: {
        Sam: { incomeStatements: [{ gross: 75000, withheld: 16000, resc: 25000 }] },
        Alex: { incomeStatements: [{ gross: 4000 }] }
      }}};
      state.tax.settings.Sam = { superSacrificeAnnual: 1000 };
      state.tax.privateHospitalCover = true;
      const sam = computePersonTax("Sam", { fy: 2025 });
      assert.equal(sam.gross, 75000);
      assert.equal(sam.taxable, 82000);
      assert.equal(sam.excessSuperOffset, 1050);
      assert.equal(sam.refund, 22);
      state.taxYears[2025].people.Sam.incomeStatements[0] = { gross: 43000 };
      state.tax.familyThresholds = true;
      assert.equal(computePersonTax("Sam", { fy: 2025 }).medicare, 0, "uses the spouse's statement, not the planned $12,000");
    } finally {
      state.taxYears = prev;
    }
  });
});

test("the excess super offset cannot refund unused income tax or reduce the Medicare levy", () => {
  withIncome([grossRow("Sam", 37000)], () => {
    state.tax.settings.Sam = { superSacrificeAnnual: 15000, concessionalCap: 10000 };
    const r = computePersonTax("Sam", { fy: 2025 });
    assert.equal(r.taxable, 31440);
    assert.equal(Math.round(r.medicare * 100), 34290);
    assert.equal(r.excessSuperOffset, 1416);
    assert.equal(Math.round(r.totalTax * 100), 34530);
    state.tax.settings.Sam.concessionalCap = 3000;
    state.income[0].amount = 23000;
    const low = computePersonTax("Sam", { fy: 2025 });
    assert.equal(low.taxable, 22760);
    assert.equal(Math.round(low.excessSuperOffset * 100), 2960);
    assert.equal(low.totalTax, 0);
  });
});

test("standard concessional caps follow the published financial year", () => {
  assert.equal(statutoryConcessionalCap(2020), 25000);
  assert.equal(statutoryConcessionalCap(2023), 27500);
  assert.equal(statutoryConcessionalCap(2024), 30000);
  assert.equal(statutoryConcessionalCap(2025), 30000);
  assert.equal(statutoryConcessionalCap(2026), 32500);
});

// Item 278: the Maximum Super Contribution Base is year-dependent — an annual figure only from
// 1 July 2026 (Payday Super); before that a quarterly figure, as an annual equivalent here.
test("maximumSuperBase follows the ATO table by financial year", () => {
  assert.equal(maximumSuperBase(2026), 270830);
  assert.equal(maximumSuperBase(2025), 250000);
  assert.equal(maximumSuperBase(2024), 260280);
  assert.equal(maximumSuperBase(2021), 235680);
  assert.equal(maximumSuperBase(2020), 235680, "before the table, the earliest base applies");
  assert.equal(maximumSuperBase(2027), 270830, "after the table, the latest base applies");
});

test("the MSCB cap uses the year's base: $300k caps SG at $30,000 in FY2025, $32,499.60 in FY2026", () => {
  // withIncome pins the SG rate at 12%, which is the statutory rate for both years here.
  withIncome([grossRow("Sam", 300000)], function(){
    var fy25 = personSuperRows("Sam", { fy: 2025 });
    assert.equal(fy25.overCap, true);
    assert.ok(Math.abs(fy25.rows.reduce(function(s, r){ return s + r.sg; }, 0) - 30000) < 1e-6,
      "2025–26: 4 × $62,500 base × 12%");
    var fy26 = personSuperRows("Sam", { fy: 2026 });
    assert.equal(fy26.overCap, true);
    assert.ok(Math.abs(fy26.rows.reduce(function(s, r){ return s + r.sg; }, 0) - 32499.60) < 1e-6,
      "2026–27: $270,830 base × 12%");
  });
});
