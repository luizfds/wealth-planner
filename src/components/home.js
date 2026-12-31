import { eventBudgetTransactions } from "../calc/eventsplits.js";
import { projectSpent, eventBudgetItems } from "../calc/projects.js";
import { loanBalance } from "../calc/property.js";
import { isActiveOn, periodsOf } from "../calc/ledger.js";
import { fmtDate } from "../lib/format.js";
import { offsetOpportunity } from "./offsetplanner.js";
import { debtSchedule, propertyReturns } from "../calc/assetreports.js";
import { holdingReturns } from "../calc/investreports.js";
import { toAudAmount, totalNetWorthValue, unconvertedHoldings } from "../calc/engine.js";
import { emergencyFund } from "../calc/emergency.js";
import { unattributedShareHoldings } from "../calc/tax.js";
import { retirementPlan } from "../calc/retirement.js";
import { retirementOdds, LIVE_TO } from "../calc/outcomes.js";
import { fireSettings } from "../calc/fire.js";
import { monthlyPriceChanges, lineKind } from "../calc/bills.js";
import { moneyDecisionAttention } from "./moneydecisions.js";
import { upcomingSplitPayment } from "../calc/purchasecheck.js";
import { homeTodoItems, attentionIconHtml } from "../lib/attention.js";
import { getNotifications } from "../lib/notifications.js";
import { lowBalanceCardHtml } from "./dailyforecast.js";
import { cashShortfallCardHtml } from "./cashshortfall.js";
import { state, onStateReplaced } from "../state.js";
import { selectedMonth, monthPhrase, isPeriodToday } from "../calc/ledger.js";
import { currentScenario } from "../calc/engine.js";
import { monthReview } from "../calc/monthreview.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { cashReservations } from "../calc/savegoals.js";
import { allocationRoom, liquidityForecast } from "../calc/liquidity.js";
import { liqUi, liquidityInputs, liquidityMoney } from "./dashboard.js";
import { budgetLineItems, loggableBudgetLineItems, transactionAccount, transactionCategory } from "./expenses-lines.js";
import { fmtCurrency0, fmtCurrency2, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { upcomingBills as calendarUpcoming, billOccurrenceKey } from "../calc/bills.js";
import { loadHomeLayout, applyHomeLayout } from "../lib/homelayout.js";
import { recordedMovement } from "../calc/nwhistory.js";
import { netWorthMovers } from "../calc/nwauto.js";
import { portfolioPerformance, portfolioWeights } from "../calc/investments.js";
import { addDays, weekRecap, showWeekRecap, KEEP_WEEKS } from "../calc/weekrecap.js";
import { spendingTransactions } from "../calc/propertymoney.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { adviceFor } from "../calc/advice.js";
import { partAllows } from "../calc/parts.js";
import { emptyStateHtml } from "../lib/empty.js";
import { todayCashModel, todayVerdictHtml } from "./todayverdict.js";
import { habitPromptHtml, savedHabitsHtml } from "./spendinghabits.js";
import { keepUi } from "../lib/keepui.js";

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
// Bills expected in the next `days` days (and unpaid ones from the last week) — v3.94.1: the bills
// calendar's own reading (calc/bills.js upcomingBills), so ended lines, spending budgets, bills on
// a card and bills that stopped aren't flagged here while the calendar leaves them out.
export function upcomingBills(items, transactions, today, days){
  return calendarUpcoming(items, transactions, today, days, state);
}

// The to-do list: each { text, go, sub?, tone } where `go` is a page and `sub` its tab.
// #305: Home's To do is the first few items of the one list (lib/attention.js) — the bell shows all of it, in
// the same words. It used to be built here, by its own rules, and disagreed with the bell.
const PRIMARY_TASKS = 3;
const OTHER_TASKS = 4;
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
  return late.length + todos.filter(t => isUrgentToday(t, today)).length;
}
function groupedBillKeys(todos){ return new Set(todos.flatMap(t => t.entries || [])); }
function isUrgentToday(task, today){
  return task.severity === "bad" ||
    (task.action === "catchup" && task.entries?.some(key => key.slice(-10) < today));
}
function isTodayAction(task, today){
  return task.severity === "bad" || task.action === "autopay" || task.action === "catchup" || task.type === "txreview" ||
    (task.type === "purchasebill" && task.date <= today);
}
function todayList(rows){
  return rows.length ? '<ul class="home-list today-action-list">' + rows.join("") + '</ul>' : "";
}
function todoRow(t, today){
  if(t.type === "txreview"){
    const subtitle = t.count ? t.count + ' new to review' : t.title;
    return '<li><button type="button" class="home-todo-btn" data-txr-open>' + attentionIconHtml(t) +
      '<span class="home-todo-title">Imported transactions<small class="home-todo-detail">' +
      escapeAttr(subtitle) + '</small></span><span class="home-todo-action">Review</span></button></li>';
  }
  const urgent = isUrgentToday(t, today);
  const tone = urgent ? "bad" : t.action === "autopay" && t.severity === "warn" ? "warn" : "";
  const action = t.actionLabel || (t.action === "catchup" ? "Review" : t.action === "autopay" ? "Confirm" : "");
  let detail = t.actionLabel ? t.detail : urgent ? "Urgent" : "";
  if(t.subject && t.action === "catchup"){
    const overdue = t.entries?.filter(key => key.slice(-10) < today).length || 0;
    detail = t.count > 1 ? t.count + ' to confirm' + (overdue ? ' · ' + overdue + ' overdue' : '')
      : urgent ? "Overdue payment to confirm" : "Payment to confirm";
  }
  if(t.subject && t.action === "autopay"){
    detail = fmtCurrency2.format(t.amount) + " · Scheduled " + (t.date === today ? "today" : shortDate(t.date, today));
  }
  const icon = attentionIconHtml({ ...t, tone:urgent ? "urgent" : tone === "warn" ? "todo" : "reminder" });
  return '<li><button type="button" class="home-todo-btn ' + tone + '"' + todoAttrs(t) +
    '>' + icon + '<span class="home-todo-title">' + escapeAttr(t.subject || t.title) +
    (detail ? '<small class="home-todo-detail">' + escapeAttr(detail) + '</small>' : '') + '</span>' +
    (action ? '<span class="home-todo-action">' + escapeAttr(action) + '</span>' : '<span aria-hidden="true">›</span>') + '</button></li>';
}
function todoAttrs(n){
  return ' data-notif-id="' + escapeAttr(n.id) + '" data-notif-page="' + escapeAttr(n.page) + '"' + (n.sub ? ' data-notif-sub="' + escapeAttr(n.sub) + '"' : '') +
    (n.action ? ' data-notif-action="' + escapeAttr(n.action) + '"' : '') + (n.fy != null ? ' data-notif-fy="' + escapeAttr(String(n.fy)) + '"' : '') +
    (n.line ? ' data-notif-line="' + escapeAttr(n.line) + '" data-notif-due="' + escapeAttr(n.due || "") + '"' : '');
}

