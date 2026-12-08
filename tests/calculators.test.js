import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { stampDutyFigures, lmiFigures, repaymentFigures, borrowingPower } from "../src/calc/calculators.js";

// Revenue NSW, general transfers from 1 July 2026.
// https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/transfer-duty/understanding-transfer-duty
// Use whole $100 steps, as quoted in the published schedule. The interior amounts exercise each
// marginal rate and the values either side of the higher thresholds catch a misplaced boundary.
test("NSW general transfer duty matches the 2026–27 rates", () => {
  const cases = [
    [10000, 125], [18000, 225], [18100, 226.50],
    [38000, 525], [38100, 526.75], [100000, 1610],
    [102900, 1660.75], [103100, 1665.50], [386900, 11598.50],
    [387000, 11602], [387100, 11606.50], [1289900, 52232.50],
    [1290000, 52237], [1290100, 52242.50], [1350000, 55537]
  ];
  for(const [price, duty] of cases){
    assert.deepEqual(stampDutyFigures("NSW", price, false), { duty, saving: 0 }, "NSW price " + price);
  }
});

// State Revenue Office Victoria, principal-place-of-residence rates — the calculator is for a
// home to live in, so up to $550,000 it pays the PPR scale (item 281), not the general one:
// 5% instead of 6% on the $130,000–$440,000 slice. Above $550,000 the general scale applies
// to the whole value, so the higher cases are the general figures.
// https://www.sro.vic.gov.au/buying-property/land-transfer-stamp-duty/concessions-exemptions-and-waivers/principal-place-residence-concession
test("Victorian duty on a home to live in uses the PPR scale to $550,000, then the general scale", () => {
  const cases = [
    [20000, 280], [25000, 350], [25100, 352.40], [130000, 2870],
    [130100, 2875], [960000, 52670], [960100, 52805.50],
    [1500000, 82500], [2000000, 110000], [2000100, 110006.50], [2500000, 142500]
  ];
  for(const [price, duty] of cases){
    assert.deepEqual(stampDutyFigures("VIC", price, false), { duty, saving: 0 }, "VIC price " + price);
  }
});

test("first-home exemptions and the ends of the concession ranges use each state's thresholds", () => {
  // https://www.revenue.nsw.gov.au/grants-schemes/assistance-scheme
  // https://www.sro.vic.gov.au/buying-property/land-transfer-stamp-duty/concessions-exemptions-and-waivers/first-home-buyers/first-home-buyer-duty-exemption-or-concession
  assert.deepEqual(stampDutyFigures("NSW", 800000, true), { duty: 0, saving: 30187 });
  assert.deepEqual(stampDutyFigures("NSW", 1000000, true), { duty: 39187, saving: 0 });
  assert.deepEqual(stampDutyFigures("VIC", 600000, true), { duty: 0, saving: 31070 });
  assert.deepEqual(stampDutyFigures("VIC", 750000, true), { duty: 40070, saving: 0 });
});

test("the planner's first-home estimate phases in general duty between published thresholds", () => {
  // NSW follows Duties Act 1997 s78A(2) — the concession tapers, so halfway through the range
  // the duty is $19,593.50 (saving $15,093.50), not half the general duty. VIC tapers the duty
  // itself, so its midpoint is half the general duty.
  assert.deepEqual(stampDutyFigures("NSW", 900000, true), { duty: 19593.50, saving: 15093.50 });
  assert.deepEqual(stampDutyFigures("VIC", 675000, true), { duty: 17785, saving: 17785 });
});

test("stamp duty distinguishes a zero purchase from a state requiring manual input", () => {
  assert.deepEqual(stampDutyFigures("NSW", 0, false), { duty: 0, saving: 0 });
  assert.deepEqual(stampDutyFigures("VIC", 0, false), { duty: 0, saving: 0 });
  assert.deepEqual(stampDutyFigures("QLD", 600000, true), { duty: null, saving: 0 });
});

test("LMI: none at 20% down; the deposit still needed to avoid it", function(){
  assert.equal(lmiFigures(800000, 20).lmi, 0);
  var f = lmiFigures(800000, 10);
  assert.equal(f.loan, 720000);
  assert.equal(f.lvr, 0.9);
  assert.ok(f.lmi > 0);
  assert.equal(f.depositFor80, 80000);
});

test("repayments: $600,000 over 30 years at 6% is $3,597.30 a month", function(){
  var f = repaymentFigures(600000, 6, 30, "PI");
  assert.equal(f.monthly, 3597.3);
  assert.ok(Math.abs(f.totalInterest - (3597.3 * 360 - 600000)) < 5, "about $695,028 of interest over the term");
  assert.equal(repaymentFigures(600000, 6, 30, "IO").monthly, 3000);
});

test("what a lender might lend: the loan whose repayments at the rate + 3 take exactly what's spare", function(){
  // $7,827.74 take-home less $3,000 living = $4,827.74 spare — the repayment on $600,000 at 9% over 30 years.
  var f = borrowingPower(7827.74, 3000, 0, 6, 30);
  assert.equal(f.assessedRate, 9);
  assert.equal(f.spare, 4827.74);
  assert.equal(f.maxLoan, 600000);
  assert.equal(borrowingPower(3000, 3500, 0, 6, 30).maxLoan, 0, "nothing spare, nothing lent");
});
