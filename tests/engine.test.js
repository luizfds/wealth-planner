import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, defaultInvestConfig, defaultPurchaseConfig } from "../src/state.js";
import {
  computeNetWorthSeries, scenarioTotals, totalDebtsValue, totalNetWorthValue, liquidAssetsValue, runwayMonths,
  actualAssetGrowthLastMonth, staleAssets
} from "../src/calc/engine.js";
import { computePersonTax, annualSuperContributions } from "../src/calc/tax.js";
import { simulateRetirementAt } from "../src/calc/fire.js";

// computeNetWorthSeries() is a module-level singleton consumer (imports { state } directly),
// so these tests reset every field it touches before each one rather than constructing a fresh
// state object — there's no dependency-injection seam here, and this mirrors how the app itself
// always has exactly one live `state`.
function resetState(){
  state.scenarios = ["Test"];
  state.baselineScenario = "Test";
  state.activeScenario = "Test";
  state.income = [{ what: "Salary", classification: "", account: "", incomeType: "Net", amount: 6000, freq: "Monthly" }];
  state.shared = [];
  state.home = { Test: [] };
  state.properties = [];
  state.assets = [];
  state.debts = [];
  state.purchase = { Test: defaultPurchaseConfig(0, 20, 6.0, 30, "NSW", false) };
  state.invest = { Test: defaultInvestConfig() };
  state.projection = { horizonYears: 5, investReturnRate: 0, propertyAppreciationRate: 0, inflationRate: 0, rateShockPct: 0 };
  state.tax = { sgRate: 12, settings: {} };
}

test("invest leg disabled: net worth series is unaffected (pure regression check)", function(){
  resetState();
  var series = computeNetWorthSeries("Test", 2);
  // $6000/mo income, no expenses, 0% portfolio growth => $72,000/yr accumulates in the generic
  // portfolio exactly as it always has, invest leg untouched.
  assert.ok(Math.abs(series[1].y - 72000) < 1e-6);
  assert.ok(Math.abs(series[2].y - 144000) < 1e-6);
});

test("invest leg 'auto' mode redirects the full monthly surplus into the leg's own growth rate, not on top of the generic portfolio", function(){
  resetState();
  state.invest.Test = Object.assign(defaultInvestConfig("Shares"), { enabled: true, contributionMode: "auto", growthRatePct: 0 });
  var series = computeNetWorthSeries("Test", 2);
  // With 0% growth on both legs, this must total exactly the same as the disabled case above —
  // redirecting where the $6000/mo surplus accumulates doesn't create or destroy money.
  assert.ok(Math.abs(series[1].y - 72000) < 1e-6);
  assert.ok(Math.abs(series[2].y - 144000) < 1e-6);
});

test("invest leg 'manual' mode splits the surplus between the leg and the generic portfolio, total unchanged", function(){
  resetState();
  state.invest.Test = Object.assign(defaultInvestConfig("Shares"), {
    enabled: true, contributionMode: "manual", monthlyContribution: 1000, growthRatePct: 0
  });
  var series = computeNetWorthSeries("Test", 1);
  // $1000/mo of the $6000/mo surplus goes to the invest leg, the remaining $5000/mo still
  // compounds in the generic portfolio as before — the combined total must be identical to the
  // single-bucket case, only the split between the two changes.
  assert.ok(Math.abs(series[1].y - 72000) < 1e-6);
});