function homeMonthReview(today, items){
  return monthReview(selectedMonth(today), {
    accountOf: transactionAccount, categoryOf: transactionCategory, today,
    items: items || budgetLineItems(currentScenario())
  });
}

export function keptMonthFigure(today = localDateStr(), review = homeMonthReview(today)){
  const title = review.ym === today.slice(0, 7) ? "Kept this month" : "Kept in " + review.label;
  const hasIncome = review.incomeReceived !== 0 || review.income.some(line => line.rows.length);
  const hasSetAsides = review.reserveRows.length > 0 || review.reserveSpent > 0;
  const expected = review.payStillToCome > 0 ? money(review.payStillToCome) + " pay still expected" : "";
  const context = !hasIncome ? "No income logged yet" : hasSetAsides ? "Before set-asides" : "";
  const rows = [
    { label: "Money received", value: money(review.incomeReceived) },
    { label: "Monthly spending", value: money(review.spent) }
  ];
  if(review.extraReceived) rows.push({label:"Included irregular receipts",value:money(review.extraReceived),reference:true});
  if(hasSetAsides) rows.push({ label: "Set-aside spending", value: money(review.reserveSpent), reference: true });
  if(expected) rows.push({ label: "Pay still expected", value: money(review.payStillToCome), reference: true });
  return {
    title, label: review.label, value: hasIncome ? money(review.incomeReceived - review.spent) : "—",
    context: [context, expected].filter(Boolean).join(" · ") || "Received less spending", hasIncome, rows,
    note: !hasIncome ? "Log received income to see what you kept." :
      hasSetAsides ? "Set-aside spending is tracked against its annual budget." : ""
  };
}

