import { goalStatus } from "../calc/savegoals.js";
import { settlementCommitments } from "../calc/liquidity.js";
import { fixedRateView } from "../calc/propertylife.js";
import { unattributedShareHoldings } from "../calc/tax.js";
import { moneyDecisionAttention } from "./moneydecisions.js";
import { eventIssues } from "../calc/eventreview.js";
import { todoItems } from "../lib/attention.js";
import { budgetTransactions, sharedCostsByLine } from "../calc/eventsplits.js";
import { repaymentSummaryText } from "./eventsplits.js";
// ---------------- Money → Budget, the top: one answer first (November 2026) — calc/budgetsplit.js, calc/tidyinbox.js ----
//
// What's left for Lifestyle this month, a day, and whether it's on pace — the one figure to watch, since Essentials are
// mostly bills. Then Essentials and Lifestyle spent of their plan, the review list, bills due in the next seven days,
// the pots, and money in (Money → Income has the rest). Set-aside spending comes out of its pot, and purchases with
// no line are shown separately from the month's figures.
import { state } from "../state.js";
import { monthSplit, pots, budgetHints, lifestylePace, classWord } from "../calc/budgetsplit.js";
import { COST_ANSWERS, costCheckIn } from "../calc/costcheckin.js";
import { inboxCards } from "../calc/tidyinbox.js";
import { propertySuggestions, lineSuggestions, isPropertyMoney, propertyCache } from "../calc/propertymoney.js";
import { trimReport, spendingDrift } from "../calc/trim.js";
import { recurringBudgetTransactions, unbudgetedRecurring } from "../calc/recurring.js";
import { monthlyPriceChanges, billsForMonth } from "../calc/bills.js";
import { isActiveOn, periodsOf, resolveSharedAmount, selectedMonth, monthPhrase } from "../calc/ledger.js";
import { currentScenario, scenarioBudgetComposition } from "../calc/engine.js";
import { lineStatus, loggableBudgetLineItems, budgetLineItems } from "./expenses-lines.js";
import { currentStrays } from "./tidy.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";
import { viewItems, attentionIconHtml, canDismiss } from "../lib/attention.js";
import { bankReviewDraftSummary } from "./bank-import.js";
import { reviewCount, transactionReviewTitle } from "./reviewqueue.js";
import { needsTargetFor, needsTargetPct } from "../calc/needstarget.js";