// Item 277 (M1): the projection used to compound only today's super balance, while the FIRE
// page added each working year's contributions — the two disagreed by six figures over a
// working life. The projection must now add the same yearly contribution, and agree with FIRE.
test("the projection adds future super contributions, agreeing with the FIRE page", function(){
  resetState();
  // One $120,000 salary, super on top; the only asset is super, so the portfolio is super only.
  state.income = [{ what: "Salary", classification: "", account: "", incomeType: "Gross", person: "Alex", amount: 10000, freq: "Monthly", superMode: "On top" }];
  state.assets = [{ what: "Super", category: "Super", amount: 50000 }];
  state.projection = { horizonYears: 10, investReturnRate: 5, propertyAppreciationRate: 0, inflationRate: 0, rateShockPct: 0 };
  // Spend exactly the take-home, so the monthly surplus is $0 and nothing but super moves.
  var netMonthly = scenarioTotals("Test").netMonthly;
  state.shared = [{ what: "Living costs", classification: "", account: "", amount: netMonthly, freq: "Monthly" }];
  var contrib = annualSuperContributions();
  // $120,000 at 12% SG, after 15% contributions tax: $12,240/yr (and $122,400 over the 10 years
  // this test spans — the figure the old projection was missing, before any growth).
  assert.ok(Math.abs(contrib - 12240) < 1e-6, "yearly net contribution: " + contrib);
  var series = computeNetWorthSeries("Test", 10);
  var expected = 50000 * Math.pow(1.05, 10) + contrib * ((Math.pow(1.05, 10) - 1) / 0.05);
  assert.ok(Math.abs(series[0].y - 50000) < 1e-6, "year 0 is today's super only");
  assert.ok(Math.abs(series[10].y - expected) < 5, "projection super at year 10: " + series[10].y + " vs " + expected);
  // The FIRE page's super at the same retirement age, on the same return, must agree.
  var run = simulateRetirementAt(50, { currentAge: 40, preservationAge: 60, realReturn: 0.05,
    split: { accessible: 0, superValue: 50000 }, superContributions: contrib,
    annualSavings: 0, annualExpenses: 0, propertyByAge: {} });
  assert.ok(Math.abs(run.superAtRetire - expected) < 1e-6, "FIRE super at retirement: " + run.superAtRetire + " vs " + expected);
});

test("invest leg's initial lump sum is reallocated out of the generic portfolio, not duplicated", function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 50000 }];
  state.income = []; // isolate this test to the lump-sum reallocation, no monthly flow
  state.invest.Test = Object.assign(defaultInvestConfig("Shares"), {
    enabled: true, contributionMode: "manual", monthlyContribution: 0, initialAmount: 20000, growthRatePct: 0
  });
  var series = computeNetWorthSeries("Test", 0);
  // Today's snapshot (year 0, before any growth) must still total the original $50k regardless
  // of how much of it is earmarked for the invest leg vs. the generic portfolio.
  assert.ok(Math.abs(series[0].y - 50000) < 1e-6);
});

test("invest leg wins over an accidentally-also-enabled purchase leg, matching migrateState()'s own precedence", function(){
  resetState();
  state.purchase.Test = Object.assign(defaultPurchaseConfig(500000, 20, 6, 30, "NSW", true), { enabled: true });
  state.invest.Test = Object.assign(defaultInvestConfig("Shares"), { enabled: true, contributionMode: "manual", monthlyContribution: 0, growthRatePct: 0 });
  var series = computeNetWorthSeries("Test", 1);
  // If the purchase leg were still active too, year 0 would show ~$500k of home equity net of
  // the loan; with invest winning, there's no property leg at all, so year 0 is just $0 (no
  // assets, no invest lump sum, no property).
  assert.ok(Math.abs(series[0].y - 0) < 1e-6);
});

// ---------------- Retirement stops pay, not income ----------------
//
// A "retire" change used to zero the whole year's income at the retirement year — rent and
// dividends with it. Now the Gross rows end at that year and the tax chain recomputes
// take-home without them, while Net rows keep flowing. These tests pin the series itself
// (yearly increments, all rates at 0% so the arithmetic is exact), not the internals: with
// no assets, no expenses and no growth, a year's increment is exactly that year's income.
// They also pin the per-year cache: no row here has a date, so without the retirement
// boundary in the cache key the pre-retirement year's income would be reused after it.
function grossRow(person, amount){
  return { what: person + " salary", person: person, incomeType: "Gross", amount: amount, freq: "Yearly",
    superMode: "On top", sacrificeMode: "none" };
}
function yearlyIncrements(series){
  var out = [];
  for(var y = 1; y < series.length; y++) out.push(series[y].y - series[y - 1].y);
  return out;
}