const firstLow=new Map();
onStateReplaced(()=>firstLow.clear());
function outlookHtml(today, input, f){
  const account=todayCashModel(today);
  const payday=todayVerdictHtml(today,account);
  if(!state.income.length && !state.shared.length) return payday;
  if(input?.startCash==null || !f?.lowest) return payday;
  const prefs=loadHomeLayout();
  const horizon=prefs.outlookMonths || 12;
  if(horizon!==12) f=liquidityForecast({...input,months:input.months.slice(0,horizon)});
  const goals=cashReservations();
  const low=f.lowest.balance;
  const when=f.lowest.now?"Today":"End of "+MONTHS[f.lowest.month-1]+" "+f.lowest.year;
  const {room,events,overlap}=allocationRoom(f,goals);
  const key=horizon+"-"+String(liqUi.stress);
  if(room!=null && !firstLow.has(key)) firstLow.set(key,low);
  const change=low-firstLow.get(key);
  const unknown=room==null;
  const title=low<0?"Cash shortfall ahead":unknown?"Review your outlook":room<0?"Reserves under pressure":"Household outlook";
  const target=goals.unresolved?'data-home-go="plan" data-home-sub="goals"':
    'data-home-go="plan" data-home-sub="scenarios" data-home-scroll="#cashFlowForecastPanel" data-home-cash-breakdown';
  const reason=goals.unresolved?"Check how savings are shared between goals.":f.missing[0] ||
    (unknown?"Check settlement and reserve assumptions.":room<0?liquidityMoney(-room)+" below protected cash":
    liquidityMoney(room)+" above protected cash");
  return '<section class="home-card today-verdict household-outlook" data-home-card="outlook" data-tone="'+
    (low<0 || room<0 ? "warn":"quiet")+'"><div><p class="forecast-scope">Household · '+horizon+' months'+
    (liqUi.stress?' · Rates +'+escapeAttr(String(liqUi.stress))+' pp':'')+'</p><h2>'+title+'</h2>'+
    '<p class="home-note">Lowest cash and offsets · '+escapeAttr(when)+'</p><strong class="outlook-low">'+liquidityMoney(low)+'</strong>'+
    '<p class="home-note">'+escapeAttr(reason)+'</p></div>'+
    (!unknown && Math.abs(change)>=500?'<p class="home-note">Projected low '+liquidityMoney(Math.abs(change))+(change>0?' higher':' lower')+' since opening this view.</p>':'')+
    '<button type="button" class="btn'+(account.tone==="good"?" btn-primary":"")+'" '+target+'>'+(goals.unresolved?'Review goals':'Explore forecast')+'</button>'+
    '<details class="outlook-details"><summary>Protected cash &amp; settings</summary><p>Emergency reserve · '+(f.reserveTarget==null?"Not set":liquidityMoney(f.reserveTarget))+
    '</p><p>Reserved for goals · '+liquidityMoney(goals.total)+(overlap?' · '+liquidityMoney(overlap)+' already protected':'')+'</p><p>Settlement and buying costs · '+liquidityMoney(f.earmarked)+
    '</p><p class="home-note">Event payments · '+liquidityMoney(events)+'</p><p class="home-note">Uses the lower of forecast cash and current cash after buying costs and event payments, then subtracts reserves. Check individual accounts before moving money.</p>'+
    '<label class="work-filter">Forecast horizon<select class="field-control" data-home-horizon>'+
    [3,6,12].map(n=>'<option value="'+n+'"'+(n===horizon?' selected':'')+'>'+n+' months</option>').join("")+
    '</select></label><label class="payday-option"><input type="checkbox" data-home-payday'+(prefs.paydayOpen?' checked':'')+'> Expand payday details</label></details></section>'+
    (account.tone==="good"?'<details class="outlook-payday"'+(prefs.paydayOpen?' open':'')+'><summary>Account through payday</summary>'+payday+'</details>':payday);
}

function lowHouseholdCash(inputs,forecast){
  if(!state.income.length && !state.shared.length) return { context: "Add income and expenses to see the forecast" };
  if(inputs?.startCash == null || !forecast?.lowest) return { context: "Add a cash or offset balance" };
  const { lowest, events } = forecast;
  const when = lowest.now ? "Today" : "End of " + MONTHS[lowest.month - 1] + " " + lowest.year;
  return {
    value: liquidityMoney(lowest.balance), negative: lowest.balance < 0,
    context: [when, events.length ? "Settlement included" : "", liqUi.stress ? "Rates up " + liqUi.stress + (liqUi.stress === 1 ? " point" : " points") : ""]
      .filter(Boolean).join(" · ")
  };
}

