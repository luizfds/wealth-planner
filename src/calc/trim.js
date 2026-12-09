import { genId } from "../lib/ids.js";
import { daysBetween } from "../lib/calendar.js";
import { state } from "../state.js";
import { periodsOf, isActiveOn, resolveSharedAmount } from "./ledger.js";
import { scenarioTotals } from "./engine.js";
import { amountChangeFor, setAmountChange } from "./scenariochanges.js";
import { budgetTransactions } from "./eventsplits.js";
import { isPropertyMoney, propertyCache } from "./propertymoney.js";
import { typicalMonthly } from "./adjustplan.js";
import { lineKind } from "./bills.js";
import { recentBillAmount } from "./recurring.js";

// ---------------- Trimming the budget (v3.100.0) ----------------
//
// Some lines are commitments; others are choices that could be paused or cut if a purchase or a
// bad year needed them to be — trips, house hunting, date nights. And some lines are simply bigger
// in the plan than anything that's been spent on them, which makes every scenario look worse than
// life actually is. This finds both, and lets a scenario be run "lean": each flexible line kept,
// halved or paused in that scenario only (through the per-scenario overrides the budget already
// has), so the household budget itself is never touched. Pure apart from reading state.
//
// A line is flexible when marked so (line.flexible), or — until it's marked either way — when it's
// a Wants line spent unevenly (irregular): the lumpy, discretionary money.
function r0(n){ return Math.round(n); }
function r2(n){ return Math.round(n * 100) / 100; }

export function isFlexible(line){
  if(!line) return false;
  if(line.flexible === true || line.flexible === false) return line.flexible;
  return line.classification === "Wants" && !!line.irregular;
}
function budgetLines(st){
  return (st.shared || []).filter(function(l){ return l && l.id && !l.computed; });
}

function spendingByLine(st, today){
  var byLine = new Map(), cache = propertyCache(st);
  budgetTransactions(st).forEach(function(t){
    if(!t || !t.linkedExpenseId || !t.date || t.date > today || isPropertyMoney(t, st, cache)) return;
    if(!byLine.has(t.linkedExpenseId)) byLine.set(t.linkedExpenseId, []);
    byLine.get(t.linkedExpenseId).push(t);
  });
  return byLine;
}

function repeatedPayments(transactions, evidence){
  const groups = new Set(), dates = new Set();
  let total = 0, repeated = 0, count = 0;
  for(const row of transactions){
    const month = row.date.slice(0, 7);
    const amount = Number(row.amount);
    if(month < evidence.from || month > evidence.end || !(amount > 0) || row.splitGroup || row.transferId) continue;
    total += amount;
    const description = String(row.what || "").trim().toLowerCase();
    const account = row.accountId || row.account;
    if(!description || !account) continue;
    const key = JSON.stringify([row.date, account, description, Math.round(amount * 100)]);
    if(groups.has(key)){
      repeated += amount;
      count++;
      dates.add(row.date);
    }
    groups.add(key);
  }
  return dates.size >= 3 && repeated >= Math.max(30, total * 0.15) ? { count, dates: dates.size, amount: r2(repeated) } : null;
}

function paymentDetails(rows){
  const payments = rows.filter(row => Number(row.amount) > 0).sort((a, b) => a.date.localeCompare(b.date));
  const amounts = payments.map(row => Number(row.amount)).sort((a, b) => a - b);
  const mid = Math.floor(amounts.length / 2);
  return { last: payments.at(-1).date, typicalPayment: r2((amounts[mid] + amounts[Math.floor((amounts.length - 1) / 2)]) / 2) };
}

