import { budgetTransactions, sharedCostsByLine } from "../calc/eventsplits.js";
import { repaymentSummaryText } from "./eventsplits.js";
// ---------------- Money → Budget, the top: one answer first (November 2026) — calc/budgetsplit.js, calc/tidyinbox.js ----
//
// What's left for Lifestyle this month, a day, and whether it's on pace — the one figure to watch, since Essentials are
// mostly bills. Then Essentials and Lifestyle spent of their plan, the review list, bills due in the next seven days,
// the pots, and money in (Money → Income has the rest). Set-aside spending comes out of its pot, and purchases with
// no line are shown separately from the month's figures.
import { state, stateVersion } from "../state.js";
import { monthSplit, pots, budgetHints, lifestylePace, classWord, ESSENTIAL_MEANS } from "../calc/budgetsplit.js";
import { COST_ANSWERS, costCheckIn } from "../calc/costcheckin.js";
import { inboxCards } from "../calc/tidyinbox.js";
import { propertySuggestions, lineSuggestions, isPropertyMoney, propertyCache } from "../calc/propertymoney.js";
import { trimReport, spendingDrift } from "../calc/trim.js";
import { recurringBudgetTransactions, unbudgetedRecurring } from "../calc/recurring.js";
import { upcomingBills, billsForMonth } from "../calc/bills.js";
import { periodsOf, resolveSharedAmount, selectedMonth, monthPhrase } from "../calc/ledger.js";
import { currentScenario, scenarioBudgetComposition } from "../calc/engine.js";
import { needsTargetFor, needsTargetPct } from "../calc/needstarget.js";
import { whyButtonHtml } from "./provenance.js";
import { glanceFoldHtml } from "./glancefold.js";
import { loggableBudgetLineItems, budgetLineItems } from "./expenses-lines.js";
import { currentStrays } from "./tidy.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, fmtPercent1, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";
import { viewItems, attentionIconHtml, canDismiss } from "../lib/attention.js";
import { bankReviewDraftSummary } from "./bank-import.js";
import { reviewCount, transactionReviewTitle } from "./reviewqueue.js";

