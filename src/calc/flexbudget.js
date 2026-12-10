// ---------------- A flexible budget as well as a detailed one (v3.164.0, item 194) ----------------
//
// Thirty lines is a lot to keep. The same lines, read as three numbers: fixed bills (rent, power,
// insurance — they cost what they cost), one flexible amount for the month (groceries, fuel, eating
// out — what you can actually steer), and non-monthly costs set aside (rego, holidays, anything
// yearly or quarterly). Nothing about the lines changes; Budget → Group by → Flexible regroups them,
// so the two views always total the same. A line can say which it is (item.flexKind) when the
// guess is wrong. A category can roll what's unspent into next month (state.rollover[category] =
// the month it started). Pure.

import { budgetMonthsInWindow, freqStepMonths } from "./ledger.js";
import { monthBounds, shiftMonth } from "../lib/calendar.js";

export var FLEX_KINDS = ["fixed", "flex", "nonmonthly"];
export var FLEX_LABELS = { fixed: "Fixed bills", flex: "Flexible", nonmonthly: "Non-monthly" };

// Bills that cost what they cost, whatever the frequency: a weekly rent is as fixed as a monthly
// power bill, while weekly groceries are the money you steer.
var FIXED_WORDS = /investment property|rental|landlord|hous|rent\b|mortgage|home loan|loan|utilit|electric|\bgas\b|water|power|energy|insur|subscri|stream|membership|phone|mobile|internet|broadband|educat|school|childcare|council|strata|rates\b/i;

export function flexKindOf(item){
  item = item || {};
  if(FLEX_KINDS.indexOf(item.flexKind) !== -1) return item.flexKind;
  if(item.irregular || freqStepMonths(item.freq) > 1) return "nonmonthly";
  if(FIXED_WORDS.test((item.category || "") + " " + (item.what || ""))) return "fixed";
  if(item.classification === "Wants") return "flex";
  // A Needs line paid monthly is a bill; one paid weekly or fortnightly is spending.
  return item.freq === "Monthly" ? "fixed" : "flex";
}

function monthlyPlan(row, bounds){
  return (Number(row.monthly) || 0) * (bounds ? budgetMonthsInWindow(row.item, bounds.start, bounds.end) : 1);
}

// The flexible month. lines: [{ item, monthly }] (monthly already scenario-resolved, as the cards
// total it); transactions: state.transactions; ym: "YYYY-MM" — the period picker's month.
// opts.categoryOf(t) resolves a transaction's category the way the rest of the app does;
// opts.rollover = state.rollover. A transaction counts as flexible spending when it's logged against
// a flexible line, or against no line at all (a one-off is spending you chose).
export function flexMonth(lines, transactions, ym, opts){
  opts = opts || {};
  var categoryOf = opts.categoryOf || function(t){ return t.category || ""; };
  var flexLines = (lines || []).filter(function(l){ return flexKindOf(l.item) === "flex"; });
  const flexIds = new Set(flexLines.map(row => row.item.id).filter(Boolean));
  const spending = new Map();
  for(const t of transactions || []){
    if(!t?.date || (t.linkedExpenseId && !flexIds.has(t.linkedExpenseId))) continue;
    const month = t.date.slice(0, 7);
    const category = categoryOf(t) || "Other";
    if(month !== ym && !(opts.rollover?.[category] <= month && month < ym)) continue;
    if(!spending.has(month)) spending.set(month, Object.create(null));
    const byCategory = spending.get(month);
    byCategory[category] = (byCategory[category] || 0) + (Number(t.amount) || 0);
  }
  const plans = new Map();
  function planFor(month){
    if(!plans.has(month)){
      const bounds = monthBounds(month);
      const byCategory = Object.create(null);
      for(const row of flexLines){
        const category = (row.item.category || "").trim() || "Other";
        byCategory[category] = (byCategory[category] || 0) + monthlyPlan(row, bounds);
      }
      plans.set(month, byCategory);
    }
    return plans.get(month);
  }
  const planned = planFor(ym);
  const plannedTotal = Object.values(planned).reduce((sum, amount) => sum + amount, 0);
  const now = spending.get(ym) || Object.create(null);
  const spentTotal = Object.values(now).reduce((sum, amount) => sum + amount, 0);
  const cats = new Set([...Object.keys(planned), ...Object.keys(now), ...Object.keys(opts.rollover || {})]);
  const rolled = Object.create(null);
  let rolledTotal = 0;
  for(const category of cats){
    const start = opts.rollover?.[category];
    if(!start || start >= ym) continue;
    let balance = 0;
    for(let month = start, guard = 0; month < ym && guard < 120; month = shiftMonth(month, 1), guard++){
      balance += (planFor(month)[category] || 0) - (spending.get(month)?.[category] || 0);
    }
    rolled[category] = balance;
    rolledTotal += balance;
  }
  var byCategory = [...cats].map(function(c){
    var p = planned[c] || 0, s = now[c] || 0, r = rolled[c] || 0;
    return { category: c, planned: p, spent: s, rolled: r, left: p + r - s, rollover: !!(opts.rollover && opts.rollover[c]) };
  }).sort(function(a, b){ return b.planned - a.planned || b.spent - a.spent; });
  return { planned: plannedTotal, spent: spentTotal, rolled: rolledTotal, left: plannedTotal + rolledTotal - spentTotal, byCategory: byCategory };
}

// The three totals, a month each — the same money the detailed view totals.
export function flexTotals(lines, ym){
  const bounds = ym && monthBounds(ym);
  var out = { fixed: 0, flex: 0, nonmonthly: 0 };
  (lines || []).forEach(function(l){ out[flexKindOf(l.item)] += monthlyPlan(l, bounds); });
  return out;
}
