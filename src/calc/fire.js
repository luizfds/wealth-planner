import { ageOn, savedPlanningAge } from "./people.js";
import { localDateStr } from "../lib/format.js";
import { state } from "../state.js";
import { toAudAmount, totalDebtsValue, totalNetWorthValue, liquidAssetsValue, scenarioTotals, currentScenario, scenarioLegChanges, scenarioLegContext } from "./engine.js";
import { ipProperties, propertyIlliquidEquityToday, loanRepaymentMonthly, loanEndDate, addYearsIso } from "./property.js";
import { sumField } from "./ledger.js";
import { getTaxPeople, annualSuperContributions } from "./tax.js";
import { projectionRatios } from "./actuals.js";

// ---------------- Financial independence, the Australian way ----------------
//
// The reason this is its own module rather than three more lines in the Dashboard: in Australia
// "how far am I from FIRE?" is not one question, it's two, and the second is the one that bites.
//
//   1. Will the pot ever be big enough?           — the 4% rule, which the app already had
//   2. Can you *reach* preservation age on it?    — super is locked until 60, so retiring at 52
//                                                   means funding eight years from money that
//                                                   isn't super. That's the bridge.
//
// A plan can pass (1) comfortably and still be impossible, because most of the wealth is behind
// the preservation-age wall. Reporting a single "progress %" against total net worth — which is
// what this app did until now — hides exactly that, and hides it in the optimistic direction.
//
// Everything here works in **today's dollars** (a real return, not a nominal one), so every
// figure is directly comparable to the expenses the user actually typed in. That also sidesteps
// the nominal-series-vs-real-target mismatch the projection chart still has.

// Preservation age is 60 for everyone born on or after 1 July 1964 — i.e. anyone with a
// meaningful number of working years left. Kept configurable anyway: it costs one field, and a
// hardcoded constant in a planning tool invites nobody to check whether it still applies to them.
export var DEFAULT_PRESERVATION_AGE = 60;

export function fireSettings(today){
  var f = state.fire || {};
  var people = getTaxPeople();
  var person = people.includes(f.person) ? f.person : people[0];
  var profile = person && state.tax && state.tax.settings && state.tax.settings[person];
  var age = ageOn(profile && profile.dateOfBirth, today || localDateStr());
  return {
    person: person || "", ageFromPeople: age != null,
    currentAge: age != null ? age : savedPlanningAge(state, person || ""),
    retireAge: f.retireAge == null || f.retireAge === "" ? null : Number(f.retireAge),
    preservationAge: f.preservationAge == null || f.preservationAge === "" ? DEFAULT_PRESERVATION_AGE : Number(f.preservationAge)
  };
}

// Which money can actually fund an early retirement, and which only looks like it can.
//
// Three traps avoided here, all of which the old single-number version fell into:
//   - Super is not accessible wealth before preservation age, however large it is.
//   - Property equity is held separately. Only scheduled investment property sales fund drawdown.
//   - propertyEquityToday() already folds in the offset balance, and liquidAssetsValue() counts
//     offsets too — so combining those two double-counts every offset dollar. This uses the
//     *illiquid* equity helper for the property side, leaving offsets to the liquid side alone.
export function fireWealthSplit(){
  var superValue = 0, vehicleOther = 0;
  state.assets.forEach(function(a){
    var value = toAudAmount(a, a.amount);
    var cat = a.category || "Other";
    if(cat === "Super") superValue += value;
    else if(cat !== "Cash" && cat !== "Shares") vehicleOther += value;
  });
  var ipEquity = 0, pporEquity = 0;
  state.properties.forEach(function(p){
    var equity = propertyIlliquidEquityToday(p);
    if(p.kind === "IP") ipEquity += equity; else pporEquity += equity;
  });
  // Debts (credit cards, personal loans) come off the accessible side — they're claims on the
  // money you'd be living on, not on super.
  var debts = totalDebtsValue();
  return {
    accessible: liquidAssetsValue() - debts,
    superValue: superValue,
    ipEquity: ipEquity,
    pporEquity: pporEquity,
    vehicleOther: vehicleOther,
    debts: debts,
    // What the old panel measured progress against, kept so the UI can show the difference rather
    // than silently restating a number the user has already read and formed expectations about.
    totalNetWorth: totalNetWorthValue()
  };
}