// Recompute from the same household and forecast when the user expands the detail.
export function householdHealth(today=localDateStr()){
  const review=homeMonthReview(today);
  const inputs=state.income.length || state.shared.length ? liquidityInputs(monthlyCashFlowForecast(12).months) : null;
  const forecast=inputs?.startCash==null ? null : liquidityForecast(inputs);
  const fx=unconvertedHoldings().length;
  const rows=[];
  const add=(label,value,note,go,record="")=>rows.push('<button type="button" class="link-btn" data-go="'+go+'"'+
    (record?' data-go-record="'+record+'"':'')+'><span>'+escapeAttr(label)+'</span><b>'+escapeAttr(value)+
    '</b><small>'+escapeAttr(note)+'</small></button>');

  const net=fx?null:totalNetWorthValue();
  add("Net worth",net==null?"Check rates":money(net),fx?"Missing currency conversion":"Assets and equity less other debts","networth");
  const room=forecast && !fx ? allocationRoom(forecast,cashReservations()).room:null;
  add("After reserves",room==null?"Check inputs":money(room),"12-month cash outlook after commitments and protected savings","plan/scenarios","cashFlowForecastPanel");
  const ef=emergencyFund({today});
  add("Emergency cover",fx || ef.coveredMonths==null?"Check inputs":ef.coveredMonths.toFixed(1)+" months",
    "Cash and offsets before commitments · target "+ef.months+" months","plan/goals","emergencyBody");
  const loans=debtSchedule(state.properties,[],{today}).rows;
  if(loans.length) add("Loan payments",money(loans.reduce((n,r)=>n+r.monthly,0))+"/mo","Scheduled property repayments","properties","propertyOverview");
  const rentals=propertyReturns(state.properties,{today}).filter(p=>p.ip);
  if(rentals.length) add("Rental cash flow",money(rentals.reduce((n,p)=>n+p.afterRepay,0))+"/yr","After loan repayments, before tax","properties","propertyOverview");
  if(state.assets.some(a=>a.category==="Shares")){
    const holdings=holdingReturns(state.assets,{today,toAud:toAudAmount,benchmark:state.benchmark});
    const top=portfolioWeights(portfolioPerformance(state.assets))[0];
    const complete=!fx && holdings.rows.every(r=>!r.value || r.since);
    const annual=complete?holdings.total.annual:null;
    add("Share return",annual==null?"Check history":(annual*100).toFixed(1)+"% p.a.",
      annual==null?"Check dates, cost history and exchange rates":"Money-weighted, including recorded distributions","assets/Shares");
    if(top && !fx && holdings.total.value>0) add("Largest holding",Math.round(100*top.share)+"%",top.name+" · share of portfolio by value","assets/Shares");
  }
  const plan=!fx && retirementPlan({},fireSettings(today));
  const odds=plan.run && retirementOdds(plan.age,plan.inputs,{projection:state.projection});
  add("Retirement",odds?Math.round(odds.chance*100)+"%":"Check inputs",odds?"Stopping at "+plan.age+" · simulations lasting to "+LIVE_TO+" with saved settings":"Review age and assumptions","plan/retirement","retirementBody");
  const owners=unattributedShareHoldings(today).length;
  add("Tax",owners?owners+" unassigned":"View estimate",owners?"Assign investment owners before relying on tax estimates":"Review ownership, deductions and tax dates","tax/year","taxActions");
  add("Household checks",String(review.checks.length),"Data issues needing attention","dashboard/review","checksCard");
  if(review.incomeReceived>0) add("Recorded savings",Math.round(100*(review.incomeReceived-review.spent-review.reserveSpent)/review.incomeReceived)+"%",
    review.label+" · after set-aside spending, based on entries so far","dashboard/review","monthReviewBody");
  return rows.join("");
}

export function householdSnapshot(today){
  if(unconvertedHoldings().length) return null;
  const loans=state.properties.flatMap(p=>p.loans || []).reduce((n,l)=>n+loanBalance(l,today),0);
  const events=[...state.projects,...state.trips].filter(e=>!e.archived && e.items?.length);
  const committed=events.reduce((n,e)=>n+eventBudgetItems(e,state.transactions,0).open.filter(r=>r.item.stage==="committed")
    .reduce((sum,r)=>sum+r.remaining,0),0)/100;
  const bills=state.shared.filter(l=>!l.computed && isActiveOn(l,today) && lineKind(l,state.transactions.filter(t=>t.linkedExpenseId===l.id))==="bill")
    .reduce((n,l)=>n+periodsOf(Number(l.amount)||0,l.freq).yearly,0);
  const values=[totalNetWorthValue(),loans,committed,bills].map(v=>Math.round(v*100)/100);
  return values.every(Number.isFinite)?{date:today,net:values[0],loans:values[1],committed:values[2],bills:values[3]}:null;
}

function changeReview(today){
  const saved=state.reviewPreferences?.baseline;
  const current=householdSnapshot(today);
  const fields=[["net","Net worth","networth"],["loans","Property loans","properties"],["committed","Committed items outstanding","expenses/trips"],["bills","Annual shared bills","expenses/bills"]];
  const changes=saved && current?fields.filter(([key])=>Math.round(current[key]*100)!==Math.round(saved[key]*100)):[];
  const title=saved?"Since "+fmtDate(saved.date,{year:true})+(current?" · "+changes.length+" changed":""):"Track household changes";
  return '<details class="work-fold household-health"><summary>'+escapeAttr(title)+'</summary>'+
    (!current?'<p class="work-note">Check exchange rates and balances before comparing.</p>':
      (saved?(changes.map(([key,label,go])=>{
        const delta=current[key]-saved[key];
        return '<button class="link-btn" type="button" data-go="'+go+'"><span>'+label+'</span><b>'+
          (delta>0?"+":"")+fmtCurrency2.format(delta)+'</b><small>'+fmtCurrency2.format(saved[key])+' → '+fmtCurrency2.format(current[key])+'</small></button>';
      }).join("") || '<p>No changes to these four totals.</p>'):"")+
      '<p class="work-note">Compare net worth, property debt, unpaid committed items and annual shared bills. These totals overlap. Your comparison stays with household data, including sync and backups, until you replace or remove it.</p>'+
      '<button type="button" class="link-btn" data-store-snapshot>'+(saved?'Compare from today instead':'Save today’s totals')+'</button>')+
    '<button type="button" class="link-btn" data-go="settings/preferences" data-go-record="reviewPreferences">Manage comparison and Kit</button></details>';
}

