// ---------------- Spending over time: the view that compares the household against itself. Split out of components/expenses.js (item 272). ----------------
import { fmtCurrency0, fmtPercent0 } from "../lib/format.js";
import { figureAttrs, escapeAttr } from "../lib/html.js";
import { monthKeyLabel, spendingTrends } from "../calc/trends.js";
import { UNCATEGORISED } from "../constants.js";
import { categoryIconHtml, categoryColorClass } from "../lib/caticons.js";
import { capList } from "./expenses-lines.js";

// ---------------- Spending over time ----------------
//
// The one view in this app that compares you against *yourself* rather than against a number you
// typed in. Everything else here answers "am I over budget this month"; this answers "is this
// getting worse", which is the question daily logging is actually paying for.
//
// Built as bar strips rather than the wide category-by-month grid the plan called for. On a 390px
// screen a six-column numeric table is a horizontal scroll you have to work at, and the shape of
// a category over six months is exactly the sort of thing a chart says instantly and a row of
// figures doesn't. The figures are still there, one <details> away, for anyone who wants them.

// How many months of history the strip shows, and how many prior months the average is taken
// over. Six reads well at 390px (six bars, six short labels) and gives the 3-month average three
var TRENDS_MONTHS = 6;

var TRENDS_LOOKBACK = 3;
// genuinely lumpy category (car rego once a year) still keeps its place.

// Below this, a category's window total isn't worth a row: a $4 line that doubled is a true
// statement and a useless one. Deliberately on the six-month total, not on one month, so a
var TRENDS_MIN_SPEND = 50;
// matches what this panel exists to be able to say: "groceries have climbed three months running".

// Below this many logged months, the panel shows the bars and the numbers but makes no comparison
// claims — no deltas, no "up N months running".
//
// The reason is a limit no amount of arithmetic gets around: **the app cannot tell "spent more"
// from "logged more thoroughly."** On a test household's data August was logged mostly in its last
// week and September mostly in its first, so even a same-days-of-the-month comparison reported
// "515% more" — a statement about logging habits wearing the clothes of a statement about
// spending. Two points can't distinguish a trend from a difference; three can start to. It also
var TRENDS_MIN_MONTHS_FOR_COMPARISON = 3;
// one phrase that tells the reader the comparison isn't against whole months.

// "11th", "22nd", "3rd" — used in the like-for-like wording ("$1,500 by the 11th"), which is the
function ordinal(n){
  var rem100 = n % 100;
  if(rem100 >= 11 && rem100 <= 13) return n + "th";
  var suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10];
  return n + (suffix || "th");
}

function trendDeltaHtml(trend, opts){
  opts = opts || {};
  // Nothing spent this month. Distinguished from "new" because they look identical in the data
  // (both have a null trend) and mean opposite things: a category you've just started spending
  // in, versus one that's gone quiet — car rego, six months ago, and nothing since.
  if(opts.current === 0){
    return '<span class="trend-delta flat">none yet</span>';
  }
  if(!trend) return '<span class="trend-delta none">new</span>';
  var cls = trend.direction === "up" ? "up" : (trend.direction === "down" ? "down" : "flat");
  var arrow = trend.direction === "up" ? "▲" : (trend.direction === "down" ? "▼" : "–");
  var label = trend.direction === "flat" ? "level" : fmtPercent0.format(Math.abs(trend.deltaPct));
  // "up" is bad here and "down" is good — this is spending, not net worth. Worth stating, since
  // every other up/down pair in this app (asset trends, capital gain) means the opposite.
  var through = trend.complete ? "" : " by the " + ordinal(trend.throughDay);
  var title = "Spent " + fmtCurrency0.format(trend.current) + through +
    (trend.lookback === 1
      ? " against last month's " + fmtCurrency0.format(trend.average)
      : " against a " + fmtCurrency0.format(trend.average) + " average over the previous " + trend.lookback + " months") +
    through;
  return '<span class="trend-delta ' + cls + '"' + figureAttrs(title) + '>' + arrow + " " + escapeAttr(label) + '</span>' +
    (opts.showBase && trend ? '<span class="trend-base">vs ' + fmtCurrency0.format(trend.average) + ' avg</span>' : "");
}
// against a household's largest category every other row would be a flat line of nubs.