// This device's session: open review rows and groups, items put off for later, and whether to show every pot.
export var budgetSplitUi = { inboxOpen: false, later: {}, allPots: false, pick: {}, reviewRows: new Set(), reviewGroups: new Set() };
var POTS_SHOWN = 4;
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(Number(n) || 0))); }
function pct(a, b){ return b > 0 ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : (a > 0 ? 100 : 0); }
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
  const composition = scenarioBudgetComposition(scen);
  const essentials = needsTargetFor(composition, needsTargetPct(state));
  var trim = {};
  try { trim = trimReport({ today: today }); } catch(e){ trim = {}; }
  const shared = state.shared.filter(line => line && line.id && !line.computed);
  const question = costCheckIn(shared, (trim.reviews || []).concat(trim.checkIns || []), today);
  var cards = inboxCards({ strays: currentStrays(today), hints: budgetHints(lines, spending, { today: today, ok: state.tidyOk || {} }),
    drift: spendingDrift(trim), recurring: unbudgetedRecurring(recurringBudgetTransactions(state), today), stopped: stoppedBills(lines, today),
    property: propertySuggestions(state, today, state.tidyOk || {}), propLines: lineSuggestions(state, state.tidyOk || {}), lines: lines, ok: state.tidyOk || {} })
    .filter(function(c){ return !budgetSplitUi.later[c.id]; });
  // Budget's own notices share the review list with the cards. Other pages keep the strip (attentionline.js).
  var notices = [];
  try {
    var here = viewItems({ page: "expenses", sub: "budget" }, today);
    notices = here.todo.filter(n => n.type !== "txreview").concat(here.know);
  } catch(e){ notices = []; }
  // Use the same billing windows as the line detail, only for the current month.
  const overruns=ym===today.slice(0,7) ? lines.filter(l=>isActiveOn(l,today)).flatMap(l=>{
    const status=lineStatus(l,null,budgetRows);
    return status.over ? [{id:l.id,name:l.what,amount:status.spent-status.target}] : [];
  }).sort((a,b)=>b.amount-a.amount) : [];
  return { overruns, ym: ym, today: today, lines: lines.length, split: split, notices: notices, essentials,
    importReviews: importReviewItems(bankReviewDraftSummary(), reviewCount()),
    receiptInbox: state.receiptInbox || [],
    tasks:reviewTasks(notices,today,lines,spending),
    pace: lifestylePace(planLines, spending, ym, today, { split: split }),
    pots: pots(lines, budgetRows, today, { monthlyOf: monthlyOf }),
    sharedCosts: sharedCostsByLine(state, today),
    inbox: cards,
    question,
    savedCosts: shared.filter(line => line.pipCost?.kind) };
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
  const activeGroup=el.querySelector("[data-action-filter]")?.value;
  const breakdownOpen = el.querySelector(".bh-breakdown")?.open;
  el.innerHTML = budgetSplitHtml(budgetSplitModel());
  const filter=el.querySelector("[data-action-filter]");
  if(activeGroup && filter && [...filter.options].some(o=>o.value===activeGroup)){
    filter.value=activeGroup;
    for(const section of el.querySelectorAll("[data-review-section]")) section.hidden=section.dataset.reviewSection!==activeGroup;
  }
  const breakdown = el.querySelector(".bh-breakdown");
  if(breakdownOpen && breakdown) breakdown.open = true;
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