function householdPositionHtml(review, today, inputs, forecast){
  const kept = keptMonthFigure(today, review);
  const cash = lowHouseholdCash(inputs,forecast);
  const row = (title, figure, attrs) => '<li><button type="button" ' + attrs + '>' +
    '<span><strong>' + escapeAttr(title) + '</strong><small>' + escapeAttr(figure.context) + '</small></span>' +
    '<b' + (figure.negative ? ' class="is-negative"' : '') + '>' + escapeAttr(figure.value || "—") + '</b></button></li>';
  return '<ul class="home-position" aria-label="Household figures">' +
    row(kept.title, kept, 'data-home-kept aria-haspopup="dialog"') +
    row("Lowest household cash over 12 months", cash,
      'data-home-go="plan" data-home-sub="scenarios" data-home-scroll="#cashFlowForecastPanel" data-home-cash-breakdown') +
    '</ul><details class="work-fold household-health"><summary>Financial health</summary><div></div></details>'+changeReview(today);
}

function homeSummaryParts(today, opts){
  today = today || localDateStr();
  opts = opts || {};
  var ym = selectedMonth(today);
  // Planned against the household as it is (Current situation), not whichever scenario is selected.
  var r = homeMonthReview(today, opts.items);
  var mp = monthPhrase(ym);
  // Spent against planned, tinted by pace: within the month's share gone is on track, a little over is a warning.
  var gone = monthGone(ym, today), pace = r.plannedSpend > 0 ? r.spent / r.plannedSpend : 0;
  var spendTone = r.spent > r.plannedSpend && r.plannedSpend > 0 ? "bad" : pace <= (gone != null ? gone : 1) + 0.05 ? "good" : pace <= (gone != null ? gone : 1) + 0.2 ? "warn" : "bad";
  var monthCard = '<div class="home-month" data-home-card="month"><span class="home-k">' + (mp === "this month" ? "This month" : escapeAttr(r.label)) + ' <small class="home-k-sub">' + r.transactions + ' transaction' + (r.transactions === 1 ? "" : "s") + ' logged</small></span>' +
    meterHtml("Spent", r.spent, r.plannedSpend, spendTone, gone) +
    // The follow-up review: Transactions' total counts what pots paid for; this doesn't (a pot is judged over its year) —
    // so it says what it left out, and the two figures add up.
    (r.reserveSpent > 0.5 ? '<p class="home-note home-pots">Plus ' + fmtCurrency0.format(Math.round(r.reserveSpent)) + ' paid from set-aside pots — they\'re judged over their year, not this month.</p>' : '') +
    meterHtml("Received", r.regularReceived ?? r.incomeReceived, r.incomePlanned, "in", null) +
    (r.extraReceived?'<p class="home-note">Also received · '+money(r.extraReceived)+' irregular income</p>':'') +
    (r.missingIncome ? '<p class="home-note">' + r.missingIncome + ' income line' + (r.missingIncome === 1 ? " hasn't" : "s haven't") + ' been logged ' + escapeAttr(mp) + '.</p>' : '');
  var monthLink = '<button type="button" class="link-btn home-link" data-home-go="expenses" data-home-sub="spending">See spending →</button>';

  // #309 (pages.md §4): a month with no pay, no budget and nothing logged says so, with the first step — not six $0s.
  var monthEmpty = !r.income.length && !r.incomePlanned && !r.plannedSpend && !r.transactions && !r.spent && !r.incomeReceived;
  if(monthEmpty) monthCard = '<div class="home-month is-empty" data-home-card="month"><span class="home-k">' + (mp === "this month" ? "This month" : escapeAttr(r.label)) + '</span>' +
    emptyStateHtml("Nothing planned or logged yet — the month fills in from your pay and your budget.", { go: "expenses/income", label: "Go to Income →", className: "home-note" }) + '</div>';
  else monthCard += monthLink + '</div>';

  // Budget lines including computed mortgage repayments (T-4): a mortgage is the household's
  // largest monthly outgoing and belongs in Needs you like any other bill.
  var bills = upcomingBills(opts.items || budgetLineItems(currentScenario()), state.transactions, today, 14);
  var tasks = (opts.todos || homeTodos()).filter(t => opts.autoPay !== false || t.action !== "autopay");
  var grouped = groupedBillKeys(tasks);
  var soon = bills.filter(b => b.days <= 7 && !grouped.has(billOccurrenceKey(b)));
  var later = bills.filter(b => b.days > 7).length;
  var billRow = function(b){
    const elapsed = Math.abs(b.days);
    const when = b.days < 0 ? elapsed + ' day' + (elapsed === 1 ? '' : 's') + ' overdue' : b.days === 0 ? 'Due today' : b.days === 1 ? 'Tomorrow' : '';
    const status = [b.paidAmount ? "Part-paid" : "", when].filter(Boolean).join(" · ");
    const amount = b.paidAmount && !Number.isInteger(b.amount) ? fmtCurrency2.format(b.amount) : money(b.amount);
    const tone = b.days < 0 ? "bad" : b.days === 0 ? "warn" : "";
    const date = shortDate(b.due, today);
    const chip = '<b>' + Number(b.due.slice(8, 10)) + '</b><small>' + MONTHS[Number(b.due.slice(5, 7)) - 1] + '</small>';
    var paid = b.card || b.agent || b.computed ? '' : '<button type="button" class="home-bill-paid" data-review-bill="' +
      escapeAttr(billOccurrenceKey(b)) + '" aria-label="Review ' + escapeAttr(b.what) + '">Review</button>';
    return '<li class="today-bill-row" data-today-bill="' + escapeAttr(billOccurrenceKey(b)) + '"><time class="home-date ' + tone + '" datetime="' +
      escapeAttr(b.due) + '"><span aria-hidden="true">' + chip + '</span><span class="visually-hidden">' + escapeAttr(date) + '</span></time>' +
      '<div class="today-bill-title"><span class="home-bill-name">' + escapeAttr(b.what) + '</span>' +
      (status ? '<small class="' + tone + '">' + status + '</small>' : '') + '</div><b>' + amount + '</b>' + paid + '</li>';
  };
  var due = soon.filter(b => b.days <= 0);
  var coming = soon.filter(b => b.days > 0);
  const late = due.filter(b => b.days < 0);
  const urgent = tasks.filter(t => isUrgentToday(t, today));
  const current = tasks.filter(t => !urgent.includes(t) && isTodayAction(t, today));
  const renderTodo = task => todoRow(task, today);
  const actionRows = late.map(billRow).concat(urgent.map(renderTodo), due.filter(b => b.days === 0).map(billRow),
    current.filter(t => t.type !== "txreview").map(renderTodo), current.filter(t => t.type === "txreview").map(renderTodo));
  const decision = moneyDecisionAttention(today);
  if(decision) actionRows.push('<li><button type="button" class="home-todo-btn" data-open-money-decision="' +
    escapeAttr(decision.saved.id) + '"><span><strong>Review a saved money decision</strong><small>' +
    escapeAttr(decision.message) + '</small></span><span aria-hidden="true">›</span></button></li>');
  const other = tasks.filter(t => !isTodayAction(t, today));
  const more = actionRows.slice(PRIMARY_TASKS);
  const moreLabel = [
    more.length ? more.length + ' more action' + (more.length === 1 ? '' : 's') : '',
    other.length ? other.length + ' other task' + (other.length === 1 ? '' : 's') : ''
  ].filter(Boolean).join(' · ');
  const todayActions = todayList(actionRows.slice(0, PRIMARY_TASKS));
  const moreActions = todayList(more);
  const otherTasks = todayList(other.slice(0, OTHER_TASKS).map(renderTodo));
  const needsCard = '<section class="home-card home-needs" data-home-card="needs" aria-labelledby="homeNeedsHeading">' +
    '<h2 class="home-k" id="homeNeedsHeading" tabindex="-1">Needs you' +
    (actionRows.length ? ' <span class="home-count' + (late.length || urgent.length ? ' needs-urgent' : '') + '">' +
      actionRows.length + '<span class="visually-hidden"> ' + (actionRows.length === 1 ? 'action' : 'actions') + '</span></span>' : '') + '</h2>' +
    (todayActions || emptyStateHtml("Nothing needs action today.", { done: true, className: "home-note" })) +
    (moreLabel ? '<details class="home-other-tasks"><summary>' + moreLabel + '</summary>' + moreActions +
      (moreActions && otherTasks ? '<h3 class="today-other-label">Other tasks</h3>' : '') + otherTasks +
      (other.length > OTHER_TASKS ? '<button type="button" class="link-btn home-todo-all" data-open-bell>All notifications</button>' : '') +
      '</details>' : '') + '<button class="link-btn home-todo-all" data-review-all>Open review inbox →</button></section>';
  const upcomingPurchase = upcomingSplitPayment(state, today);
  const paymentRow = upcomingPurchase ? '<div class="home-position home-planned-payment"><button type="button" data-go="plan" data-go-record="scheduled-purchase-' +
    escapeAttr(upcomingPurchase.project.id) + '"><span><strong>' + escapeAttr(upcomingPurchase.what) + '</strong><small>' +
    (upcomingPurchase.date < today ? 'Overdue · ' : 'Scheduled · ') + escapeAttr(shortDate(upcomingPurchase.date,today)) +
    '</small></span><b>' + fmtCurrency2.format(-upcomingPurchase.amount) + '</b></button></div>' : '';
  var comingCard = '<div class="home-card home-needs home-coming" data-home-card="coming"><div class="home-card-heading">' +
    '<h2 class="home-k">' + (upcomingPurchase ? 'Upcoming payments' : 'Upcoming bills') + '</h2><small>Next 7 days</small></div>' +
    (coming.length ? todayList(coming.slice(0, 2).map(billRow))
      : upcomingPurchase ? '' : '<p class="home-note">No more bills due this week.</p>') + paymentRow +
    '<button type="button" class="link-btn home-link" data-home-go="expenses" data-home-sub="bills">' +
    (later || coming.length > 2 ? 'See all upcoming bills' : 'Bills calendar') + '</button></div>';

  const shortfall = opts.lowBalance === false ? "" : cashShortfallCardHtml(today) || lowBalanceCardHtml(today);
  const habitItems = opts.items || budgetLineItems(currentScenario());
  const period = isPeriodToday() ? "" : '<p class="home-period-note">Cash and balances are always as of today.</p>';
  const inputs=state.income.length || state.shared.length ? liquidityInputs(monthlyCashFlowForecast(12).months) : null;
  const forecast=inputs?.startCash==null ? null : liquidityForecast(inputs);
  const room=forecast?allocationRoom(forecast,cashReservations()).room:null;
  const opportunity=opportunityList(today,habitItems,room);
  return {
    daily: outlookHtml(today,inputs,forecast) + shortfall + '<div class="home-grid">' + needsCard + comingCard + '</div>' + habitPromptHtml(today, habitItems)+opportunity,
    snapshot: (opts.position === false ? '' : householdPositionHtml(r, today, inputs, forecast)) + period + monthCard + savedHabitsHtml(today, habitItems) +
      (opts.yearReview === false ? '' : yearReviewCardHtml(opts.notifications)) +
      (opts.week === false ? '' : weekCardHtml(today,null,room))
  };
}