// This device's session: open review rows and groups, items put off for later, and whether to show every pot.
export var budgetSplitUi = { inboxOpen: false, later: {}, allPots: false, pick: {}, reviewRows: new Set(), reviewGroups: new Set() };
var POTS_SHOWN = 4;
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(Number(n) || 0))); }
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function dayLabel(iso){ var d = new Date(iso + "T00:00:00"); return WEEKDAYS[d.getDay()] + " " + d.getDate(); }
function ordinal(n){ var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// Bills not paid for a while with no end date (calc/bills.js), as of today's month — about now, not the header's.
function stoppedBills(lines, today){
  try { return billsForMonth(lines, state.transactions, today.slice(0, 7), today, state).stopped || []; } catch(e){ return []; }
}
// Everything the top of Budget shows, worked out once.
export function budgetSplitModel(today){
  today = today || localDateStr();
  var scen = currentScenario();
  var monthlyOf = function(l){ return periodsOf(resolveSharedAmount(l, scen), l.freq).monthly; };
  var lines = loggableBudgetLineItems();
  var ym = selectedMonth();
  // A property's money (a purchase's deposit and costs) isn't the month's spending — not even "spent on no budget line".
  var pcache = propertyCache(state);
  var budgetRows = budgetTransactions(state);
  var isSpending = function(t){ return !isPropertyMoney(t, state, pcache); };
  var rawSpending = (state.transactions || []).filter(isSpending);
  var spending = budgetRows === state.transactions ? rawSpending : budgetRows.filter(isSpending);
  // The follow-up review: the plan is every line, a worked-out one included (Lines' legend counts it), so the card and the
  // legend say the same Lifestyle; the lines you can log against stay the ones the inbox looks at.
  var planLines = budgetLineItems(scen);
  var split = monthSplit(planLines, spending, ym, { monthlyOf: monthlyOf });
  // The month's plan as one set of rows (V4 drawing): Income, Bills,
  // Spending, Savings — the same scenarioBudgetComposition figures the
  // Essentials share is measured against (0011), so the rows add up to the
  // income and the hero's take-home is the Income row.
  var comp = scenarioBudgetComposition(scen);
  var summary = { income: comp.income, bills: comp.needs, spending: comp.wants, savings: comp.buffer, other: comp.other };
  var essentials = needsTargetFor(comp, needsTargetPct(state));
  var trim = {};
  try { trim = trimReport({ today: today }); } catch(e){ trim = {}; }
  const shared = state.shared.filter(line => line && line.id && !line.computed);
  const question = costCheckIn(shared, (trim.reviews || []).concat(trim.checkIns || []), today);
  var cards = inboxCards({ strays: currentStrays(today), hints: budgetHints(lines, spending, { today: today, ok: state.tidyOk || {} }),
    drift: spendingDrift(trim), recurring: unbudgetedRecurring(recurringBudgetTransactions(state), today), stopped: stoppedBills(lines, today),
    property: propertySuggestions(state, today, state.tidyOk || {}), propLines: lineSuggestions(state, state.tidyOk || {}), lines: lines, ok: state.tidyOk || {} })
    .filter(function(c){ return !budgetSplitUi.later[c.id]; });
  var upcoming = upcomingBills(lines, state.transactions, today, 7, state).filter(function(b){ return b.days >= 0; });
  // Budget's own notices share the review list with the cards. Other pages keep the strip (attentionline.js).
  var notices = [];
  try {
    var here = viewItems({ page: "expenses", sub: "budget" }, today);
    notices = here.todo.filter(n => n.type !== "txreview").concat(here.know);
  } catch(e){ notices = []; }
  return { ym: ym, today: today, lines: lines.length, split: split, notices: notices,
    importReviews: importReviewItems(bankReviewDraftSummary(), reviewCount()),
    receiptInbox: state.receiptInbox || [], summary: summary, essentials: essentials,
    pace: lifestylePace(planLines, spending, ym, today, { split: split }),
    pots: pots(lines, budgetRows, today, { monthlyOf: monthlyOf }),
    sharedCosts: sharedCostsByLine(state, today),
    inbox: cards,
    question,
    savedCosts: shared.filter(line => line.pipCost?.kind),
    upcoming: upcoming };
}

// The Budget inbox's own work — tidy/suggestion cards, import reviews, receipts — as one
// count for Today's Needs-you queue (V4 slice 1). The inbox's notices are left out: they
// are attention items, and the queue already carries those from lib/attention.js, so
// counting them here would say the same thing twice. Kept while the household is
// unchanged (stateVersion), like lib/attention.js's advice memo: the model behind it is
// the expensive part, and Today redraws often.
var inboxMemo = null;
export function budgetInboxSummary(today){
  today = today || localDateStr();
  var later = Object.keys(budgetSplitUi.later).sort().join(",");
  if(inboxMemo && inboxMemo.day === today && inboxMemo.version === stateVersion &&
     inboxMemo.state === state && inboxMemo.later === later) return inboxMemo.summary;
  var summary;
  try {
    var m = budgetSplitModel(today);
    var titles = m.inbox.map(function(c){ return c.title; })
      .concat(m.importReviews.map(function(i){ return i.title; }))
      .concat(m.receiptInbox.map(function(r){ return r.name; }));
    summary = { count: titles.length, titles: titles,
      imports: m.importReviews.length, receipts: m.receiptInbox.length };
  } catch(e){ summary = { count: 0, titles: [], imports: 0, receipts: 0 }; }
  inboxMemo = { day: today, version: stateVersion, state: state, later: later, summary: summary };
  return summary;
}

export function renderBudgetSplit(){
  var el = typeof document !== "undefined" && document.getElementById("budgetSplitBody");
  if(!el) return;
  // Preserve expanded details when a cost is picked, a card is answered or the overall list is closed.
  el.querySelectorAll("details[data-review-row], details[data-review-more]").forEach(function(d){
    var key = d.dataset.reviewRow || d.dataset.reviewMore;
    var open = d.hasAttribute("data-review-row") ? budgetSplitUi.reviewRows : budgetSplitUi.reviewGroups;
    if(d.open) open.add(key); else open.delete(key);
  });
  el.innerHTML = budgetSplitHtml(budgetSplitModel());
}

// Lifestyle spent so far this month, day by day, against an even pace to the plan — and, while the month runs, where
// this pace ends. The figures are in the words beside it; this is the shape.
export function paceSvgHtml(p){
  if(!p.days || !(p.planned > 0)) return "";
  var W = 320, top = 14, bottom = 88;
  var maxV = Math.max(p.planned, p.projected || 0, p.spent || 0) * 1.05 || 1;
  var x = function(d){ return Math.round(d / p.days * W * 10) / 10; };
  var y = function(v){ return Math.round((bottom - (v / maxV) * (bottom - top)) * 10) / 10; };
  var pts = ["0," + bottom].concat(p.byDay.map(function(v, i){ return x(i + 1) + "," + y(v); }));
  var last = p.byDay.length ? [x(p.byDay.length), y(p.byDay[p.byDay.length - 1])] : [0, bottom];
  var label = "Lifestyle spending this month: " + money(p.spent) + " by day " + p.day + " of " + p.days + ", against a plan of " + money(p.planned) + ".";
  return '<svg class="bh-pace" viewBox="0 0 ' + W + ' 96" preserveAspectRatio="none" role="img" aria-label="' + escapeAttr(label) + '">' +
    '<line class="bh-pace-grid" x1="0" y1="' + y(p.planned) + '" x2="' + W + '" y2="' + y(p.planned) + '"></line>' +
    '<line class="bh-pace-even" x1="0" y1="' + bottom + '" x2="' + W + '" y2="' + y(p.planned) + '"></line>' +
    '<line class="bh-pace-grid" x1="0" y1="' + bottom + '" x2="' + W + '" y2="' + bottom + '"></line>' +
    '<polyline class="bh-pace-line' + (p.status === "over" ? ' over' : '') + '" points="' + pts.join(" ") + '"></polyline>' +
    (p.status !== "past" && p.status !== "early" && p.day > 0 ? '<polyline class="bh-pace-ahead' + (p.status === "over" ? ' over' : '') + '" points="' + last.join(",") + ' ' + W + ',' + y(p.projected) + '"></polyline>' : '') +
    (p.day > 0 ? '<circle class="bh-pace-dot' + (p.status === "over" ? ' over' : '') + '" cx="' + last[0] + '" cy="' + last[1] + '" r="4"></circle>' : '') +
  '</svg><div class="bh-pace-key" aria-hidden="true"><span>1st</span><span>plan ' + money(p.planned) + '</span><span>' + ordinal(p.days) + '</span></div>';
}

function paceWords(p){
  if(p.status === "past") return p.left >= 0 ? { cls: "good", text: "Finished " + money(p.left) + " under the plan" } : { cls: "bad", text: "Finished " + money(-p.left) + " over the plan" };
  if(p.status === "early") return { cls: "", text: "Too early to say — " + money(p.spent) + " so far" };
  if(p.status === "on") return { cls: "good", text: "Right on pace" };
  if(p.status === "under") return { cls: "good", text: "On pace — about " + money(p.diff) + " under by the " + ordinal(p.days) };
  return { cls: "bad", text: "At this pace, about " + money(-p.diff) + " over by the " + ordinal(p.days) };
}


function reviewCardBody(c){
  var id = escapeAttr(c.id);
  return '<div class="bh-inbox-card"><p class="bh-inbox-body">' + escapeAttr(c.body) + '</p>' +
    '<dl class="bh-inbox-facts">' + c.facts.map(function(f){ return '<div><dt>' + escapeAttr(f[0]) + '</dt><dd>' + escapeAttr(f[1]) + '</dd></div>'; }).join("") + '</dl>' +
    (c.picks ? '<div class="bh-inbox-picks"><span class="field-label">Which cost</span><div class="bl-chips" role="group" aria-label="Which cost">' + c.picks.map(function(p){
      var on = (budgetSplitUi.pick[c.id] || c.pick) === p.value;
      return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-inbox-pick="' + escapeAttr(p.value) + '" data-inbox-pick-for="' + id + '">' + escapeAttr(p.label) + '</button>';
    }).join("") + '</div></div>' : '') +
    '<div class="bh-inbox-act"><button type="button" class="btn btn-primary" data-inbox-yes="' + id + '">' + escapeAttr(c.yes.label) + '</button>' +
      '<button type="button" class="btn" data-inbox-no="' + id + '">' + escapeAttr(c.no.label) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-inbox-later="' + id + '">Later</button></div>' +
    (c.why ? '<p class="bh-inbox-why">Why it’s asking: ' + escapeAttr(c.why) + '</p>' : '') + '</div>';
}

var TIDY_KINDS = new Set(["misfiled", "property", "propline"]);
var REVIEW_GROUPS = [
  { key: "receipts", title: "Needs filing", icon: "receipt", rowName: "receipt" },
  { key: "imports", title: "Bank imports", icon: "txreview", rowName: "import task" },
  { key: "tidy", title: "Tidy up", icon: "txreview", rowName: "tidy item" },
  { key: "suggestions", title: "Pip suggests", icon: "budgetsuggest", rowName: "suggestion" },
  // MO-19: these are notices worth knowing about, not checks to perform — "Checks" promised
  // an action where there is only information.
  { key: "checks", title: "Worth knowing", icon: "data", rowName: "notice" }
];
var NOTICE_DESTINATIONS = new Map([
  ["budgetsuggest", ["historyBudgetCard", "Review spending suggestions"]],
  ["plan-padding", ["trimCard", "Open Trim"]],
  ["budget", ["budgetSplitCard", "See this month’s budget"]]
]);
var REVIEW_ROWS_SHOWN = 2;

function suggestionNotice(n){ return n.type === "budgetsuggest" || n.id === "plan-padding"; }

function importReviewItems(draft, waiting){
  var items = [];
  if(draft) items.push({ id: "bank-review-draft", type: "txreview", label: "Saved statement · On this device",
    title: draft.fileName, detail: draft.canResume ? "Pick up where you left off before importing." : "Close the open statement review to resume this saved one.",
    control: draft.canResume ? '<button type="button" class="link-btn" data-bank-draft-resume="' + escapeAttr(draft.id) + '">Resume review →</button>' : "" });
  if(waiting) items.push({ id: "imported-transactions-review", type: "txreview", label: "Imported transactions",
    title: transactionReviewTitle(waiting), detail: "Check where these transactions were filed. The queue includes all dates.",
    control: '<button type="button" class="link-btn" data-txr-open>Review transactions →</button>' });
  return items;
}

function reviewNoticeBody(n){
  if(n.control !== undefined) return '<div class="bh-review-notice"><p>' + escapeAttr(n.detail) + '</p>' + n.control + '</div>';
  var target = NOTICE_DESTINATIONS.get(n.type) || NOTICE_DESTINATIONS.get(n.id) || ["budgetLines", "See budget lines"];
  var link = '<button type="button" class="link-btn" data-review-jump="' + target[0] + '"' +
    (n.group === "todo" ? ' data-review-read="' + escapeAttr(n.id) + '"' : '') + '>' + target[1] + ' →</button>';
  var dismiss = canDismiss(n) ? '<button type="button" class="btn btn-ghost" data-notice-dismiss="' + escapeAttr(n.id) +
    '" aria-label="' + escapeAttr("Dismiss: " + n.title) + '">Dismiss</button>' : '';
  return '<div class="bh-review-notice"><p>' + escapeAttr(n.detail || "") + '</p><div>' + link + dismiss + '</div></div>';
}

function reviewRowHtml(item, group){
  var card = !!item.yes;
  return '<details class="bh-review-item" data-review-row="' + escapeAttr(item.id) + '"' + (budgetSplitUi.reviewRows.has(item.id) ? ' open' : '') + '>' +
    '<summary>' + attentionIconHtml(card ? { type: group.icon } : item) + '<span class="bh-review-item-text"><small>' + escapeAttr(item.label) + '</small><b>' +
    escapeAttr(item.title) + '</b></span><span class="bh-review-chevron" aria-hidden="true"></span></summary>' +
    (card ? reviewCardBody(item) : reviewNoticeBody(item)) + '</details>';
}

function reviewGroupHtml(group, items){
  if(!items.length) return "";
  var row = function(item){ return reviewRowHtml(item, group); };
  var extra = items.length - REVIEW_ROWS_SHOWN;
  var more = extra > 0 ? '<details class="bh-review-more" data-review-more="' + group.key + '"' +
    (budgetSplitUi.reviewGroups.has(group.key) ? ' open' : '') + '><summary><span class="bh-review-show">Show ' + extra +
    ' more ' + group.rowName + (extra === 1 ? '' : 's') + '</span><span class="bh-review-hide">Show fewer ' + group.rowName + 's</span></summary>' +
    items.slice(REVIEW_ROWS_SHOWN).map(row).join("") + '</details>' : '';
  var avatar = group.key === "suggestions" ? '<span class="pip-avatar" aria-hidden="true"></span>' : "";
  return '<section class="bh-review-group" data-review-section="' + group.key + '" aria-labelledby="budgetReview-' + group.key + '"><h3 id="budgetReview-' + group.key + '">' +
    avatar + group.title + ' <span>' + items.length + '</span></h3>' + items.slice(0, REVIEW_ROWS_SHOWN).map(row).join("") + more + '</section>';
}

function budgetReviewHtml(cards, notices, imports, receipts){
  const add = '<div class="receipt-inbox-entry"><button type="button" class="btn btn-sm" id="receiptInboxAdd" data-receipt-inbox-add>+ Add receipt</button></div>';
  var count = cards.length + notices.length + imports.length + receipts.length;
  if(!count) return emptyStateHtml("All clear — nothing to look at.", { done: true, className: "bh-inbox-done" }) +
    add;
  var groups = [
    receipts.map(row => ({
      id:"receipt-" + row.id, type:"receipt", label:row.merchant || "Receipt or invoice", title:row.name,
      detail:"Added " + (fmtDate(row.receipts[0].added, { year:true }) || "to the inbox"),
      control:'<button type="button" class="btn btn-sm" data-rc-open="' + escapeAttr(row.id) + '">Open file</button> ' +
        '<button type="button" class="btn btn-sm btn-primary" data-receipt-inbox-review="' + escapeAttr(row.id) + '">Review &amp; file</button>'
    })),
    imports,
    cards.filter(function(c){ return TIDY_KINDS.has(c.kind); }),
    cards.filter(function(c){ return !TIDY_KINDS.has(c.kind); }).concat(notices.filter(suggestionNotice)),
    notices.filter(function(n){ return !suggestionNotice(n); })
  ];
  var names = REVIEW_GROUPS.filter(function(group, i){ return groups[i].length; }).map(function(group){ return group.title; }).join(" · ");
  var open = budgetSplitUi.inboxOpen;
  var sections = open ? REVIEW_GROUPS.map(function(group, i){ return reviewGroupHtml(group, groups[i]); }).join("") : "";
  return add + '<div class="bh-review"><button type="button" class="bh-review-toggle" id="moneyReviewInbox" data-inbox-toggle aria-expanded="' + open +
    '" aria-controls="bhInboxBody"><span class="bh-review-toggle-text"><b>' + count + ' to look at</b><small>' + names +
    '</small></span><span class="bh-review-action">' + (open ? "Close" : "Review") +
    '<span class="bh-review-chevron" aria-hidden="true"></span></span></button><div class="bh-review-body" id="bhInboxBody"' + (open ? "" : " hidden") + '>' +
    sections + (open ? '<div class="bh-review-footer"><button type="button" class="link-btn" data-review-jump="allSuggestions">Open budget tools →</button></div>' : "") + '</div></div>';
}

function costAnswerForm(id, saved){
  const kind = saved?.kind || "";
  const priced = kind === "visit" || kind === "pack";
  const options = Object.entries(COST_ANSWERS).map(([value, text]) => '<option value="' + value + '"' +
    (kind === value ? ' selected' : '') + '>' + escapeAttr(text) + '</option>').join("");
  return '<form class="bh-cost-form" data-pip-cost="' + escapeAttr(id) + '">' +
    '<label>How do you pay?<select name="kind" required><option value="">Choose an answer</option>' + options + '</select></label>' +
    '<label data-pip-price' + (priced ? '' : ' hidden') + '><span>' +
    (kind === "pack" ? 'Cost of one pack (optional)' : 'Total you pay per visit (optional)') + '</span>' +
    '<input name="amount" type="number" inputmode="decimal" min="0.01" max="1000000" step="0.01" value="' +
    escapeAttr(saved?.amount || "") + '"' + (priced ? '' : ' disabled') + '></label>' +
    '<div class="bh-inbox-act"><button class="btn btn-primary" type="submit">Save answer</button>' +
    (saved ? '<button class="btn btn-ghost" type="button" data-pip-cost-reset>Forget answer</button>' :
      '<button class="btn btn-ghost" type="button" data-pip-cost-later>Ask me later</button>') + '</div></form>';
}

function costCheckInHtml(question, saved){
  if(!question && !saved?.length) return "";
  const open = budgetSplitUi.reviewRows.has("pip-cost-check-in");
  const prompt = question ? '<section class="bh-cost" aria-labelledby="pip-cost-title">' +
    '<h3 id="pip-cost-title" tabindex="-1"><span class="pip-avatar" aria-hidden="true"></span>Pip asks</h3>' +
    '<p><b>How do you pay for ' + escapeAttr(question.what) + ' these days?</b></p>' +
    '<p class="ledger-note">The last payment I can see was ' +
    escapeAttr(fmtDate(question.last, { year: true })) + '. A typical logged payment was ' +
    fmtCurrency2.format(question.typicalPayment) + '.</p>' + costAnswerForm(question.id) +
    '<button type="button" class="link-btn" data-pip-cost-review="' + escapeAttr(question.id) + '">Review transactions →</button></section>' : '';
  return prompt + (saved?.length ? '<details class="bh-cost-saved" data-review-row="pip-cost-check-in"' + (open ? ' open' : '') +
    '><summary>What Pip remembers about your costs</summary>' + saved.map(line => {
      const answer = line.pipCost;
      const cost = answer.amount ? fmtCurrency2.format(answer.amount) : "";
      const detail = answer.kind === "visit" ? (cost ? cost + ' per visit. Two visits would cost ' + fmtCurrency2.format(2 * answer.amount) + '.' : 'You pay when you go.') :
        answer.kind === "pack" ? (cost ? cost + ' per pack.' : 'You buy packs as needed.') :
        answer.kind === "regular" ? 'Pip treats this as a regular bill.' : 'Pip treats this as paused.';
      return '<div class="bh-cost"><p><b>' + escapeAttr(line.what || "Budget line") + '</b></p><p class="ledger-note">' +
        escapeAttr(detail) + ' Your budget target is still in place.</p>' + costAnswerForm(line.id, answer) + '</div>';
    }).join("") + '</details>' : '');
}


// The drawing's Money rows: the plan as Income, Bills, Spending and
// Savings — the model's own summary (budgetSplitModel), so the four rows add
// up to the income. The Income row is the way to Money → Income: the old
// "Money in this month" button said the same income a second time, as
// received-so-far against planned, and that figure lives on the Income tab
// now — stated once, where it's worked out. "Money plan" and "A month
// leaves" go for the same reason: the plan is Bills + Spending, and what a
// month leaves is the Savings row.
function summaryRowsHtml(m){
  var s = m.summary;
  if(!s) return "";
  var row = function(label, sub, value){
    return '<div class="bh-plan-row"><span>' + label + ' <small>' + sub + '</small></span><b>' + money(value) + '<small>/mo</small></b></div>';
  };
  var other = Math.abs(s.other || 0) >= 1
    ? '<p class="bh-note">The rows leave out ' + money(Math.abs(s.other)) + '/mo that isn\'t classed Essential or Lifestyle.</p>' : '';
  return '<div class="bh-plan-rows">' +
    '<button type="button" class="bh-plan-row" data-go="expenses/income" aria-label="Income, ' + money(s.income) +
      ' a month take-home. Open Income"><span>Income <small>take-home</small></span><b>' + money(s.income) +
      '<small>/mo</small> <span class="bh-row-go" aria-hidden="true">›</span></b></button>' +
    row("Bills", "Essentials", s.bills) +
    row("Spending", "Lifestyle", s.spending) +
    row("Savings", "what a normal month leaves", s.savings) + '</div>' + other;
}
// V4 drawing: the hero leads with the Essentials share — the same
// needsTargetFor figure Settings and Plan show (0011) — with its verdict,
// and the pace and what's left for Lifestyle support it underneath. With
// nothing classed Essential the hero falls back to the Lifestyle headline,
// as it always did.
function essentialsVerdict(r){
  var target = Math.round(r.target * 10) / 10 + "%";
  if(r.state === "met") return "inside your " + target + " target";
  if(r.state === "short") return "just over your " + target + " target — " + money(r.more) + "/mo more take-home would meet it";
  if(r.state === "over") return "more than your whole take-home — " + money(r.cover) + "/mo short";
  return "";
}
function essentialsHeadHtml(m){
  var r = m.essentials;
  if(!r || r.share == null) return "";
  return '<h2 class="bh-h bh-h-hero">Essentials are <b>' + fmtPercent1.format(r.share) + '</b> of take-home</h2>';
}
function essentialsShareHtml(m){
  var r = m.essentials;
  if(!r || r.share == null) return "";
  return '<p class="bh-note bh-essentials-share">' + escapeAttr(essentialsVerdict(r)) + '. ' +
    whyButtonHtml("essentials", "Essentials share", "bh-essentials-why") + '</p>';
}
export function budgetSplitHtml(m){
  var notices = m.notices || [];
  var imports = m.importReviews || [];
  var receipts = m.receiptInbox || [];
  if(!m.lines){
    var empty = emptyStateHtml("No budget lines yet — add what you spend, and this shows what's left each month.", { scroll: "#sharedGroups", label: "Go to the budget ↓" });
    return '<div class="bh-col">' + empty + budgetReviewHtml(m.inbox, notices, imports, receipts) + '</div>';
  }
  var s = m.split, p = m.pace;
  var isNow = m.ym === m.today.slice(0, 7);
  var when = isNow ? "day " + p.day + " of " + p.days : MONTHS[Number(m.ym.slice(5, 7)) - 1] + " " + m.ym.slice(0, 4);
  var hasLifestyle = s.lifestyle.planned > 0;
  var words = paceWords(p);
  // 1. The answer: the Essentials share leads (item 3); what's left for
  // Lifestyle and its pace support it underneath. November 2026: the answer
  // sits on a band in Money's colour (the colour system); the split under it
  // stays on white.
  var essHead = essentialsHeadHtml(m);
  var lifeHead = hasLifestyle ? (p.left < 0 ? "Lifestyle over the plan" : "Left for Lifestyle") : "Spent on Lifestyle";
  var lifeBlock = hasLifestyle
    ? (essHead ? '<p class="bh-life-label">' + lifeHead + '</p>' : '') +
      '<div class="bh-left"><b class="' + (p.left < 0 ? "over" : "") + '">' + money(Math.abs(p.left)) + '</b>' +
      (isNow && p.left > 0 && p.daysLeft > 0 ? '<span>≈ ' + money(p.perDay) + ' a day for ' + p.daysLeft + ' day' + (p.daysLeft === 1 ? '' : 's') + '</span>' : '') + '</div>' +
      paceSvgHtml(p) + '<p class="bh-pace-words ' + words.cls + '">' + escapeAttr(words.text) + '</p>'
    : '<p class="ledger-note">No Lifestyle lines are spent every month yet — mark a line Lifestyle to see what\'s left.</p>';
  var hero = '<section class="bh-hero" aria-label="This month"><div class="bh-band">' +
    // The section's heading (h2): the Lines, Coming up and Pots under it are h3, so the page reads in order.
    '<div class="bh-hero-top">' + (essHead ? essHead : '<h2 class="bh-h">' + lifeHead + (isNow ? "" : " · " + escapeAttr(monthPhrase(m.ym))) + '</h2>') + '<span>' + escapeAttr(when) + '</span></div>' +
    (essHead ? essentialsShareHtml(m) : '') +
    lifeBlock +
    '</div>' +
    // V4 drawing: Income, Bills, Spending, Savings under the headline.
    summaryRowsHtml(m) +
    (s.other.spent > 0.5 ? '<p class="bh-note">Also spent ' + escapeAttr(isNow ? "this month" : monthPhrase(m.ym)) + ' on no budget line: <b>' + money(s.other.spent) + '</b> — a one-off isn\'t in these figures. It\'s on Spending.</p>' : '') +
  '</section>';
  // 2. What needs you.
  var inbox = costCheckInHtml(m.question, m.savedCosts) + budgetReviewHtml(m.inbox, notices, imports, receipts);
  // 3. What's coming.
  var dueTotal = m.upcoming.reduce(function(t, b){ return t + (Number(b.amount) || 0); }, 0);
  var coming = '<section class="bh-sec"><h3>Coming up <small>' + (m.upcoming.length ? 'next 7 days · ' + money(dueTotal) : 'next 7 days') + '</small></h3>' +
    (m.upcoming.length ? '<ul class="bh-due">' + m.upcoming.slice(0, 5).map(function(b){
      return '<li><span class="bh-due-day">' + escapeAttr(b.days === 0 ? "Today" : b.days === 1 ? "Tomorrow" : dayLabel(b.due)) + '</span><span class="bh-due-what">' + escapeAttr(b.what) + (b.estimated ? ' <small>about</small>' : '') + '</span><b>' + money(b.amount) + '</b></li>';
    }).join("") + '</ul>' + (m.upcoming.length > 5 ? '<button type="button" class="link-btn" data-go="expenses/bills">All ' + m.upcoming.length + ' on Bills →</button>' : '')
      : emptyStateHtml("No bills due in the next 7 days.", { done: true })) + '</section>';
  // 4. The pots.
  var potList = budgetSplitUi.allPots ? m.pots : m.pots.slice(0, POTS_SHOWN);
  var potsHtml = '<section class="bh-sec"><h3>Pots <small>' + money(s.setAside.planned) + '/mo going in</small></h3>' +
    (m.pots.length ? '<div class="bh-pots">' + potList.map(function(x){
      var q = x.pot;
      var shared = m.sharedCosts?.get(x.line.id);
      var repayments = repaymentSummaryText(shared);
      return '<button type="button" class="bh-pot" data-detail="line" data-detail-id="' + escapeAttr(x.line.id) + '"><span class="bh-pot-name">' + escapeAttr(x.line.what || "Pot") + '</span>' +
        '<b class="' + (q.short ? "over" : "") + '">' + (q.short ? money(-q.balance) + ' short' : money(q.balance) + (shared ? " left" : "")) + '</b><small>' + escapeAttr(classWord(x.line.classification)) + ' · ' + money(q.monthly) + '/mo</small>' +
        (repayments ? '<small class="bh-pot-repayments">' + escapeAttr(repayments) + '</small>' : '') + '</button>';
    }).join("") + '</div>' + (m.pots.length > POTS_SHOWN ? '<button type="button" class="link-btn" data-bs-more="pots">' + (budgetSplitUi.allPots ? "Show fewer" : "Show all " + m.pots.length) + '</button>' : '')
      : emptyStateHtml("No pots yet — trips, clothes or car upkeep fit here: open a line and choose Set aside.", { scroll: "#sharedGroups", label: "Go to the lines ↓" })) + '</section>';
  // V4 declutter: what's coming and the pots fold behind one header
  // stating the next week's bills; the answer and the review list stay out.
  // Money in moved up: the Income row above is the way to Income now.
  var rest = glanceFoldHtml({ id: "moneyComingFold", title: "Coming up and pots",
    summary: m.upcoming.length ? money(dueTotal) + " due in 7 days" : "nothing due in 7 days",
    body: '<p class="bh-note">Essential: ' + escapeAttr(ESSENTIAL_MEANS) + '. Set-aside spending comes out of its pot, not these figures.</p>' + coming + potsHtml });
  return '<div class="bh-grid"><div class="bh-col">' + hero + '</div><div class="bh-col">' + inbox + rest + '</div></div>';
}