test("retirement stops pay but rent keeps flowing", function(){
  resetState();
  state.income = [
    grossRow("Sam", 120000),
    { what: "Rent", classification: "", account: "", incomeType: "Net", amount: 2000, freq: "Monthly" }
  ];
  state.tax.privateHospitalCover = true; // no Medicare levy surcharge settling at lodgement
  state.projection.incomeGrowthRate = 0;
  var series = computeNetWorthSeries("Test", 4, { retireYear: 2 });
  var inc = yearlyIncrements(series);
  // Year 1 (working): take-home plus $24,000/yr rent plus the year's super contributions.
  // Years 2–4 (retired): rent alone — the drop from year 1 to year 2 is the year's take-home
  // plus the super contributions that stop with the pay (item 277).
  var takeHome = computePersonTax("Sam").netTakeHome;
  var contrib = annualSuperContributions();
  assert.ok(Math.abs((inc[0] - inc[1]) - (takeHome + contrib)) < 1, "only the pay stops: drop " + (inc[0] - inc[1]) + " vs take-home + super " + (takeHome + contrib));
  assert.ok(Math.abs(inc[1] - 24000) < 1, "rent in the first retired year: " + inc[1]);
  assert.ok(Math.abs(inc[2] - 24000) < 1, "rent in the second retired year: " + inc[2]);
  assert.ok(Math.abs(inc[3] - 24000) < 1, "rent in the third retired year: " + inc[3]);
});

test("retirement with pay only: income drops to zero and stays there", function(){
  resetState();
  state.income = [grossRow("Sam", 120000)];
  state.tax.privateHospitalCover = true;
  state.projection.incomeGrowthRate = 0;
  var series = computeNetWorthSeries("Test", 3, { retireYear: 2 });
  var inc = yearlyIncrements(series);
  assert.ok(inc[0] > 50000, "pay flows before retirement: " + inc[0]);
  assert.ok(Math.abs(inc[1]) < 1, "nothing in the first retired year: " + inc[1]);
  assert.ok(Math.abs(inc[2]) < 1, "nothing in the second retired year: " + inc[2]);
});

test("retirement: dividends from the Shares records keep flowing, franking refund included", function(){
  resetState();
  state.income = [grossRow("Sam", 120000)];
  // 1,000 units at $0.70, fully franked: $700 cash and a $300 franking credit a year.
  state.assets = [{ what: "ETF", category: "Shares", quantity: 1000, dividendPerUnit: 0.7, frankedPct: 100, person: "Sam" }];
  state.tax.privateHospitalCover = true;
  state.projection.incomeGrowthRate = 0;
  var series = computeNetWorthSeries("Test", 3, { retireYear: 2 });
  var inc = yearlyIncrements(series);
  assert.ok(inc[0] > 50000, "pay plus dividends before retirement: " + inc[0]);
  // Retired, the only taxable income is the $1,000 grossed-up dividend — no income tax or
  // levy on it — so what arrives is the $700 cash plus the $300 franking credit refunded.
  assert.ok(Math.abs(inc[1] - 1000) < 1, "dividends in the first retired year: " + inc[1]);
  assert.ok(Math.abs(inc[2] - 1000) < 1, "dividends in the second retired year: " + inc[2]);
});

test("retirement: non-pay income keeps growing at the income growth rate", function(){
  resetState();
  state.income = [
    grossRow("Sam", 120000),
    { what: "Rent", classification: "", account: "", incomeType: "Net", amount: 2000, freq: "Monthly" }
  ];
  state.tax.privateHospitalCover = true;
  state.projection.incomeGrowthRate = 5;
  var series = computeNetWorthSeries("Test", 3, { retireYear: 2 });
  var inc = yearlyIncrements(series);
  // Rent $24,000/yr grown 5% a year: year 2 is 24000 * 1.05^2, year 3 is 24000 * 1.05^3.
  assert.ok(Math.abs(inc[1] - 24000 * 1.1025) < 1, "rent in the first retired year, grown: " + inc[1]);
  assert.ok(Math.abs(inc[2] - 24000 * 1.157625) < 1, "rent in the second retired year, grown: " + inc[2]);
});