export function homeSummaryHtml(today, opts){
  const { daily, snapshot } = homeSummaryParts(today, opts);
  return daily + snapshot;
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

export function renderHomeSummary(){
  if(typeof document === "undefined") return;
  const { daily, snapshot } = homeSummaryParts(undefined, { position: document.getElementById("homePlanningDetails").open });
  keepUi(() => {
    document.getElementById("homeDaily").innerHTML = daily;
    document.getElementById("homeSnapshot").innerHTML = snapshot;
    applyHomeLayout();
  });
}

// ---------------- Your week (v3.166.0, item 196) — calc/weekrecap.js decides ----------------
// Session-only: which week is on screen.
export var weekView = { back: 0 };
// The one notice: the most pressing thing to act on, as Insights orders them.
function weekNotice(today){
  var items;
  try { items = adviceFor({ today: today }); } catch(e){ items = []; }
  return items.filter(function(a){ return !a.scenario && a.kind !== "good" && partAllows(a.id, state); })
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
export function weeklyPosition(w,today,room){
  const fx=unconvertedHoldings().length;
  const move=!fx && recordedMovement(addDays(w.start,-1),w.end,today);
  const main=move?.opening && netWorthMovers(move.opening.parts,move.closing.parts)[0];
  const signed=value=>(value>0?"+":"")+money(value);
  const description=move?.opening?"Net worth "+signed(move.change):"Check net worth history";
  const evidence=main?"Largest recorded movement · "+main.label+" "+signed(main.change):
    fx?"Missing exchange rates":move?.opening?"No major recorded movements":"A full week of balance history is needed.";
  return '<div class="work-fold weekly-position"><button class="link-btn work-link" type="button" data-go="networth">'+
    escapeAttr(description)+'</button><small>'+escapeAttr(evidence)+'</small>'+
    (!w.back && !fx && Number.isFinite(room)?'<button class="link-btn work-link" type="button" data-go="plan/scenarios" data-go-record="cashFlowForecastPanel">'+
      'Today · '+money(room)+' after commitments and reserves</button><small>Based on the 12-month forecast</small>':'')+'</div>';
}

export function weekCardHtml(today, recap, room){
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
  return '<section class="home-week" data-home-card="week">' +
    '<details class="wk-details"><summary><span><strong>Weekly recap · Kit</strong><small class="wk-range">' + range +
    '</small></span><b class="wk-total">' + money(w.spent) + ' spent</b></summary>' +
    '<div class="wk-head"><span class="wk-k">Choose a week</span>' +
      '<span class="wk-nav"><button type="button" class="icon-btn" data-wk-step="1" aria-label="The week before"' + (w.back >= KEEP_WEEKS - 1 ? ' disabled' : '') + '>‹</button>' +
      '<button type="button" class="icon-btn" data-wk-step="-1" aria-label="The week after"' + (w.back ? '' : ' disabled') + '>›</button>' +
      '<button type="button" class="icon-btn" data-wk-dismiss aria-label="Dismiss weekly recap">✕</button></span></div>' +
    weeklyPosition(w,today,room)+
    '<div class="wk-body"><div class="wk-part wk-spent"><span>' + w.count + ' transaction' + (w.count === 1 ? '' : 's') + '</span>' + vs +
      '<button type="button" class="link-btn home-link" data-sv data-sv-direction="out" data-sv-from="' + w.start + '" data-sv-to="' + w.end + '">See this week in Transactions</button></div>' +
      biggest + '</div>' +
    (foot ? '<div class="wk-foot">' + foot + '</div>' : '') + '</details></section>';
}

function opportunityList(today,lines,room){
  const prefs=state.reviewPreferences || {};
  if(prefs.priority==="quiet") return "";
  const options=[];
  for(const c of monthlyPriceChanges(lines,state.transactions,today)){
    if(c.annual<60) continue;
    if(Number(c.line.amount)>=c.latest || state.offsetPlanning?.decisions?.["bill:"+c.line.id+":"+c.date]) continue;
    options.push({type:"bills",score:c.annual,confidence:2,key:["bill",c.line.id,c.previous,c.latest],
      title:c.line.what+" increased",detail:"Recorded · "+fmtCurrency2.format(c.previous)+" → "+fmtCurrency2.format(c.latest)+
        ". If repeated each month, that adds "+fmtCurrency2.format(c.annual)+" a year. Two earlier payments agreed. Check whether the increase is permanent.",
      action:'<button type="button" class="link-btn work-link" data-detail="line" data-detail-id="'+escapeAttr(c.line.id)+'">Check the bill and budget</button>'});
  }
  const offset=liqUi.stress || unconvertedHoldings().length ? null : offsetOpportunity(today,room);
  if(offset) options.push({type:"offset",score:offset.plan.net,confidence:1,key:["offset",offset.id,Math.round(offset.plan.net/10)],
    title:"Compare offset savings of "+money(offset.plan.net),detail:"Estimate · "+offset.detail+" Depends on future balances and rates.",
    action:'<button type="button" class="link-btn work-link" data-go="assets/Offsets" data-go-record="offsetPlannerTitle" data-offset-review="'+escapeAttr(offset.id)+'">Check rates and timing</button>'});
  for(const p of state.projects){
    if(p.archived || !(p.budget>0) || !p.items?.some(i=>i.stage==="committed")) continue;
    const rows=eventBudgetTransactions(state,p);
    const spent=projectSpent(p,rows);
    const held=eventBudgetItems(p,rows,spent).open.reduce((s,r)=>s+(r.item.stage==="committed"?r.remaining:0),0)/100;
    const free=Math.round((p.budget-spent-held)*100)/100;
    if(!held || free>p.budget*.2) continue;
    options.push({type:"event",score:0,confidence:3,gap:Math.max(0,-free),key:["event",p.id,Math.round(free/10),Math.round(held/10)],
      title:p.name+" · "+fmtCurrency2.format(Math.abs(free))+(free<0?" over budget":" uncommitted"),
      detail:"Calculated · "+fmtCurrency2.format(p.budget)+" budget less "+fmtCurrency2.format(spent)+" spent and "+fmtCurrency2.format(held)+" still committed. Based on recorded items.",
      action:'<button type="button" class="link-btn work-link" data-go="expenses/trips" data-go-record="event-budget-'+escapeAttr(p.id)+'">Review purchases</button>'});
  }
  const missing=unattributedShareHoldings(today);
  if(missing.length) options.push({type:"tax",score:0,confidence:3,key:["owners",...missing.map(a=>a.id || a.symbol).sort()],
    title:"Check investment ownership",detail:missing.length+" holdings require ownership details. Distributions and franking credits may be missing from individual tax estimates.",
    action:'<button type="button" class="link-btn work-link" data-go="tax/year" data-go-record="taxActions">Review tax ownership</button>'});
  if(!unconvertedHoldings().length){
    const weights=portfolioWeights(portfolioPerformance(state.assets));
    const first=weights[0];
    if(first && first.share>=.5 && weights.length>1) options.push({type:"mix",score:0,confidence:3,
      key:["mix",first.name,Math.floor(first.share*20)],title:first.name+" is "+Math.round(first.share*100)+"% of your shares",
      detail:"By recorded market value. A diversified fund can hold many securities. Check its underlying exposure before changing your allocation.",
      action:'<button type="button" class="link-btn work-link" data-go="assets/Shares">Review portfolio mix</button>'});
  }
  if(!options.length && room>0 && !unconvertedHoldings().length){
    options.push({type:"cash",score:0,confidence:1,key:["cash",Math.round(room/100)],
      title:"Compare spare cash",detail:"Up to "+liquidityMoney(room)+" above protected cash in the 12-month model. Check access and account timing before moving money.",
      action:'<button class="link-btn work-link" data-compare-spare="'+Math.floor(room*100)/100+'">Compare options</button>'});
  }
  const ranked=rankOpportunities(options,prefs);
  if(!ranked.length) return "";
  return '<section class="home-card kit-options"><h2 class="section-title">Financial opportunities</h2>'+ranked.map(o=>
    '<details class="work-fold"><summary>'+escapeAttr(o.title)+'</summary><p class="home-note">'+escapeAttr(o.detail)+'</p>'+
    '<small>Confidence · '+["","Model dependent","Recent pattern","Recorded figures"][o.confidence]+'</small><div>'+o.action+
    '<button type="button" class="link-btn work-link" data-hide-opportunity="'+escapeAttr(JSON.stringify(o.key))+'">Dismiss</button></div></details>').join("")+'</section>';
}

export function rankOpportunities(options,prefs){
  const preferred=o=>Number(!!prefs.priority && o.type===prefs.priority);
  return options.filter(o=>!prefs.hidden?.includes(JSON.stringify(o.key))).sort((a,b)=>
    (b.gap||0)-(a.gap||0) || preferred(b)-preferred(a) || b.score-a.score || b.confidence-a.confidence).slice(0,3);
}
