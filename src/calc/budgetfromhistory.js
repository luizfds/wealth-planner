// ---------------- A budget from history (v3.115.0) ----------------
//
// Suggest budget lines from recent recurring or repeatedly observed spending.
// Sparse purchases are shown for review without projecting a budget amount.
import { bankBalanceReview, monthBounds } from "./monthreview.js";
import { merchantKey } from "./import-rules.js";
import { daysBetween } from "../lib/calendar.js";
import { cadenceOf } from "./recurring.js";
import { knownMerchant, cleanMerchantName } from "./merchantbook.js";
import { spendingTransactions } from "./propertymoney.js";
import { budgetLineSources } from "./budgetsplit.js";

var NEEDS = ["housing", "groceries", "utilities", "health", "insurance", "transport", "car", "childcare", "education", "investment property"];
var MIN_MONTHS = 3, MIN_OWN_YEARLY = 300;

function r2(n){ return Math.round(n * 100) / 100; }
function median(a){ var s = a.slice().sort(function(x, y){ return x - y; }); var m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function addMonths(iso, n){ var d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + n, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
function mostCommon(list){ var c = {}, best = "", n = 0; list.forEach(function(x){ if(!x) return; c[x] = (c[x] || 0) + 1; if(c[x] > n){ n = c[x]; best = x; } }); return best; }
function classOf(category){ return NEEDS.indexOf(String(category || "").toLowerCase()) !== -1 ? "Needs" : "Wants"; }

function observedMonths(items){ return new Set(items.map(t => t.date.slice(0, 7))).size; }
// A quiet month counts only if every account used by this group has a reconciled
// statement covering that entire calendar month. Activity elsewhere is not evidence.
function estimateMonths(items, coverage){
  const months = new Set(items.map(t => t.date.slice(0, 7)));
  const accounts = [...new Set(items.map(t => t.accountId || t.account))];
  for(const [month, covered] of coverage || []){
    if(accounts.every(account => covered.has(account))) months.add(month);
  }
  return months.size;
}

function statementCoverage(st, today){
  const coverage = new Map(), end = today.slice(0, 7);
  for(const [ym, review] of Object.entries(st.monthReviews || {})){
    if(!review?.bankStatements || ym < addMonths(end, -12)) continue;
    for(const row of bankBalanceReview(ym, { household:st })){
      if(row.gap !== 0 || !row.statement?.opening || row.statement.date > today) continue;
      for(let i = 1; i <= 12; i++){
        const month = addMonths(end, -i), bounds = monthBounds(month);
        if(row.from > bounds.start || row.statement.opening.date > bounds.start || row.statement.date < bounds.end) continue;
        if(!coverage.has(month)) coverage.set(month, new Set());
        coverage.get(month).add(row.account.id);
        coverage.get(month).add(row.account.name);
      }
    }
  }
  return coverage;
}

export function proposeBudget(transactions, lines, today, opts){
  opts = opts || {};
  var live = {};
  (lines || []).forEach(function(l){ if(l.id) live[l.id] = true; });
  var budgeted = {};
  (lines || []).forEach(function(l){ var c = String(l.category || "").trim().toLowerCase(); if(c) budgeted[c] = true; });
  var end = today.slice(0, 7) + "-01";
  var from = addMonths(end, -12) + "-01";
  var recent = addMonths(end, -2) + "-01";
  var rows = (transactions || []).filter(function(t){
    return t && t.date && t.date >= from && t.date < end && Number(t.amount) > 0 && !(t.linkedExpenseId && live[t.linkedExpenseId]);
  });
  var monthsSeen = {};
  (transactions || []).forEach(function(t){ if(t && t.date && t.date >= from && t.date < end) monthsSeen[t.date.slice(0, 7)] = true; });
  var months = Object.keys(monthsSeen).length;
  var out = { ready: months >= MIN_MONTHS, months: months, proposals: [], reviews: [], leftover: { count: 0 } };

  var groups = {};
  rows.forEach(function(t){
    var k = knownMerchant(t.what || "");
    var key = k ? "k:" + k.name : "m:" + (merchantKey(t.what || "") || "(none)");
    var g = groups[key] = groups[key] || { key: key, name: k ? k.name : (t.what ? cleanMerchantName(t.what) : "Spending"), known: k, items: [] };
    g.items.push(t);
  });
  var byCategory = {};
  Object.keys(groups).forEach(function(key){
    var g = groups[key];
    var category = (g.known && g.known.category) || mostCommon(g.items.map(function(t){ return t.category; }));
    var total = g.items.reduce(function(s, t){ return s + Number(t.amount); }, 0);
    var amounts = g.items.map(function(t){ return Number(t.amount); });
    var freq = cadenceOf(g.items.map(function(t){ return t.date; }));
    var med = median(amounts);
    // Subscription-steady — within 5% (or $2) four times in five — not recurring.js's looser 15%,
    // which a supermarket visited monthly for similar totals can pass.
    var steady = freq && amounts.filter(function(a){ return Math.abs(a - med) <= Math.max(2, med * 0.05); }).length >= Math.ceil(amounts.length * 0.8);
    var base = { category: category, classification: classOf(category), account: mostCommon(g.items.map(function(t){ return t.account; })),
      count: g.items.length, txIds: g.items.map(function(t){ return t.id; }).filter(Boolean) };
    var last = g.items.reduce((latest, t) => t.date > latest ? t.date : latest, "");
    var seen = observedMonths(g.items);
    var per = { Weekly: 52, Fortnightly: 26, Monthly: 12, Quarterly: 4, "Half-yearly": 2, Yearly: 1 }[freq] || 12;
    if(out.ready && seen >= MIN_MONTHS && steady && daysBetween(end, last) <= 1.6 * 365 / per){
      base.months = seen;
      out.proposals.push(Object.assign({ key: key, what: g.name, amount: r2(med), freq: freq, kind: "steady", yearly: r2(med * per) }, base));
      return;
    }
    if(category && budgeted[category.toLowerCase()]) return;
    const first = g.items.reduce((earliest, t) => t.date < earliest ? t.date : earliest, last);
    const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    const span = monthIndex(last) - monthIndex(first) + 1;
    const basisMonths = estimateMonths(g.items, opts.coverage);
    const scattered = seen * 2 < Math.max(span, basisMonths);
    if(!out.ready || seen < MIN_MONTHS || last < recent || steady || scattered){
      if(total >= 25){
        out.reviews.push({ key, what: g.name, count: g.items.length, total: r2(total), last,
          reason: scattered ? "Purchases in " + seen + " of " + Math.max(span, basisMonths) + " months. Planning another?" : seen < MIN_MONTHS ? "Spending in " + seen + (seen === 1 ? " month" : " months") : "Check whether this spending will continue" });
      }else{
        out.leftover.count += g.items.length;
      }
      return;
    }
    if(category){
      var c = byCategory[category] = byCategory[category] || { category: category, items: [], total: 0 };
      c.items = c.items.concat(g.items); c.total += total;
      return;
    }
    var yearly = total * 12 / basisMonths;
    if(!category && yearly >= MIN_OWN_YEARLY){
      out.proposals.push(Object.assign({ key: key, what: g.name, amount: r2(total / basisMonths), freq: "Monthly", kind: "merchant", yearly: r2(yearly), months: basisMonths, activeMonths:seen }, base));
      return;
    }
    out.leftover.count += g.items.length;
  });
  Object.keys(byCategory).forEach(function(cat){
    var c = byCategory[cat];
    var seen = observedMonths(c.items);
    const basisMonths = estimateMonths(c.items, opts.coverage);
    var yearly = c.total * 12 / basisMonths;
    if(yearly < 100){ out.leftover.count += c.items.length; return; }
    out.proposals.push({ key: "c:" + cat, what: cat, amount: r2(c.total / basisMonths), freq: "Monthly", kind: "category", yearly: r2(yearly),
      months: basisMonths, activeMonths:seen, category: cat, classification: classOf(cat), account: mostCommon(c.items.map(function(t){ return t.account; })),
      count: c.items.length, txIds: c.items.map(function(t){ return t.id; }).filter(Boolean) });
  });
  out.reviews.sort((a, b) => b.last.localeCompare(a.last) || b.total - a.total);
  out.proposals.sort(function(a, b){ return b.yearly - a.yearly; });
  return out;
}

export function proposeHouseholdBudget(st, scenario, today){
  var lines = budgetLineSources(st, scenario).flatMap(function(source){ return source.items; });
  return proposeBudget(spendingTransactions(st), lines, today, { coverage:statementCoverage(st, today) });
}

// Adds the chosen proposals as budget lines and links the transactions each came from.
// Returns the new lines. st: { shared, transactions }.
export function applyBudgetProposals(st, proposals, idFactory){
  var byId = {};
  (st.transactions || []).forEach(function(t){ if(t.id) byId[t.id] = t; });
  return (proposals || []).map(function(p){
    var line = { id: idFactory ? idFactory() : "line_" + p.key, what: p.what, amount: p.amount, freq: p.freq, category: p.category || "",
      classification: p.classification || "Wants", account: p.account || "", irregular: false, dueMonth: null };
    st.shared.push(line);
    (p.txIds || []).forEach(function(id){ var t = byId[id]; if(t){ t.linkedExpenseId = line.id; t.category = ""; } });
    return line;
  });
}

