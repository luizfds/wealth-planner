import { genId } from "../lib/ids.js";
import { spendingTransactions } from "../calc/propertymoney.js";
import { isSimple } from "../lib/mode.js";
import { canShareCsv } from "../lib/backup.js";
import { state } from "../state.js";
import { planningReadiness, reportDisclosure, reportDisclosureRows } from "../calc/planningreadiness.js";
import { partOn } from "../calc/parts.js";
import { REPORTS, REPORT_GROUPS, REPORT_FAMILIES, reportFamily, buildReport, reportCsvRows } from "../calc/reports.js";
import { currentTaxFy, getTaxPeople } from "../calc/tax.js";
import { fyLabel } from "../calc/property.js";
import { transactionCategory, transactionAccount, budgetLineItems, loggableBudgetLineItems } from "./expenses-lines.js";
import { spendingHistoryHtml } from "./expenses-trends.js";
import { RANGES, COMPARES, GROUPS, rangeWindow, compareWindow } from "../calc/reportframe.js";
import { classWord } from "../constants.js";
import { selectedYearWindow, transactionDisplayName, transactionClass, plannedToDateByCategory, resolveSharedAmount } from "../calc/ledger.js";
import { currentScenario } from "../calc/engine.js";
import { lenderCheck } from "../calc/compare.js";
import { monthBounds, monthLabel, reviewMonth } from "../calc/monthreview.js";
import { reportChartHtml, fitReportCharts } from "../lib/reportcharts.js";
import { fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { yearEndHtml } from "./yearend.js";
import { monthDetailHtml, shownMonth, monthDetailUi } from "./monthdetail.js";
import { fmtCurrency0 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { categoryIconHtml, categoryColorClass } from "../lib/caticons.js";
import { keepUi } from "../lib/keepui.js";
import { emptyStateHtml } from "../lib/empty.js";
import { nextYearPlanHtml } from "./nextyearplan.js";
import { whyButtonHtml } from "./provenance.js";
import { glanceFoldHtml, showAllFoldHtml } from "./glancefold.js";

// ---------------- Reports (v3.62.0) ----------------
// One page, five statements (calc/reports.js), each following the header's period, printable
// (the page prints just the report) and downloadable as CSV.
export var reportShown = { key: "cashflow" };
// v3.118.0: the frame every report reads — which dates, compared with what, grouped how. Session-only.
var defaultFrame = { range: "period", from: "", to: "", reviewMonth: "", compare: "none", group: "category", scope: "all", account: "", category: "" };
export var reportFrame = { ...defaultFrame, open: {} };
var SPENDING_SCOPES = [{key:"all", label:"All spending"}, {key:"budget", label:"On budget lines"}, {key:"oneoff", label:"One-offs"}];
var SPENDING_RANGES = ["l6", "all"];
var REVIEW_RANGE = { key: "review", label: "Monthly review" };

export function useReportFrame(key, frame){
  reportShown.key = key;
  Object.assign(reportFrame, defaultFrame, frame, { open: {} });
}
function rangeForReport(key, range){
  if(range === "review" && key !== "budget") return "period";
  return key !== "categories" && SPENDING_RANGES.includes(range) ? "period" : range;
}

function lineById(){ var m = {}; budgetLineItems().forEach(function(l){ if(l.id) m[l.id] = l; }); return m; }
// A transaction's group under the frame's grouping.
function groupFn(group){
  var lines = lineById();
  var line = function(t){ return t.linkedExpenseId ? lines[t.linkedExpenseId] : null; };
  // A purchase can be Needs or Wants itself, whatever its line is (Budget → Tidy up).
  if(group === "class") return function(t){ return transactionClass(t, line(t)); };
  if(group === "line") return function(t){ var l = line(t); return l ? (l.what || "Line") : "One-off"; };
  if(group === "merchant"){ var items = Object.values(lines); return function(t){ return transactionDisplayName(t, items); }; }
  if(group === "account") return function(t){ return transactionAccount(t) || "No account"; };
  if(group === "person") return function(t){ var l = line(t); return (t.person || (l && l.person) || "Household"); };
  return function(t){ return transactionCategory(t) || "Uncategorised"; };
}
// What the budget planned for the window, by the same grouping; null where a budget has no such
// grouping (merchant, person).
function budgetByGroup(group, win, today, scoped){
  if(group === "merchant" || group === "person") return null;
  if(scoped?.scope === "oneoff") return null;
  var keyFor = function(l){
    return group === "class" ? (l.classification && l.classification !== "N/A" ? classWord(l.classification) : "Other")
      : group === "line" ? (l.what || "Line") : group === "account" ? (l.account || "No account") : ((l.category || "").trim() || "Uncategorised");
  };
  var scenario = currentScenario();
  var lines = scoped ? loggableBudgetLineItems(scenario).filter(l =>
    (!scoped.account || l.account === scoped.account) && (!scoped.category || (l.category || "").trim() === scoped.category)) : budgetLineItems(scenario);
  return plannedToDateByCategory(lines, win.start, win.end, today, l => resolveSharedAmount(l, scenario), keyFor);
}
// The options every report gets from the frame.
export function reportOpts(today){
  today = today || localDateStr();
  var f = reportFrame;
  var spending = reportShown.key === "categories";
  var yearWin = selectedYearWindow(today);
  var range = rangeForReport(reportShown.key, f.range);
  var ym = range === "review" ? (/^\d{4}-(0[1-9]|1[0-2])$/.test(f.reviewMonth) ? f.reviewMonth : reviewMonth(today)) : null;
  // RP-14: the picker's max blocks a future month in the UI, but a pinned or crafted frame can
  // still carry one — a month that hasn't happened renders as this month, never as 2030.
  if(ym && ym > today.slice(0, 7)) ym = today.slice(0, 7);
  // RP-9: the frame is sticky across reports, but Cash flow has no "The budget" comparison — a
  // frame that still holds it would leave the Compare select with nothing selected.
  if(!compareOptionsFor(reportShown.key).some(function(c){ return c.key === f.compare; })) f.compare = "none";
  var rows = spending ? spendingTransactions(state).filter(t =>
    (f.scope === "budget" ? !!t.linkedExpenseId : f.scope !== "oneoff" || !t.linkedExpenseId) &&
    (!f.account || transactionAccount(t) === f.account) && (!f.category || transactionCategory(t) === f.category)) : null;
  // RP-13: with no rows in scope (one-offs on a household that has none), "All dates" fell back
  // to today and the window collapsed to a single month — keep the household's first transaction.
  var firstDate = range === "all" ? ((rows && rows.length) ? rows.reduce((first, t) => t.date && t.date < first ? t.date : first, today)
    : spendingTransactions(state).reduce((first, t) => t.date && t.date < first ? t.date : first, today)) : undefined;
  var win = ym ? { ...monthBounds(ym), label: monthLabel(ym) } : rangeWindow(range, today, { yearWin: yearWin, from: f.from, to: f.to, firstDate: firstDate });
  // Grouped by class, a report shows Essential / Lifestyle; the year's own maths (classOf) keeps the stored Needs/Wants.
  var groupOf = f.group === "class" ? (function(raw){ return function(t){ return classWord(raw(t)) || raw(t); }; })(groupFn("class")) : groupFn(f.group);
  var o = { today: today, win: win, categoryOf: transactionCategory, groupOf: groupOf, groupLabel: (GROUPS.find(function(g){ return g.key === f.group; }) || {}).label,
    classOf: groupFn("class"), budgetLines: budgetLineItems(), yearWin: yearWin };
  if(reportShown.key === "month") o.month = shownMonth();
  if(ym){ o.reviewMonth = ym; return o; }
  if(spending){
    o.spendingRows = rows;
    o.spendingLabel = [labelOf(SPENDING_SCOPES, f.scope), f.account, f.category].filter(Boolean).join(" · ");
  }
  if(f.compare === "budget"){
    var b = budgetByGroup(f.group, win, today, spending ? f : null);
    if(b){ o.compareTotals = b; o.compareLabel = "budget"; }
  } else if(f.compare !== "none"){
    var compareWin = spending && today < win.end ? { ...win, end: today } : win;
    if(compareWin.start <= compareWin.end) o.cmpWin = compareWindow(compareWin, f.compare);
    if(o.cmpWin) o.compareLabel = o.cmpWin.label;
  }
  return o;
}
// RP-9: the comparisons a report offers — Cash flow has no budget to compare against, so its
// list leaves "The budget" out. One rule, used by the select and by the frame normalisation in
// reportOpts, so the control always shows what the frame holds.
function compareOptionsFor(key){ return key === "cashflow" ? COMPARES.filter(function(c){ return c.key !== "budget"; }) : COMPARES; }
function frameControlsHtml(rep, opts){
  var fr = rep.frame || {};
  if(!fr.range) return "";
  var sel = function(attr, list, value){ return '<select class="field-control" data-rf="' + attr + '">' + list.map(function(x){ return '<option value="' + x.key + '"' + (x.key === value ? " selected" : "") + '>' + escapeAttr(x.label) + '</option>'; }).join("") + '</select>'; };
  var spending = rep.key === "categories";
  var ranges = RANGES.filter(r => spending || !SPENDING_RANGES.includes(r.key)).map(r => r.key === "period" ? {key:r.key, label:"Selected year · " + (opts.yearWin || selectedYearWindow(opts.today)).label} : r);
  if(rep.key === "budget") ranges.push(REVIEW_RANGE);
  var range = rangeForReport(rep.key, reportFrame.range);
  return '<div class="rf-bar">' +
    '<label class="cf-filter"><span>Report dates</span>' + sel("range", ranges, range) + '</label>' +
    (range === "custom" ? '<label class="cf-filter"><span>From</span><input class="field-control" type="date" data-rf="from" value="' + escapeAttr(reportFrame.from) + '"></label><label class="cf-filter"><span>To</span><input class="field-control" type="date" data-rf="to" value="' + escapeAttr(reportFrame.to) + '"></label>' : '') +
    (rep.reviewMonth ? '<label class="cf-filter"><span>Review month</span><input class="field-control" type="month" data-rf="reviewMonth" pattern="[0-9]{4}-(0[1-9]|1[0-2])" max="' + escapeAttr(opts.today.slice(0,7)) + '" value="' + escapeAttr(rep.reviewMonth) + '"></label>' : '') +
    (fr.compare ? '<label class="cf-filter"><span>Compare with</span>' + sel("compare", compareOptionsFor(rep.key), reportFrame.compare) + '</label>' : '') +
    (fr.group ? '<label class="cf-filter"><span>Group by</span>' + sel("group", GROUPS, reportFrame.group) + '</label>' : '') +
    (spending ? '<label class="cf-filter"><span>Include</span>' + sel("scope", SPENDING_SCOPES, reportFrame.scope) + '</label>' : '') +
  '</div>' + (spending ? spendingFilterChips() : '') +
    (reportFrame.compare === "budget" && fr.group && (reportFrame.group === "merchant" || reportFrame.group === "person") ? '<p class="ledger-note">The budget isn\'t set by ' + reportFrame.group + ', so there\'s nothing to compare against for this grouping.</p>' : '') +
    (spending && reportFrame.scope === "oneoff" && reportFrame.compare === "budget" ? '<p class="ledger-note">One-offs have no budget line to compare against.</p>' : '');
}

function spendingFilterChips(){
  return ["account", "category"].filter(key => reportFrame[key]).map(key => {
    var label = key === "account" ? "Account" : "Category";
    var value = escapeAttr(reportFrame[key]);
    return '<button type="button" class="cf-chip" data-rf-clear="' + key + '" aria-label="Clear filter: ' + label + ': ' + value + '">' +
      label + ': <b>' + value + '</b> <span aria-hidden="true">✕</span></button>';
  }).join(" ");
}
// Under the table: the transactions behind each opened row.
function drillHtml(rep, opts){
  if(!rep.drillRows && rep.key !== "categories") return "";
  var keys = Object.keys(reportFrame.open).filter(function(k){ return reportFrame.open[k]; });
  var lines = opts.budgetLines || budgetLineItems();
  return keys.map(function(k){
    var end = opts.today < opts.win.end ? opts.today : opts.win.end;
    var drill = rep.drillRows?.get(k);
    var rows = rep.drillRows ? (drill?.rows || []).slice() : (opts.spendingRows || spendingTransactions(state)).filter(function(t){ return t.date >= opts.win.start && t.date <= end && opts.groupOf(t) === k; });
    var tx = rows.sort((a, b) => b.date.localeCompare(a.date));
    if(!tx.length && !drill?.periods?.length) return "";
    var periods = drill?.periods?.length ? '<table class="rp-table rp-drill-table rp-budget-periods"><thead><tr>' +
      '<th scope="col">Budget period</th><th scope="col" class="num">Planned</th><th scope="col" class="num">Spent</th></tr></thead><tbody>' +
      drill.periods.map(function(period){
        var dates = period.start ? fmtDate(period.start, { year: true }) + ' – ' + fmtDate(period.end, { year: true }) : 'Outside the active dates';
        var heading = period.label === drill.label ? escapeAttr(dates) : escapeAttr(period.label) + '<small>' + escapeAttr(dates) + '</small>';
        return '<tr><th scope="row">' + heading + (period.start ? '<small>' + escapeAttr(fmtCurrency2.format(period.monthly)) + ' / month</small>' : '') + '</th>' +
          '<td class="num">' + escapeAttr(fmtCurrency2.format(period.plan)) + '</td><td class="num">' + escapeAttr(fmtCurrency2.format(period.actual)) + '</td></tr>';
      }).join("") + '</tbody></table>' : "";
    return '<div class="rp-drill" data-rp-drill-panel="' + escapeAttr(k) + '"><div class="rp-drill-head"><b>' + escapeAttr(drill?.label || k) + '</b> — ' + tx.length + ' transaction' + (tx.length === 1 ? '' : 's') +
      // v3.168.0: by category, the same rows in Spending — a filter there, and a view to keep.
      (rep.key === "categories" && reportFrame.group === "category" && k !== "Uncategorised" ? '<button type="button" class="btn btn-ghost btn-sm" data-sv data-sv-direction="' +
        escapeAttr(reportFrame.scope === "all" ? "out" : reportFrame.scope) + '" data-sv-account="' + escapeAttr(reportFrame.account) + '" data-sv-category="' + escapeAttr(k) +
        '" data-sv-from="' + escapeAttr(opts.win.start) + '" data-sv-to="' + escapeAttr(end) + '">Show in Transactions</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-rf-drill="' + escapeAttr(k) + '">Close</button></div>' + periods +
      (tx.length ? '<table class="rp-table rp-drill-table">' + (drill ? '<thead><tr><th scope="col">Date</th><th scope="col">Transaction</th><th scope="col" class="num">Amount</th></tr></thead>' : '') + '<tbody>' + tx.slice(0, 60).map(function(t){
        return '<tr><td>' + escapeAttr(fmtDate(t.date)) + '</td><td>' + escapeAttr(transactionDisplayName(t, lines)) + '</td><td class="num">' + fmtCurrency2.format(Number(t.amount) || 0) + '</td></tr>';
      }).join("") + '</tbody></table>' : '') + (tx.length > 60 ? '<p class="ledger-note">The 60 most recent of ' + tx.length + '.</p>' : '') + '</div>';
  }).join("");
}
function cell(v, num){
  if(v == null || v === "") return "";
  if(!num) return escapeAttr(v);
  return (v < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(v));
}
function pctCell(v){ return v == null || v === "" ? "" : (Math.round(v * 10) / 10) + "%"; }
// Phone priorities refer to builder column keys, keeping calculation and export data unchanged.
var SUMMARY_KEYS = {
  cashflow: ['in','out','net'], categories: ['total','cmp','chg','avg'], income: ['total','plan'],
  flow: ['value'], budget: ['actual','plan','diff'], trends: ['cur','prev','chg'],
  networth: ['now','month','year'], nwcheck: ['expected','actual','gap'],
  invest: ['value','total','annual'], dividends: ['cash','credit','total'], cgt: ['gain','taxable'],
  debts: ['balance','monthly','payoff'], super: ['total','room','balance'],
  taxpack: ['value','source','logged'], review: ['v','prev','chg'], lender: ['year','month']
};
export var reportDisplay = { fullTable: false, entity: {} };
function reportValue(r, c){
  var v = r.cells[c.key];
  return (r.cls === 'pct' || c.pct) && c.num ? pctCell(v) : cell(v, c.num);
}
// November 2026: a report grouped by category draws each bar in its category's colour, as Spending's donut does.
function chartOf(rep){
  var c = rep.chart;
  if(!c || c.type !== "bars" || reportFrame.group !== "category" || !(rep.rows || []).some(function(r){ return r.drill; })) return c;
  return Object.assign({}, c, { items: c.items.map(function(x){ return Object.assign({}, x, { cat: x.label === "Uncategorised" ? "cat-c-9" : categoryColorClass(x.label) }); }) });
}
function reportRowName(rep, r, c){
  var name = reportValue(r, c);
  if(r.ym) return '<button type="button" class="rp-month-link" data-md-open="' + escapeAttr(r.ym) + '">' + name + '</button>';
  if(!r.drill) return name;
  var isCategory = rep.reviewMonth ? r.drill.startsWith("category:") : rep.key === "categories" && reportFrame.group === "category";
  return (isCategory ? categoryIconHtml(r.cells[c.key] === "Uncategorised" ? "" : r.cells[c.key], { small: true }) : '') +
    '<button type="button" class="rp-month-link" data-rf-drill="' + escapeAttr(r.drill) + '" aria-expanded="' + (reportFrame.open[r.drill] === true) + '">' + name + '</button>';
}
function summaryFields(r, columns){
  return '<dl class="rp-summary-fields">' + columns.map(function(c){
    var v = r.cells[c.key];
    return '<div data-report-field="' + escapeAttr(c.key) + '"><dt>' + escapeAttr(c.label || 'Item') + '</dt><dd' + (c.num ? ' class="rp-figure' + (typeof v === 'number' && v < 0 ? ' neg' : '') + '"' : '') + '>' + (reportValue(r, c) || '—') + '</dd></div>';
  }).join('') + '</dl>';
}
export function reportSummaryHtml(rep){
  if(!rep.rows.length) return '<p class="ledger-note">Nothing to report yet for this one.</p>';
  var entities = ['property','propreturns','tax'].includes(rep.key) ? rep.columns.slice(1) : null;
  var selected = entities && (entities.find(function(c){ return c.key === reportDisplay.entity[rep.key]; }) || entities[0]);
  var priorities = SUMMARY_KEYS[rep.key] || [];
  var primary = selected ? [selected] : priorities.map(function(key){ return rep.columns.find(function(c){ return c.key === key; }); }).filter(Boolean).slice(0, 3);
  var remaining = selected ? [] : rep.columns.slice(1).filter(function(c){ return !primary.includes(c); });
  var selector = entities ? '<label class="rp-entity"><span>' + (rep.key === 'tax' ? 'Person' : 'Property') + '</span><select class="field-control" data-report-entity>' + entities.map(function(c){ return '<option value="' + escapeAttr(c.key) + '"' + (selected && selected.key === c.key ? ' selected' : '') + '>' + escapeAttr(c.label) + '</option>'; }).join('') + '</select></label>' : '';
  var rowHtml = function(r, index){
    var title = reportRowName(rep, r, rep.columns[0]);
    var headingOnly = r.cls === 'head' && rep.columns.slice(1).every(function(c){ return r.cells[c.key] == null || r.cells[c.key] === ''; });
    return '<section data-report-summary-row="' + escapeAttr(String(r.cells[rep.columns[0].key]) + '/' + index) + '" class="rp-summary-row' + (r.cls === 'total' ? ' rp-summary-total' : '') + '"><h3>' + title + '</h3>' + (headingOnly ? '' : summaryFields(r, primary) +
      (remaining.length ? '<details class="rp-row-details"><summary>Details<span class="visually-hidden"> for ' + reportValue(r, rep.columns[0]) + '</span></summary>' + summaryFields(r, remaining) + '</details>' : '')) + '</section>';
  };
  // V4 declutter: a long report leads with its first rows; the rest (totals
  // included) are one tap down. Print and CSV keep every row.
  var cap = rep.rows.length > 7;
  return '<div data-report-summary="' + escapeAttr(rep.key) + '">' + selector + '<div class="rp-summary-rows">' +
    (cap ? rep.rows.slice(0, 5) : rep.rows).map(rowHtml).join('') + '</div>' +
    (cap ? showAllFoldHtml('<div class="rp-summary-rows">' + rep.rows.slice(5).map(function(r, i){ return rowHtml(r, i + 5); }).join('') + '</div>', rep.rows.length, 5) : '') +
    '</div>';
}
export function reportPresentationHtml(rep){
  if(!rep.rows.length) return reportTableHtml(rep);
  return '<div class="rp-presentation" data-full-table="' + reportDisplay.fullTable + '"><label class="rp-display-control"><input type="checkbox" data-report-full-table' + (reportDisplay.fullTable ? ' checked' : '') + '> Full table <span class="rp-table-instruction">— scroll horizontally to compare columns</span></label>' +
    '<div class="rp-mobile-summary">' + reportSummaryHtml(rep) + '</div><div class="rp-comparison-table">' + reportTableHtml(rep) + '</div></div>';
}
export function reportTableHtml(rep){
  if(!rep.rows.length) return '<p class="ledger-note" style="margin:0">Nothing to report yet for this one.</p>';
  return '<div class="rp-scroll" role="region" aria-label="' + escapeAttr((rep.title || 'Report') + '; scroll horizontally for more columns') + '" tabindex="0"><table class="rp-table' + (rep.wide ? " rp-wide" : "") + '"><thead><tr>' + rep.columns.map(function(c){ return '<th' + (c.num ? ' class="num"' : '') + ' scope="col">' + escapeAttr(c.label || 'Item') + '</th>'; }).join("") + '</tr></thead><tbody>' +
    rep.rows.map(function(r){
      return '<tr' + (r.cls ? ' class="' + r.cls + '"' : '') + '>' + rep.columns.map(function(c, i){
        var v = r.cells[c.key];
        // v3.81.0: a month row opens Month in detail; v3.118.0: a group row opens its transactions.
        var inner = i === 0 ? reportRowName(rep, r, c) : reportValue(r, c);
        // v3.120.0: a heat-map cell (Budget vs actual) carries its shade.
        var heat = r.heat && r.heat[c.key] ? " heat" + (r.heat[c.key] > 0 ? "-p" : "-n") + Math.abs(r.heat[c.key]) : "";
        return (i === 0 ? '<th scope="row">' : '<td' + (c.num ? ' class="num' + (typeof v === "number" && v < 0 ? " neg" : "") + heat + '"' : '') + '>') + inner + (i === 0 ? '</th>' : '</td>');
      }).join("") + '</tr>';
    }).join("") + '</tbody></table></div>';
}
// V4 improvements: Year in review leads with the kept figure as a hero — the same kept
// object every surface renders (0011): the money section's reconciliation, whose kept the
// figures table's Kept row states too. Whole dollars like the verdict and the table, with
// cents only when the figure has them, so the hero never rounds away from the kept figure.
// No hero when the year has nothing logged (the money section's empty state stands).
export function yearReviewHeroHtml(rep){
  var money = (rep.sections || []).find(function(x){ return x.key === "money"; });
  var r = money && money.reconcile;
  if(!r) return "";
  var kept = r.kept, label = String(rep.subtitle || "").split(" · ")[0] || "";
  var inYear = label ? " in " + label : "";
  var keptText = kept === Math.round(kept) ? fmtCurrency0.format(kept) : fmtCurrency2.format(kept);
  var moneyInText = fmtCurrency0.format(r.moneyIn);
  var head, sub;
  if(kept >= 0){
    head = "You kept " + keptText + inYear;
    sub = r.moneyIn > 0 ? Math.round(kept / r.moneyIn * 100) + "% of the " + moneyInText + " that came in." : "";
  } else {
    head = "You spent " + keptText.replace(/^-/, "") + " more than came in" + inYear;
    sub = "Money in " + moneyInText + " · " + fmtCurrency0.format(r.moneyIn - kept) + " went out.";
  }
  return '<section class="yr-hero" aria-labelledby="yrHeroTitle"><h2 id="yrHeroTitle">' + escapeAttr(head) + '</h2>' +
    (sub ? '<p class="yr-hero-sub">' + escapeAttr(sub) + '</p>' : '') +
    whyButtonHtml("kept", "Kept", "yr-hero-why") + '</section>';
}
// V4 improvements: the lender-pack row under the kept hero — the lenderCheck verdicts for
// the scenarios that borrow (calc/compare.js, the same check Plan's comparison renders),
// and the committed purchase the Lender pack includes, with its settlement date. Nothing
// when there's no borrowing anywhere and the pack itself is empty.
export function yearReviewLenderRowHtml(opts){
  var base = currentScenario();
  var checks = (state.scenarios || []).map(function(name){
    var c = null;
    try { c = lenderCheck(name, base); } catch(e){ c = null; }
    return c ? { name: name, ok: c.ok, surplus: c.surplus } : null;
  }).filter(Boolean);
  var pack = null;
  try { pack = buildReport("lender", opts || reportOpts()); } catch(e){ pack = null; }
  if(!checks.length && (!pack || reportIsEmpty(pack))) return "";
  var buys = (state.purchases || []).filter(function(p){ return p && (Number(p.price) > 0 || Number(p.loanAmount) > 0 || p.settlementDate); })
    .sort(function(a, b){ return (a.settlementDate || "9999") < (b.settlementDate || "9999") ? -1 : 1; });
  var first = buys[0];
  var checksText = checks.length
    ? checks.map(function(c){
        return c.name + ": a lender would likely say " + (c.ok ? "yes" : "no") + " — " +
          fmtCurrency0.format(Math.abs(c.surplus)) + " a month " + (c.ok ? "to spare" : "short");
      }).join(" · ")
    : "No new borrowing in any scenario.";
  var settleText = first && first.settlementDate
    ? (first.what || "Purchase") + " settles " + fmtDate(first.settlementDate, { year: true }) + " — included in the pack." : "";
  return '<section class="yr-lender" aria-label="For your lender"><div class="yr-lender-text"><h3>Lender pack</h3>' +
    '<p>' + escapeAttr(checksText) + '</p>' + (settleText ? '<p>' + escapeAttr(settleText) + '</p>' : '') + '</div>' +
    '<button type="button" class="btn btn-sm" data-report-view="lender">Open the Lender pack</button></section>';
}
// #396: the guided Year in review — one section per question, its verdict and where it's acted on (calc/yearreview.js).
// A section without enough data is an empty state that says what fills it. In print, no buttons.
var TONE = { good: "On track", warn: "Worth acting on", info: "Worth a look" };
// extra: markup after the last section (#399's next year's plan, on screen only).
export function yearReviewSectionsHtml(sections, print, extra){
  return '<div class="yr-sections">' + sections.map(function(x){
    var body;
    if(x.tone === "empty") body = print ? '<p>' + escapeAttr(x.empty) + '</p>' : emptyStateHtml(x.empty, { go: x.go, label: x.label, className: "yr-empty" });
    else body = '<p class="yr-verdict">' + escapeAttr(x.verdict) + '</p>' + (x.detail ? '<p class="yr-detail">' + escapeAttr(x.detail) + '</p>' : '') +
      // V4 improvements: the kept Why? lives on the hero above, not repeated here.
      reconcileHtml(x.reconcile, print) +
      offsetCompareHtml(x.offsetCompare, print) +
      (x.links ? '<ul class="yr-links">' + x.links.map(function(l){ return '<li><a href="' + escapeAttr(l.url) + '" target="_blank" rel="noopener noreferrer">' + escapeAttr(l.label) + '</a> — ' + escapeAttr(l.detail) + '</li>'; }).join("") + '</ul>' : '') +
      (!print && x.go ? '<button type="button" class="link-btn yr-go" data-go="' + escapeAttr(x.go) + '">' + escapeAttr(x.label) + '</button>' : '');
    return '<section class="yr-section yr-' + escapeAttr(x.tone) + '" data-yr-section="' + escapeAttr(x.key) + '" aria-labelledby="yr-' + escapeAttr(x.key) + '">' +
      '<h3 id="yr-' + escapeAttr(x.key) + '">' + escapeAttr(x.title) + (TONE[x.tone] ? ' <span class="yr-tone">' + TONE[x.tone] + '</span>' : '') + '</h3>' + body + '</section>';
  }).join("") + (extra || "") + '</div>';
}
// #397: how the year adds up — money in, spending, kept, and where the kept money went (calc/reconcile.js). Folded in
// the money section on screen; open in print.
function signed(v){ return (v < 0 ? "−" : v > 0 ? "+" : "") + fmtCurrency0.format(Math.abs(v)); }
export function reconcileHtml(r, print){
  if(!r) return "";
  var line = function(label, v, cls){ return '<div' + (cls ? ' class="' + cls + '"' : '') + '><dt>' + escapeAttr(label) + '</dt><dd>' + escapeAttr(v) + '</dd></div>'; };
  var spendBits = [["Essentials", r.spending.needs], ["Lifestyle", r.spending.wants], ["Other", r.spending.other]].filter(function(x){ return x[1]; })
    .map(function(x){ return x[0] + " " + fmtCurrency0.format(x[1]); }).join(" · ");
  var gap = r.unaccounted, big = gap != null && Math.abs(gap) >= Math.max(500, Math.abs(r.kept) * 0.05);
  var body = '<dl class="yr-recon-lines">' +
      line("Money in", fmtCurrency0.format(r.moneyIn)) +
      line("Spending" + (spendBits ? " (" + spendBits + ")" : ""), "−" + fmtCurrency0.format(r.spending.total)) +
      (r.interest && r.interest.total ? line("Loan interest and fees" + (r.interest.charged && r.interest.modelled ? " (charged, and worked out where no statement was imported)" : r.interest.charged ? " (as the bank charged)" : " (worked out from the loans)"), "−" + fmtCurrency0.format(r.interest.total)) : "") +
      line("Kept", signed(r.kept), "yr-recon-total") +
    '</dl><p class="yr-recon-sub">Where the kept money went, from balances at each end of the year:</p><dl class="yr-recon-lines">' +
      // RP-15: a move whose balance wasn't recorded at either end reads $0 there — it says so
      // instead of printing the $0-start figure as a move. The same goes for Unaccounted: with a
      // move unknown, the kept money can't be traced to balances at all.
      r.moves.map(function(m){ return line(m.label, m.known === false ? "Not known" : signed(m.amount)); }).join("") +
      line("Unaccounted", gap == null ? "Not known" : signed(gap), "yr-recon-total" + (big ? " yr-recon-gap" : "")) +
    '</dl>' +
    '<p class="yr-detail">' + (gap == null ? "Some balances weren't recorded near the start or end of the year, so the kept money can't be fully traced to balances — the moves above marked “Not known” are the ones missing a balance at one end."
      : big ? "Unaccounted is money the recorded balances don't show — usually a balance not recorded near the start or end of the year, a car or property bought, or spending that wasn't logged." : "The recorded balances account for what was kept, within rounding.") +
      (r.interest && r.interest.repaymentsAsSpending ? " Loan repayments are logged as spending here, so their interest is already in Spending and isn't taken off again." : "") +
      " Moving money between your own accounts changes none of these totals, so nothing is counted twice. Super (paid before tax), a car's or property's value, and share prices moving aren't money in or out, and are left out.</p>" +
    (r.complete ? '<p class="yr-detail">Every month has something logged, and every balance was recorded near both ends of the year.</p>'
      : '<div class="yr-missing"><p class="yr-recon-sub">Missing, so the figures above are incomplete:</p><ul>' +
          r.missing.balances.map(function(t){ return "<li>" + escapeAttr(t) + "</li>"; }).join("") +
          (r.missing.months.length ? "<li>Nothing logged in " + escapeAttr(r.missing.months.map(function(m){ return m.label; }).join(", ")) + "</li>" : "") +
        "</ul></div>");
  return print ? '<div class="yr-recon"><p class="yr-recon-sub"><b>How it adds up</b></p>' + body + '</div>'
    : '<details class="yr-recon"><summary>How it adds up</summary>' + body + '</details>';
}
// #398: savings account vs offset, under the emergency fund (calc/savingsoffset.js).
function pct(n){ return (Math.round(n * 100) / 100) + "%"; }
export function offsetCompareHtml(c, print){
  if(!c || !c.best) return "";
  var b = c.best, out = '<div class="yr-offset"><p class="yr-recon-sub"><b>Savings account or offset?</b></p>';
  out += '<p class="yr-detail">' + escapeAttr("Cash in " + b.name + "'s offset saves " + pct(b.effective) + " a year" +
    (b.deductible ? " after tax — " + b.name + " is an investment loan, so its interest would have been claimed back (" + pct(b.rate) + " before tax)." : " — the loan's full rate, since home loan interest isn't deductible.")) + '</p>';
  if(c.lines.length) out += '<ul class="yr-links">' + c.lines.map(function(l){
    var acc = c.accounts.find(function(a){ return a.name === l.name; }) || {};
    return '<li>' + escapeAttr(l.name + " (" + fmtCurrency0.format(l.balance) + ") earns " + pct(acc.rate) + ", " + pct(acc.afterTax) + " after " + (acc.holder ? acc.holder + "'s" : "the household's") + " tax: about " +
      fmtCurrency0.format(l.savingsYearly) + " a year. In the offset it would save about " + fmtCurrency0.format(l.offsetYearly) + " — " +
      (Math.abs(l.gain) < 1 ? "about the same." : fmtCurrency0.format(Math.abs(l.gain)) + " a year " + (l.gain > 0 ? "more" : "less") + ".")) + '</li>';
  }).join("") + '</ul>';
  if(c.missing.length){
    var text = "No interest rate on " + c.missing.join(", ") + ", so " + (c.missing.length === 1 ? "it isn't" : "they aren't") + " compared. Add it in Bank accounts.";
    out += print ? '<p class="yr-detail">' + escapeAttr(text) + '</p>' : emptyStateHtml(text, { go: "accounts", label: "Go to Bank accounts →", className: "yr-empty" });
  }
  return out + '<p class="yr-detail">Estimates. Access, bonus-rate conditions and fees differ by account, and money in an offset is only as reachable as the account allows. Redraw isn\'t counted as cash. Nothing here is looked up — the rates are the ones you entered.</p></div>';
}
// v3.123.0: a report told in sentences (Year in review) leads with them.
function storyHtml(rep){ return rep.narrative && rep.narrative.length ? '<ul class="rp-story">' + rep.narrative.map(function(s){ return '<li>' + escapeAttr(s) + '</li>'; }).join("") + '</ul>' : ""; }
// ---------------- Pinned reports (v3.124.0) ----------------
// A report kept with its frame, named for what it shows: "Spending · Last 12 months · by merchant".
function labelOf(list, key){ var x = list.find(function(i){ return i.key === key; }); return x ? x.label : key; }
export function savedReportName(rep, frame){
  var fr = rep.frame || {}, parts = [rep.title.replace(/ by .*$/, "")];
  if(rep.month) parts.push(rep.subtitle);
  else if(rep.reviewMonth) parts.push("Monthly review", rep.subtitle);
  else if(fr.range) parts.push(frame.range === "custom" ? rangeWindow("custom", localDateStr(), { from: frame.from, to: frame.to }).label : labelOf(RANGES, rangeForReport(rep.key, frame.range)));
  if(fr.group) parts.push("by " + labelOf(GROUPS, frame.group).toLowerCase());
  if(rep.key === "categories"){
    if(frame.scope && frame.scope !== "all") parts.push(labelOf(SPENDING_SCOPES, frame.scope));
    if(frame.account) parts.push(frame.account);
    if(frame.category) parts.push(frame.category);
  }
  if(fr.compare && frame.compare !== "none") parts.push("against " + labelOf(COMPARES, frame.compare).toLowerCase());
  return parts.join(" · ");
}
export function pinReport(){
  var rep = buildReport(reportShown.key, reportOpts());
  var frame = Object.fromEntries(Object.keys(defaultFrame).map(key => [key, reportFrame[key]]));
  frame.range = rangeForReport(rep.key, frame.range);
  if(rep.reviewMonth) frame.reviewMonth = rep.reviewMonth;
  if(rep.month) frame.month = rep.month;
  var name = savedReportName(rep, frame);
  if(state.savedReports.some(function(r){ return r.name === name && r.key === reportShown.key; })) return null;
  var saved = { id: genId("rp"), name: name, key: reportShown.key, frame: frame };
  state.savedReports.push(saved);
  return saved;
}
export function openSavedReport(id){
  var r = state.savedReports.find(function(x){ return x.id === id; });
  if(!r) return false;
  reportShown.key = r.key;
  Object.assign(reportFrame, defaultFrame, r.frame || {}, { open: {} });
  if(r.key === "month" && r.frame && r.frame.month) monthDetailUi.ym = r.frame.month;
  return true;
}
export function unpinReport(id){ state.savedReports = state.savedReports.filter(function(x){ return x.id !== id; }); }
export var reportRecent = [];
export function rememberReport(key){ reportRecent = [key].concat(reportRecent.filter(function(k){ return k !== key; })).slice(0, 4); }
export var REPORT_DESCRIPTIONS = {
  cashflow: "Logged money in, spending and the running balance by month.",
  categories: "Spending patterns by category, person, account or merchant, with six-month history.",
  income: "Income and expenses over the selected period.",
  flow: "Where received income goes, including saving and transfers.",
  budget: "Planned amounts against actual spending.",
  trends: "The last twelve months compared with the twelve before.",
  month: "One month’s spending, income and transactions in detail.",
  networth: "Assets and debts that make up today’s net worth.",
  nwcheck: "How saved net-worth balances changed over the last year.",
  invest: "Each holding’s return compared with a benchmark.",
  dividends: "Distributions and franking credits by financial year.",
  cgt: "Capital gains by purchase parcel, including the twelve-month discount.",
  propreturns: "Property growth, equity and returns on your investment.",
  property: "A year of rent, costs and cash flow at today’s rates.",
  debts: "Loan balances, repayments and payoff schedules.",
  super: "Fund balances and concessional contributions against each person’s cap.",
  tax: "Each person’s estimated tax for the financial year.",
  taxpack: "Rental tax schedules with the source of each figure.",
  review: "A financial-year recap of income, spending and net worth.",
  lender: "Income, spending, assets and debts gathered for a lender.",
  yearend: "A checklist and documents for finishing the financial year."
};
function availableReports(){ return REPORTS.filter(function(r){ return !r.part || partOn(r.part, state); }); }
function pinsHtml(limit, query){
  var text = (query || '').trim().toLowerCase();
  var pins = (state.savedReports || []).filter(function(r){ return !text || r.name.toLowerCase().includes(text); });
  if(limit) pins = pins.slice(0, limit);
  return pins.length ? '<div class="rp-group rp-pins"><span class="rp-group-label">Pinned</span><div class="rp-chips">' + pins.map(function(r){
      return '<span class="rp-pin"><button type="button" class="period-chip" data-report-saved="' + escapeAttr(r.id) + '">' + escapeAttr(r.name) + '</button>' +
        '<button type="button" class="rp-unpin" data-report-unpin="' + escapeAttr(r.id) + '" aria-label="Unpin ' + escapeAttr(r.name) + '" title="Unpin">×</button></span>';
    }).join("") + '</div></div>' : '';
}
// The report's family's other views, under the report (above it, they pushed it off a phone's first screen).
function familyViewsHtml(){
  var current = REPORTS.find(function(r){ return r.key === reportShown.key; }) || REPORTS[0];
  var fam = reportFamily(current.key), avail = availableReports();
  var sibs = fam ? fam.reports.map(function(k){ return avail.find(function(r){ return r.key === k; }); }).filter(Boolean) : [];
  if(sibs.length < 2) return '';
  return '<nav class="rp-more-views" aria-label="' + escapeAttr("More in " + fam.label) + '"><h3>More in ' + escapeAttr(fam.label) + '</h3><div class="rp-family-views">' + sibs.map(function(r){
    var on = r.key === current.key;
    return '<button type="button" class="rp-view-chip' + (on ? ' active' : '') + '"' + (on ? ' aria-current="true"' : '') + ' data-report-view="' + escapeAttr(r.key) + '">' + escapeAttr(r.label) + '</button>';
  }).join('') + '</div></nav>';
}
function pickerHtml(title, subtitle){
  var current = REPORTS.find(function(r){ return r.key === reportShown.key; }) || REPORTS[0];
  var fam = reportFamily(current.key);
  return '<div class="rp-selection" data-current-report="' + escapeAttr(current.key) + '"><div class="rp-head"><div>' +
    (fam && fam.label !== title ? '<small class="rp-selection-family">' + escapeAttr(fam.label) + '</small>' : '') +
    (title ? '<h2>' + escapeAttr(title) + '</h2>' : '') +
    (subtitle ? '<span>' + escapeAttr(subtitle) + '</span>' : '') + '</div></div>' +
    '<button type="button" class="btn btn-sm" data-report-choose aria-haspopup="dialog">Choose report</button></div>' + pinsHtml(3) +
    ((state.savedReports || []).length > 3 ? '<button type="button" class="btn btn-sm btn-ghost" data-report-choose>All pinned reports</button>' : '');
}
// #414: Simple mode's reports — the ones read month to month. The chooser offers these first, with "Show all reports";
// searching finds every one, and a report opened from anywhere else opens as ever.
export var SIMPLE_REPORTS = ["cashflow", "month", "categories", "budget", "networth"];
export var reportChooserAll = { on: false };
export function reportChooserResultsHtml(query){
  var text = (query || '').trim().toLowerCase();
  var available = availableReports();
  var everyday = isSimple() && !text && !reportChooserAll.on;
  var matches = available.filter(function(r){
    var group = REPORT_GROUPS.find(function(g){ return g.key === r.group; });
    if(everyday && SIMPLE_REPORTS.indexOf(r.key) === -1 && r.key !== reportShown.key) return false;
    return !text || (r.label + ' ' + group.label + ' ' + (r.part || '') + ' ' + REPORT_DESCRIPTIONS[r.key]).toLowerCase().includes(text);
  });
  var more = everyday && available.length > matches.length ? '<button type="button" class="btn btn-sm btn-ghost rp-show-all" data-report-show-all>Show all ' + available.length + ' reports</button>' : '';
  var recent = !text ? reportRecent.filter(function(key){ return key !== reportShown.key && available.some(function(r){ return r.key === key; }); }) : [];
  var recentHtml = recent.length ? '<div class="rp-recent" role="group" aria-label="Recently viewed"><h3>Recently viewed</h3>' + recent.map(function(key){
    var r = available.find(function(r){ return r.key === key; });
    return '<button type="button" class="btn btn-sm btn-ghost" data-report-recent="' + escapeAttr(key) + '">' + escapeAttr(r.label) + '</button>';
  }).join('') + '</div>' : '';
  // No search: the eight families (the app assessment), each its first view as the card and the others as chips.
  // Searching lists the reports themselves, in their groups, as before.
  var familiesHtml = text ? '' : '<div class="rp-families">' + REPORT_FAMILIES.map(function(f){
    var views = f.reports.map(function(k){ return matches.find(function(r){ return r.key === k; }); }).filter(Boolean);
    if(!views.length) return '';
    var first = views[0], on = views.some(function(r){ return r.key === reportShown.key; });
    var cur = function(r){ return r.key === reportShown.key ? ' aria-current="true"' : ''; };
    return '<section class="rp-family' + (on ? ' active' : '') + '"><button type="button" class="rp-choice' + (first.key === reportShown.key ? ' active' : '') + '"' + cur(first) + ' data-report="' + escapeAttr(first.key) + '">' +
        '<strong>' + escapeAttr(f.label) + (on ? ' <span class="rp-current">Current</span>' : '') + '</strong><span>' + escapeAttr(f.desc) + '</span></button>' +
      (views.length > 1 ? '<div class="rp-family-views" role="group" aria-label="' + escapeAttr(f.label + " views") + '">' + views.slice(1).map(function(r){
        return '<button type="button" class="rp-view-chip' + (r.key === reportShown.key ? ' active' : '') + '"' + cur(r) + ' data-report="' + escapeAttr(r.key) + '">' + escapeAttr(r.label) + '</button>';
      }).join('') + '</div>' : '') + '</section>';
  }).join('') + '</div>';
  var catalogue = !text ? familiesHtml : REPORT_GROUPS.map(function(g){
    var reports = matches.filter(function(r){ return r.group === g.key; });
    if(!reports.length) return '';
    var gid = "rp-group-" + g.key;
    return '<section class="rp-choice-group" aria-labelledby="' + gid + '"><h3 id="' + gid + '">' + escapeAttr(g.label) + '</h3>' + reports.map(function(r){
      var on = r.key === reportShown.key;
      return '<button type="button" class="rp-choice' + (on ? ' active' : '') + '"' + (on ? ' aria-current="true"' : '') + ' data-report="' + escapeAttr(r.key) + '"><strong>' + escapeAttr(r.label) +
        (on ? ' <span class="rp-current">Current</span>' : '') + '</strong><span>' + escapeAttr(REPORT_DESCRIPTIONS[r.key]) + '</span></button>';
    }).join('') + '</section>';
  }).join('');
  var pins = pinsHtml(null, query);
  return pins + recentHtml + catalogue + more +
    (!matches.length && !pins ? '<p>No reports match “' + escapeAttr(query || '') + '”.</p><button type="button" class="btn btn-sm" data-report-search-clear>Clear search</button>' : '');
}
// v3.124.0: what a printout opens with — whose it is, what it is, for when, and when it was printed.
function householdName(){ var p = getTaxPeople(); return p.length ? p.slice(0, -1).join(", ") + (p.length > 1 ? " and " : "") + p[p.length - 1] : "Household"; }
function reportSubtitle(rep, opts){
  var subtitle = rep.subtitle || '';
  if(!rep.frame || !rep.frame.range) return subtitle;
  var dates = fmtDate(opts.win.start, {year:true}) + ' – ' + fmtDate(opts.win.end, {year:true});
  return subtitle.indexOf(dates) !== -1 ? subtitle : subtitle + (subtitle ? ' · ' : '') + dates;
}
function printTitleHtml(rep, opts){
  var v = typeof document !== "undefined" && document.querySelector(".app-version-num");
  return '<header class="pr-title"><p class="pr-who">' + escapeAttr(householdName()) + '</p><h1>' + escapeAttr(rep.title) + '</h1>' +
    '<p>' + escapeAttr(reportSubtitle(rep, opts) || "") + '</p><p class="pr-when">Printed ' + escapeAttr(fmtDate(localDateStr(), { year: true })) + (v ? ' · Wealth Planner ' + escapeAttr(v.textContent) : '') + '</p></header>';
}
export function planningReadinessHtml(s, today){
  var r = planningReadiness(s, today);
  var missing = r.steps.filter(function(x){ return !x.done; });
  return '<section class="ledger-note" role="region" aria-label="Planning setup progress"><details><summary>Planning setup · ' + r.done + ' of ' + r.total + ' sections entered</summary>' +
    '<p>These are entry indicators, not proof of financial completeness. Loans and goals are optional; a missing loan entry does not imply you have no debt.</p>' +
    '<ul>' + r.steps.map(function(x){
      return '<li>' + (x.done ? 'Entered: ' : 'Not entered: ') + escapeAttr(x.label) + (x.optional ? ' (optional)' : '') + ' <button type="button" class="btn btn-sm" data-setup-go="' + escapeAttr(x.page) + '"' + (x.sub ? ' data-setup-sub="' + escapeAttr(x.sub) + '"' : '') + '>Review ' + escapeAttr(x.label) + '</button></li>';
    }).join('') + '</ul>' +
    (r.stale ? '<p>Some saved inputs may be stale (last saved more than 90 days ago).</p>' : '') +
    (missing.length ? '<p>Continue setup from Money, Accounts and Goals. You can still use reports with a partial profile.</p>' : '<p>All tracked setup sections have entries. Review values periodically.</p>') +
    '</details></section>';
}
export function reportDisclosureHtml(info, expanded){
  return '<section class="ledger-note" role="note" aria-label="Report assumptions and data quality">' +
    '<details' + (expanded ? ' open' : '') + '><summary>As of ' + escapeAttr(fmtDate(info.asOf, { year: true })) + ' · Assumptions and data quality</summary>' +
    '<p>Profile sections entered: ' + escapeAttr(info.progress) + ' · Last saved: ' + escapeAttr(fmtDate(info.lastSaved, { year: true })) + '</p>' +
    '<ul>' + info.warnings.concat(info.assumptions).map(function(x){ return '<li>' + escapeAttr(x) + '</li>'; }).join('') + '</ul></details></section>';
}
// #255 step 3 (pages.md §4): a report with nothing to show says what it needs and where that's entered, instead of a
// table of $0 — "Nothing to report yet" said neither. Empty: no rows, or every figure in them nothing.
var REPORT_NEEDS = {
  cashflow: ["Monthly cash flow needs money in and out logged for the period — pay received and spending.", "expenses/spending", "Go to Transactions →"],
  categories: ["Spending by category needs spending logged for the period.", "expenses/spending", "Go to Transactions →"],
  income: ["The income statement needs pay or other money in, and spending, logged for the period.", "expenses/income", "Go to Income →"],
  flow: ["Where the money goes needs income and spending logged for the period.", "expenses/spending", "Go to Transactions →"],
  budget: ["Budget vs actual needs budget lines, and spending logged against them.", "expenses/budget", "Go to Budget →"],
  trends: ["Year on year needs spending logged in the last twelve months.", "expenses/spending", "Go to Transactions →"],
  networth: ["The net worth statement needs what you own and owe — accounts, investments, property and loans.", "accounts", "Go to Accounts →"],
  nwcheck: ["The net worth check needs balances recorded over the months, and the money in and out between them.", "accounts", "Go to Accounts →"],
  invest: ["Investment returns need holdings and what was paid for them.", "assets/Shares", "Go to Shares →"],
  dividends: ["Distributions need holdings, and what they paid.", "assets/Shares", "Go to Shares →"],
  cgt: ["Capital gains need a holding sold.", "assets/Shares", "Go to Shares →"],
  propreturns: ["Property returns need a property with its value, and its rent and costs if it's let.", "properties", "Go to Property →"],
  property: ["Property P&L needs a property with its rent and costs.", "properties", "Go to Property →"],
  debts: ["Loans and debts needs a loan, a card or another debt with its balance.", "accounts", "Go to Accounts →"],
  "super": ["Super needs a super fund, or pay with super, for someone in the household.", "assets/Super", "Go to Super →"],
  tax: ["The tax summary needs a Gross income row with a Person.", "expenses/income", "Go to Income →"],
  taxpack: ["The rental tax pack needs an investment property.", "properties", "Go to Property →"],
  review: ["The year in review needs a year with money in and out, or balances, recorded.", "expenses/spending", "Go to Transactions →"],
  lender: ["The lender pack needs money in, spending and balances over the last twelve months.", "expenses/spending", "Go to Transactions →"]
};
export function reportIsEmpty(rep){
  if(!rep || !rep.rows || !rep.rows.length) return true;
  if(rep.drillRows?.size) return false;
  var nums = rep.columns.filter(function(c){ return c.num; });
  if(!nums.length) return false;
  return rep.rows.every(function(r){ return nums.every(function(c){ var v = r.cells[c.key]; return v == null || v === "" || v === 0 || (typeof v === "number" && Math.abs(v) < 0.005); }); });
}
export function reportEmptyHtml(rep){
  if(rep.reviewMonth) return emptyStateHtml("Add budget lines or log spending to see this month’s breakdown.", { go: "expenses/budget", label: "Go to Budget →", className: "rp-empty" });
  var need = REPORT_NEEDS[rep.key];
  return need ? emptyStateHtml(need[0], { go: need[1], label: need[2], className: "rp-empty" })
    : emptyStateHtml("Nothing to report yet for this one.", { done: true, className: "rp-empty" });
}
function spendingHistoryFold(opts){
  var through = opts.today < opts.win.end ? opts.today : opts.win.end;
  if(through < opts.win.start) return "";
  return '<details class="rp-history" id="reportSpendingHistory"><summary>Six-month history</summary>' +
    '<p class="ledger-note">Six months of history through ' + escapeAttr(fmtDate(through, { year:true })) + ', using the spending scope, account and category above.</p>' +
    spendingHistoryHtml((opts.spendingRows || spendingTransactions(state)).filter(t => t.date && t.date <= through),
      { through: through, groupOf: opts.groupOf || opts.categoryOf, groupLabel: opts.groupLabel }) + '</details>';
}
export function reportsPageHtml(opts){
  // v3.68.0: the year-end pack is a checklist with hand-off buttons, not a table.
  if(reportShown.key === "yearend") return pickerHtml() + yearEndHtml() + familyViewsHtml();
  // RP-6: Month in detail gets the same actions as the other reports — its printout is the
  // month's detail, its CSV the month's table (calc/reports.js monthDetailReport).
  if(reportShown.key === "month") return pickerHtml("Month in detail") + monthDetailHtml() + reportActionsHtml({ key: "month" }) + familyViewsHtml();
  var rep = buildReport(reportShown.key, opts);
  var actions = reportActionsHtml(rep);
  var frame = frameControlsHtml(rep, opts);
  return '<section class="rp-sheet" id="reportSheet">' + pickerHtml(rep.title, reportSubtitle(rep, opts)) +
      // V4 declutter: dates/grouping fold behind the result they shape.
      (frame ? glanceFoldHtml({ id: "reportFrameFold", title: "Dates and grouping", level: 3,
        className: "is-inner", summary: "dates · compare · grouping", body: frame }) : "") +
      (rep.key === "categories" ? spendingHistoryFold(opts) : '') +
      (rep.sections ? yearReviewHeroHtml(rep) + yearReviewLenderRowHtml(opts) + yearReviewSectionsHtml(rep.sections, false, nextYearPlanHtml(opts)) + (reportIsEmpty(rep) ? '' : '<details class="yr-figures"><summary>The year in figures</summary>' + storyHtml(rep) + reportPresentationHtml(rep) + '</details>')
        : reportIsEmpty(rep) ? reportEmptyHtml(rep) : storyHtml(rep) + reportChartHtml(chartOf(rep)) + reportPresentationHtml(rep) + drillHtml(rep, opts)) +
      reportDisclosureHtml(reportDisclosure(state, localDateStr(), reportIsEmpty(rep) ? Object.assign({}, rep, { note: null }) : rep)) +
      (rep.note && !reportIsEmpty(rep) ? '<p class="ledger-note rp-note">' + escapeAttr(rep.note) + '</p>' : '') +
      actions + '</section>' + familyViewsHtml() + planningReadinessHtml(state, localDateStr());
}
// The Pin / Print / CSV row under a report — shared by the table reports and Month in detail.
function reportActionsHtml(rep){
  return '<div class="rp-actions"><button type="button" class="btn btn-sm" data-report-pin title="Keep this report with its settings above the list">Pin</button><button type="button" class="btn btn-sm" data-report-print>Print / PDF</button><button type="button" class="btn btn-sm" data-report-csv>Download CSV</button>' + (canShareCsv() ? '<button type="button" class="btn btn-sm" data-report-share>Share CSV</button>' : '') +
    (rep.key === "categories" ? '<button type="button" class="btn btn-sm" data-ye-tx>Export household-year transactions</button>' : '') + '</div>';
}
export function renderReports(){
  var el = typeof document !== "undefined" && document.getElementById("reportsBody");
  // #262: through keepUi, so choosing a report or changing its period leaves focus on the control that replaced the one
  // used, not on the page body.
  if(el) keepUi(function(){ el.innerHTML = reportsPageHtml(reportOpts()); });
  if(el) fitReportCharts(el);
  var strip = el && el.querySelector(".md-strip");
  // The selected month ends the strip: keep its button visible after navigation and redraws.
  if(strip) strip.scrollLeft = strip.scrollWidth;
}
// The static copy printed on its own (the same #printRoot the tax worksheet uses).
export function reportPrintHtml(){
  var opts = reportOpts();
  var rep = buildReport(reportShown.key, opts);
  // RP-6: Month in detail prints the month's detail, not the cashflow table buildReport used
  // to fall through to.
  if(reportShown.key === "month") return '<div class="pr-page pr-report">' + printTitleHtml(rep, opts) + monthDetailHtml() + reportDisclosureHtml(reportDisclosure(state, localDateStr(), rep), true) + (rep.note ? '<p>' + escapeAttr(rep.note) + '</p>' : '') + '</div>';
  return '<div class="pr-page pr-report">' + printTitleHtml(rep, opts) + (rep.sections ? yearReviewSectionsHtml(rep.sections, true) : "") + storyHtml(rep) + reportChartHtml(chartOf(rep)) + reportTableHtml(rep) + drillHtml(rep, opts) + reportDisclosureHtml(reportDisclosure(state, localDateStr(), rep), true) + (rep.note ? '<p>' + escapeAttr(rep.note) + '</p>' : '') + '</div>';
}
// The year-end print action combines five reports for the selected financial year.
export function yearEndPrintHtml(){
  var opts = { categoryOf: transactionCategory };
  var fy = currentTaxFy();
  return ["tax", "property", "cashflow", "categories", "networth"].map(function(k){
    var rep = buildReport(k, opts);
    return '<div class="pr-page"><p>' + escapeAttr(fyLabel(fy)) + ' year-end pack</p><h2>' + escapeAttr(rep.title) + '</h2><p>' + escapeAttr(rep.subtitle) + '</p>' + reportTableHtml(rep) + (rep.note ? '<p>' + escapeAttr(rep.note) + '</p>' : '') + '</div>';
  }).join("");
}
export function reportCsv(){
  var rep = buildReport(reportShown.key, reportOpts());
  var c = reportCsvRows(rep);
  return { filename: "wealth-planner-" + rep.key + "-" + rep.subtitle.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() + ".csv", headers: c.headers, rows: c.rows.concat(reportDisclosureRows(reportDisclosure(state, localDateStr(), rep)).map(function(row){ return row.concat(Array(Math.max(0, c.headers.length - row.length)).fill("")); })) };
}
