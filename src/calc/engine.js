import { autoKey } from "./syncmerge.js";
import { state } from "../state.js";
import { LIQUID_CATEGORIES, MARKET_CURRENCY, IP_CATEGORY } from "../constants.js";
import { periodsOf, toWeekly, sumField, sumFieldForScenario, sumFieldActiveInYear, isActiveInYear, resolveSharedAmount } from "./ledger.js";
import {
  recalcPurchase, homeMortgageBudgetRows, ipProperties, ipExpensesMonthly, ipLoansMonthly,
  shockedLoanRepaymentMonthly, scenarioInflatableHomeItems,
  calcRepaymentMonthly, purchaseActiveRate, loanBalanceAfterMonths,
  propertiesTotalEquityToday, propertiesOffsetTotal, landTaxDetailForProperty,
  loanPaidOut, loanRateOn, propertyCostBase, loanRepaymentMonthly,
  projectedLandTaxByProperty
} from "./property.js";
import { getTaxPeople, computePersonTax, annualSuperContributions, scenarioIncomeMonthly, scenarioIncomeRows, scenarioOneOffYearly, takeHomeAdjust, personTakeHomeParts } from "./tax.js";
import { fmtCurrency0, localDateStr, fmtDate } from "../lib/format.js";
import { daysBetween } from "../lib/calendar.js";
import { dueAfterDays } from "./estimates.js";
import { projectionRatios } from "./actuals.js";
import { eventEffects } from "./lifeevents.js";
import { loggedSinceRecorded } from "./accounts.js";
import { scenarioSharedItems, effectiveChanges } from "./scenariochanges.js";
import { legsMonthly, legsInYear, monthsFromNow } from "./scenariolegs.js";
import { isDraftKey } from "./scenariodraft.js";
import { saleCgt } from "./salecgt.js";
import { drawFor } from "./cashdraw.js";
import { scenarioPlanningAge } from "./people.js";

// Every non-Shares asset, and every Shares holding on the ASX, is already AUD — the only
// currency this app ever mixes in is USD (US-market and Crypto holdings, see MARKET_CURRENCY).
// Converts one asset's dollar amount (its current .amount, or a historical .value from its own
// history[]) to AUD using the visitor's own stored rate (state.fx.usdAud — see state.js for how
// it gets set) before it's added into any total that spans multiple holdings/currencies at once.
// A single row's own display (the Shares table's Value/Price columns) deliberately stays in its
// native currency and never calls this — only cross-holding sums (net worth, liquid assets,
// portfolio charts, the Shares gain/loss glance) need a common currency to add correctly. No
// rate set yet: passes the amount through unconverted, same as every one of these totals behaved
// before this existed — a portfolio with no USD holdings needs no rate at all, and one that does
// but hasn't set a rate is no worse off than today rather than having its USD holdings zeroed out.
export function toAudAmount(item, amount){
  amount = Number(amount) || 0;
  if(item.category !== "Shares") return amount;
  var currency = MARKET_CURRENCY[item.market] || "AUD";
  if(currency === "AUD") return amount;
  var rate = Number(state.fx && state.fx.usdAud) || 0;
  return rate > 0 ? amount * rate : amount;
}

export function unconvertedHoldings(st = state, withHistory = false){
  const rate = Number(st.fx?.usdAud);
  if(Number.isFinite(rate) && rate > 0) return [];
  return (st.assets || []).filter(asset => asset?.category === "Shares" &&
    (MARKET_CURRENCY[asset.market] || "AUD") === "USD" &&
    ((Number(asset.amount) !== 0 && Number.isFinite(Number(asset.amount))) ||
      (withHistory && (asset.history || []).some(row => Number(row?.value) !== 0 && Number.isFinite(Number(row?.value))))));
}

export function totalAssetsValue(){
  return state.assets.reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0);
}

// Anything owed outside a property loan (credit cards, personal loans, BNPL — property loans
// stay tracked on the Properties tab, already netted into propertiesTotalEquityToday()). No
// interest/repayment modeling here on purpose — just a flat balance subtracted from net worth,
// unlike a property loan's full amortization schedule. Keeping it this simple was a deliberate
// scope call, not an oversight; a fuller debt-payoff model (minimum payments, interest accrual)
// would be a real follow-up feature, not a quick addition to this one.
export function totalDebtsValue(){
  return state.debts.reduce(function(s, d){ return s + (Number(d.balance) || 0); }, 0);
}

// v3.135.0 (item 166): with what's been logged against each account since its balance was recorded.
export function netWorthComponents(){
  return { assets:totalAssetsValue(), property:propertiesTotalEquityToday(),
    debts:totalDebtsValue(), movements:loggedSinceRecorded().total };
}
export function totalNetWorthValue(parts = netWorthComponents()){
  return parts.assets + parts.property - parts.debts + parts.movements;
}

// Cash + Shares (readily spendable) plus any property offset balances — the same definition
// already used by the Assets page's "Net worth if you buy" table, extracted here so the
// Dashboard's runway stat can reuse it instead of re-deriving it.
export function liquidAssetsValue(){
  return state.assets.filter(function(a){ return LIQUID_CATEGORIES.indexOf(a.category) !== -1; })
    .reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0) + propertiesOffsetTotal();
}

// How many months of expenses your liquid assets would cover at zero income — the standard
// "emergency fund" health check. Infinity reads oddly in the UI, so a scenario with $0 monthly
// expenses (nothing entered yet) reports null rather than a nonsensical number.
export function runwayMonths(monthlyExpenses){
  if(!monthlyExpenses || monthlyExpenses <= 0) return null;
  return liquidAssetsValue() / monthlyExpenses;
}

// Sums each asset/property's logged value ~30 days ago against its latest logged value, for
// comparing real month-over-month growth against a scenario's projected monthly surplus
// (scenarioTotals().netMonthly) — a reality check on whether net worth is actually tracking the
// plan. Only counts items with at least one snapshot on/before the reference date and one after
// it (or today, for the "after" side) — an item with no history at all, or only very recent
// history, doesn't silently count as $0 growth; it's just excluded from the comparison.
export function actualAssetGrowthLastMonth(){
  var today = new Date();
  var monthAgo = new Date(today.getTime());
  monthAgo.setDate(monthAgo.getDate() - 30);
  var monthAgoStr = localDateStr(monthAgo);
  var todayStr = localDateStr(today);

  function latestValueOnOrBefore(history, d){
    if(!history || !history.length) return null;
    var atOrBefore = history.filter(function(h){ return h.date <= d; });
    if(!atOrBefore.length) return null;
    return atOrBefore[atOrBefore.length - 1].value;
  }

  var trackedCount = 0;
  var deltaSum = 0;
  state.assets.forEach(function(a){
    var before = latestValueOnOrBefore(a.history, monthAgoStr);
    var after = latestValueOnOrBefore(a.history, todayStr);
    if(after == null) after = Number(a.amount) || 0; // today's live value if never explicitly logged today
    if(before == null) return; // no snapshot old enough to compare against — exclude, don't assume $0
    deltaSum += toAudAmount(a, after) - toAudAmount(a, before);
    trackedCount++;
  });

  return { deltaSum: deltaSum, trackedCount: trackedCount, hasData: trackedCount > 0 };
}

// Assets whose logged value is stale (>=30 days old) or that have never been logged at all —
// a nudge, not an error: the app has no way to push a notification when it's closed (no
// backend), so this only surfaces on load/whenever the Dashboard re-renders.
// v3.114.0: due on each kind's own rhythm (calc/estimates.js DUE_DAYS) — super about twice a year, a
// car valued from its price never — not every asset every 30 days.
export function staleAssets(today){
  today = today || localDateStr();
  var result = [];
  state.assets.forEach(function(a){
    var due = dueAfterDays(a, today);
    if(due == null) return;
    var hist = a.history;
    var lastDate = hist && hist.length ? hist[hist.length - 1].date : null;
    // Calendar days, not 24-hour blocks: across Sydney's spring-forward the day is 23 hours,
    // so the old ms arithmetic called a snapshot logged exactly `due` days ago one day fresh.
    var days = lastDate ? daysBetween(today, lastDate) : null;
    // label (v3.32.1): two people's "Superannuation" were indistinguishable in the banner.
    if(days == null || days >= due) result.push({ what: a.what, label: a.person ? a.what + " — " + a.person : a.what, days: days });
  });
  return result;
}