function comparableSpending(line, transactions, today, planMonthly){
  var active = transactions.filter(t => isActiveOn(line, t.date));
  var t = typicalMonthly(line, active, today, planMonthly);
  var review = !line.pipCost?.kind && repeatedPayments(active, t);
  if(review) return { review: { ...review, ...paymentDetails(active) } };
  var bill = !line.irregular && lineKind(line, active) === "bill";
  var namedSubscription = /subscription/i.test(line.category || "") || /\bsubscription\b/i.test(line.what || "");
  var recent = bill && (line.billKind === "bill" || namedSubscription) ? recentBillAmount(line, active, today) : null;
  if(recent) return { actualMonthly: r2(periodsOf(recent.amount, line.freq).monthly), suggested: recent.amount, payments: recent.payments };

  // Missing months can hide spending. A cut needs a record in each month, and a raise needs
  // spending above the plan more than once.
  var raising = t.monthly > planMonthly;
  if(raising && !bill && !line.irregular && ["Weekly", "Fortnightly", "Monthly"].includes(line.freq) &&
    t.monthsSpent >= 3 && t.monthsOver >= 2 && (t.monthly - planMonthly) * 12 >= Math.max(300, planMonthly * 3)){
    const details = paymentDetails(active);
    if(details.last.slice(0, 7) < t.end) return { review: details };
  }
  var minimum = bill || !raising ? t.months : Math.ceil(t.months * 2 / 3);
  if(t.monthsSpent < Math.max(3, minimum) || !t.recent || !(t.monthly > 0) || (raising && t.monthsOver < 2)) return null;
  const recentSpending = raising && !bill && !line.irregular && ["Weekly", "Fortnightly", "Monthly"].includes(line.freq) &&
    t.months > 3 && t.recentMonthly < t.monthly;
  if(recentSpending && (t.recentMonthsSpent < 2 || t.recentMonthly <= planMonthly)) return null;
  if(recentSpending) return { actualMonthly: t.recentMonthly, suggested: r2(t.recentMonthly / periodsOf(1, line.freq).monthly),
    months: 3, monthsSpent: t.recentMonthsSpent };
  return { actualMonthly: t.monthly, suggested: r2(t.monthly / periodsOf(1, line.freq).monthly), months: t.months, monthsSpent: t.monthsSpent };
}

export function payPerUseKey(id){ return "inbox:pay-per-use|" + id; }

export function spendingDriftKey(id){ return "inbox:drift|" + id; }

export function spendingEvidenceText(row){
  return row.payments ? row.payments + " recent payments" :
    row.monthsSpent === row.months ? row.months + " completed months" :
      "spending logged in " + row.monthsSpent + " of " + row.months + " completed months";
}

// Similar subscriptions: two of a kind is worth a look (two cloud storage plans, two video services).
var FAMILIES = [
  { name: "Cloud storage", re: /\b(icloud|google (one|drive|play storage|storage)|dropbox|onedrive|google play storage)\b/i },
  { name: "Video streaming", re: /\b(netflix|stan|binge|disney|paramount|foxtel|kayo|crunchyroll|youtube premium|prime video|prime ad free|apple tv)\b/i },
  { name: "Music", re: /\b(spotify|apple music|youtube music|tidal|deezer)\b/i },
  { name: "Amazon Prime", re: /\bprime\b/i }
];

export function trimReport(opts){
  opts = opts || {};
  var st = opts.state || state;
  var today = opts.today;
  var byLine = spendingByLine(st, today);
  var lines = budgetLines(st).filter(function(l){ return isActiveOn(l, today); });
  var over = [], under = [], reviews = [], checkIns = [], assessed = 0;
  lines.forEach(function(l){
    var tx = byLine.get(l.id);
    if(!tx || (l.pipCost?.kind && l.pipCost.kind !== "regular")) return;
    var priorPayPerUse = !l.pipCost?.kind && st.tidyOk?.[payPerUseKey(l.id)];
    var planned = periodsOf(Number(l.amount) || 0, l.freq).yearly;
    var estimate = comparableSpending(l, tx, today, planned / 12);
    if(estimate?.review){
      (priorPayPerUse ? checkIns : reviews).push({ id: l.id, what: l.what || "Line", ...estimate.review });
      return;
    }
    if(!estimate && !l.pipCost?.kind && !l.irregular && l.billKind !== "bill"){
      const payments = tx.filter(row => isActiveOn(l, row.date) && Number(row.amount) > 0 && !row.transferId);
      const dates = new Set(payments.map(row => row.date));
      if(dates.size >= 3 && new Set([...dates].map(date => date.slice(0, 7))).size >= 2){
        const details = paymentDetails(payments);
        const gap = daysBetween(today, details.last);
        if(gap >= 35 && gap <= 120) checkIns.push({ id: l.id, what: l.what || "this cost", ...details });
      }
    }
    if(priorPayPerUse || !estimate || !Number.isFinite(estimate.suggested) || estimate.suggested <= 0) return;
    assessed++;
    if(st.tidyOk?.[spendingDriftKey(l.id)]) return;
    var actual = periodsOf(estimate.suggested, l.freq).yearly;
    var change = actual - planned;
    var threshold = estimate.payments ? Math.max(periodsOf(2, l.freq).yearly, planned * 0.1) : Math.max(300, planned * 0.25);
    if(change === 0 || Math.abs(change) < threshold) return;
    var row = { ...estimate, id: l.id, what: l.what || "Line", category: l.category || "", freq: l.freq,
      planned: r0(planned), plannedMonthly: r2(planned / 12), actual: r0(actual), gap: r0(Math.abs(change)) };
    (change > 0 ? under : over).push(row);
  });
  over.sort((x, y) => y.gap - x.gap);
  under.sort((x, y) => y.gap - x.gap);
  // The flexible lines, biggest first, with what halving or pausing each frees.
  var flex = lines.filter(isFlexible).map(function(l){
    var y = periodsOf(Number(l.amount) || 0, l.freq).yearly;
    return { id: l.id, what: l.what || "Line", category: l.category || "", yearly: r0(y), monthly: r0(y / 12), inferred: l.flexible == null };
  }).sort(function(x, y){ return y.yearly - x.yearly; });
  // Every Wants line, for marking which are flexible.
  var wants = lines.filter(function(l){ return l.classification === "Wants"; }).map(function(l){
    return { id: l.id, what: l.what || "Line", flexible: isFlexible(l), inferred: l.flexible == null, yearly: r0(periodsOf(Number(l.amount) || 0, l.freq).yearly) };
  }).sort(function(x, y){ return y.yearly - x.yearly; });
  var subs = lines.filter(function(l){ return /subscri/i.test(l.category || "") || FAMILIES.some(function(f){ return f.re.test(l.what || ""); }); });
  var dupes = [];
  FAMILIES.forEach(function(f){
    var hit = subs.filter(function(l){ return f.re.test(l.what || ""); });
    if(hit.length >= 2) dupes.push({ family: f.name, lines: hit.map(function(l){ return { id: l.id, what: l.what, yearly: r0(periodsOf(Number(l.amount) || 0, l.freq).yearly) }; }) });
  });
  return {
    reviews, checkIns, assessed: assessed, over: over, overYearly: over.reduce(function(s, x){ return s + x.gap; }, 0),
    under: under, underYearly: under.reduce(function(s, x){ return s + x.gap; }, 0),
    flexible: flex, flexibleYearly: flex.reduce(function(s, x){ return s + x.yearly; }, 0),
    wants: wants, duplicates: dupes
  };
}