// Today's rental cash flow and equity, carried in real dollars until an explicit sale.
export function retirementPropertyByAge(currentAge, scenario = currentScenario(), toAge = 95){
  var byAge = {};
  var properties = ipProperties();
  if(currentAge == null || !properties.length) return byAge;

  var sales = scenarioLegChanges(scenario).filter(function(c){ return c.kind === "sell"; });
  var context = sales.length ? scenarioLegContext(scenario) : null;
  // Item 283 (M7): rent grows and repayments stop. Everything here is in today's dollars, so
  // rent grows at the *real* rent-growth rate — nominal income growth deflated by inflation
  // (0 by default: income growth defaults to inflation, state.js). Expenses stay flat in real
  // terms, and the repayment stays flat in real terms until the loan ends (a fixed rate;
  // conservative, as this module is everywhere). An interest-only loan's principal at term end
  // is not modelled, as before — the loan just stops costing a repayment. The old version held
  // rent flat at today's level and deducted the full repayment to age 95 even after the loan
  // was paid off, which understated both.
  var todayStr = localDateStr();
  var incomeGrowth = (Number(state.projection && state.projection.incomeGrowthRate) || 0) / 100;
  var inflation = (Number(state.projection && state.projection.inflationRate) || 0) / 100;
  var rentGrowthReal = (1 + incomeGrowth) / (1 + inflation) - 1;
  properties.forEach(function(p){
    var sale = sales.find(function(c){ return c.propertyId === p.id; });
    var saleYear = sale ? Math.max(0, Math.floor(Number(sale.fromYear) || 0)) + 1 : Infinity;
    var rentGross = sumField(p.income || [], "yearly");
    var expenses = sumField(p.expenses || [], "yearly");
    var equity = Math.max(0, propertyIlliquidEquityToday(p));
    for(var age = currentAge; age <= toAge; age++){
      var year = age - currentAge + 1;
      var flow = byAge[age] || (byAge[age] = { rent: 0, equity: 0, proceeds: 0, workingAdjustment: 0 });
      if(year < saleYear){
        var ageDate = addYearsIso(todayStr, age - currentAge);
        var repayment = 0;
        (p.loans || []).forEach(function(l){
          var end = loanEndDate(l, todayStr);
          if(end && ageDate > end) return;
          repayment += loanRepaymentMonthly(l) * 12;
        });
        flow.rent += rentGross * Math.pow(1 + rentGrowthReal, age - currentAge) - expenses - repayment;
        flow.equity += equity;
        // scenarioTotals already removed this property's cash flow in its eventual monthly total.
        if(sale) flow.workingAdjustment += context.sold[p.id].cashMonthly * 12;
      }
      if(year === saleYear){
        flow.proceeds += context.sold[p.id].proceedsAt(year) / Math.pow(1 + context.inflationRate, year);
      }
    }
  });
  return byAge;
}

// Real (inflation-adjusted) return: what the portfolio actually gains in purchasing power. Using
// the nominal rate here and an un-inflated expense figure is the exact mismatch that made the
// projection chart's FI year three years early.
export function realReturnRate(){
  var nominal = (Number(state.projection.investReturnRate) || 0) / 100;
  var inflation = (Number(state.projection.inflationRate) || 0) / 100;
  return (1 + nominal) / (1 + inflation) - 1;
}