function addYearsIso(iso, years){
  return (Number(String(iso).slice(0, 4)) + years) + String(iso).slice(4);
}
// v3.173.0 (item 208): what a scenario's own changes need from the household — each owner's marginal
// rate (a shared property splits evenly, so it's their average) and, for a sale, what the property
// brings in the year it's sold and the cash it stops making.
var LEG_KINDS = { rent: 1, ip: 1, cost: 1, sell: 1, extra: 1, once: 1 };
// v3.183.0 (item 214): a change can start in a year (fromYear), at an age (when: "age", whenAge) or when cash
// reaches an amount (when: "cash", whenCash). An age becomes its year here; with no age known it never
// starts. Cash is decided year by year inside computeNetWorthSeries. Copies — the saved changes stay as typed.
export function scenarioLegChanges(scenario){
  var age = scenarioPlanningAge(state);
  var today = localDateStr();
  return effectiveChanges(scenario, state).filter(function(c){ return c && LEG_KINDS[c.kind]; }).map(function(c){
    // Item 251: a month becomes months from now (and the year it falls in); rent or a cost can stop in one.
    var endMonth = (c.kind === "rent" || c.kind === "cost") ? monthsFromNow(c.untilMonth, today) : null;
    if(c.when === "month" || endMonth != null){
      var startMonth = c.when === "month" ? (monthsFromNow(c.fromMonth, today) || 0) : null;
      c = Object.assign({}, c, { endMonth: endMonth });
      if(startMonth != null){ c.startMonth = startMonth; c.fromYear = Math.floor(startMonth / 12); }
      if(c.when === "month") return c;
    }
    if(c.when !== "age") return c;
    if(age == null || !isFinite(Number(c.whenAge))) return Object.assign({}, c, { never: true });
    return Object.assign({}, c, { fromYear: Math.max(0, Math.round(Number(c.whenAge) - age)) });
  }).filter(function(c){ return !c.never; });
}
export function isCashTriggered(c){ return !!(c && c.when === "cash" && c.kind !== "sell" && Number(c.whenCash) > 0); }
// v3.177.0 (item 204): a scenario can carry its own assumptions — an "assume" change (return, inflation,
// a rate rise) laid over the household's projection settings. Everything the projection reads goes
// through this, so a what-if kept as a scenario draws exactly what the sliders showed.
export function projectionFor(scenario){
  var base = state.projection || {};
  var a = effectiveChanges(scenario, state).find(function(c){ return c && c.kind === "assume"; });
  if(!a) return base;
  var out = Object.assign({}, base);
  ["investReturnRate", "inflationRate", "rateShockPct"].forEach(function(k){ if(a[k] != null && a[k] !== "" && isFinite(Number(a[k]))) out[k] = Number(a[k]); });
  return out;
}
// The projection year a "retire" change stops pay from (1 = the coming twelve months), or null.
export function retireYearFor(scenario, currentAge){
  var r = effectiveChanges(scenario, state).find(function(c){ return c && c.kind === "retire"; });
  if(!r || currentAge == null || !isFinite(Number(r.age))) return null;
  return Math.max(1, Math.round(Number(r.age) - currentAge) + 1);
}
export function scenarioLegContext(scenario){
  var proj = projectionFor(scenario);
  var people = getTaxPeople(), rates = {};
  var rateOf = function(person){
    if(!(person in rates)){ var t = null; try { t = computePersonTax(person, { scenario: scenario }); } catch(e){} rates[person] = t ? Number(t.marginalRate) || 0 : 0; }
    return rates[person];
  };
  var marginalRateFor = function(owner){
    if(owner && people.indexOf(owner) !== -1) return rateOf(owner);
    return people.length ? people.reduce(function(sum, p){ return sum + rateOf(p); }, 0) / people.length : 0;
  };
  // v3.176.0: the tax effect in full — each owner's tax with the property's result against without
  // (so the Medicare levy surcharge, the brackets and the offsets all count), shared evenly when it's
  // the household's. Remembered by the figure, to the nearest $10: the projection asks every year.
  var taxMemo = {};
  var totalTaxOf = function(person, extra){
    var t = null;
    try { t = computePersonTax(person, extra ? { scenario: scenario, extraIpResult: extra } : { scenario: scenario }); } catch(e){}
    return t ? Number(t.totalTax) || 0 : 0;
  };
  var taxEffectFor = function(owner, taxableYearly){
    var owners = owner && people.indexOf(owner) !== -1 ? [owner] : people;
    if(!owners.length) return 0;
    var key = owners.join("|") + ":" + Math.round(taxableYearly / 10);
    if(key in taxMemo) return taxMemo[key];
    var share = taxableYearly / owners.length, effect = 0;
    owners.forEach(function(p){ effect += totalTaxOf(p, 0) - totalTaxOf(p, share); });
    return (taxMemo[key] = effect);
  };
  var propRate = (Number(proj.propertyAppreciationRate) || 0) / 100, rateShockPts = Number(proj.rateShockPct) || 0, todayStr = localDateStr();
  // The owner a sale's gain is taxed to: the one who owns it all, else shared evenly.
  var saleOwner = function(p){ var o = p.ownership || {}, names = Object.keys(o).filter(function(k){ return Number(o[k]) >= 100; }); return names.length === 1 ? names[0] : ""; };
  var sold = {};
  effectiveChanges(scenario, state).forEach(function(c){
    if(!c || c.kind !== "sell") return;
    var p = (state.properties || []).find(function(x){ return x.id === c.propertyId; });
    if(!p) return;
    var rentYearly = sumField(p.income || [], "yearly"), expYearly = sumField(p.expenses || [], "yearly");
    var loanMonthly = (p.loans || []).reduce(function(s2, l){ return s2 + shockedLoanRepaymentMonthly(l, rateShockPts); }, 0);
    var costBase = propertyCostBase(p);
    sold[p.id] = {
      cashMonthly: (rentYearly - expYearly) / 12 - loanMonthly,
      proceedsAt: function(year){
        var value = (Number(p.value) || 0) * Math.pow(1 + propRate, year);
        var debt = (p.loans || []).reduce(function(s3, l){ return loanPaidOut(l, addYearsIso(todayStr, year)) ? s3 : s3 + loanBalanceAfterMonths(l.balance, (Number(l.rate) || 0) + rateShockPts, l.termYears, year * 12, l.repaymentType); }, 0);
        var selling = value * (Number(c.sellingCostsPct) || 0) / 100;
        // v3.186.0 (item 217): capital gains tax as the sale works it out (calc/salecgt.js) — nothing on the
        // home, a former home exempt for six years after moving out, half the gain after a year, at the owners'
        // tax in full. With no cost base on record there's no gain to work out.
        var use = c.use || (p.kind === "IP" ? "never" : "home");
        var cgt = costBase == null ? 0 : saleCgt({ sale: value, sellingCosts: selling, costBase: costBase, bought: p.purchaseDate || "", sold: addYearsIso(todayStr, year),
          use: use, movedOut: c.movedOut || "", firstRentedValue: Number(c.firstRentedValue) || 0, taxOf: function(g){ return -taxEffectFor(saleOwner(p), g); } }).tax;
        return value - debt - selling - cgt;
      }
    };
  });
  // v3.174.0: what a property's loans still owe in a projected year — the most extra repayments can pay off.
  var loanBalanceAt = function(propertyId, year){
    var p = (state.properties || []).find(function(x){ return x.id === propertyId; });
    if(!p) return Infinity;
    return (p.loans || []).reduce(function(sum, l){ return loanPaidOut(l, addYearsIso(todayStr, year)) ? sum : sum + Math.max(0, loanBalanceAfterMonths(l.balance, (Number(l.rate) || 0) + rateShockPts, l.termYears, year * 12, l.repaymentType) - (Number(l.offsetBalance) || 0)); }, 0);
  };
  return { marginalRateFor: marginalRateFor, taxEffectFor: taxEffectFor, propRate: propRate, inflationRate: (Number(proj.inflationRate) || 0) / 100, rateShockPts: rateShockPts, sold: sold, loanBalanceAt: loanBalanceAt };
}
export function computeNetWorthSeries(scenario, horizonYears, opts){
  var cfg = state.purchase[scenario];
  var investCfg = state.invest[scenario];
  var investEnabled = !!(investCfg && investCfg.enabled);
  // Invest wins if a scenario's stored state somehow has both legs enabled (shouldn't happen —
  // the UI keeps them mutually exclusive, and migrateState() resolves it the same way on load —
  // but this keeps the math itself correct regardless of how state got here).
  var purchaseEnabled = !!(cfg && cfg.enabled) && !investEnabled;
  var proj = projectionFor(scenario);
  var propRate = (Number(proj.propertyAppreciationRate) || 0) / 100;
  // A scenario can override the global growth rate (e.g. to reflect its own state's
  // long-run average) via cfg.propertyGrowthRate; null/unset falls back to the global rate.
  var homePropRate = (cfg && cfg.propertyGrowthRate != null && cfg.propertyGrowthRate !== "")
    ? (Number(cfg.propertyGrowthRate) || 0) / 100
    : propRate;
  // Item 252: the home's growth tried at another rate (calc/scenariostress.js finds the one that breaks even).
  if(opts && opts.homeGrowthPct != null) homePropRate = (Number(opts.homeGrowthPct) || 0) / 100;
  var investRate = (Number(proj.investReturnRate) || 0) / 100;
  var inflationRate = (Number(proj.inflationRate) || 0) / 100;
  // opts.realTerms lets a caller pin the basis explicitly — the projection-accuracy panel compares
  // a stored reference series against real logged net worth, which is nominal by nature, so it
  // must not be silently deflated by whatever the preference happens to be today.
  var realTerms = opts && opts.realTerms != null ? !!opts.realTerms : proj.realTerms !== false;
  var rateShockPts = Number(proj.rateShockPct) || 0;
  var monthlyInvestRate = Math.pow(1 + investRate, 1 / 12) - 1;

  // Debts have no growth/repayment schedule of their own (see totalDebtsValue()) — folded into
  // the starting portfolio balance as a flat reduction, same treatment as any other liquid
  // asset/liability that isn't a property loan or the purchase/invest leg's own math.
  var nonPropertyAssets = totalAssetsValue() - totalDebtsValue() + loggedSinceRecorded().total;

  // The purchase calculator places LMI in either the loan balance or the settlement cash.
  var purchase = purchaseEnabled ? recalcPurchase(scenario) : null;
  var price = purchase ? purchase.price : 0;
  var loanBalance0 = purchase ? purchase.loanBalance : 0;
  var rate = purchaseEnabled ? purchaseActiveRate(cfg) + rateShockPts : 0;
  var term = purchaseEnabled ? cfg.termYears : 0;
  var repaymentMonthly = purchaseEnabled ? calcRepaymentMonthly(loanBalance0, rate, term, cfg.repaymentType) : 0;
  var upfrontCash = purchase ? purchase.upfrontCash : 0;
  // The invest leg's initial lump sum is money reallocated out of today's non-property assets
  // (the same way upfrontCash above leaves the liquid portfolio to become a deposit) — subtract
  // it from portfolio's starting point so it isn't compounded in both buckets at once.
  var investGrowthMonthly = investEnabled ? Math.pow(1 + (Number(investCfg.growthRatePct) || 0) / 100, 1 / 12) - 1 : 0;
  var investInitial = investEnabled ? Math.max(0, Number(investCfg.initialAmount) || 0) : 0;
  var investBalance = investInitial;
  // Item 251: a purchase can happen in a later month (cfg.buyMonth "YYYY-MM"). Until then nothing is owned or owed,
  // its repayment and home costs don't run, and its cash leaves at the start of the year it falls in.
  var buyMonth = purchaseEnabled ? (monthsFromNow(cfg.buyMonth, localDateStr()) || 0) : 0;
  var buyYear = buyMonth > 0 ? Math.floor(buyMonth / 12) + 1 : 0;
  var ownedShare = function(y){ return buyMonth <= 0 ? 1 : Math.max(0, Math.min(12, y * 12 - Math.max(buyMonth, (y - 1) * 12))) / 12; };
  var upfrontLater = buyYear ? upfrontCash : 0;
  if(buyYear) upfrontCash = 0;
  var portfolio = nonPropertyAssets - upfrontCash - investInitial;
  // v3.183.0 (item 214): the money a deposit can come from — cash, shares and offsets (liquidAssetsValue,
  // as "cash at settlement" counts it) — followed beside the portfolio, which also holds super. A change
  // waiting on cash looks at this.
  var cashTrack = liquidAssetsValue() + loggedSinceRecorded().total - upfrontCash - investInitial;

  // Cash survival shares the projection's cash flows, with separate opening debts and super.
  var spendable = opts && opts.spendable;
  var debts = spendable ? spendable.debts : 0;
  var superBalance = spendable ? spendable.superValue : 0;

  var ipLoansMonthlyShocked = ipProperties().reduce(function(s, p){
    return s + p.loans.reduce(function(ss, l){ return ss + shockedLoanRepaymentMonthly(l, rateShockPts); }, 0);
  }, 0);
  var fixedMonthly = ipLoansMonthlyShocked; // the purchase's repayment is added per year: ownedShare
  // Income grew at 0% for the whole horizon until now — not as a modelling choice but because
  // scenarioTotals() was read once, before the loop. Against expenses inflating every year that
  // had the surplus shrinking annually and going negative partway through a 20-year horizon. The
  // default matches inflation, so the surplus at least holds its real value.
  var incomeGrowthRate = (Number(proj.incomeGrowthRate) || 0) / 100;
  var todayStr = localDateStr();
  var homeMortgageRows = homeMortgageBudgetRows(state, scenario);

  // Item 282 (M6): the rate the cash-survival path's debts grow at. Debts (credit cards,
  // personal loans) carry no rate of their own, so the rate is the balance-weighted average of
  // the household's actual loans — the purchase leg's mortgage and every property loan, each at
  // its rate plus the projection's rate shock. With no loans there is no borrowing rate to apply
  // and the debts stay flat: growing them at the investment return (the old behaviour)
  // understated a card balance compounding at 20% and overstated a cheap one, and the two
  // errors partly cancelled the missing super contributions (also item 282).
  var loanRateSum = 0, loanRateWeight = 0;
  if(purchaseEnabled && loanBalance0 > 0){ loanRateSum += loanBalance0 * rate; loanRateWeight += loanBalance0; }
  state.properties.forEach(function(p){
    (p.loans || []).forEach(function(l){
      if(loanPaidOut(l, todayStr)) return;
      var bal = Math.max(0, (Number(l.balance) || 0) - (Number(l.offsetBalance) || 0));
      if(bal <= 0) return;
      loanRateSum += bal * ((Number(loanRateOn(l, todayStr)) || Number(l.rate) || 0) + rateShockPts);
      loanRateWeight += bal;
    });
  });
  var householdLoanRate = loanRateWeight > 0 ? loanRateSum / loanRateWeight : null;
  var monthlyLoanRate = householdLoanRate != null ? Math.pow(1 + householdLoanRate / 100, 1 / 12) - 1 : 0;

  // Income and inflatable expenses are now summed per year rather than once, because a row can
  // stop (item.endDate). Both are computed from the same year index so a row that ends drops out
  // of both the series and the surplus on the same boundary.
  // Scenario-resolved, and the end-date filter is handed *into* the tax chain rather than applied
  // to its output: a salary that ends in three years has to stop being taxed, not just stop being
  // counted, or the remaining income keeps paying tax on money nobody earns.
  // Retirement stops pay, not income. A "retire" change ends the Gross rows, and the
  // exclusion goes *into* the tax chain through includeRow rather than filtering its output:
  // take-home is recomputed without the pay, so the pay, the bonuses and the pay's share of
  // the lodgement settlement all stop together, and the tax on what remains is worked out on
  // that remainder rather than on a salary nobody earns any more (the same reason the
  // projection honours endDate through includeRow — see calc/tax.js). Net rows — rent,
  // dividends, interest, anything else typed — are not Gross rows and keep flowing, as do
  // the dividends and franking credits the Shares records carry (calc/tax.js personDividends)
  // and the property rent the synthetic rent rows carry. A Gross row with an endDate before
  // retirement is already gone by then; isActiveInYear still decides that first.
  function activeIncomeMonthlyAt(year){
    var retired = !!(retireYear && year >= retireYear);
    return scenarioIncomeMonthly({
      scenario: scenario,
      includeRow: function(row){ return isActiveInYear(row, year, todayStr) && !(retired && row.incomeType === "Gross"); },
      // v3.149.0: a projection year is a whole year — a row is in it or not (includeRow decides).
      wholeYears: true
    });
  }
  // v3.52.0: on "actuals", income and living costs carry the monthly differences measured on the
  // lines that have been logged (calc/actuals.js); everything else stays as planned.
  var ratios = (opts && opts.ratios) || projectionRatios();
  function activeInflatableMonthlyAt(year){
    return (sumFieldActiveInYear(scenarioSharedItems(scenario, state), "monthly", year, todayStr, function(item){
        return resolveSharedAmount(item, scenario);
      }) + (ratios.spendDelta || 0)) +
      ipProperties().reduce(function(sum, p){
        return sum + sumFieldActiveInYear(p.expenses, "monthly", year, todayStr);
      }, 0);
  }

  function landTaxAdjustmentMonthlyAt(year){
    var adjustment = 0;
    // Item 288 (M12): the land-tax row in each IP's expenses is today's figure. The projection
    // replaces it with the year-specific one — land values grown at the property rate, NSW on
    // its three-year average, today's table (the table is not indexed; the row's note says so).
    // The sale leg already offsets the sold property's current costs. Reassess
    // only the properties still held so the sale also changes their tax bracket.
    const held = p => soldFrom[p.id] == null || year < soldFrom[p.id];
    var projectedLandTax = projectedLandTaxByProperty(year, proj.propertyAppreciationRate, proj.inflationRate, held);
    ipProperties().filter(held).forEach(function(p){
      var row = (p.expenses || []).find(function(i){ return i.id === "landTaxAuto"; });
      if(row && !isActiveInYear(row, year, todayStr)) return;
      const current = row ? periodsOf(Number(row.amount) || 0, row.freq || "Monthly").monthly : 0;
      adjustment += (projectedLandTax[p.id] || 0) / 12 - current;
    });
    return adjustment;
  }
  // The scenario's own home costs, apart: a home bought later doesn't cost anything before it's bought.
  function activeHomeMonthlyAt(year){ return sumFieldActiveInYear(scenarioInflatableHomeItems(scenario), "monthly", year, todayStr); }

  // v3.125.0: a range of outcomes runs this hundreds of times with a different sequence of returns
  // each time (calc/outcomes.js) — opts.investReturns[year] and opts.propertyReturns[year] replace
  // the steady rates for that year, and opts.cache keeps the per-year income and costs (which don't
  // depend on returns, and are the slow part) between runs.
  var investPath = opts && opts.investReturns, propPath = opts && opts.propertyReturns, cache = opts && opts.cache;
  // v3.126.0: life events (calc/lifeevents.js), in today's dollars, inflated to the year they land.
  var events = opts && opts.events ? opts.events : (state.lifeEvents || []), thisYear = Number(todayStr.slice(0, 4));
  var propFactor = 1;
  /** @type {any} */
  var points = [];
  // The rows whose dates decide whether they count in a year; a year's key is which of them do.
  var datedRows = [].concat(state.income || [], scenarioSharedItems(scenario, state), scenarioInflatableHomeItems(scenario),
    ipProperties().reduce(function(a, p){ return a.concat(p.expenses || [], p.income || []); }, [])).filter(function(r){ return r && (r.startDate || r.endDate); });
  var yearKey = function(y){ return datedRows.map(function(r){ return isActiveInYear(r, y, todayStr) ? "1" : "0"; }).join(""); };
  var lastYearKey = null, lastYc = null;
  var allLegs = scenarioLegChanges(scenario), legCtx = allLegs.length ? scenarioLegContext(scenario) : null;
  // v3.183.0 (item 214): a change waiting on cash joins the year cash first reaches its amount (at the
  // year's start); until then it isn't in. triggers[id] = the year it started, or null if it never did.
  var pending = allLegs.filter(isCashTriggered), legs = allLegs.filter(function(c){ return !isCashTriggered(c); });
  var triggers = {};
  pending.forEach(function(c){ triggers[c.id] = null; });
  var soldFrom = {};
  var retireYear = (opts && opts.retireYear != null) ? opts.retireYear : retireYearFor(scenario, opts && opts.currentAge != null ? opts.currentAge : scenarioPlanningAge(state));
  // Item 277 (M1): the yearly concessional contributions that land in super — employer SG plus
  // salary sacrifice, after 15% contributions tax — the same figure the FIRE simulation adds to
  // super each working year (calc/fire.js, now calc/tax.js: annualSuperContributions). The
  // projection used to compound only today's super balance, so the two calculators disagreed by
  // six figures over a working life. Cached in opts.cache alongside the per-year income/costs:
  // the range-of-outcomes runs call this hundreds of times with a shared cache, and the
  // contribution is scenario-independent, so recomputing the tax chain per run would be pure
  // waste. Not part of the liquid cash track — super isn't spendable cash — only of the
  // portfolio, which already holds today's super balance.
  var superContribYearly = cache && cache.superContribYearly != null ? cache.superContribYearly : annualSuperContributions();
  if(cache) cache.superContribYearly = superContribYearly;
  legs.forEach(function(c){ if(c.kind === "sell" && legCtx.sold[c.propertyId]) soldFrom[c.propertyId] = Math.max(0, Math.floor(Number(c.fromYear) || 0)) + 1; });
  for(var year = 0; year <= horizonYears; year++){
    if(year > 0 && pending.length){
      pending = pending.filter(function(c){
        if(cashTrack < Number(c.whenCash)) return true;
        triggers[c.id] = year;
        legs = legs.concat([Object.assign({}, c, { fromYear: year - 1 })]);
        return false;
      });
    }
    var lg = legs.length && year > 0 ? legsInYear(legs, year, legCtx) : null;
    if(year > 0 && propPath) propFactor *= 1 + (propPath[year] != null ? propPath[year] : propRate);
    // Year 1 starts at today's age. Super opening next year cannot cover a gap this year.
    var superOpen = spendable && spendable.currentAge != null &&
      spendable.currentAge + Math.max(0, year - 1) >= spendable.preservationAge;
    var lowestSpendable = cashTrack + investBalance - debts + (superOpen ? superBalance : 0);
    if(year > 0){
      var yc = cache && cache[year];
      if(!yc){
        // v3.180.1: a year's income and costs only differ from the year before when a dated row starts
        // or stops — otherwise the year before's (the tax worked out again for every year was most of
        // a series' time, and Plan → Scenarios draws one per scenario on every click). The key is
        // which dated rows are active — and whether pay has stopped: no row marks the retirement
        // year, so without it a pre-retirement year's income would be reused for a retired year.
        var key = yearKey(year) + (retireYear && year >= retireYear ? "|retired" : "");
        yc = key === lastYearKey && lastYc ? lastYc : { inflatable: activeInflatableMonthlyAt(year), home: activeHomeMonthlyAt(year), income: activeIncomeMonthlyAt(year) };
        lastYearKey = key; lastYc = yc;
        // Land tax can change each year even while the same dated rows stay active.
        yc = { ...yc, landTaxAdjustment: landTaxAdjustmentMonthlyAt(year) };
        if(cache) cache[year] = yc;
      }
      var landTaxAdjustment = yc.landTaxAdjustment;
      var owned = ownedShare(year);
      var inflatableThisYear = (yc.inflatable + landTaxAdjustment + (yc.home || 0) * owned) * Math.pow(1 + inflationRate, year);
      // Pay already stopped inside activeIncomeMonthlyAt (the Gross rows are out of the tax
      // chain from the retirement year), so this is the income that still arrives — rent,
      // dividends, interest — grown as before. Zeroing it here used to wipe those too.
      var incomeThisYear = (yc.income + (ratios.incomeDelta || 0)) * Math.pow(1 + incomeGrowthRate, year);
      // Explicit cash-flow stress overlays are caller-owned; the saved plan is unchanged.
      // Lost income and rent shortfall are net monthly cash impacts; maintenance is a one-off.
      var stress = opts && opts.cashFlowStress;
      var stressedYear = stress && year >= stress.startYear && year < stress.startYear + stress.duration;
      if(stressedYear){
        incomeThisYear = Math.max(0, incomeThisYear - stress.lostIncomeMonthly);
        inflatableThisYear += stress.vacancyCostMonthly;
      }
      // A return override applies only to its specified year; subsequent years recover to the scenario rate.
      monthlyInvestRate = Math.pow(1 + (investPath && investPath[year] != null ? investPath[year] : investRate), 1 / 12) - 1;
      var ev = events.length ? eventEffects(events, year, thisYear) : null;
      var savingsThisYear = incomeThisYear - fixedMonthly - sumFieldActiveInYear(homeMortgageRows, "monthly", year, todayStr) - repaymentMonthly * owned - inflatableThisYear - (ev ? ev.yearly / 12 * Math.pow(1 + inflationRate, year) : 0);
      if(stressedYear && year === stress.startYear){
        portfolio -= stress.maintenanceCost;
        cashTrack -= stress.maintenanceCost;
      }
      if(year === buyYear){ portfolio -= upfrontLater; cashTrack -= upfrontLater; }
      if(ev && ev.lump){ portfolio += ev.lump * Math.pow(1 + inflationRate, year); cashTrack += ev.lump * Math.pow(1 + inflationRate, year); }
      // v3.173.0: the scenario's own changes — rent elsewhere, an investment property, a cost, a sale.
      if(lg){ savingsThisYear += lg.savingsMonthly; portfolio += lg.lump; cashTrack += lg.lump; }
      // "auto" mode redirects the scenario's own real monthly surplus into the invest leg's
      // growth rate instead of the generic portfolio rate — not an extra contribution on top of
      // it, which would double-count the same money. "manual" pins a fixed figure instead, and
      // whatever's left of the actual surplus still compounds in the generic portfolio as usual.
      if(spendable) lowestSpendable = Math.min(lowestSpendable, cashTrack + investBalance - debts + (superOpen ? superBalance : 0));
      for(var m = 0; m < 12; m++){
        // Cash-flow overrides are differences against the household baseline, in nominal dollars.
        const monthlyCash = savingsThisYear + (opts?.monthlyCashAdjustments?.[(year - 1) * 12 + m] ?? 0);
        const investContribution = investEnabled
          ? (investCfg.contributionMode === "manual" ? (Number(investCfg.monthlyContribution) || 0) : monthlyCash)
          : 0;
        portfolio = portfolio * (1 + monthlyInvestRate) + (monthlyCash - investContribution);
        cashTrack = cashTrack * (1 + monthlyInvestRate) + (monthlyCash - investContribution);
        if(investEnabled) investBalance = investBalance * (1 + investGrowthMonthly) + investContribution;
        if(spendable){
          // Item 282 (M6): debts compound at the household's loan rate, not the investment
          // return — a liability grows at a borrowing cost. Super compounds at the return, as
          // before; its contributions land below, with the portfolio's.
          debts *= 1 + monthlyLoanRate;
          superBalance *= 1 + monthlyInvestRate;
          lowestSpendable = Math.min(lowestSpendable, cashTrack + investBalance - debts + (superOpen ? superBalance : 0));
        }
      }
      // Item 277 (M1): contributions land at the end of the working year, after that year's
      // growth — the same timing as simulateRetirementAt (fire.js). They stop when pay stops
      // (the retirement year). Item 282 (M6): the cash-survival path's own super balance gets
      // them too — it used to compound today's balance only, so the odds were computed on a
      // super balance that never grew. The balance only counts toward spendable cash once
      // preservation age is reached (superOpen above), but the contributions accrue before that.
      if(!(retireYear && year >= retireYear)){
        portfolio += superContribYearly;
        if(spendable) superBalance += superContribYearly;
      }
    }
    var propGrowth = propPath ? propFactor : Math.pow(1 + propRate, year);
    var homeValue = price * (propPath ? propFactor * Math.pow((1 + homePropRate) / (1 + propRate), year) : Math.pow(1 + homePropRate, year));
    // Item 251: bought later — at its price then (what's typed), growing from that month; owed from it.
    var heldMonths = year * 12 - buyMonth;
    if(buyMonth > 0) homeValue = heldMonths >= 0 ? homeValue / Math.pow(1 + homePropRate, buyMonth / 12) : 0;
    var loanBal = purchaseEnabled && heldMonths >= 0 ? loanBalanceAfterMonths(loanBalance0, rate, term, heldMonths, cfg.repaymentType) : 0;
    var homeEquity = purchaseEnabled ? (homeValue - loanBal) : 0;
    var propertiesEquitySum = state.properties.reduce(function(sum, p){
      if(soldFrom[p.id] && year >= soldFrom[p.id]) return sum; // sold in this scenario
      var val = (Number(p.value) || 0) * propGrowth;
      var loanNet = (p.loans || []).reduce(function(s, l){
        // v3.41.0: nothing owed from the year a "Paid out on" date has passed.
        if(loanPaidOut(l, addYearsIso(todayStr, year))) return s;
        var bal = loanBalanceAfterMonths(l.balance, (Number(l.rate) || 0) + rateShockPts, l.termYears, year * 12, l.repaymentType);
        return s + Math.max(0, bal - (Number(l.offsetBalance) || 0));
      }, 0);
      return sum + (val - loanNet);
    }, 0);
    var nominal = homeEquity + portfolio + investBalance + propertiesEquitySum + (lg ? lg.equity : 0);
    // Today's dollars by default. A nominal series is arithmetically fine and completely unusable
    // as a plan: "$6,379,600 at year 20" can't be weighed against the expenses actually typed in,
    // because those are in today's money and that isn't. Deflating by the same inflation rate the
    // model already applies to expenses puts every figure on one scale.
    // v3.34.0: the parts as well as the sum, on the same basis, for the Projections milestones and
    // the year-by-year download. Charts only read x and y.
    var deflate = realTerms ? Math.pow(1 + inflationRate, year) : 1;
    var propertiesDebt = state.properties.reduce(function(sum, p){
      if(soldFrom[p.id] && year >= soldFrom[p.id]) return sum;
      return sum + (p.loans || []).reduce(function(s, l){
        if(loanPaidOut(l, addYearsIso(todayStr, year))) return s;
        return s + Math.max(0, loanBalanceAfterMonths(l.balance, (Number(l.rate) || 0) + rateShockPts, l.termYears, year * 12, l.repaymentType) - (Number(l.offsetBalance) || 0));
      }, 0);
    }, 0);
    var point = {
      x: year, y: nominal / deflate,
      investments: (portfolio + investBalance) / deflate,
      propertyEquity: (homeEquity + propertiesEquitySum + (lg ? lg.equity : 0)) / deflate,
      debt: (loanBal + propertiesDebt + (lg ? lg.debt : 0)) / deflate
    };
    if(spendable) point.lowestSpendable = lowestSpendable / deflate;
    points.push(point);
  }
  points.triggers = triggers;
  return points;
}