test("totalDebtsValue sums balances; totalNetWorthValue subtracts them", function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 10000 }];
  state.debts = [{ what: "Credit card", balance: 3000 }, { what: "Personal loan", balance: 7000 }];
  assert.equal(totalDebtsValue(), 10000);
  assert.equal(totalNetWorthValue(), 0); // 10,000 assets - 10,000 debts - $0 property equity
});

test("computeNetWorthSeries folds debts into the starting portfolio, not double-subtracted", function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 50000 }];
  state.debts = [{ what: "Credit card", balance: 20000 }];
  state.income = [];
  var series = computeNetWorthSeries("Test", 0);
  assert.ok(Math.abs(series[0].y - 30000) < 1e-6);
});

test("liquidAssetsValue only counts Cash/Shares categories, ignoring debts and illiquid assets", function(){
  resetState();
  state.assets = [
    { what: "Cash", category: "Cash", amount: 5000 },
    { what: "ETF", category: "Shares", amount: 3000 },
    { what: "Super", category: "Super", amount: 100000 }
  ];
  assert.equal(liquidAssetsValue(), 8000);
});

test("runwayMonths divides liquid assets by monthly expenses, and returns null rather than Infinity at $0 expenses", function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 12000 }];
  assert.equal(runwayMonths(3000), 4);
  assert.equal(runwayMonths(0), null);
  assert.equal(runwayMonths(null), null);
});

test("actualAssetGrowthLastMonth compares a ~30-day-old snapshot against the latest, excluding assets with no old-enough history", function(){
  resetState();
  var today = new Date();
  var monthAgo = new Date(today.getTime()); monthAgo.setDate(monthAgo.getDate() - 30);
  var monthAgoStr = monthAgo.toISOString().slice(0, 10);
  state.assets = [
    { what: "Cash", category: "Cash", amount: 6000, history: [{ date: monthAgoStr, value: 5000 }, { date: today.toISOString().slice(0, 10), value: 6000 }] },
    { what: "Brand new asset", category: "Cash", amount: 500, history: [] } // no old snapshot — must be excluded, not counted as $0 growth
  ];
  var result = actualAssetGrowthLastMonth();
  assert.equal(result.hasData, true);
  assert.equal(result.trackedCount, 1);
  assert.equal(result.deltaSum, 1000);
});

test("actualAssetGrowthLastMonth reports hasData:false when nothing has an old-enough snapshot", function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 1000, history: [] }];
  var result = actualAssetGrowthLastMonth();
  assert.equal(result.hasData, false);
  assert.equal(result.trackedCount, 0);
});

test("staleAssets flags never-logged assets and ones logged 30+ days ago, not recently-logged ones", function(){
  resetState();
  var today = new Date().toISOString().slice(0, 10);
  var old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  state.assets = [
    { what: "Never logged", category: "Cash", amount: 100, history: [] },
    { what: "Logged today", category: "Cash", amount: 100, history: [{ date: today, value: 100 }] },
    { what: "Logged 45 days ago", category: "Cash", amount: 100, history: [{ date: old, value: 100 }] }
  ];
  var stale = staleAssets();
  var names = stale.map(function(s){ return s.what; });
  assert.ok(names.indexOf("Never logged") !== -1);
  assert.ok(names.indexOf("Logged 45 days ago") !== -1);
  assert.ok(names.indexOf("Logged today") === -1);
});

test("one-year market crash recovers to baseline return in later years", function(){
  resetState();
  state.income = [];
  state.assets = [{ what: "Cash", category: "Cash", amount: 100000 }];
  state.projection.investReturnRate = 10;
  var shocked = computeNetWorthSeries("Test", 3, { investReturns: [undefined, -0.20] });
  var baseline = computeNetWorthSeries("Test", 3);
  assert.ok(Math.abs(shocked[1].y - 80000) < 1);
  assert.ok(Math.abs(shocked[2].y - 88000) < 1);
  assert.ok(Math.abs(shocked[3].y - 96800) < 1);
  assert.ok(shocked[3].y < baseline[3].y);
});