function miniBar(label, swatch, spent, planned){
  var over = spent > planned + 0.5;
  return '<div class="bh-mini"><span class="bh-mini-name">' + escapeAttr(label) + '</span><b class="bh-mini-fig' + (over ? ' over' : '') + '">' + money(spent) + ' <small>of ' + money(planned) + '</small></b>' +
    '<span class="bh-track"><span class="bh-fill ' + swatch + (over ? ' over' : '') + '" style="width:' + pct(spent, planned) + '%"></span></span></div>';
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
function reviewTasks(notices,today,lines,spending){
  const tasks=eventIssues(state).map(i=>({...i,duplicates:i.duplicates.filter(t=>t.reviewed!==false),
    general:i.general.filter(t=>t.reviewed!==false)})).filter(i=>i.duplicates.length || i.general.length).map(({event,duplicates,general})=>({
    id:"event-review-"+event.id,type:"trip",label:event.name,
    title:duplicates.length ? "Check possible duplicate payments" : "Assign purchases or keep as general spending",
    detail:[duplicates.length ? duplicates.length+" possible overlaps" : "",general.length ? general.length+" purchases without items" : ""].filter(Boolean).join(" · "),
    control:'<button class="link-btn" data-payments="'+escapeAttr(event.id)+'">Review payments →</button>'
  }));
  for(const n of todoItems()){
    if(n.type==="txreview" || notices.some(row=>row.id===n.id)) continue;
    tasks.push({...n,control:'<button class="link-btn" data-review-task="'+escapeAttr(n.id)+'">Review →</button>'});
  }
  const decision=moneyDecisionAttention(today);
  if(decision) tasks.unshift({id:"decision-"+decision.saved.id,type:"review",title:decision.message,
    label:decision.saved.title,detail:decision.saved.option,control:'<button class="link-btn" data-open-money-decision="'+escapeAttr(decision.saved.id)+'">Compare again</button>'});
  const missing=unattributedShareHoldings(today);
  if(missing.length) tasks.push({id:"tax-owner",type:"review",title:"Assign investment ownership",label:"Tax · "+missing.length+" missing",
    detail:"Check who owns each holding before relying on tax estimates.",control:'<button class="link-btn" data-go="tax/year" data-go-record="taxActions">Review ownership</button>'});
  for(const change of monthlyPriceChanges(lines,spending,today)){
    tasks.push({id:"price-"+change.line.id,type:"review",label:"Kit · Monthly bill",title:change.line.what+" increased",
      detail:"Recorded "+fmtCurrency2.format(change.previous)+" → "+fmtCurrency2.format(change.latest)+". If repeated, that adds "+fmtCurrency2.format(change.annual)+" per year.",
      control:'<button class="link-btn" data-detail="line" data-detail-id="'+escapeAttr(change.line.id)+'">Review history and budget</button>'});
  }
  for(const s of settlementCommitments(state,today)){
    if(!s.date || s.date<today || Date.parse(s.date)-Date.parse(today)>90*86400000) continue;
    tasks.push({id:"settle-"+s.purchaseId,type:"review",severity:"bad",label:"Kit · Forecast",title:s.name+" · settlement "+fmtDate(s.date,{year:true}),
      detail:fmtCurrency2.format(-s.amount)+" cash at settlement, excluding separately scheduled costs."+
        (s.figures.toConfirm || s.figures.unclassified?" Check unconfirmed amounts.":""),
      control:'<button class="link-btn" data-go="plan/scenarios" data-go-record="cashFlowForecastPanel">Check funding</button>'});
  }
  for(const p of state.properties) for(const loan of p.loans || []){
    const expiry=!loan.endedOn && fixedRateView(loan,today);
    if(!expiry || expiry.months>3) continue;
    tasks.push({id:"expiry-"+loan.id,type:"review",label:"Kit · Forecast",title:p.what+" · fixed rate ends "+fmtDate(expiry.fixedUntil,{year:true}),
      detail:"Modelled repayment change "+fmtCurrency2.format(expiry.change)+"/month. Confirm the follow-on rate.",
      control:'<button class="link-btn" data-go="properties" data-go-record="refinanceCheck">Compare rates</button>'});
  }
  for(const goal of state.savingsGoals || []){
    const status=goalStatus(goal,today);
    if(status.status!=="behind" || !Number.isFinite(status.pace)) continue;
    tasks.push({id:"pace-"+goal.id,type:"review",label:"Kit · Suggestion",title:goal.name+" · review savings pace",
      detail:fmtCurrency2.format(status.neededMonthly)+(status.overdue?" needed now":" needed per month at the current target date"),
      control:'<button class="link-btn" data-go="plan/goals">Review target</button>'});
  }
  const seen=new Set();
  return tasks.filter(task=>{
    if(seen.has(task.id)) return false;
    seen.add(task.id);
    return true;
  }).sort((a,b)=>Number(b.severity==="bad")-Number(a.severity==="bad"));
}

var REVIEW_GROUPS = [
  { key:"tasks", title:"Payments and household", icon:"txreview", rowName:"task" },
  { key: "receipts", title: "Needs filing", icon: "receipt", rowName: "receipt" },
  { key: "imports", title: "Bank imports", icon: "txreview", rowName: "import task" },
  { key: "tidy", title: "Tidy up", icon: "txreview", rowName: "tidy item" },
  { key: "suggestions", title: "Kit suggests", icon: "budgetsuggest", rowName: "suggestion" },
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

function budgetReviewHtml(cards, notices, imports, receipts, tasks=[]){
  const add = '<button type="button" class="btn btn-sm btn-ghost" id="receiptInboxAdd" data-receipt-inbox-add>+ Add receipt</button>';
  var count = tasks.length + cards.length + notices.length + imports.length + receipts.length;
  if(!count) return '<div class="bh-review bh-review-head">' +
    emptyStateHtml("All clear — nothing to look at.", { done: true, className: "bh-inbox-done" }) + add + '</div>';
  var groups = [
    tasks,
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
  const filters=open && groups.filter(rows=>rows.length).length>1 ?
    '<label class="work-filter">Action inbox<select class="field-control" data-action-filter><option value="">All groups · '+count+'</option>'+
    REVIEW_GROUPS.map((group,i)=>groups[i].length?'<option value="'+group.key+'">'+group.title+' · '+groups[i].length+'</option>':"").join("")+
    '</select></label>' : "";
  var sections = open ? REVIEW_GROUPS.map(function(group, i){ return reviewGroupHtml(group, groups[i]); }).join("") : "";
  return '<div class="bh-review"><div class="bh-review-head"><button type="button" class="bh-review-toggle" id="moneyReviewInbox" data-inbox-toggle aria-expanded="' + open +
    '" aria-controls="bhInboxBody"><span class="bh-review-toggle-text"><b>' + count + ' to look at</b><small>' + names +
    '</small></span><span class="bh-review-action">' + (open ? "Close" : "Review") +
    '<span class="bh-review-chevron" aria-hidden="true"></span></span></button>' + add + '</div><div class="bh-review-body" id="bhInboxBody"' + (open ? "" : " hidden") + '>' +
    filters + sections + (open ? '<div class="bh-review-footer"><button type="button" class="link-btn" data-review-jump="allSuggestions">Open budget tools →</button></div>' : "") + '</div></div>';
}

function costAnswerForm(id, saved){
  const kind = saved?.kind || "";
  const priced = kind === "visit" || kind === "pack";
  const options = Object.entries(COST_ANSWERS).map(([value, text]) => '<option value="' + value + '"' +
    (kind === value ? ' selected' : '') + '>' + escapeAttr(text) + '</option>').join("");
  return '<form class="bh-cost-form" data-pip-cost="' + escapeAttr(id) + '">' +
    '<label>How do you pay?<select class="field-control" name="kind" required><option value="">Choose an answer</option>' + options + '</select></label>' +
    '<label data-pip-price' + (priced ? '' : ' hidden') + '><span>' +
    (kind === "pack" ? 'Cost of one pack (optional)' : 'Total you pay per visit (optional)') + '</span>' +
    '<input class="field-control" name="amount" type="number" inputmode="decimal" min="0.01" max="1000000" step="0.01" value="' +
    escapeAttr(saved?.amount || "") + '"' + (priced ? '' : ' disabled') + '></label>' +
    '<div class="bh-inbox-act"><button class="btn" type="submit">Save answer</button>' +
    (saved ? '<button class="btn btn-ghost" type="button" data-pip-cost-reset>Forget answer</button>' :
      '<button class="btn btn-ghost" type="button" data-pip-cost-later>Ask me later</button>') + '</div></form>';
}

function costCheckInHtml(question, saved){
  if(!question && !saved?.length) return "";
  const open = budgetSplitUi.reviewRows.has("pip-cost-check-in");
  const promptKey = question ? "pip-cost-question:" + question.id : "";
  const prompt = question ? '<details class="bh-cost-prompt" data-review-row="' + escapeAttr(promptKey) + '"' +
    (budgetSplitUi.reviewRows.has(promptKey) ? ' open' : '') + '><summary id="pip-cost-title">' +
    '<span class="pip-avatar" aria-hidden="true"></span><span><small>Kit asks</small><strong>How do you pay for ' +
    escapeAttr(question.what) + ' these days?</strong></span></summary><div class="bh-cost">' +
    '<p class="ledger-note">The last payment I can see was ' +
    escapeAttr(fmtDate(question.last, { year: true })) + '. A typical logged payment was ' +
    fmtCurrency2.format(question.typicalPayment) + '.</p>' + costAnswerForm(question.id) +
    '<button type="button" class="link-btn" data-pip-cost-review="' + escapeAttr(question.id) + '">Review transactions →</button></div></details>' : '';
  return prompt + (saved?.length ? '<details class="bh-cost-saved" data-review-row="pip-cost-check-in"' + (open ? ' open' : '') +
    '><summary>What Kit remembers about your costs</summary>' + saved.map(line => {
      const answer = line.pipCost;
      const cost = answer.amount ? fmtCurrency2.format(answer.amount) : "";
      const detail = answer.kind === "visit" ? (cost ? cost + ' per visit. Two visits would cost ' + fmtCurrency2.format(2 * answer.amount) + '.' : 'You pay when you go.') :
        answer.kind === "pack" ? (cost ? cost + ' per pack.' : 'You buy packs as needed.') :
        answer.kind === "regular" ? 'Kit treats this as a regular bill.' : 'Kit treats this as paused.';
      return '<div class="bh-cost"><p><b>' + escapeAttr(line.what || "Budget line") + '</b></p><p class="ledger-note">' +
        escapeAttr(detail) + ' Your budget target is still in place.</p>' + costAnswerForm(line.id, answer) + '</div>';
    }).join("") + '</details>' : '');
}

export function budgetSplitHtml(m){
  var notices = m.notices || [];
  var imports = m.importReviews || [];
  var receipts = m.receiptInbox || [];
  if(!m.lines){
    var empty = emptyStateHtml("No budget lines yet — add what you spend, and this shows what's left each month.", { scroll: "#sharedGroups", label: "Go to the budget ↓" });
    return '<div class="bh-col">' + empty + budgetReviewHtml(m.inbox, notices, imports, receipts,m.tasks) + '</div>';
  }
  var s = m.split, p = m.pace;
  var isNow = m.ym === m.today.slice(0, 7);
  var when = isNow ? "day " + p.day + " of " + p.days : MONTHS[Number(m.ym.slice(5, 7)) - 1] + " " + m.ym.slice(0, 4);
  var hasLifestyle = s.lifestyle.planned > 0;
  var words = paceWords(p);
  // 1. The answer.
  // November 2026: the answer sits on a band in Money's colour (the colour system); the split under it stays on white.
  const planned=s.essential.planned+s.lifestyle.planned+s.other.planned;
  const spent=s.essential.spent+s.lifestyle.spent+s.other.spent;
  var hero = '<section class="bh-hero" aria-labelledby="budgetHeadline"><div class="bh-band">' +
    // The section's heading (h2): the Lines, Coming up and Pots under it are h3, so the page reads in order.
    '<div class="bh-hero-top"><h2 class="bh-h" id="budgetHeadline">' + (hasLifestyle ? (p.left < 0 ? "Lifestyle over the plan" : "Left for Lifestyle") : "Spent on Lifestyle") + '</h2><span>' + escapeAttr(when) + '</span></div>' +
    '<div class="bh-hero-balance"><div>' +
    '<div class="bh-left"><b class="' + (hasLifestyle && p.left < 0 ? "over" : "") + '">' + money(hasLifestyle ? Math.abs(p.left) : p.spent) + '</b>' +
      (hasLifestyle && isNow && p.left > 0 && p.daysLeft > 0 ? '<span>≈ ' + money(p.perDay) + ' a day for ' + p.daysLeft + ' day' + (p.daysLeft === 1 ? '' : 's') + '</span>' : '') + '</div>' +
    (!hasLifestyle ? '<p class="ledger-note">Add a Lifestyle budget line to see what’s left.</p>' : '') +
    '</div>' + (isNow ? '<button type="button" class="btn btn-sm bh-log-spend" data-budget-log-spend aria-haspopup="dialog">Log spend</button>' : '') + '</div>' +
    (hasLifestyle ? '<div class="bh-spend-track' + (p.left < 0 ? ' over' : '') + '" aria-hidden="true"><span style="width:' + pct(p.spent, p.planned) + '%"></span></div>' +
      '<p class="bh-actual"><span><strong>' + money(p.spent) + '</strong> spent</span><span>' + money(p.planned) + ' planned</span></p>' : '') +
    '</div><details class="bh-breakdown"><summary><span>Monthly budget</span><span class="bh-total'+(spent>planned?' over':'')+'">'+
      money(Math.abs(planned-spent))+(spent>planned?' over':' left')+'</span></summary>'+
    '<p class="bh-month-actual"><span><strong>'+money(spent)+'</strong> spent</span><span>'+money(planned)+' planned</span></p>'+
    '<p class="bh-note">Includes Essentials, Lifestyle and unlinked spending. Excludes set-aside pots.</p>'+
    (hasLifestyle ? '<p class="bh-pace-words ' + words.cls + '">' + escapeAttr(words.text) + '</p>' + paceSvgHtml(p) : '') +
    '<div class="bh-minis">' + miniBar("Essentials", "needs", s.essential.spent, s.essential.planned) + miniBar("Lifestyle", "wants", s.lifestyle.spent, s.lifestyle.planned) + '</div>' +
    (s.other.spent > 0.5 ? '<p class="bh-note">Also spent ' + escapeAttr(isNow ? "this month" : monthPhrase(m.ym)) + ' on no budget line: <b>' + money(s.other.spent) + '</b>. See Transactions.</p>' : '') +
    '<p class="bh-note">Essentials are costs you’d still pay if money got tight. Set-aside spending comes out of its pot.</p>' +
    (m.essentials?.share == null ? '' : '<p class="bh-note">In the regular monthly plan, Essentials take <strong>' +
      Number((m.essentials.share * 100).toFixed(1)) + '%</strong> of take-home. <button type="button" class="link-btn" data-go="settings/preferences" data-go-record="needsTargetPref">Change the ' +
      m.essentials.target + '% target</button></p>') +
    '</details></section>';
  // 2. What needs you.
  const over=m.overruns || [];
  const attention=over.length ? '<details class="work-fold"><summary>Over budget · '+over.length+' active '+(over.length===1?'line':'lines')+'</summary>'+
    '<p class="work-note">Largest differences first, using each line’s billing period.</p>'+
    over.map(row=>'<button class="link-btn work-row bh-excess" type="button" data-detail="line" data-detail-id="'+escapeAttr(row.id)+'"><span>'+
      escapeAttr(row.name || "Budget line")+'</span><b>'+fmtCurrency2.format(row.amount)+' over</b></button>').join("")+'</details>' : "";
  const next=isNow && !budgetSplitUi.inboxOpen && ["settle-","expiry-","price-","pace-"]
    .map(prefix=>m.tasks?.find(task=>task.label?.startsWith("Kit · ") && task.id?.startsWith(prefix))).find(Boolean);
  const tip=next ? '<div class="bh-tip"><small>'+escapeAttr(next.label)+'</small><strong>'+escapeAttr(next.title)+
    '</strong><span>'+escapeAttr(next.detail)+'</span>'+next.control+'</div>' : "";
  var inbox = '<div class="budget-shortcuts"><button type="button" class="btn btn-sm" data-budget-jump="findBudgetLine">Find a line</button>' +
    '<button type="button" class="btn btn-sm" data-budget-jump="adjustCard">Adjust plan</button></div>' +
    attention + budgetReviewHtml(m.inbox, notices, imports, receipts,m.tasks) + costCheckInHtml(m.question, m.savedCosts) + tip;
  const related = '<nav class="bh-related" aria-label="Related Money views">' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="expenses/budget" data-go-record="findBudgetLine">Find a budget line</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="expenses/bills">Bills and calendar</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="expenses/income">Income received</button></nav>';
  // Set-aside costs and their balances.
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
  return '<div class="bh-grid">' + hero + '<div class="bh-col">' + inbox + related + '</div><div class="bh-col">' + potsHtml + '</div></div>';
}