// One category's six months, as bars scaled to that category's own biggest month. Scaled per-row
// rather than across the whole panel on purpose: this strip is there to show a *shape*, and
function trendSparkHtml(row, months, monthProgress){
  var max = Math.max.apply(null, row.values.concat([0]));
  var lastIdx = months.length - 1;
  return '<div class="trend-spark" role="img" aria-label="' + escapeAttr(row.category + " by month: " +
      months.map(function(m, i){ return monthKeyLabel(m, months[lastIdx]) + " " + fmtCurrency0.format(row.values[i]) + (i === lastIdx && monthProgress < 1 ? " so far" : ""); }).join(", ")) + '">' +
    months.map(function(m, i){
      var value = row.values[i];
      // A zero month still gets a visible sliver, so the bar row reads as six months throughout
      // rather than appearing to start late.
      var pct = max > 0 ? Math.max(value > 0 ? 6 : 2, (value / max) * 100) : 2;
      var partial = i === lastIdx && monthProgress < 1;
      // A month that netted negative — refunds outran spending — clamps to the same 2% sliver a
      // month with nothing logged gets, so without its own class the two are indistinguishable and
      // the one that's actually interesting reads as missing data.
      var credit = value < 0;
      return '<div class="trend-bar' + (i === lastIdx ? " current" : "") + (partial ? " partial" : "") + (credit ? " credit" : "") + '"' +
          ' title="' + escapeAttr(monthKeyLabel(m, months[lastIdx]) + " · " + fmtCurrency0.format(value) +
            (partial ? " so far" : "")) + '">' +
        '<div class="trend-bar-track"><div class="trend-bar-fill" style="height:' + pct + '%"></div></div>' +
        '<span class="trend-bar-label">' + escapeAttr(monthKeyLabel(m, months[lastIdx])) + '</span>' +
      '</div>';
    }).join("") +
  '</div>';
}
// every month would train people to ignore the line.

// The "climbing three months running" callouts — the single sentence this whole section exists to
// be able to say. Only streaks of 2+ qualify: one month up on the last is noise, and saying so
function trendAlertsHtml(rows){
  var alerts = [];
  rows.forEach(function(r){
    // November 2026: a streak runs on whole months; this month, so far, can say the opposite ("Housing up 4 months
    // running" beside "Housing ▼56%"). Then the streak isn't claimed — the row's own figure says what's happening.
    var now = r.trend && r.trend.direction;
    if(r.risingStreak >= 2 && now === "down") return;
    if(r.fallingStreak >= 2 && now === "up") return;
    if(r.risingStreak >= 2){
      alerts.push({ cls: "up", text: r.category + " up " + r.risingStreak + " months running" });
    } else if(r.fallingStreak >= 2){
      alerts.push({ cls: "down", text: r.category + " down " + r.fallingStreak + " months running" });
    }
  });
  if(!alerts.length) return "";
  return '<div class="trend-alerts">' + alerts.map(function(a){
    return '<span class="trend-alert ' + a.cls + '">' + escapeAttr(a.text) + '</span>';
  }).join("") + '</div>';
}

export var trendDisplay = { month: "", fullTable: false, showAll: false };