// The same comparisons feed Checks and Pip, in the same order.
export function spendingDrift(r){
  return (r.over || []).concat(r.under || []);
}
// Sets each line ({ id, suggested } from trimReport's over and under) to what's spent on it, in the household budget.
// → [{ l, was }] for an undo.
export function setLinesToSpending(st, list){
  return (list || []).map(function(x){
    var l = (st.shared || []).find(function(y){ return y.id === x.id; });
    if(!l) return null;
    var was = l.amount; l.amount = x.suggested;
    return { l: l, was: was };
  }).filter(Boolean);
}

// The level a flexible line is set to in a scenario: "keep", "half", "pause" (or "custom").
// v3.172.0 (item 207): the level is a change kept in the scenario (calc/scenariochanges.js), not on the line.
export function leanLevel(line, scenario){
  var own = line && line.id != null ? amountChangeFor(scenario, line.id, state) : null;
  if(own == null) return "keep";
  var base = Number(line.amount) || 0, v = Number(own);
  if(v === 0) return "pause";
  if(base > 0 && Math.abs(v - base / 2) < 0.01) return "half";
  if(Math.abs(v - base) < 0.01) return "keep";
  return "custom";
}
export function setLeanLevel(line, scenario, level){
  if(!line) return;
  var base = Number(line.amount) || 0;
  if(line.id == null) return;
  if(level === "keep"){ setAmountChange(scenario, line.id, null, undefined, state); return; }
  setAmountChange(scenario, line.id, level === "pause" ? 0 : Math.round(base / 2 * 100) / 100, function(){ return genId("chg"); }, state);
}
// What the lean settings change in a scenario: what a normal month leaves with and without them.
export function leanEffect(scenario, opts){
  opts = opts || {};
  var st = opts.state || state;
  var today = opts.today;
  var freed = 0, changed = [];
  budgetLines(st).forEach(function(l){
    if(!isActiveOn(l, today)) return;
    var lvl = leanLevel(l, scenario);
    if(lvl === "keep") return;
    var base = periodsOf(Number(l.amount) || 0, l.freq).monthly;
    var now = periodsOf(Number(resolveSharedAmount(l, scenario)) || 0, l.freq).monthly;
    if(base - now > 0.005){ freed += base - now; changed.push({ id: l.id, what: l.what, level: lvl, monthly: r0(base - now) }); }
  });
  var t = scenarioTotals(scenario);
  return { scenario: scenario, freedMonthly: r0(freed), freedYearly: r0(freed * 12), changed: changed,
    leanMonthly: r0(t.regularNetMonthly), fullMonthly: r0(t.regularNetMonthly - freed) };
}