// One run of the plan at a given retirement age, in today's dollars.
//
// Conservative on both sides of the ledger: contributions land at the end of a year (so they
// don't compound for a year they weren't there), withdrawals come out at the start (so they
// don't earn a year's growth on the way out).
export function simulateRetirementAt(retireAge, opts){
  opts = opts || {};
  var settings = fireSettings();
  var currentAge = opts.currentAge != null ? opts.currentAge : settings.currentAge;
  var preservationAge = opts.preservationAge != null ? opts.preservationAge : settings.preservationAge;
  if(currentAge == null || retireAge == null) return null;

  var split = opts.split || fireWealthSplit();
  var r = opts.realReturn != null ? opts.realReturn : realReturnRate();
  var annualExpenses = opts.annualExpenses != null ? opts.annualExpenses : fireAnnualExpenses(opts.scenario);
  var annualSavings = opts.annualSavings != null ? opts.annualSavings : fireAnnualSavings(opts.scenario);
  var superContrib = opts.superContributions != null ? opts.superContributions : annualSuperContributions();

  var propertyByAge = opts.propertyByAge || retirementPropertyByAge(currentAge, opts.scenario, Math.max(95, opts.toAge || 0, retireAge));
  var accessible = split.accessible;
  var superValue = split.superValue;
  // The what-if applies to the first year. Working cash changes land alongside normal
  // savings; in retirement they change the funds available to pay that year's expenses.
  const firstYearCashAdjustment = opts.firstYearCashAdjustment ?? 0;
  const cashAtAge = age => age === currentAge ? firstYearCashAdjustment : 0;
  // v3.125.0: opts.returns — one real return per year from now — replaces the steady rate, for the
  // range of outcomes (calc/outcomes.js).
  var path = opts.returns;
  var rAt = function(age){ var k = age - currentAge; return path && path[k] != null ? path[k] : r; };

  // Phase 1 — still working.
  for(var age = currentAge; age < retireAge; age++){
    var workingProperty = propertyByAge[age];
    if(workingProperty) accessible += workingProperty.proceeds;
    accessible = accessible * (1 + rAt(age)) + annualSavings + cashAtAge(age) + (workingProperty ? workingProperty.workingAdjustment : 0);
    superValue = superValue * (1 + rAt(age)) + superContrib;
  }
  var accessibleAtRetire = accessible, superAtRetire = superValue;

  // Phase 2 — the bridge. Living off accessible wealth alone; super keeps growing, untouched.
  var bridgeYears = Math.max(0, preservationAge - retireAge);
  var bridgeSurvives = true, bridgeNeeded = 0, bridgeOutlay = 0;
  for(var y = 0; y < bridgeYears; y++){
    var ry = rAt(retireAge + y);
    var bridgeProperty = propertyByAge[retireAge + y];
    var outlay = annualExpenses - cashAtAge(retireAge + y) - (bridgeProperty ? bridgeProperty.rent + bridgeProperty.proceeds : 0);
    bridgeOutlay += outlay;
    bridgeNeeded = Math.max(bridgeNeeded, bridgeOutlay);
    accessible -= outlay;
    if(accessible < 0){ bridgeSurvives = false; accessible = 0; }
    accessible = accessible * (1 + ry);
    superValue = superValue * (1 + ry);
  }

  // Phase 3 — super unlocks and the whole pot has to sustain the 4% draw.
  var from = Math.max(retireAge, preservationAge);
  var openingProperty = propertyByAge[from];
  var potAtPreservation = accessible + superValue + cashAtAge(from) + (openingProperty ? openingProperty.proceeds : 0);
  var targetFI = annualExpenses * 25;
  // v3.125.0: with opts.toAge, also spend the pot down year by year to that age — the test a run of
  // uneven returns is judged by, since the 4% rule is itself a summary of such runs.
  var lastsTo = null;
  if(opts.toAge != null){
    var pot = accessible + superValue;
    lastsTo = opts.toAge;
    for(var a2 = from; a2 < opts.toAge; a2++){
      var retiredProperty = propertyByAge[a2];
      pot -= annualExpenses - cashAtAge(a2) - (retiredProperty ? retiredProperty.rent + retiredProperty.proceeds : 0);
      if(pot < 0){ lastsTo = a2; break; }
      pot *= 1 + rAt(a2);
    }
  }
  return {
    retireAge: retireAge,
    bridgeYears: bridgeYears,
    accessibleAtRetire: accessibleAtRetire,
    superAtRetire: superAtRetire,
    bridgeNeeded: bridgeNeeded,
    bridgeSurvives: bridgeSurvives,
    accessibleAtPreservation: accessible,
    superAtPreservation: superValue,
    potAtPreservation: potAtPreservation,
    targetFI: targetFI,
    potSustains: potAtPreservation >= targetFI,
    lastsTo: lastsTo,
    passes: bridgeSurvives && potAtPreservation >= targetFI
  };
}

// Annual living costs, today's dollars — the same definition the 4% target has always used:
// the scenario's shared plus housing costs, excluding investment property (a business-like
// expense funded by its own rent).
export function fireAnnualExpenses(scenario){
  var t = scenarioTotals(scenario || currentScenario());
  return (t.sharedMonthly + t.homeMonthly) * 12;
}
// After-tax cash surplus. effectiveIncomeItems() (via scenarioTotals) already excludes Gross rows
// in favour of the synthetic net-of-tax-and-super rows, so this is spendable money and employer
// super is *not* in it — which is why super is contributed separately in the simulation above
// rather than double-counted here.
export function fireAnnualSavings(scenario){
  var t = scenarioTotals(scenario || currentScenario());
  // v3.52.0: on "actuals", the same scaling the projection uses (calc/actuals.js).
  var r = projectionRatios();
  if(!r.actuals) return t.netMonthly * 12;
  return (t.netMonthly + r.incomeDelta - r.spendDelta) * 12;
}

// The earliest age at which both tests pass. Returns null when no age up to the cap works, which
// is a real answer — "not on these numbers" — and better than a reassuring one.
export function earliestWorkableRetirementAge(opts){
  opts = opts || {};
  var settings = fireSettings();
  var currentAge = opts.currentAge != null ? opts.currentAge : settings.currentAge;
  if(currentAge == null) return null;
  var cap = opts.maxAge != null ? opts.maxAge : 75;
  // Hoisted so a 50-age search doesn't re-derive the same wealth split and rates 50 times.
  var shared = {
    split: opts.split || fireWealthSplit(),
    realReturn: opts.realReturn != null ? opts.realReturn : realReturnRate(),
    annualExpenses: opts.annualExpenses != null ? opts.annualExpenses : fireAnnualExpenses(opts.scenario),
    annualSavings: opts.annualSavings != null ? opts.annualSavings : fireAnnualSavings(opts.scenario),
    superContributions: opts.superContributions != null ? opts.superContributions : annualSuperContributions(),
    currentAge: currentAge,
    firstYearCashAdjustment: opts.firstYearCashAdjustment,
    propertyByAge: opts.propertyByAge || retirementPropertyByAge(currentAge, opts.scenario, Math.max(95, cap)),
    preservationAge: opts.preservationAge != null ? opts.preservationAge : settings.preservationAge
  };
  for(var age = currentAge; age <= cap; age++){
    var run = simulateRetirementAt(age, shared);
    if(run && run.passes) return age;
  }
  return null;
}
