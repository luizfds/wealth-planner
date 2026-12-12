import { homeTodoItems, attentionIconHtml, knowItems } from "../lib/attention.js";
import { todayVerdict } from "../calc/todayverdict.js";
import { scenarioModeName, scenarioDeltas, scenarioVerdict } from "../calc/scenariomode.js";
import { verdictProvenance } from "../calc/provenance.js";
import { whyButtonHtml } from "./provenance.js";
import { askPipButtonHtml } from "./askpip.js";
import { glanceFoldHtml, showAllFoldHtml } from "./glancefold.js";
import { rankQueue, QUEUE_RANK } from "../calc/todayqueue.js";
import { accountForecast, supportsDailyForecast } from "../calc/dailyforecast.js";
import { budgetInboxSummary } from "./budgetsplit.js";
import { getNotifications, staleAssetNamesList } from "../lib/notifications.js";
import { lowBalanceCardHtml } from "./dailyforecast.js";
import { cashShortfallCardHtml } from "./cashshortfall.js";
import { state } from "../state.js";
import { selectedMonth, monthPhrase, isPeriodToday, nextPayDate, isActiveOn } from "../calc/ledger.js";
import { totalNetWorthValue, scenarioTotals, currentScenario, staleAssets } from "../calc/engine.js";
import { goalsOverview } from "../calc/savegoals.js";
import { goalCardHtml } from "./savegoals.js";
import { monthReview } from "../calc/monthreview.js";
import { budgetLineItems, loggableBudgetLineItems, transactionAccount, transactionCategory } from "./expenses-lines.js";
import { trendToToday } from "../calc/history.js";
import { fmtCurrency0, fmtCompact, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { upcomingBills as calendarUpcoming, billOccurrenceKey, usualCardSource } from "../calc/bills.js";
import { applyHomeLayout } from "../lib/homelayout.js";
import { placePeriodControl, detachPeriodControl } from "./period.js";
import { weekRecap, showWeekRecap, KEEP_WEEKS } from "../calc/weekrecap.js";
import { spendingTransactions } from "../calc/propertymoney.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { adviceFor } from "../calc/advice.js";
import { partAllows } from "../calc/parts.js";
import { emptyStateHtml } from "../lib/empty.js";
import { standingFigures } from "../calc/standing.js";
import { liquidityForecast } from "../calc/liquidity.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { emergencyFund } from "../calc/emergency.js";
import { rateStress } from "../calc/scenariostress.js";
import { liquidityInputs } from "./dashboard.js";

// ---------------- Home (v3.58.0) ----------------
// The first screen answers four things before anything else: what we're worth, how the month is
// going, what's about to be paid, and what needs doing. Scenario comparison (what the Dashboard
// used to open on) is one tab down, under Overview.
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The year too when it isn't this one — "since 30 Nov" eleven months on read as a date still to come.
function shortDate(iso, today){
  var thisYear = String(today || localDateStr()).slice(0, 4);
  return Number(iso.slice(8, 10)) + " " + MONTHS[Number(iso.slice(5, 7)) - 1] + (iso.slice(0, 4) !== thisYear ? " " + iso.slice(0, 4) : "");
}
function money(n){ return fmtCurrency0.format(Number(n) || 0); }
// Today's cards lead with a picture (the owner: "too much text"): a bar for so-far-against-planned, a filled line for
// net worth, a date chip per bill. The words that said the same thing are each a label on the picture.
// A bar of `value` against `of`, its fill tinted by `tone`; `mark` (0–1) is where today falls in the period.
function meterHtml(label, value, of, tone, mark){
  var frac = of > 0 ? Math.max(0, value) / of : 0, w = Math.min(1, frac) * 100;
  var said = label + " " + money(value) + " of " + money(of) + " planned" + (of > 0 ? ", " + Math.round(frac * 100) + "%" : "") +
    (mark != null ? "; " + Math.round(mark * 100) + "% of the month gone" : "");
  return '<div class="home-meter"><div class="home-meter-head"><span>' + label + '</span><b>' + money(value) + '</b><em>of ' + money(of) + '</em></div>' +
    '<div class="home-meter-track" role="img" aria-label="' + escapeAttr(said) + '"><span class="home-meter-fill ' + tone + '" style="width:' + w.toFixed(1) + '%"></span>' +
    (frac > 1 ? '<span class="home-meter-over" title="Over plan"></span>' : '') +
    (mark != null ? '<span class="home-meter-mark" style="left:' + (Math.min(1, Math.max(0, mark)) * 100).toFixed(1) + '%"></span>' : '') + '</div></div>';
}
// The month's share gone, when the month shown is the one we're in.
function monthGone(ym, today){
  if(String(today).slice(0, 7) !== ym) return null;
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Number(String(today).slice(8, 10)) / days;
}
// The hero's line: net worth over the same months as its change, drawn faintly behind the figure. Decorative — the
// change is written beside it, and Net worth's card below has the chart.
export function sparkHtml(points){
  if(!points || points.length < 2) return "";
  var w = 240, h = 80, vals = points.map(function(p){ return Number(p.value) || 0; });
  var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
  // The follow-up review (November 2026): the line spans at least a fifth of net worth. Stretched to the card's height,
  // a real household's one-day blip of a few percent (a balance briefly counted twice) drew as a towering spike; the
  // chip beside the line says the exact change.
  var floor = Math.max(Math.abs(min), Math.abs(max)) * 0.2 || 2;
  if(max - min < floor){ var mid = (max + min) / 2; min = mid - floor / 2; max = mid + floor / 2; }
  var xy = vals.map(function(v, i){ return [(i / (vals.length - 1)) * w, 8 + (1 - (v - min) / (max - min)) * (h - 16)]; });
  var line = xy.map(function(p, i){ return (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ");
  return '<svg class="home-glance-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
    '<path class="fill" d="' + line + ' L' + w + ',' + h + ' L0,' + h + ' Z"/><path class="line" d="' + line + '" vector-effect="non-scaling-stroke"/></svg>';
}

// Bills expected in the next `days` days (and unpaid ones from the last week) — v3.94.1: the bills
// calendar's own reading (calc/bills.js upcomingBills), so ended lines, spending budgets, bills on
// a card and bills that stopped aren't flagged here while the calendar leaves them out.
export function upcomingBills(items, transactions, today, days){
  return calendarUpcoming(items, transactions, today, days, state);
}

// The to-do list: each { text, go, sub?, tone } where `go` is a page and `sub` its tab.
// #305: Home's To do is the first few items of the one list (lib/attention.js) — the bell shows all of it, in
// the same words. It used to be built here, by its own rules, and disagreed with the bell.
export var HOME_TODO_MAX = 4;
export function homeTodos(){
  return homeTodoItems();
}
// What in Needs you can't wait: a bill that's late, a to-do marked urgent. The follow-up review (November 2026): the Today
// tab carried a count of its own (Checks to fix) beside Needs you's and the bell's; now Needs you's is the one count, and
// the tab only marks that something there is urgent.
export function needsYouUrgent(today){
  today = today || localDateStr();
  var todos = homeTodos(), grouped = groupedBillKeys(todos);
  var late = upcomingBills(loggableBudgetLineItems(currentScenario()), state.transactions, today, 7).filter(b => b.days < 0 && !grouped.has(billOccurrenceKey(b)));
  return late.length + todos.filter(t => t.severity === "bad").length;
}
function groupedBillKeys(todos){ return new Set(todos.flatMap(t => t.entries || [])); }
function todoRow(t){
  return '<li><button type="button" class="home-todo-btn ' + (t.severity === "bad" ? "bad" : t.severity === "warn" ? "warn" : "") + '"' + todoAttrs(t) +
    '>' + attentionIconHtml(t) + '<span class="home-todo-title">' + escapeAttr(t.title) +
    (t.severity === "bad" ? '<small class="home-todo-urgent">Urgent</small>' : '') +
    (t.actionLabel ? '<small class="home-todo-detail">' + escapeAttr(t.detail) + '</small>' : '') + '</span>' +
    (t.actionLabel ? '<span class="home-todo-action">' + escapeAttr(t.actionLabel) + '</span>' : '<span aria-hidden="true">›</span>') + '</button></li>';
}
function todoAttrs(n){
  return ' data-notif-id="' + escapeAttr(n.id) + '" data-notif-page="' + escapeAttr(n.page) + '"' + (n.sub ? ' data-notif-sub="' + escapeAttr(n.sub) + '"' : '') +
    (n.action ? ' data-notif-action="' + escapeAttr(n.action) + '"' : '') + (n.fy != null ? ' data-notif-fy="' + escapeAttr(String(n.fy)) + '"' : '') +
    (n.line ? ' data-notif-line="' + escapeAttr(n.line) + '" data-notif-due="' + escapeAttr(n.due || "") + '"' : '');
}

// ---------------- V4 slice 1: verdict, queue, what's next (docs/design/v4-vision.md Move 2) ----------------
// Today opens with a verdict, then one ranked Needs-you queue over the existing
// attention sources, then what's dated next. Everything that was on Today stays
// below as the understand/control layer. The verdict's rules are calc/todayverdict.js;
// the queue's order is calc/todayqueue.js. Out of scenario mode Today is the baseline
// (T-5); in mode (V4 slice 4) the verdict is the scenario's, labelled, with the
// baseline verdict beside it — and Needs you stays the real household, said so.
function nextPaydays(today, withinDays){
  var out = [];
  (state.income || []).forEach(function(line){
    if(!line || line.computed || line.irregular || !isActiveOn(line, today)) return;
    var date = nextPayDate(line, state.transactions, today);
    if(!date || date < today) return;
    if(withinDays != null && (Date.parse(date) - Date.parse(today)) / 86400000 > withinDays) return;
    out.push({ date: date, what: line.person ? line.person + "'s pay" : (line.what || "Pay") });
  });
  return out.sort(function(a, b){ return a.date.localeCompare(b.date); });
}
function verdictInputs(today, bills, purchaseBills, empty){
  var overdue = bills.filter(function(b){ return b.days < 0; });
  var paydays = nextPaydays(today);
  var nextPay = paydays[0] || null;
  var forecast = null;
  try {
    var items = budgetLineItems(currentScenario());
    var forecasts = (state.accounts || []).filter(supportsDailyForecast).map(function(a){
      var f = accountForecast(state, a, today, 90,
        { accountOf: transactionAccount, items: items, usePaySchedules: true, commitmentsDueToday: true });
      if(!f) return null;
      var negative = f.points.find(function(p){ return p.balance < 0; });
      var before = nextPay ? f.points.filter(function(p){ return p.date < nextPay.date; }) : [];
      var lowestBeforePay = before.length && f.payFound
        ? before.reduce(function(m, p){ return p.balance < m.balance ? p : m; }, before[0]) : null;
      return { account: a.name, buffer: f.buffer, below: f.below, lowest: f.lowest,
        negativeDate: negative ? negative.date : null, payFound: f.payFound,
        lowestBeforePay: lowestBeforePay ? { date: lowestBeforePay.date, balance: lowestBeforePay.balance } : null };
    }).filter(Boolean);
    // The account that gets into trouble first is the one the verdict is about.
    forecasts.sort(function(a, b){
      var ka = a.negativeDate || (a.below && a.below.date) || "9999-12-31";
      var kb = b.negativeDate || (b.below && b.below.date) || "9999-12-31";
      return ka.localeCompare(kb) || a.lowest.balance - b.lowest.balance;
    });
    forecast = forecasts[0] || null;
  } catch(e){ forecast = null; }
  var nextBill = bills.filter(function(b){ return b.days >= 0; })[0] || null;
  var urgent = purchaseBills.filter(function(t){ return t.severity === "bad"; })[0];
  return { today: today, empty: empty, hasIncome: (state.income || []).length > 0,
    overdue: overdue.length ? { count: overdue.length,
      total: overdue.reduce(function(s, b){ return s + b.amount; }, 0),
      oldestDays: Math.max.apply(null, overdue.map(function(b){ return -b.days; })),
      // V4 slice 2: each overdue bill, so the verdict's provenance rows sum to its total.
      bills: overdue.map(function(b){ return { what: b.what, due: b.due, amount: b.amount, daysLate: -b.days }; }) } : null,
    urgentTitle: urgent ? urgent.title : null,
    urgent: urgent ? { title: urgent.title, detail: urgent.detail || "", date: urgent.date || "" } : null,
    forecast: forecast, nextPay: nextPay,
    nextBill: nextBill ? { what: nextBill.what, date: nextBill.due, amount: nextBill.amount } : null };
}
// The verdict's inputs gathered the way homeSummaryHtml gathers them, for the
// provenance sheet (V4 slice 2) — one gathering, so sheet and verdict can't part.
export function verdictProvenanceInputs(today){
  today = today || localDateStr();
  var bills = upcomingBills(budgetLineItems(currentScenario()), state.transactions, today, 14);
  var purchaseBills = homeTodos().filter(function(t){ return t.type === "purchasebill"; })
    .sort(function(a, b){ return a.date.localeCompare(b.date); });
  return verdictInputs(today, bills, purchaseBills, false);
}
export function verdictCardHtml(verdict, showWhy, mode){
  // Ask Pip beside Why: the question Pip can already answer about this verdict —
  // the bills behind a warning, the month behind a clear run — pre-filled, unsent.
  var ask = verdict.tone === "good" ? "How much did I spend this month?" : "What bills are due soon?";
  return '<section class="home-card home-verdict is-' + verdict.tone + '" data-home-card="verdict" aria-label="Today\'s verdict">' +
    '<span class="home-k">Today' + (mode ? ' · viewing ' + escapeAttr(mode.scenario) : '') + '</span><p class="home-verdict-head">' + escapeAttr(verdict.headline) + '</p>' +
    '<p class="home-note">' + escapeAttr(verdict.detail) + '</p>' +
    (mode ? '<p class="home-note home-verdict-baseline">' + escapeAttr(mode.baseline) + ' (your household): ' + escapeAttr(mode.baselineHeadline) + '</p>' : '') +
    '<div class="home-verdict-actions">' +
    (showWhy ? whyButtonHtml("verdict", "Today's verdict", "home-verdict-why") : '') +
    askPipButtonHtml(ask, "today's verdict") + '</div></section>';
}
// V4 declutter 2: worth-knowing observations are a link under the queue
// (the bell holds them), not rows competing with Needs you.
// What's dated next: bills and paydays in the next fortnight, in date order.
function whatsNextCardHtml(today, bills){
  var dated = bills.filter(function(b){ return b.days >= 0; }).map(function(b){
      return { date: b.due, what: b.what, amount: b.amount, kind: "bill" }; })
    .concat(nextPaydays(today, 14).map(function(p){ return { date: p.date, what: "Payday — " + p.what, kind: "pay" }; }))
    .sort(function(a, b){ return a.date.localeCompare(b.date); }).slice(0, 4);
  var rows = dated.map(function(d){
    var chip = '<b>' + Number(d.date.slice(8, 10)) + '</b><small>' + MONTHS[Number(d.date.slice(5, 7)) - 1] + '</small>';
    return '<li><span class="home-date" aria-hidden="true">' + chip + '</span><span class="home-bill-name" title="' + escapeAttr(d.what) + '">' +
      escapeAttr(d.what) + '</span><em>' + shortDate(d.date, today) + '</em>' +
      (d.kind === "bill" ? '<b>' + money(d.amount) + '</b>' : '<b class="home-next-pay">in</b>') + '</li>';
  });
  return '<div class="home-card home-next" data-home-card="next"><h2 class="home-k">What\'s next</h2>' +
    (rows.length ? '<ul class="home-list home-bill-list">' + rows.join("") + '</ul>'
      : emptyStateHtml("Nothing dated in the next fortnight — no bills due and no payday scheduled.", { done: true, className: "home-note" })) +
    '<div class="home-needs-links"><button type="button" class="link-btn home-link" data-home-go="expenses" data-home-sub="bills">Bills calendar →</button></div></div>';
}

export function homeSummaryHtml(today, opts){
  today = today || localDateStr();
  opts = opts || {};
  var nw = opts.netWorth != null ? opts.netWorth : totalNetWorthValue();
  // v3.103.0: the line ends at today's figure and the change is measured from where the line starts,
  // so the text and the line can't disagree.
  var trend = trendToToday(state.netWorthLog, nw, today, 12);
  var staleList = staleAssets(), stale = staleList.length;
  // The glance's hero says net worth, its change and its line; the card that said it again under it went (the owner,
  // November 2026). It stays only as the empty state — what to enter first — until something is owned or owed.
  var nwCard = '';
  // #309 (pages.md §4): nothing owned or owed yet is said, with where to start — not "$0" and a flat line.
  var nwEmpty = nw === 0 && !(state.assets || []).length && !(state.properties || []).length && !(state.debts || []).length;
  if(nwEmpty)
    nwCard = '<div class="home-card home-nw is-empty" data-home-card="nw"><span class="home-k">Net worth</span>' +
      emptyStateHtml("Nothing you own or owe is entered yet — accounts, super, a car, a home and its loan.", { go: "networth", label: "Go to Accounts →", className: "home-note" }) + '</div>';

  var ym = selectedMonth(today);
  // Planned against the household as it is (Current situation), not whichever scenario is selected.
  var r = monthReview(ym, { accountOf: transactionAccount, categoryOf: transactionCategory, today: today, items: opts.items || budgetLineItems(currentScenario()) });
  var saved = r.incomeReceived - r.spent;
  var mp = monthPhrase(ym);
  // Spent against planned, tinted by pace: within the month's share gone is on track, a little over is a warning.
  var gone = monthGone(ym, today), pace = r.plannedSpend > 0 ? r.spent / r.plannedSpend : 0;
  var spendTone = r.spent > r.plannedSpend && r.plannedSpend > 0 ? "bad" : pace <= (gone != null ? gone : 1) + 0.05 ? "good" : pace <= (gone != null ? gone : 1) + 0.2 ? "warn" : "bad";
  // What's left is Where you stand's first figure (the app assessment: each figure once); the card under it says how
  // the month is going against the plan — spent and received, each against what was planned.
  var monthCard = '<div class="home-card home-month" data-home-card="month"><span class="home-k">' + (mp === "this month" ? "This month" : escapeAttr(r.label)) + ' <small class="home-k-sub">' + r.transactions + ' transaction' + (r.transactions === 1 ? "" : "s") + ' logged</small></span>' +
    meterHtml("Spent", r.spent, r.plannedSpend, spendTone, gone) +
    // The follow-up review: Transactions' total counts what pots paid for; this doesn't (a pot is judged over its year) —
    // so it says what it left out, and the two figures add up.
    (r.reserveSpent > 0.5 ? '<p class="home-note home-pots">Plus ' + fmtCurrency0.format(Math.round(r.reserveSpent)) + ' paid from set-aside pots — they\'re judged over their year, not this month.</p>' : '') +
    meterHtml("Received", r.incomeReceived, r.incomePlanned, "in", null) +
    (r.missingIncome ? '<p class="home-note">' + r.missingIncome + ' income line' + (r.missingIncome === 1 ? " hasn't" : "s haven't") + ' been logged ' + escapeAttr(mp) + '.</p>' : '');
  var monthLink = '<button type="button" class="link-btn home-link" data-home-go="expenses" data-home-sub="spending">See spending →</button>';

  // #309 (pages.md §4): a month with no pay, no budget and nothing logged says so, with the first step — not six $0s.
  var monthEmpty = !r.income.length && !r.incomePlanned && !r.plannedSpend && !r.transactions && !r.spent && !r.incomeReceived;
  if(monthEmpty) monthCard = '<div class="home-card home-month is-empty" data-home-card="month"><span class="home-k">' + (mp === "this month" ? "This month" : escapeAttr(r.label)) + '</span>' +
    emptyStateHtml("Nothing planned or logged yet — the month fills in from your pay and your budget.", { go: "expenses/income", label: "Go to Income →", className: "home-note" }) + '</div>';
  // The planned surplus is Plans' tile and the reserve Where you stand's — each said once, not here as well.
  else monthCard += monthLink + '</div>';

  // Budget lines including computed mortgage repayments (T-4): a mortgage is the household's
  // largest monthly outgoing and belongs in Needs you like any other bill.
  var bills = upcomingBills(opts.items || budgetLineItems(currentScenario()), state.transactions, today, 14);
  var tasks = opts.todos || homeTodos();
  var auto = opts.autoPay === false ? [] : tasks.filter(t => t.action === "autopay");
  var purchaseBills = tasks.filter(t => t.type === "purchasebill").sort((a, b) => a.date.localeCompare(b.date));
  var todos = tasks.filter(t => t.action !== "autopay" && t.type !== "purchasebill");
  var grouped = groupedBillKeys(todos);
  // V4 slice 1: Needs you is one ranked queue over the existing sources — bills due
  // this week (each with its action in place), purchase bills, automatic payments to
  // confirm, the attention to-dos, and the Budget inbox's own work as one row. The
  // order is calc/todayqueue.js; resolving a row resolves the same underlying item in
  // the bell, the badge and the inbox, because they all read the same state.
  var soon = bills.filter(b => b.days <= 7 && !grouped.has(billOccurrenceKey(b)));
  var later = bills.filter(b => b.days > 7).length;
  var seq = 0, queue = [];
  soon.slice(0, 5).forEach(function(b){
    var when = b.days < 0 ? "overdue " + Math.abs(b.days) + "d" : b.days === 0 ? "today" : b.days === 1 ? "tomorrow" : shortDate(b.due, today);
    var tone = b.days < 0 ? "bad" : b.days <= 3 ? "warn" : "";
    var chip = b.days < 0 ? '<b>' + Math.abs(b.days) + 'd</b><small>late</small>' : b.days === 0 ? '<b>Today</b>' : b.days === 1 ? '<b>Tmrw</b>' : '<b>' + Number(b.due.slice(8, 10)) + '</b><small>' + MONTHS[Number(b.due.slice(5, 7)) - 1] + '</small>';
    // The action in place: Paid logs the bill pre-filled; a card's repayment opens the
    // transfer form pre-filled with the amount still owed (MO-12's flow, from Today);
    // what the property manager pays and a computed mortgage have nothing to log.
    var action = '';
    if(b.card && String(b.id).indexOf("card:") === 0){
      var cardName = String(b.id).slice(5);
      var cardAcct = (state.accounts || []).find(function(a){ return a.name === cardName; });
      var from = cardAcct ? usualCardSource(cardAcct, state.accounts, state.transfers) : "";
      action = '<button type="button" class="home-bill-paid" data-log-card-repayment="' + escapeAttr(cardName) +
        '" data-repay-amount="' + escapeAttr(String(b.amount)) + '" data-repay-date="' + escapeAttr(b.due) +
        '" data-repay-from="' + escapeAttr(from || "") + '" aria-label="Log ' + escapeAttr(cardName) + ' repayment">Log</button>';
    } else if(!b.card && !b.agent && !b.computed){
      action = '<button type="button" class="home-bill-paid" data-bill-paid="' + escapeAttr(b.id) + '" data-bill-due="' + escapeAttr(b.due) + '" data-bill-amount="' + escapeAttr(String(b.amount)) + '" aria-label="Log ' + escapeAttr(b.what) + ' as paid">Paid</button>';
    }
    queue.push({ rank: b.days < 0 ? QUEUE_RANK.overdue : b.days <= 1 ? QUEUE_RANK.dueNow : QUEUE_RANK.dueSoon,
      date: b.due, seq: seq++,
      html: '<li class="home-queue-bill"><span class="home-date ' + tone + '" aria-hidden="true">' + chip + '</span><span class="home-bill-name" title="' + escapeAttr(b.what) + '">' + escapeAttr(b.what) + '</span><em class="' + tone + '">' + when + '</em><b>' + money(b.amount) + '</b>' + action + '</li>' });
  });
  var todoRank = function(t){
    if(t.severity === "bad") return QUEUE_RANK.overdue;
    if(t.action === "autopay" || t.action === "catchup") return QUEUE_RANK.dueNow;
    return t.severity === "warn" ? QUEUE_RANK.dueSoon : QUEUE_RANK.later;
  };
  purchaseBills.slice(0, HOME_TODO_MAX).concat(auto.slice(0, HOME_TODO_MAX), todos.slice(0, HOME_TODO_MAX))
    .forEach(function(t){ queue.push({ rank: todoRank(t), date: t.date, seq: seq++, html: todoRow(t) }); });
  // The Budget inbox's own work (tidy/suggestion cards, import reviews, receipts) as
  // one row opening the inbox. Its notices are attention items, already in the queue
  // above or in Worth knowing below — budgetInboxSummary leaves them out.
  var inbox = opts.inbox !== undefined ? opts.inbox
    : opts.todos !== undefined ? { count: 0, titles: [], imports: 0, receipts: 0 }
    : budgetInboxSummary(today);
  if(inbox.count > 0){
    queue.push({ rank: inbox.imports || inbox.receipts ? QUEUE_RANK.dueSoon : QUEUE_RANK.later, seq: seq++,
      html: '<li><button type="button" class="home-todo-btn" data-queue-inbox>' +
        attentionIconHtml({ type: "budgetsuggest" }) +
        '<span class="home-todo-title">Budget inbox — ' + inbox.count + ' to look at' +
        '<small class="home-todo-detail">' + escapeAttr(inbox.titles.slice(0, 2).join(" · ")) + '</small></span>' +
        '<span class="home-todo-action">Review</span></button></li>' });
  }
  var queueRows = rankQueue(queue).map(function(e){ return e.html; });
  var toDoCount = purchaseBills.length + auto.length + todos.length;
  var needsCount = soon.length + toDoCount + inbox.count;
  var know = [];
  if(opts.know !== false){ try { know = knowItems(today); } catch(e){ know = []; } }
  var vInputs = verdictInputs(today, bills, purchaseBills, nwEmpty && monthEmpty);
  var verdict = opts.verdict || todayVerdict(vInputs);
  var verdictWhy = !!verdictProvenance({ verdict: verdict, inputs: vInputs });
  // V4 slice 4: in scenario mode the verdict is the what-if's — what a month leaves
  // and where cash gets to there — with the household's own verdict under it. The
  // queue, the month and the glance stay the real household, labelled below.
  var modeName = scenarioModeName(), modeInfo = null;
  if(modeName && !opts.verdict){
    var deltas = scenarioDeltas(today);
    var scenVerdict = scenarioVerdict(deltas);
    if(scenVerdict){
      modeInfo = { scenario: modeName, baseline: deltas.baseline, baselineHeadline: verdict.headline };
      verdict = scenVerdict;
      verdictWhy = true;
    }
  }
  // The follow-up review (November 2026): the card is tinted only for a bill that's overdue — money late is the one thing
  // that can't wait. An urgent to-do wears its own red mark (.home-todo-btn.bad); one item no longer turns the whole
  // card red, and a count alone is the badge's to say.
  var needsTone = soon.some(b => b.days < 0) || purchaseBills.some(b => b.severity === "bad") ? " attn-bad" : "";
  var shownTodos = Math.min(purchaseBills.length, HOME_TODO_MAX) + Math.min(auto.length, HOME_TODO_MAX) + Math.min(todos.length, HOME_TODO_MAX);
  var needsCard = '<div class="home-card home-needs' + needsTone + '" data-home-card="needs"><div class="home-needs-head"><h2 class="home-k">Needs you' + (needsCount ? ' (' + needsCount + ')' : '') + (modeInfo ? ' <span class="home-k-sub">your real household — unchanged by the what-if</span>' : '') + '</h2>' +
    askPipButtonHtml("What bills are due this week?", "what needs you") + '</div>' +
    // V4 declutter 2: the four most urgent rows are the first screen; the
    // rest of the queue is one tap down, actions intact inside.
    (queueRows.length ? '<ul class="home-list home-queue">' + queueRows.slice(0, 4).join("") + '</ul>' +
      (queueRows.length > 4 ? showAllFoldHtml('<ul class="home-list home-queue">' + queueRows.slice(4).join("") + '</ul>', queueRows.length, 4) : '')
      : emptyStateHtml("Nothing needs you." + (verdict.until ? " You're fine until " + shortDate(verdict.until, today) + "." : " You're up to date."),
          { done: true, className: "home-note" })) +
    // Worth knowing sits under the queue, ranked last and not counted in it: the first
    // two observations, each dismissible where it can be, the rest in the bell.

    '<div class="home-needs-links">' + (shownTodos < toDoCount ? '<button type="button" class="link-btn home-todo-all" data-open-bell>All ' + toDoCount + ' to-dos →</button>' : '') +
      (know.length ? '<button type="button" class="link-btn home-know" data-open-bell>' + know.length + ' worth knowing →</button>' : '') +
      '<button type="button" class="link-btn home-link" data-home-go="expenses" data-home-sub="bills">' + (later > 0 ? later + ' more bill' + (later === 1 ? '' : 's') + ' in the next fortnight →' : 'Bills calendar →') + '</button></div></div>';

  // The glance: net worth as the page's one hero, in Today's colour (the app assessment, November 2026: the three tiles
  // under it each said again what a card below says — the month, the next bill, Needs you's count — so they went).
  var glanceTile = function(go, look, label, value, sub, extra){
    return '<button type="button" class="home-glance-tile ' + look + '" data-glance-go="' + go + '">' + (extra || '') + '<span class="home-glance-k">' + label + '</span><b>' + value + '</b><small>' + sub + '</small></button>';
  };
  var glance = '<nav class="home-glance" data-home-card="glance" aria-label="At a glance">' +
    // Net worth opens Accounts, where it's broken down — there's no card under it to go to.
    (nwEmpty ? glanceTile("nw", "is-hero", "Net worth", "—", "")
      : glanceTile("nw", "is-hero", "Net worth", fmtCurrency0.format(nw), (trend ? '<span class="home-glance-chip">' + (trend.change >= 0 ? "▲ " : "▼ ") + fmtCompact(Math.abs(trend.change)) + ' since ' + shortDate(trend.from.date, today) + '</span>' : 'as of today') +
        // Where the figure comes from (the card said "Recorded balances"), or how many of them are out of date.
        // The follow-up review: said here only — the banner under the card that named them went, so the names are its title.
        (stale ? '<span class="home-glance-stale" title="Due a fresh value: ' + escapeAttr(staleAssetNamesList(staleList, 3)) + '">' + stale + ' value' + (stale === 1 ? '' : 's') + ' to update</span>' : '<span class="home-glance-asof">Recorded balances</span>'), trend ? sparkHtml(trend.points) : '')
      ).replace('data-glance-go="nw"', 'data-home-go="networth"') +
    (nwEmpty ? '' : whyButtonHtml("networth", "Net worth", "home-glance-why")) +
  '</nav>';

  // V4 slice 1: verdict first (glance), then the queue and what's next (act).
  // V4 declutter: everything below that — net worth, where you stand, the
  // month, goals, reviews — folds behind headers stating their headline, so
  // Today is the verdict and the queue until a tap asks for more. A balance
  // warning stays out of the fold: it's a warning, not detail. An empty
  // household's getting-started cards stay unfolded for the same reason.
  var standingBody =
    '<div class="home-top">' + (opts.glance === false || (nwEmpty && monthEmpty) ? '' : glance) +
    (opts.standing === false || (nwEmpty && monthEmpty) ? '' : standingCardHtml(todos, monthEmpty ? null
      : { left: r.incomeReceived === 0 && r.income.length ? null : saved, spent: r.spent, planned: r.plannedSpend, payStillToCome: r.payStillToCome, label: mp === "this month" ? "this month" : "in " + r.label })) + '</div>' +
    '<div class="home-grid">' + monthCard + nwCard + '</div>';
  var goalsBody = goalsStripHtml(today) +
    (opts.yearReview === false ? '' : yearReviewCardHtml(opts.notifications)) +
    (opts.week === false ? '' : weekCardHtml(today));
  var below = (nwEmpty && monthEmpty)
    ? standingBody + goalsBody
    : glanceFoldHtml({ id: "todayStandingFold", title: "Where you stand",
        summary: nwEmpty ? "" : "Net worth " + money(nw), body: standingBody }) +
      (goalsBody ? glanceFoldHtml({ id: "todayGoalsFold", title: "Goals and reviews",
        summary: (state.savingsGoals || []).length ? (state.savingsGoals || []).length + " goal" + ((state.savingsGoals || []).length === 1 ? "" : "s") : "",
        body: goalsBody }) : "");
  return verdictCardHtml(verdict, verdictWhy, modeInfo) +
    // V4 improvements: the verdict leads, so Today’s controls sit below it —
    // the period pill (moved here from the header by period.js) and Arrange,
    // which help.js used to lift into the header beside the title.
    '<div class="home-controls"><div class="home-period-slot" id="todayPeriodSlot"></div>' +
    '<button type="button" class="btn btn-sm btn-ghost" id="homeArrangeBtn" data-ha-open title="Reorder and hide Today\'s cards, or bring Insights panels onto Home">Arrange</button></div>' +
    (isPeriodToday() ? '' : '<p class="home-period-note">Showing ' + escapeAttr(r.label) + ' — net worth, bills and to-dos are always as of today.</p>') +
    '<div class="home-grid home-grid-queue">' + needsCard + whatsNextCardHtml(today, bills) + '</div>' +
    (opts.lowBalance === false ? '' : cashShortfallCardHtml(today) || lowBalanceCardHtml(today)) +
    below;
}

// #396: once a household year has finished with something logged in it, a card that opens Reports → Year in review —
// the bell's "yearreview" item (lib/notifications.js), so reading it in either place puts both away.
export function yearReviewCardHtml(list){
  var n = (list || getNotifications()).find(function(x){ return x.type === "yearreview" && !x.read; });
  if(!n) return "";
  return '<section class="home-card home-yearreview" data-home-card="yearreview" aria-labelledby="homeYearReviewHead">' +
    '<div class="wk-head"><span class="home-k" id="homeYearReviewHead">' + escapeAttr(n.title) + '</span>' +
      '<span class="wk-nav"><button type="button" class="icon-btn" data-yr-dismiss="' + escapeAttr(n.id) + '" aria-label="Dismiss the year in review card">✕</button></span></div>' +
    '<p class="home-note">Where the money went, net worth, money leaks, the emergency fund and goals — each with what to do next.</p>' +
    '<button type="button" class="btn btn-sm" data-yr-open' + todoAttrs(n) + '>Open the review <span aria-hidden="true">›</span></button></section>';
}

// Savings goals (v3.65.0): a strip under the cards, each its progress bar, linking to where goals are kept — Plan → Goals
// since goals moved there (it linked to Accounts, where they used to be).
function goalsStripHtml(today){
  if(!(state.savingsGoals || []).length) return "";
  var ov = goalsOverview(today, scenarioTotals(currentScenario()).netMonthly);
  return '<div class="home-goals" data-home-card="goals"><span class="home-k">Goals</span><div class="home-goals-list">' + ov.goals.slice(0, 4).map(function(g, i){ return goalCardHtml(g, i, { compact: true }); }).join("") + '</div>' +
    '<button type="button" class="link-btn home-link" data-home-go="plan" data-home-sub="goals">All goals →</button></div>';
}
export function renderHomeSummary(){
  var el = typeof document !== "undefined" && document.getElementById("homeSummary");
  if(!el) return;
  // The period pill lives in this summary while Today is on screen
  // (period.js): lift it out before the wipe, back in after.
  detachPeriodControl();
  el.innerHTML = homeSummaryHtml();
  applyHomeLayout();
  placePeriodControl();
}

// ---------------- Your week (v3.166.0, item 196) — calc/weekrecap.js decides ----------------
// Session-only: which week is on screen.
export var weekView = { back: 0 };
// The one notice: the most pressing thing to act on, as Insights orders them.
function weekNotice(today){
  var items;
  try { items = adviceFor({ today: today }); } catch(e){ items = []; }
  return items.filter(function(a){ return a.kind !== "good" && partAllows(a.id, state); })
    .sort(function(a, b){ return (a.kind === "risk" ? 0 : 1) - (b.kind === "risk" ? 0 : 1) || Math.abs(b.impactYearly || 0) - Math.abs(a.impactYearly || 0); })[0] || null;
}
export function weekRecapFor(today, back){
  // Spending, not a purchase's deposit or settlement (property money: calc/propertymoney.js).
  return weekRecap(spendingTransactions(state), today, {
    back: back,
    notice: back ? null : weekNotice(today)
  });
}
function dayMonth(iso){ return Number(iso.slice(8, 10)) + " " + MONTHS[Number(iso.slice(5, 7)) - 1]; }
// "19–25 Oct", or "28 Sep – 4 Oct" across a month's end.
function weekRange(a, b){ return a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8, 10)) + "–" + dayMonth(b) : dayMonth(a) + " – " + dayMonth(b); }
export function weekCardHtml(today, recap){
  today = today || localDateStr();
  if(!recap && !showWeekRecap(state, today)) return "";
  var w = recap || weekRecapFor(today, weekView.back);
  var range = weekRange(w.start, w.end);
  var vs = w.usual == null ? '<small>Your usual week shows here after three weeks of spending logged</small>'
    : Math.abs(w.vsUsual) < 1 ? '<small>About your usual week</small>'
    : '<small class="' + (w.vsUsual > 0 ? "down" : "up") + '">' + money(Math.abs(w.vsUsual)) + (w.vsUsual > 0 ? " more" : " less") + ' than your usual week (' + money(w.usual) + ')</small>';
  var list = function(rows, fn){ return '<ul class="home-list">' + rows.map(fn).join("") + '</ul>'; };
  var biggest = w.biggest.length ? '<div class="wk-part"><span class="wk-k">Biggest</span>' + list(w.biggest, function(t){
    var name = transactionDisplayName(t, state.shared) || t.what || "A purchase";
    return '<li><span title="' + escapeAttr(name) + '">' + escapeAttr(name) + '</span><em>' + dayMonth(t.date) + '</em><b>' + money(t.amount) + '</b></li>';
  }) + '</div>' : '';
  var foot = (w.notice ? '<p class="wk-notice"><span class="wk-k">Worth a look</span> ' + escapeAttr(w.notice.title) +
      (w.notice.go ? ' <button type="button" class="link-btn" data-adv-go="' + escapeAttr(w.notice.go.page) + '"' + (w.notice.go.sub ? ' data-adv-sub="' + escapeAttr(w.notice.go.sub) + '"' : '') + '>See →</button>' : '') + '</p>' : '');
  return '<section class="home-card home-week" data-home-card="week" aria-label="Your week, ' + range + '">' +
    '<div class="wk-head"><span class="home-k">' + (w.back ? "Week of " + dayMonth(w.start) : "Your week") + ' <span class="wk-range">· ' + range + '</span></span>' +
      '<span class="wk-nav"><button type="button" class="icon-btn" data-wk-step="1" aria-label="The week before"' + (w.back >= KEEP_WEEKS - 1 ? ' disabled' : '') + '>‹</button>' +
      '<button type="button" class="icon-btn" data-wk-step="-1" aria-label="The week after"' + (w.back ? '' : ' disabled') + '>›</button>' +
      '<button type="button" class="icon-btn" data-wk-dismiss aria-label="Dismiss this week\'s card">✕</button></span></div>' +
    '<details class="wk-details"><summary>Weekly recap · ' + money(w.spent) + ' spent</summary><div class="wk-body"><div class="wk-part wk-spent"><b class="home-big">' + money(w.spent) + '</b><span>spent · ' + w.count + ' transaction' + (w.count === 1 ? '' : 's') + '</span>' + vs +
      '<button type="button" class="link-btn home-link" data-sv data-sv-direction="out" data-sv-from="' + w.start + '" data-sv-to="' + w.end + '">See this week in Transactions →</button></div>' +
      biggest + '</div>' +
    (foot ? '<div class="wk-foot">' + foot + '</div>' : '') + '</details></section>';
}

// #457: where you stand — at most five decision figures (calc/standing.js), each from a calculation the app already
// does, labelled with its period or scenario, a way to where it's worked out, and "not known" rather than $0.
var STANDING_GO = { insights: ' data-home-go="dashboard" data-home-sub="insights"', budget: ' data-home-go="expenses" data-home-sub="budget"',
  emergency: ' data-home-go="plan" data-home-sub="goals"', loans: ' data-home-go="properties"', accounts: ' data-home-go="accounts"', needs: ' data-glance-go="needs"',
  forecast: ' data-home-go="plan" data-home-sub="scenarios" data-home-scroll="#cashFlowForecastPanel"',
  spending: ' data-home-go="expenses" data-home-sub="spending"', income: ' data-home-go="expenses" data-home-sub="income"' };
// month: { left (null when nothing's been received), spent, planned, label } or null — homeSummaryHtml's month.
export function standingCardHtml(todos, month){
  var figures;
  try {
    var scenario = currentScenario(), t = scenarioTotals(scenario);
    var hasPlan = (state.income || []).length || (state.shared || []).length;
    var liq = hasPlan ? liquidityForecast(liquidityInputs(monthlyCashFlowForecast(12).months, 0)) : null;
    var em = null, stress = null;
    try { em = emergencyFund(); } catch(e){ em = null; }
    var hasLoans = (state.properties || []).some(function(p){ return (p.loans || []).some(function(l){ return !l.endedOn && Number(l.balance) > 0; }); });
    try { stress = hasLoans ? rateStress(scenario, 2, t) : null; } catch(e){ stress = null; }
    figures = standingFigures({ month: month || null, liquidity: liq,
      emergency: em, stress: stress, hasLoans: hasLoans,
      monthLabel: function(m){ return MONTHS[m.month - 1] + " " + String(m.year).slice(2); } });
  } catch(err){ return ""; }
  var val = function(f){
    if(f.value == null) return '—';
    if(f.unit) return f.value + ' <small>' + f.unit + '</small>';
    return (f.value < 0 ? "−" : "") + fmtCompact(Math.abs(f.value)) + (f.perMonth ? '<small>/mo</small>' : '');
  };
  return '<section class="home-card home-standing" data-home-card="standing" aria-labelledby="homeStandingHead"><span class="home-k" id="homeStandingHead">Where you stand</span>' +
    '<ul class="hs-list">' + figures.map(function(f){
      return '<li><button type="button" class="hs-fig' + (f.value == null ? ' is-unknown' : f.tone ? ' is-' + f.tone : '') + '"' + (STANDING_GO[f.go] || '') + '>' +
        '<span class="hs-k">' + escapeAttr(f.label) + '</span><b class="hs-v">' + val(f) + '</b><small class="hs-sub">' + escapeAttr(f.sub) + '</small></button></li>';
    }).join("") + '</ul></section>';
}