export function trendNumbersTableHtml(view, groupLabel = "Category"){
  if(!view.months.length) return '';
  var lastIdx = view.months.length - 1;
  var head = "<tr><th scope=\"col\">" + escapeAttr(groupLabel) + "</th>" + view.months.map(function(m){
    return "<th scope=\"col\">" + escapeAttr(monthKeyLabel(m, view.months[lastIdx])) + "</th>";
  }).join("") + "</tr>";
  var body = view.rows.map(function(r){
    return "<tr><td>" + escapeAttr(r.category) + "</td>" + r.values.map(function(v){
      return "<td>" + fmtCurrency0.format(v) + "</td>";
    }).join("") + "</tr>";
  }).join("");
  var totals = "<tr class=\"trend-total-row\"><td>Total</td>" + view.totals.map(function(v){
    return "<td>" + fmtCurrency0.format(v) + "</td>";
  }).join("") + "</tr>";
  var month = view.months.includes(trendDisplay.month) ? trendDisplay.month : view.months[lastIdx];
  var summary = '<div class="trend-month-reading"><label class="rp-entity"><span>Month</span><select class="field-control" data-trend-month>' + view.months.map(function(m,i){ return '<option value="' + escapeAttr(m) + '"' + (m === month ? ' selected' : '') + '>' + escapeAttr(monthKeyLabel(m,view.months[lastIdx]) + (i === lastIdx && !view.complete ? ' (so far)' : '')) + '</option>'; }).join('') + '</select></label>' + view.months.map(function(m,i){
    var rows = view.rows.concat([{category:'Total',values:view.totals}]);
    return '<section class="trend-month" data-trend-summary="' + escapeAttr(m) + '"' + (m === month ? '' : ' hidden') + '><h3>' + escapeAttr(monthKeyLabel(m,view.months[lastIdx]) + (i === lastIdx && !view.complete ? ' · so far' : '')) + '</h3><dl class="trend-month-fields">' + rows.map(function(r,j){ return '<div data-trend-row="' + j + '"' + (j === rows.length - 1 ? ' class="trend-month-total"' : '') + '><dt>' + escapeAttr(r.category) + '</dt><dd>' + fmtCurrency0.format(r.values[i]) + '</dd></div>'; }).join('') + '</dl></section>';
  }).join('') + '</div>';
  return '<div class="trend-number-reading" data-trend-full="' + trendDisplay.fullTable + '"><label class="trend-number-control"><input type="checkbox" data-trend-full-toggle' + (trendDisplay.fullTable ? ' checked' : '') + '> Full table <span class="trend-number-instruction">— scroll horizontally to compare months</span></label>' + summary +
    '<div class="trend-full-table"><div class="table-scroll" role="region" aria-label="Spending by ' + escapeAttr(groupLabel.toLowerCase()) + ' and month. Scroll horizontally to compare months." tabindex="0"><table class="milestone-table trend-table"><thead>' + head +
    '</thead><tbody>' + body + totals + '</tbody></table></div></div></div>';
}
// because the gate's own wording ("comparisons start at 3 months") reads like a waiting period.