test("explicit zero return in a path overrides the configured rate for that year only", function(){
  resetState();
  state.income = [];
  state.assets = [{ what: "Cash", category: "Cash", amount: 100000 }];
  state.projection.investReturnRate = 10;
  var pts = computeNetWorthSeries("Test", 2, { investReturns: [undefined, 0] });
  assert.ok(Math.abs(pts[1].y - 100000) < 1);
  assert.ok(Math.abs(pts[2].y - 110000) < 1);
});

test("combined downside includes both lost income and market crash, without altering the saved plan", async function(){
  resetState();
  state.assets = [{ what: "Cash", category: "Cash", amount: 100000 }];
  state.projection.investReturnRate = 10;
  var { combinedStressSeries } = await import("../src/calc/outcomes.js");
  var opts = { investLoss: -0.20, propertyLoss: -0.10, marketDuration: 1,
    duration: 2, lostIncomeMonthly: 1000, vacancyCostMonthly: 500, maintenanceCost: 5000, realTerms: false };
  var before = JSON.stringify({ income: state.income, assets: state.assets, projection: state.projection });
  var combined = combinedStressSeries("Test", 3, opts);
  var combinedAgain = combinedStressSeries("Test", 3, opts);
  var baseline = computeNetWorthSeries("Test", 3, { realTerms: false });
  assert.deepEqual(combined, combinedAgain);
  assert.ok(combined[1].y < baseline[1].y);
  assert.ok(combined[2].y < baseline[2].y);
  assert.equal(JSON.stringify({ income: state.income, assets: state.assets, projection: state.projection }), before);
});

test("combined downside rejects invalid market or cash assumptions", async function(){
  resetState();
  var { combinedStressSeries } = await import("../src/calc/outcomes.js");
  assert.throws(() => combinedStressSeries("Test", 3, { marketDuration: 0 }), RangeError);
  assert.throws(() => combinedStressSeries("Test", 3, { lostIncomeMonthly: -5 }), RangeError);
});

test("staleAssets counts calendar days, not 24-hour blocks (T-14)", function(){
  resetState();
  // Cash is due after 35 days. 5 Sep → 10 Oct 2026 is 35 calendar days, but Sydney springs
  // forward on 4 Oct, so the span is only 839 hours: the old ms arithmetic called it 34 days
  // and the nudge came a day late. A 34-calendar-day snapshot on the same dates stays fresh.
  state.assets = [
    { what: "Logged 35 days ago", category: "Cash", amount: 100, history: [{ date: "2026-09-05", value: 100 }] },
    { what: "Logged 34 days ago", category: "Cash", amount: 100, history: [{ date: "2026-09-06", value: 100 }] }
  ];
  var stale = staleAssets("2026-10-10");
  assert.equal(stale.filter(function(s){ return s.what === "Logged 35 days ago"; })[0].days, 35);
  assert.ok(stale.some(function(s){ return s.what === "Logged 35 days ago"; }));
  assert.ok(!stale.some(function(s){ return s.what === "Logged 34 days ago"; }));
});

test("a manual mortgage line plus the loan's own repayment counts the mortgage once (T-10)", function(){
  resetState();
  state.properties = [{ id: "p1", kind: "PPOR", what: "Home", loans: [{
    id: "loan1", balance: 500000, rate: 6, termYears: 30, repaymentType: "PI",
    budgetRepayment: true, settlementDate: "2020-01-01" }] }];
  state.shared = [
    { id: "m1", what: "Mortgage", amount: 2997.75, freq: "Monthly" },
    { id: "g1", what: "Groceries", amount: 1000, freq: "Monthly" }
  ];
  var t = scenarioTotals("Test");
  // $2,997.75/mo for $500k at 6% over 30 years P&I, counted once — not $6,995.50.
  assert.equal(Math.round(t.expensesMonthly * 100) / 100, 3997.75);
  assert.equal(Math.round(t.homeMonthly * 100) / 100, 2997.75);
  // Without the toggle the manual line is the only mortgage, and counts in full.
  state.properties[0].loans[0].budgetRepayment = false;
  assert.equal(Math.round(scenarioTotals("Test").expensesMonthly * 100) / 100, 3997.75);
});