export function recalcComputedItems(){
  state.properties.forEach(function(p){
    if(p.kind !== "IP") return;
    var pmFeeItem = p.expenses.find(function(i){ return i.id === "pmFee6"; });
    if(!pmFeeItem){
      // Born with the same category migrateState seeds onto every other investment-property cost:
      // this row is created here at runtime rather than by the migration, so without it a brand-new
      // property's PM fee would be the one line sitting under "Uncategorised" in the rollups.
      pmFeeItem = { id: "pmFee6", what: "Property Manager Fee", classification: "Needs", category: IP_CATEGORY, account: "", amount: 0, freq: "Weekly", computed: true, computedNote: "" };
      p.expenses.push(pmFeeItem);
    }
    var rentWeekly = toWeekly(sumField(p.income, "yearly") / 52, "Weekly");
    var pmPercent = p.pmFee.percent;
    var pmFlat = p.pmFee.flat;
    var pmFlatWeekly = pmFlat * 12 / 52; // pmFlat is a flat $/month fee; this row's frequency is Weekly
    pmFeeItem.amount = Math.round((rentWeekly * (pmPercent / 100) + pmFlatWeekly) * 100) / 100;
    pmFeeItem.freq = "Weekly";
    pmFeeItem.computedNote = "auto: " + pmPercent + "% of rent + $" + pmFlat.toFixed(2) + "/mo";

    // Land tax, on the same computed-row footing as the PM fee above and for the same reason: it
    // is derived from other fields, so typing it in by hand would go stale the moment land value
    // or the portfolio changes. Unlike the PM fee it is not a function of *this* property alone —
    // it is this property's apportioned share of one aggregated per-state assessment (see
    // landTaxByState) — which is exactly why it cannot be a figure the user maintains per row.
    //
    // Yearly, because that is how it is assessed and how the notice arrives; every rollup in the
    // app converts frequencies anyway, so this is the frequency that needs no explaining.
    var landTaxItem = p.expenses.find(function(i){ return i.id === "landTaxAuto"; });
    var landTaxDetail = landTaxDetailForProperty(p.id);
    var landTax = Math.round((landTaxDetail ? landTaxDetail.tax : 0) * 100) / 100;
    if(!landTaxItem){
      // Only created once there is something to show. A $0 row on every property that has not had
      // a land value entered yet would be five lines of noise across the Budget page saying
      // nothing — and unlike the PM fee, most portfolios legitimately owe no land tax at all.
      if(landTax <= 0) return;
      landTaxItem = { id: "landTaxAuto", what: "Land Tax", classification: "Needs", category: IP_CATEGORY, account: "", amount: 0, freq: "Yearly", computed: true, computedNote: "" };
      p.expenses.push(landTaxItem);
    }
    landTaxItem.amount = landTax;
    landTaxItem.freq = "Yearly";
    // Two different sentences, because the number means two different things. Alone, it is the tax
    // on this property's land. Aggregated, it is a share of one combined assessment — and naming
    // this property's own land value there would caption the figure with a value that, by itself,
    // owes nothing at all.
    landTaxItem.computedNote = landTaxDetail && landTaxDetail.groupCount > 1
      ? "auto: share of " + p.state + " land tax on $" + Math.round(landTaxDetail.groupLandValue).toLocaleString("en-AU") + " combined land value across " + landTaxDetail.groupCount + " properties — the projection uses today's table"
      : "auto: " + p.state + " land tax on $" + Math.round(Number(p.landValue) || 0).toLocaleString("en-AU") + " land value — the projection uses today's table";
  });
  // v3.181.0: and any scenario being edited (its draft, calc/scenariodraft.js), so its loan row follows its calculator.
  state.scenarios.concat(Object.keys(state.purchase || {}).filter(isDraftKey)).forEach(function(scenario){
    var cfg = state.purchase[scenario];
    var loanRow = (state.home[scenario] || []).find(function(i){ return i.id === "homeLoanRow"; });
    if(!loanRow) return;
    if(cfg && cfg.enabled && cfg.syncRepayment){
      var out = recalcPurchase(scenario);
      loanRow.amount = Math.round(out.repaymentMonthly * 100) / 100;
      loanRow.freq = "Monthly";
      loanRow.computed = true;
      loanRow.computedNote = "auto: from purchase calculator above";
    } else if(loanRow.computed){
      loanRow.computed = false;
    }
  });

  var people = getTaxPeople();
  // One computed row per thing it's for. A sync merge used to keep two (matched by content, the same rent at two amounts
  // read as two rows), and only the first was kept up to date — the second, stale, was counted too: an old rent, each
  // bonus and a person's lodgement twice. The first is kept; any later one goes (calc/syncmerge.js now merges them by
  // this key, so it doesn't happen again).
  var seenAuto = {};
  state.income = state.income.filter(function(i){
    var k = autoKey(i);
    if(!k) return true;
    if(seenAuto[k]) return false;
    seenAuto[k] = true;
    return true;
  });
  state.income = state.income.filter(function(i){ return !(i.syntheticNetFor && people.indexOf(i.syntheticNetFor) === -1); });
  var liveOneOffs = {}, liveRefunds = {}, liveEnding = {};
  people.forEach(function(person){
    // v3.80.0: regular take-home only; each bonus gets its own yearly row below.
    // v3.145.0: and a rental's tax saving split out as the refund it arrives in (personTakeHomeParts).
    var split = personTakeHomeParts(person);
    var adj = takeHomeAdjust(person);
    var monthly = split.regularMonthly;
    var existing = state.income.find(function(i){ return i.syntheticNetFor === person; });
    var note = "auto: what " + person + "'s payslip pays now, after tax & super (tax as withheld)" +
      (function(){ var bits = [].concat(split.oneOffs.length ? ["bonuses"] : [], split.ending.length ? ["pay that stops"] : [], split.refund ? ["what settles at lodgement"] : []);
        return bits.length ? " — " + bits.join(", ").replace(/, ([^,]*)$/, " and $1") + " are rows of their own" : ""; })() +
      (adj ? " — set to what actually lands, " + (adj < 0 ? "−" : "+") + "$" + Math.round(Math.abs(adj)).toLocaleString("en-AU") + "/mo against the tax estimate" : "");
    if(existing){
      existing.amount = monthly;
      existing.freq = "Monthly";
      existing.computed = true;
      existing.computedNote = note;
    } else {
      state.income.push({
        syntheticNetFor: person, computed: true, what: person + " — Net income (after tax & super)",
        classification: "", account: "", incomeType: "Net", amount: monthly, freq: "Monthly",
        computedNote: note
      });
    }
    split.oneOffs.forEach(function(o){
      var id = o.row.id;
      if(!id) return;
      liveOneOffs[id] = true;
      var row = state.income.find(function(i){ return i.syntheticOneOffFor === id; });
      var fields = { what: (o.row.what || "Bonus") + " — after tax", amount: o.net, freq: "Yearly", irregular: true, dueMonth: o.row.dueMonth || null,
        computed: true, incomeType: "Net", person: person, account: o.row.account || "",
        computedNote: "auto: " + (o.row.what || "this bonus") + " after tax, at " + person + "'s top rate — lands once a year" };
      if(row) Object.assign(row, fields);
      else state.income.push(Object.assign({ syntheticOneOffFor: id, classification: "" }, fields));
    });
    // v3.148.0 / v3.151.0: pay that stops within the year — the monthly take-home includes it while
    // it's paid, as a payslip does; this row takes it off from the day after it stops.
    split.ending.forEach(function(e){
      var id = e.row.id;
      if(!id) return;
      liveEnding[id] = true;
      var er = state.income.find(function(i){ return i.syntheticEndingFor === id; });
      var from = new Date(Date.parse(e.endDate + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
      var ef = { what: (e.row.what || "Pay") + " ends " + fmtDate(e.endDate) + " — after tax", amount: -e.monthly, freq: "Monthly", startDate: from, endDate: "", computed: true, incomeType: "Net", person: person, account: e.row.account || "",
        computedNote: "auto: " + (e.row.what || "this pay") + " stops after " + fmtDate(e.endDate) + " — take-home is this much lower from then" };
      if(er) Object.assign(er, ef);
      else state.income.push(Object.assign({ syntheticEndingFor: id, classification: "" }, ef));
    });
    // v3.145.0 / v3.151.0: what settles at lodgement — the rental's loss, the bonus taxed above
    // what was withheld, pay that stopped, deductions — once a year when the refund (or bill) lands.
    if(split.refund){
      liveRefunds[person] = true;
      var refundRow = state.income.find(function(i){ return i.syntheticRefundFor === person; });
      var amt = split.refund.amount, isRefund = amt >= 0;
      var why = [];
      if(split.refund.rental > 0) why.push("the rental tax saving (" + fmtCurrency0.format(split.refund.rental) + ")");
      why.push("tax on the whole year against what each pay withholds");
      var refundFields = { what: person + (isRefund ? " — Tax refund at lodgement" : " — Tax to pay at lodgement"), amount: amt, freq: "Yearly", irregular: true, dueMonth: split.refund.dueMonth,
        computed: true, incomeType: "Net", person: person,
        computedNote: "auto: " + (isRefund ? "what comes back" : "what's owed") + " when " + person + "'s return is lodged — " + why.join(" and ") + ". Not in any payslip" };
      if(refundRow) Object.assign(refundRow, refundFields);
      else state.income.push(Object.assign({ syntheticRefundFor: person, classification: "", account: "" }, refundFields));
    }
  });
  state.income = state.income.filter(function(i){ return !i.syntheticOneOffFor || liveOneOffs[i.syntheticOneOffFor]; });
  state.income = state.income.filter(function(i){ return !i.syntheticRefundFor || liveRefunds[i.syntheticRefundFor]; });
  state.income = state.income.filter(function(i){ return !i.syntheticEndingFor || liveEnding[i.syntheticEndingFor]; });

  var ipPropertyIds = state.properties.filter(function(p){ return p.kind === "IP"; }).map(function(p){ return p.id; });
  state.income = state.income.filter(function(i){ return !(i.syntheticRentForProperty && ipPropertyIds.indexOf(i.syntheticRentForProperty) === -1); });
  state.properties.filter(function(p){ return p.kind === "IP"; }).forEach(function(p){
    var monthlyRent = Math.round(sumField(p.income, "monthly") * 100) / 100;
    var existingRent = state.income.find(function(i){ return i.syntheticRentForProperty === p.id; });
    var note = "auto: rent for " + p.what + " — edit in Accounts → Property";
    if(existingRent){
      existingRent.amount = monthlyRent;
      existingRent.freq = "Monthly";
      existingRent.computed = true;
      existingRent.computedNote = note;
    } else {
      state.income.push({
        syntheticRentForProperty: p.id, computed: true, what: p.what + " — Rent",
        classification: "", account: "", incomeType: "Net", amount: monthlyRent, freq: "Monthly",
        computedNote: note
      });
    }
  });

  state.assets.forEach(function(a){
    if(a.category !== "Vehicle") return;
    var price = Number(a.purchasePrice) || 0;
    var rate = Number(a.depreciationRate) || 0;
    if(!a.purchaseDate || price <= 0){ a.computed = false; return; }
    var years = Math.max(0, (Date.now() - new Date(a.purchaseDate + "T00:00:00").getTime()) / (365.25 * 24 * 60 * 60 * 1000));
    a.amount = Math.max(0, Math.round(price * Math.pow(1 - rate / 100, years)));
    a.computed = true;
    a.computedNote = "auto: " + rate + "%/yr declining balance from " + fmtCurrency0.format(price) + " (" + fmtDate(a.purchaseDate) + ")";
  });
}

// The household as it is now — the scenario marked Current situation. Selecting another scenario to
// study it must not change figures that describe today (the header, Home, goal dates, the emergency
// fund); those read this, and only scenario comparisons read state.activeScenario.
export function currentScenario(){
  var b = state.baselineScenario;
  return b && (state.scenarios || []).indexOf(b) !== -1 ? b : state.activeScenario;
}

// A manual Budget line that is the same payment as a computed mortgage row (a PPOR loan with
// "Include repayment in Budget" on, and a "Mortgage" line typed into Budget): the totals used to
// count both. Each match carries whether its amount is the computed one — only those are
// dropped from the totals, and the line itself stays in the Budget editor to delete. The
// Checks tab (health.js) warns about every name match, exact amount or not.
var MORTGAGE_LINE_NAME = /mortgage|home\s*loan/i;
export function duplicateMortgageLines(scenario){
  var rows = homeMortgageBudgetRows(state, scenario);
  if(!rows.length) return [];
  return scenarioSharedItems(scenario, state).filter(function(l){
    return l && MORTGAGE_LINE_NAME.test(l.what || "");
  }).map(function(l){
    var monthly = sumFieldForScenario([l], scenario, "monthly");
    var computed = rows.map(function(r){ return sumField([r], "monthly"); });
    return { line: l, monthly: monthly, computed: computed,
      exact: computed.some(function(c){ return Math.abs(monthly - c) <= 1; }) };
  });
}

export function scenarioTotals(scenario){
  // Per-scenario: an income row can carry the same scenarioOverrides map a shared expense can, and
  // a Gross row's override re-runs the whole tax computation (see scenarioIncomeMonthly). Before
  // this, every scenario shared one income figure and the Scenarios page could only compare
  // housing costs.
  var incomeMonthly = scenarioIncomeMonthly({ scenario: scenario });
  var ipMonthly = ipExpensesMonthly() + ipLoansMonthly();
  // v3.172.0: today's home lines are left out by a scenario that lives somewhere else.
  // v3.195.0 (item 226): today's home lines (Budget, homeCost) count as the home's cost, not as other
  // spending — the total's the same, but the card's "Home cost" and Benchmarks' housing read $0 for the
  // household itself after its home moved into Budget (v3.172.0).
  // A manual mortgage line that duplicates a computed row is counted once, through the
  // computed row — see duplicateMortgageLines above.
  var dupMortgageIds = duplicateMortgageLines(scenario).filter(function(d){ return d.exact; }).map(function(d){ return d.line.id; });
  var sharedItems = scenarioSharedItems(scenario, state).filter(function(l){ return !l || dupMortgageIds.indexOf(l.id) === -1; });
  var sharedMonthly = sumFieldForScenario(sharedItems.filter(function(l){ return !(l && l.homeCost); }), scenario, "monthly");
  var homeMonthly = sumField(state.home[scenario], "monthly") + sumFieldForScenario(sharedItems.filter(function(l){ return l && l.homeCost; }), scenario, "monthly") +
    sumField(homeMortgageBudgetRows(state, scenario), "monthly");
  var expensesMonthly = ipMonthly + sharedMonthly + homeMonthly;
  // v3.173.0 (item 208): the scenario's own changes, once they've all happened — rent elsewhere, an
  // investment property (its rent, costs, loan and tax effect), a new cost; a sale takes away what
  // that property brings in and costs.
  var legs = scenarioLegChanges(scenario), legUpfront = 0, legTax = 0;
  if(legs.length){
    var lctx = scenarioLegContext(scenario);
    var lm = legsMonthly(legs, lctx);
    incomeMonthly += lm.incomeMonthly; expensesMonthly += lm.expensesMonthly; homeMonthly += lm.homeMonthly;
    legUpfront = lm.upfront; legTax = lm.ipTaxMonthly;
    legs.forEach(function(c){
      var sold = c.kind === "sell" && lctx.sold[c.propertyId];
      if(sold) incomeMonthly -= sold.cashMonthly;
    });
  }
  // v3.80.0: what of that arrives once a year rather than monthly (bonuses), so the headline can
  // say what a normal month leaves. netMonthly stays the year's average for projections.
  var oneOffYearly = scenarioOneOffYearly({ scenario: scenario });
  // Item 248: the cash this scenario spends — its home's deposit and costs, what its changes buy — comes out of
  // cash, then offsets (calc/cashdraw.js, the order "Can we buy?" uses). An offset that's emptied stops saving its
  // loan's interest, and that is money out every month; the tax back on the deductible part comes once a year. The
  // household as it is spends nothing, and a scenario that's only somewhere cheaper to rent spends nothing either.
  // Item 256: only an interest-only loan's repayment rises with it; a P&I loan's stays the same and pays down slower,
  // which is said beside the month (slowerPaydownYearly), not taken out of it.
  var cashOut = scenarioCashOut(scenario, legUpfront), draw = null;
  if(cashOut > 0){
    draw = drawFor(cashOut);
    if(draw.extraInterestYearly > 0){
      expensesMonthly += draw.cashInterestYearly / 12;
      incomeMonthly += draw.taxBackYearly / 12;
      oneOffYearly += draw.taxBackYearly;
    }
  }
  var netMonthly = incomeMonthly - expensesMonthly;
  return {
    incomeMonthly: incomeMonthly, ipMonthly: ipMonthly, sharedMonthly: sharedMonthly,
    homeMonthly: homeMonthly, expensesMonthly: expensesMonthly, changesUpfront: legUpfront, changesTaxMonthly: legTax,
    netMonthly: netMonthly, netYearly: netMonthly * 12,
    oneOffYearly: oneOffYearly, regularNetMonthly: netMonthly - oneOffYearly / 12,
    rate: incomeMonthly > 0 ? netMonthly / incomeMonthly : 0,
    cashOut: cashOut, draw: draw,
    drawInterestMonthly: draw ? draw.cashInterestYearly / 12 : 0, drawTaxBackYearly: draw ? draw.taxBackYearly : 0,
    drawSlowerPaydownYearly: draw ? draw.slowerPaydownYearly : 0
  };
}
// The cash a scenario spends: its home's upfront cost (when it buys one, and isn't the household as it is) and
// what its changes take up front.
export function scenarioCashOut(scenario, legUpfront){
  if(!scenario || scenario === state.baselineScenario) return Math.max(0, Number(legUpfront) || 0);
  var cfg = state.purchase && state.purchase[scenario], inv = state.invest && state.invest[scenario];
  var home = 0;
  if(cfg && cfg.enabled && !(inv && inv.enabled)){
    var p = recalcPurchase(scenario);
    home = p ? p.upfrontCash : 0;
  }
  return Math.max(0, home + (Number(legUpfront) || 0));
}

// Item 247: the Home card's net savings as the lines that make it — so "how am I saving this?" has an answer on
// the card that raises it. The same parts scenarioTotals() adds up, named: money in by row (after tax, as the
// scenario has it), then the household budget, where you live, each investment property's running costs and its
// loan repayments (worked out from the loans, never a budget line), and the scenario's own changes. `regular` is
// a normal month (the card); bonuses and refunds follow, averaged, to `average` (netMonthly, the projection's).
// Each line: { label, monthly, oneOff?, go? } — go names where it's changed: income, budget, property.
export function savingsBreakdown(scenario){
  var t = scenarioTotals(scenario);
  var round = function(n){ return Math.round(n * 100) / 100; };
  var income = scenarioIncomeRows({ scenario: scenario }).map(function(r){
    return { label: r.what || "Income", monthly: periodsOf(Number(r.amount) || 0, r.freq).monthly, oneOff: !!(r.oneOff || r.irregular), go: r.syntheticRentForProperty ? "property" : "income" };
  });
  var sharedItems = scenarioSharedItems(scenario, state);
  var homeShared = sumFieldForScenario(sharedItems.filter(function(l){ return l && l.homeCost; }), scenario, "monthly") + sumField(homeMortgageBudgetRows(state, scenario), "monthly");
  var out = [
    { label: "Everyday spending", monthly: t.sharedMonthly, go: "budget" },
    { label: "Where you live", monthly: sumField(state.home[scenario], "monthly") + homeShared, go: "budget" }
  ];
  ipProperties().forEach(function(p){
    out.push({ label: (p.what || "Property") + " — running costs", monthly: sumField(p.expenses, "monthly"), go: "budget" });
    out.push({ label: (p.what || "Property") + " — loan repayments", monthly: (p.loans || []).reduce(function(s, l){ return s + loanRepaymentMonthly(l); }, 0), go: "property" });
  });
  // Item 248: what taking the cash out of an offset costs, and the tax back on it.
  // Item 256: an interest-only loan's is money out; a P&I loan's is said as a note — it slows the paydown.
  var notes = [];
  if(t.draw) t.draw.draws.forEach(function(d){
    if(!(d.interestYearly > 0)) return;
    if(d.interestOnly) out.push({ label: d.name + " — interest on the " + fmtCurrency0.format(d.take) + " taken out", monthly: d.interestYearly / 12, go: "property" });
    else notes.push((d.name.replace(/ offset$/, "") || "The loan") + " pays down about " + fmtCurrency0.format(d.interestYearly) + " a year slower, with " + fmtCurrency0.format(d.take) + " out of its offset — its repayment stays the same.");
  });
  if(t.drawTaxBackYearly > 0) income.push({ label: "Tax back on that interest", monthly: t.drawTaxBackYearly / 12, oneOff: true, go: "property" });
  // Whatever's left is the scenario's own changes (rent elsewhere, a property bought or sold) — none for the
  // household as it is, but the lines must add up to the card for any scenario.
  var listedIn = income.reduce(function(s, r){ return s + r.monthly; }, 0);
  var listedOut = out.reduce(function(s, r){ return s + r.monthly; }, 0);
  var changesIn = t.incomeMonthly - listedIn, changesOut = t.expensesMonthly - listedOut;
  if(Math.abs(changesIn) >= 0.005) income.push({ label: "This scenario's changes", monthly: round(changesIn), oneOff: false, go: "scenario" });
  if(Math.abs(changesOut) >= 0.005) out.push({ label: "This scenario's changes", monthly: round(changesOut), go: "scenario" });
  return {
    income: income.map(function(r){ return Object.assign(r, { monthly: round(r.monthly) }); }),
    out: out.filter(function(r){ return Math.abs(r.monthly) >= 0.005; }).map(function(r){ return Object.assign(r, { monthly: round(r.monthly) }); }),
    regular: t.regularNetMonthly, oneOffMonthly: t.oneOffYearly / 12, average: t.netMonthly, notes: notes
  };
}

// Needs/Wants is a view of cash spending, never another expense added to the scenario.
// Reconcile unclassified items/changes explicitly so the chart agrees with the financial totals.
export function scenarioBudgetComposition(scenario){
  var t = scenarioTotals(scenario), needs = 0, wants = 0, other = 0;
  var add = function(item, amount, housing){
    if(housing || item.id === "homeLoanRow" || item.classification === "Needs") needs += amount;
    else if(item.classification === "Wants") wants += amount;
    else other += amount;
  };
  scenarioSharedItems(scenario, state).forEach(function(item){ add(item, sumFieldForScenario([item],scenario,"monthly"), item.homeCost && (!item.classification || item.classification === "N/A")); });
  (state.home[scenario] || []).forEach(function(item){ add(item, sumField([item],"monthly"), !item.classification || item.classification === "N/A"); });
  ipProperties().forEach(function(p){
    (p.expenses || []).forEach(function(item){ add(item,sumField([item],"monthly"),false); });
    needs += (p.loans || []).reduce(function(n,l){ return n + loanRepaymentMonthly(l); },0);
  });
  var legs = scenarioLegChanges(scenario), ctx = scenarioLegContext(scenario);
  legs.forEach(function(c){
    var amount = legsMonthly([c],ctx).expensesMonthly;
    if(c.kind === "rent" || c.kind === "extra" || c.kind === "ip") needs += amount;
    else if(c.kind === "cost") add(c,amount,false);
  });
  needs += sumField(homeMortgageBudgetRows(state, scenario), "monthly") + t.drawInterestMonthly;
  // Includes credits and changes that have no Needs/Wants classification. Never hide a discrepancy.
  other += t.expensesMonthly - needs - wants - other;
  var round = function(v){ return Math.round(v * 100) / 100 || 0; };
  var regularIncome = t.incomeMonthly - t.oneOffYearly / 12;
  return { income: round(regularIncome), expenses: round(t.expensesMonthly), needs: round(needs), wants: round(wants),
    other: round(other), buffer: round(t.regularNetMonthly), annualAverage: round(t.netMonthly) };
}