// This panel's gate is a coverage gate, not a calendar one — it needs months that were genuinely
// being logged, not months that have merely elapsed. Which means the fastest way past it isn't
// waiting, it's importing: one bank export of last quarter satisfies it today. Worth saying here,
export function spendingHistoryHtml(transactions, { through, groupOf, groupLabel }){
  var view = spendingTrends(transactions, {
    months: TRENDS_MONTHS, lookback: TRENDS_LOOKBACK, minSpend: TRENDS_MIN_SPEND,
    categoryFor: groupOf, uncategorisedLabel: UNCATEGORISED, todayStr: through
  });
  // One logged month is a list, not a trend. Say what's missing rather than drawing a chart of a
  // single bar with a "new" pill against every row. view.monthsCovered is already trimmed to the
  // months that were genuinely being logged, so this also catches "six months of history, five of
  // them empty" — which is what every new user has.
  if(view.monthsCovered < 2){
    return '<p class="ledger-note">Log or import spending from at least two months to see changes over time.</p>';
  }
  var lastIdx = view.months.length - 1;
  // "your $X average over the previous 3 months" is wrong when there are only two months of
  // history — there the honest phrasing is "last month", and saying so is what stops the panel
  // from implying a depth of history it doesn't have.
  // Whether this panel is allowed to make comparison claims at all (see the constant's comment).
  var comparing = view.monthsCovered >= TRENDS_MIN_MONTHS_FOR_COMPARISON;
  var sameDays = view.complete ? "" : " by the " + ordinal(view.throughDay);
  var spentSoFar = view.mtdTotals.length ? view.mtdTotals[view.mtdTotals.length - 1] : 0;
  // v3.158.0 (item 188): "your usual $X" — how "usual" is worked out is the sentence's tooltip.
  var baselinePhrase = view.lookback === 1
    ? "last month's " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " by then"
    : "your usual " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " by then";
  var completeBaselinePhrase = view.lookback === 1
    ? "last month's " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0)
    : "your " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " average over the previous " + view.lookback + " months";
  var headline = (comparing && view.totalsTrend)
    ? "<b>" + fmtCurrency0.format(view.totalsTrend.current) + "</b> spent in " + monthKeyLabel(through.slice(0, 7), through.slice(0, 7)) + sameDays + ", " +
      (view.totalsTrend.direction === "flat"
        ? "level with "
        : "<b class=\"trend-word " + view.totalsTrend.direction + "\">" + fmtPercent0.format(Math.abs(view.totalsTrend.deltaPct)) + " " +
          (view.totalsTrend.direction === "up" ? "more" : "less") + "</b> than ") +
      (view.complete ? completeBaselinePhrase : baselinePhrase) + "."
    : "<b>" + fmtCurrency0.format(spentSoFar) + "</b> spent in " + monthKeyLabel(through.slice(0, 7), through.slice(0, 7)) + sameDays + ".";
  // Said once, plainly, instead of quietly omitting the deltas and leaving the reader to wonder.
  var earlyDaysNote = comparing ? "" :
    '<p class="ledger-note trend-partial-note help" style="margin:0 0 10px">' + view.monthsCovered + ' months logged so far. The bars below show what you\'ve recorded; comparisons start at ' +
    TRENDS_MIN_MONTHS_FOR_COMPARISON + ' months, because until then there\'s no way to tell a month you spent more from a month you simply logged more of.' + '</p>';
  // Said plainly whenever the window is shorter than asked for. Without this the panel shows two
  // bars where it normally shows six and leaves the user to work out why.
  var coverageNote = view.monthsCovered < view.monthsRequested
    ? '<p class="ledger-note trend-partial-note" style="margin:0 0 10px">Showing ' + view.monthsCovered + ' months — that\'s as far back as your logging goes. It\'ll fill out to ' + view.monthsRequested + ' as you keep going.</p>'
    : "";

  // v3.109.0: the biggest categories over the window first, capped like the lists above.
  // v3.158.0 (item 188): six small charts before "Show all", not eight.
  var cappedTrend = capList(view.rows.map(function(r){ return { r: r, over: 0, size: r.values.reduce(function(s, v){ return s + (Number(v) || 0); }, 0) }; }), 6, trendDisplay.showAll);
  var rowsHtml = cappedTrend.shown.map(function(x){ return x.r; }).map(function(r){
    // November 2026: a category is its colour and icon everywhere — the same as its slice of the donut above.
    return '<div class="trend-row ' + categoryColorClass(r.category) + '">' +
      '<div class="trend-row-head">' +
        '<span class="trend-row-name">' + (groupLabel === "Category" ? categoryIconHtml(r.category, { small: true }) : "") + escapeAttr(r.category) + '</span>' +
        // Month-to-date, not the whole-month figure, whenever the month is still running: this
        // number and the delta beside it have to be the same number, and they'd differ for anyone
        // who has logged a bill dated later this month.
        '<span class="trend-row-amt">' +
          fmtCurrency0.format(view.complete ? r.values[lastIdx] : r.mtdValues[lastIdx]) + '</span>' +
        (comparing ? trendDeltaHtml(r.trend, { current: view.complete ? r.values[lastIdx] : r.mtdValues[lastIdx] }) : "") +
      '</div>' +
      trendSparkHtml(r, view.months, view.monthProgress) +
    '</div>';
  }).join("");
  var trendMoreHtml = view.rows.length > 8 ? '<button type="button" class="btn btn-sm btn-ghost list-all-btn" data-trend-more>' +
    (trendDisplay.showAll ? "Show fewer" : "Show all (" + cappedTrend.hidden + " more)") + '</button>' : '';

  return '<p class="trend-headline">' + headline + '</p>' +
    (comparing ? trendAlertsHtml(view.rows) : "") +
    earlyDaysNote +
    coverageNote +
    (view.complete ? "" : '<p class="ledger-note trend-partial-note help" style="margin:0 0 10px">' + view.throughDay + ' of ' + view.daysInMonth + ' days in, so this month\'s bar is still filling. Comparisons use the same days of each earlier month.</p>') +
    (rowsHtml ? '<div class="trend-rows">' + rowsHtml + '</div>' + trendMoreHtml
              : '<p class="ledger-note" style="margin:0">Nothing logged above ' + fmtCurrency0.format(TRENDS_MIN_SPEND) + ' over the last ' + TRENDS_MONTHS + ' months yet.</p>') +
    (rowsHtml ? '<details class="trend-numbers"><summary>Show the numbers</summary>' + trendNumbersTableHtml(view, groupLabel) + '</details>' : "");
}
