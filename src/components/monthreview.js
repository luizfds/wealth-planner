import { recordedMovement } from "../calc/nwhistory.js";
import { netWorthMovers } from "../calc/nwauto.js";
import { bankBalanceReview, monthReview, reviewMonth, shiftMonth, monthBounds } from "../calc/monthreview.js";
import { accountBalance } from "../calc/accounts.js";
import { state } from "../state.js";
import { periodSelection, isPeriodToday, selectedMonth } from "../calc/ledger.js";
import { transactionAccount, transactionCategory } from "./expenses-lines.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "../lib/format.js";
import { fieldHtml } from "../lib/field.js";
import { keepUi } from "../lib/keepui.js";
import { escapeAttr } from "../lib/html.js";
import { planProgress } from "../calc/planprogress.js";
import { planStepWanted, planProgressHtml } from "./planprogress.js";
import { reviewCount, transactionReviewTitle } from "./reviewqueue.js";

// ---------------- Home → Review (v3.54.0) ----------------
// calc/monthreview.js gathers the month; this lays it out as four numbered parts, each saying
// what's done and what's missing, with a button to the place that fixes it.
var shownMonth = null;
// A month picked in the header's period wins over the default (last month until it's reviewed).
export function reviewMonthShown(){ return shownMonth || periodSelection().month || (isPeriodToday() ? reviewMonth() : selectedMonth()); }
export function setReviewMonth(ym){ shownMonth = ym; }
export function stepReviewMonth(n){ shownMonth = shiftMonth(reviewMonthShown(), n); }

function money(n){ return fmtCurrency0.format(Number(n) || 0); }

// ---------------- The guided review (v3.58.0) ----------------
// The four-part page read as a wall of numbers — everything at once, in boxes, with no sense of
// where to start or when you were done. Now it's one plain question at a time with a progress bar:
// money in, card statements, balances, anything to fix, and the month against the plan last (the
// summary only means something once the first four are answered). A short explanation shows the
// first time, before any review has been marked done.
var STEPS = [
  { key: "income", label:"Income", title: "Did the money you expected arrive?" },
  { key: "cards", label:"Cards", title: "Do your card statements match?" },
  { key: "balances", label:"Balances", title: "Are your account balances current?" },
  { key: "checks", label:"Checks", title: "What needs a look?" },
  { key: "summary", label:"Summary", title: "How did the month go?" }
];
// #400: with the plan check-in on and a planned goal, a step before the summary: next year's plan, as of today.
var PLAN_STEP = { key: "plan", label:"Plan", title: "Is the plan on track?" };
function steps(){ return planStepWanted() ? STEPS.slice(0, 4).concat([PLAN_STEP], STEPS.slice(4)) : STEPS; }
var stepShown = 0;
var stepMonth = null;
var introDismissed = false;
export function reviewStep(){ return stepShown; }
export function setReviewStep(n){ stepShown = Math.max(0, Math.min(steps().length - 1, Number(n) || 0)); }
// #400: the bell's plan item opens the review at its plan step.
export function showPlanStep(){ var i = steps().findIndex(function(st){ return st.key === "plan"; }); if(i !== -1){ stepMonth = reviewMonthShown(); stepShown = i; introDismissed = true; } }
export function dismissReviewIntro(){ introDismissed = true; stepShown=0; }
function anyReviewDone(){ return Object.keys(state.monthReviews || {}).some(function(k){ return state.monthReviews[k] && state.monthReviews[k].done; }); }

function cardNeedsReview(s){
  return s.gap !== 0 || s.missing || s.extras?.length;
}

function reviewRows(rows,needsAttention,label,render,bank=false){
  const pending=[], settled=[];
  for(const row of rows) (needsAttention(row)?pending:settled).push(render(row));
  const list=entries=>bank && entries.length ? '<ul class="mr-bank-rows">'+entries.join("")+'</ul>' : entries.join("");
  return list(pending)+(settled.length ? '<details class="mr-settled"><summary>'+label+' · '+settled.length+'</summary>'+
    list(settled)+'</details>' : '');
}

function stepStatus(key, r, balances, bank, plan, waiting){
  if(key === "plan") return plan && plan.attention ? "todo" : "ok";
  if(key === "income") return !r.income.length ? "skip" : r.missingIncome || r.incomeDifferences.some(d=>!d.accepted) ? "todo" : "ok";
  if(key === "cards") return !r.statements.length ? "skip" : r.statements.some(cardNeedsReview) ? "todo" : "ok";
  if(key === "balances"){
    if(bank.some(b => b.statement && b.gap !== 0) || balances.some(b => b.stale)) return "todo";
    return balances.length || bank.some(b => b.statement) ? "ok" : "skip";
  }
  if(key === "checks") return r.paymentChecks.length || r.checks.length || waiting ? "todo" : "ok";
  return r.done && !r.changes.length ? "ok" : "todo";
}
// Accounts with a balance, and whether it was updated on or after the month's last day.
function balanceRows(ym, today){
  var end = monthBounds(ym).end;
  if(today < end) end = today;
  return (state.accounts || []).map(function(a){
    var b = accountBalance(a);
    if(b.balance == null) return null;
    return { name: a.name || "Account", balance: b.balance, owed: b.owed, date: b.date, stale: !b.date || b.date < end };
  }).filter(Boolean);
}

function statementTransactions(account, from, to){
  return '<button type="button" class="btn btn-sm btn-ghost" data-sv data-sv-account="' + escapeAttr(account) +
    '" data-sv-from="' + escapeAttr(from) + '" data-sv-to="' + escapeAttr(to) +
    '" aria-label="' + escapeAttr("Review transactions for " + account) + '">Review transactions</button>';
}

function bankBalancesHtml(bank, ym, today){
  if(!bank.length) return "";
  const statements = bank.filter(row => row.statement);
  const rows = reviewRows(statements,row=>row.gap!==0,"Matching statements",row => {
    const { account, statement, gap, calculated, opening, from, movements } = row;
    const status = gap == null ? "Earlier balance needed" : gap === 0 ? "Matches" :
      fmtCurrency2.format(Math.abs(gap)) + " difference";
    const formatDate = date => escapeAttr(fmtDate(date, { year:true }));
    const breakdown = gap == null ? '<p class="ledger-note">Record an earlier account balance to check the activity through this date.</p>' :
      '<p class="ledger-note">From ' + fmtCurrency2.format(opening.balance) + ' on ' + formatDate(opening.date) +
      ' · spending and refunds ' + fmtCurrency2.format(movements.spending) +
      ' · money in ' + fmtCurrency2.format(movements.income) + ' · net transfers ' + fmtCurrency2.format(movements.transfers) + '</p>';
    return '<li><b>' + escapeAttr(account.name) + '</b><p class="ledger-note">' + formatDate(statement.date) +
      ' · Statement ' + fmtCurrency2.format(statement.balance) +
      (calculated == null ? '' : ' · From logged activity ' + fmtCurrency2.format(calculated)) + '</p>' +
      '<span class="mr-status' + (gap === 0 ? " ok" : " warn") + '" data-mr-gap="' + escapeAttr(account.id) + '">' + status + '</span>' +
      breakdown + statementTransactions(account.name, from || monthBounds(ym).start, statement.date) + '</li>';
  },true);
  const bounds = monthBounds(ym), latest = today < bounds.end ? today : bounds.end;
  return '<section class="mr-bank" aria-labelledby="mr-bank-title"><h4 id="mr-bank-title">Statement balances</h4>' +
    (rows || '<p class="ledger-note">Import a statement with a closing balance or enter one here.</p>') +
    '<details id="mr-bank-form"><summary>Record a statement balance</summary><form data-mr-bank-form><div class="fgrid">' +
    fieldHtml({ id:"mr-bank-account", label:"Account", type:"select", required:true,
      options:[{ value:"", label:"Choose an account" }].concat(bank.map(row => ({ value:row.account.id, label:row.account.name }))) }) +
    fieldHtml({ id:"mr-bank-date", label:"Closing date", type:"date", value:latest, required:true, attrs:{ min:bounds.start, max:latest } }) +
    fieldHtml({ id:"mr-bank-amount", label:"Closing balance ($)", type:"number", required:true, attrs:{ step:"0.01", inputmode:"decimal" } }) +
    '</div><button class="btn btn-sm" type="submit">Save statement balance</button></form></details>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-mr-go="import">Import a bank statement</button></section>';
}

function movementHtml(ym,today){
  const from=monthBounds(shiftMonth(ym,-1)).end;
  const to=ym===today.slice(0,7)?today:monthBounds(ym).end;
  const move=recordedMovement(from,to,today);
  if(!move) return "";
  const summary=move.missing?"Net worth · incomplete history":"Net worth · "+(move.change>0?"+":"")+fmtCurrency2.format(move.change);
  const detail=move.missing?'<p class="work-note">Check balances or exchange rates for '+escapeAttr(move.missing.join(", "))+' before comparing.</p>':
    '<p class="work-note">Last values recorded by '+fmtDate(from,{year:true})+' and '+fmtDate(to,{year:true})+
    '. Changes include contributions and revaluations. Debt reductions increase net worth.</p>'+
    '<strong>'+fmtCurrency2.format(move.opening.total)+' → '+fmtCurrency2.format(move.closing.total)+'</strong>'+
    netWorthMovers(move.opening.parts,move.closing.parts).map(row=>'<p class="work-row"><span>'+escapeAttr(row.label)+
      '</span><b>'+(row.change>0?"+":"")+fmtCurrency2.format(row.change)+'</b></p>').join("");
  return '<details class="work-fold"><summary>'+summary+'</summary>'+detail+
    '<button type="button" class="link-btn work-link" data-go="networth">View accounts</button></details>';
}

export function monthReviewHtml(ym, today){
  today = today || localDateStr();
  ym = ym || reviewMonthShown();
  if(stepMonth !== ym){ stepMonth = ym; stepShown = steps().length-1; }
  var r = monthReview(ym, { accountOf: transactionAccount, categoryOf: transactionCategory, today: today });
  var balances = balanceRows(ym, today);
  var bank = bankBalanceReview(ym, { accountOf:transactionAccount });
  var head = '<div class="mr-head"><button type="button" class="icon-btn" data-mr-step="-1" aria-label="Previous month">‹</button>' +
    '<h2>' + escapeAttr(r.label) + '</h2>' +
    '<button type="button" class="icon-btn" data-mr-step="1" aria-label="Next month"' + (ym >= today.slice(0, 7) ? " disabled" : "") + '>›</button>' +
    (r.changes.length ? '<span class="mr-done">Changed since review</span>' : r.done ? '<span class="mr-done">Reviewed ' + escapeAttr(fmtDate(r.done, { year: true })) + '</span>' : '') + '</div>';

  const guide=!introDismissed && !anyReviewDone() ? '<button class="btn btn-sm btn-ghost" data-mr-intro-ok>Start the review</button>' : "";
  var STEPS_NOW = steps();
  if(stepShown > STEPS_NOW.length - 1) stepShown = STEPS_NOW.length - 1;
  // "As of today": progress is about now, whichever month is being reviewed.
  var plan = STEPS_NOW.some(function(st){ return st.key === "plan"; }) ? planProgress(today) : null;
  var range = monthBounds(ym);
  var waiting = reviewCount(range);
  var statuses = STEPS_NOW.map(function(st){ return stepStatus(st.key, r, balances, bank, plan, waiting); });
  const firstException=STEPS_NOW.findIndex((step,i)=>step.key!=="summary" && statuses[i]==="todo");
  var progress = '<ol class="mr-steps" aria-label="Review steps">' + STEPS_NOW.map(function(st, i){
    var cls = (i === stepShown ? " is-current" : "") + " is-" + statuses[i];
    return '<li><button type="button" class="mr-step-dot' + cls + '" data-mr-to="' + i + '" aria-current="' + (i === stepShown ? "step" : "false") + '" aria-label="Step ' + (i + 1) + ' ' + escapeAttr(st.label) + ': ' + escapeAttr(st.title) + (statuses[i] === "ok" ? " (done)" : statuses[i] === "skip" ? " (nothing to do)" : " (to review)") + '">' +
      '<span class="mr-step-number" aria-hidden="true">' + (statuses[i] === "ok" ? "✓" : (i + 1)) + '</span> <span class="mr-step-name">' + st.label + '</span></button></li>';
  }).join("") + '</ol>';

  var key = STEPS_NOW[stepShown].key, body = "";
  if(key === "income"){
    const differences=r.incomeDifferences.filter(d=>!d.accepted);
    const waitingForPay = r.income.some(row => row.expectedLater || (Math.abs(row.planned-row.received)>2 && !r.incomeDifferences.some(d=>d.key===row.key)));

    body = r.income.length ? '<p class="mr-lede">' + (r.missingIncome ? r.missingIncome + ' expected ' + (r.missingIncome === 1 ? 'payment needs' : 'payments need') +
      ' a receipt. Log the amount that landed in your account.' : differences.length ? 'Check the deposits that differ from plan. Differences up to $2 are treated as rounding.' : waitingForPay ? 'Some expected income is still outstanding this month.' : 'All expected income has a receipt.') + '</p><div class="mr-rows">' + reviewRows(r.income,x=>!x.rows.length || x.expectedLater || differences.some(d=>d.key===x.key) || (!r.incomeDifferences.some(d=>d.key===x.key) && x.planned-x.received>2),r.incomeDifferences.some(d=>d.accepted)?"Received or accepted":"Received as planned",function(x){
      const diff=r.incomeDifferences.find(d=>d.key===x.key);
      const partial=!diff && x.rows.length && Math.abs(x.planned-x.received)>2;
      var missing = !x.rows.length && !x.expectedLater;
      return '<div class="mr-row' + (missing ? " is-missing" : "") + '"><span>' + escapeAttr(x.label) +
        (x.included?.length ? '<small>Includes ' + escapeAttr(x.included.map(row => row.label).join(', ')) + '</small>' : '') + '</span><b>' +
        (x.expectedLater ? '—' : money(x.received)) + '</b><small>of ' + money(x.planned) + '</small>' +
        (missing ? '<button type="button" class="btn btn-sm btn-ghost" data-mr-log="' + escapeAttr(x.key) + '">Log it</button>' :
          x.expectedLater ? (x.variable?'<small>Check at month end</small>':'<small>Due later</small>') : partial ? '<small>Received so far</small>' : diff ?
          '<div class="income-variance">'+(diff.accepted ? '<small>'+escapeAttr(diff.reason || "Difference accepted")+'</small>' :
            '<label>Reason (optional)<select class="field-control" data-income-reason><option value="">Choose a reason</option><option>Variable income</option><option>Unpaid leave</option><option>Bonus</option><option>Payroll adjustment</option><option>Rent adjustment</option></select></label>')+
          '<button type="button" class="btn btn-sm btn-ghost" data-income-diff="'+escapeAttr(diff.signature)+'" aria-pressed="'+diff.accepted+'">'+
          (diff.accepted?"Accepted · undo":money(Math.abs(x.received-x.planned))+(x.received<x.planned?" less":" more")+" · Accept")+'</button></div>' : '<span class="mr-tick" aria-label="Logged">✓</span>') + '</div>';
    }) + '</div>' : '<p class="mr-lede">No regular income lines yet — nothing to check here.</p>';
  } else if(key === "cards"){
    body = r.statements.length ? '<p class="mr-lede">Import a card statement to check it here. You can also enter the total of purchases minus refunds.</p><div class="mr-rows">' + reviewRows(r.statements,cardNeedsReview,"Matching cards",function(st){
      const extras = st.extras || [];
      const needsReview = st.gap || st.missing || extras.length;
      var gap = st.gap == null ? '<small>Waiting for the total</small>'
        : !needsReview ? '<span class="mr-tick" aria-label="Matches">✓</span>'
        : st.gap ? '<small class="warn">' + fmtCurrency2.format(Math.abs(st.gap)) +
          (st.verified ? ' difference in matched charges' : st.gap > 0 ? ' not logged yet' : ' more logged than billed') + '</small>' : '';
      const extraText = extras.length ? '<small>' + extras.length + (extras.length === 1 ? ' logged item needs checking' : ' logged items need checking') +
        '. These may appear on another statement.</small><ul>' + extras.slice(0, 3).map(tx =>
          '<li>' + escapeAttr(fmtDate(tx.date)) + ' · ' + escapeAttr(tx.what || tx.bankWhat || "Transaction") + ' · ' +
          fmtCurrency2.format(tx.amount) + '</li>').join("") + '</ul>' : "";
      return '<div class="mr-row mr-statement"><span>' + escapeAttr(st.account) + '<small>' + escapeAttr(fmtDate(st.start)) + ' – ' +
        escapeAttr(fmtDate(st.end)) + (st.imported ? ' · ' : ' estimated · ') + fmtCurrency2.format(st.logged) + (st.verified ? ' matched to statement' : ' logged') +
        '</small></span><label class="mr-stmt-in">Statement $<input class="field-control" type="number" step="0.01"' + (st.imported ? '' : ' min="0"') +
        ' data-mr-statement="' + escapeAttr(st.account) + '"' + (st.imported ? ' data-mr-card-end="' + escapeAttr(st.end) + '"' : '') +
        ' value="' + (st.statement != null ? st.statement : "") + '" aria-label="' +
        escapeAttr(st.account) + ' statement total' + (st.imported ? ', closing ' + escapeAttr(fmtDate(st.end)) : '') + '"></label>' + gap +
        (st.imported ? '<div class="mr-card-evidence"><small>' + (st.manualDates ? 'Dates confirmed during import' : 'Dates from the imported PDF') +
          (st.gap === 0 && !needsReview ? (st.verified ? ' · Matches statement' : ' · Totals agree') : '') + '</small>' +
          (!st.verified ? '<small>Logged total uses transaction dates.' + (st.statement == null ? ' Enter the statement total to compare.' : '') + '</small>' : '') +
          (st.missing ? '<small>' + st.missing + (st.missing === 1 ? ' statement item still unmatched' : ' statement items still unmatched') + '</small>' : '') +
          extraText + '</div>' : '') + (needsReview ? statementTransactions(st.account, st.from || st.start, st.end) : '') + '</div>';
    }) + '</div><button type="button" class="btn btn-sm btn-ghost" data-mr-go="import">Import a card statement</button>'
      : '<p class="mr-lede">No credit cards set up — add one on Accounts to reconcile its statement here.</p>';
  } else if(key === "balances"){
    var stale = balances.filter(function(b){ return b.stale; });
    body = balances.length ? '<p class="mr-lede">' + (stale.length ? stale.length + " balance" + (stale.length === 1 ? " was" : "s were") + " last updated before the month ended. Update them from your bank app so net worth is right." : "Every balance has been updated since the month ended.") + '</p><div class="mr-rows">' + reviewRows(balances,b=>b.stale,"Current balances",function(b){
      return '<div class="mr-row' + (b.stale ? " is-missing" : "") + '"><span>' + escapeAttr(b.name) + '<small>' + (b.date ? "updated " + escapeAttr(fmtDate(b.date, { year: true })) : "never updated") + '</small></span><b>' + (b.owed && b.balance > 0 ? "−" : "") + money(Math.abs(b.balance)) + '</b><small></small>' +
        (b.stale ? '<span></span>' : '<span class="mr-tick" aria-label="Current">✓</span>') + '</div>';
    }) + '</div>' + (stale.length ? '<button type="button" class="btn btn-sm btn-ghost" data-mr-go="accounts">Open Accounts</button><button class="btn btn-sm" data-review-balances>Update balances</button>' : '')
      : '<p class="mr-lede">No account has a balance yet — give each one its balance on Accounts and it\'s checked here every month.</p><button type="button" class="btn btn-sm btn-ghost" data-mr-go="accounts">Open Accounts</button>';
    body += bankBalancesHtml(bank, ym, today);
  } else if(key === "plan"){
    body = '<p class="ledger-note pp-asof">As of today, ' + escapeAttr(fmtDate(today, { year: true })) + '.</p>' + planProgressHtml(plan);
  } else if(key === "checks"){
    body = waiting ? '<div class="mr-review-action"><p class="mr-lede">' + transactionReviewTitle(waiting) + ' for ' + escapeAttr(r.label) + '.</p>' +
      '<button type="button" class="btn btn-sm btn-primary" data-txr-open data-txr-from="' + escapeAttr(range.start) +
      '" data-txr-to="' + escapeAttr(range.end) + '">Review transactions</button></div>' : '<p class="mr-lede">No transactions to review for ' + escapeAttr(r.label) + '.</p>';
    if(r.postings.length) body+='<details class="work-fold"><summary>Changed amounts or posting dates · '+r.postings.length+'</summary>'+
      r.postings.map(p=>'<div class="work-row"><span>'+escapeAttr(p.name)+' · '+fmtDate(p.date)+
        (p.shifted?'<small>Due '+fmtDate(p.due)+' · possible weekend or holiday shift</small>':'')+
        (p.delta?'<small>'+fmtCurrency2.format(Math.abs(p.delta))+(p.delta<0?' below':' above')+' current plan</small>':'')+
        '</span>'+(p.id?'<button class="link-btn" data-detail="transaction" data-detail-id="'+escapeAttr(p.id)+'">'+fmtCurrency2.format(p.amount)+'</button>':
          fmtCurrency2.format(p.amount))+'</div>').join("")+'</details>';
    if(r.paymentChecks.length) body+='<h4>Payments to check</h4>'+r.paymentChecks.map(p=>
      '<p class="work-note">'+escapeAttr(p.name)+' · '+fmtDate(p.date)+' · '+escapeAttr(p.detail)+' '+fmtCurrency2.format(p.amount)+'</p>').join("")+
      '<button type="button" class="btn btn-sm" data-go="expenses/bills">Review bills</button>';
    if(r.checks.length) body += '<div class="mr-review-action"><p class="ledger-note">' + r.checks.length +
      (r.checks.length === 1 ? ' household check' : ' household checks') + ' to look at across your budget and accounts.</p>' +
      '<button type="button" class="btn btn-sm' + (waiting ? ' btn-ghost' : '') + '" data-mr-go="checks">Open household checks</button></div>';
  } else {
    var saved = r.incomeReceived - r.spent, planSaved = r.incomePlanned - r.plannedSpend;
    const outstanding = STEPS_NOW.flatMap((step, i) => step.key !== "summary" && statuses[i] === "todo" ?
      ['<li><button type="button" class="btn btn-sm btn-ghost" data-mr-to="' + i + '">' + escapeAttr(step.title) + '</button></li>'] : []);
    const checklist = outstanding.length ? '<div class="mr-bank"><h4>Still to review</h4><ul class="mr-bank-rows">' +
      outstanding.join("") + '</ul></div>' : '<p class="ledger-note">No other checks need attention.</p>';
    const kept = (saved<0?"Spending exceeded receipts by "+money(-saved):"You kept "+money(saved)) + (r.reserveRows.length ? " before set-asides" : "");
    const receipts=r.extras.length?'<details class="work-fold"><summary>Included irregular receipts · '+fmtCurrency2.format(r.extraReceived)+'</summary>'+
      r.extras.map(x=>'<p class="work-row"><span>'+escapeAttr(x.label)+' · '+fmtDate(x.date)+'</span><b>'+fmtCurrency2.format(x.amount)+'</b></p>').join("")+
      '<p class="work-note">These receipts count toward money in, outside the regular income plan. Investment distributions stay in Investments.</p></details>':"";
    const driver=r.categories.find(c=>c.actual-c.planned>=1);
    const variance=driver?'<p class="work-note">Largest spending overrun · '+escapeAttr(driver.category)+' was '+fmtCurrency2.format(driver.actual-driver.planned)+' above plan.</p>':"";
    const pending=r.income.filter(x=>x.expectedLater || (x.rows.length && x.planned-x.received>2 && !r.incomeDifferences.some(d=>d.key===x.key))).length;
    const pendingNote=pending?'<button type="button" class="link-btn work-link" data-mr-to="0">Income still pending · '+pending+'</button>':"";
    const late=r.changes.length?'<div class="mr-bank"><h4>Changed since '+fmtDate(r.done,{year:true})+'</h4>'+
      r.changes.map(c=>'<p class="work-note">'+c.label+' · '+fmtCurrency2.format(c.before)+' → '+fmtCurrency2.format(c.value)+'</p>').join("")+
      '<button type="button" class="btn btn-sm" data-review-update="'+escapeAttr(ym)+'">Accept updated totals</button></div>':"";
    const shortcut=firstException<0?"":'<button type="button" class="link-btn work-link" data-mr-to="'+firstException+'">Review exceptions · '+outstanding.length+(outstanding.length===1?' section':' sections')+'</button>';
    body = late + pendingNote + shortcut + '<p class="mr-lede">' + (saved<0 ? kept+"." : saved >= planSaved ? kept + ", " + (saved - planSaved >= 1 ? money(saved - planSaved) + " more than planned." : "right on plan.") : kept + " — " + money(planSaved - saved) + " less than the " + money(planSaved) + " planned.") + '</p>' +
      '<div class="mr-summary"><div><span>Money in</span><b>' + money(r.incomeReceived) + '</b><small>regular plan ' + money(r.incomePlanned) + '</small></div>' +
      '<div><span>Monthly spending</span><b>' + money(r.spent) + '</b><small>planned ' + money(r.plannedSpend) + '</small></div>' +
      '<div><span>' + (r.reserveRows.length ? 'Kept before set-asides' : 'Kept') + '</span><b class="' + (saved >= planSaved ? "ok" : "warn") + '">' + money(saved) + '</b><small>planned ' + money(planSaved) + '</small></div></div>' +
      receipts + variance + movementHtml(ym,today) +
      '<p class="ledger-note" style="margin:6px 0 0">From ' + r.transactions + ' transaction' + (r.transactions === 1 ? '' : 's') + ' logged in the month.' +
        (r.reserveRows.length ? ' After ' + money(r.reserveSpent) + ' in set-aside spending, you kept ' + money(saved - r.reserveSpent) + '.' : '') + '</p>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-review-budget-month="' + escapeAttr(ym) + '">See spending breakdown</button>' + checklist;
  }
  var last = stepShown === STEPS_NOW.length - 1;
  const next=STEPS_NOW.findIndex((step,i)=>i>stepShown && (statuses[i]==="todo" || step.key==="summary"));
  var foot = '<div class="mr-foot">' + (last ? guide +
    '<button type="button" class="btn ' + (r.done ? "btn-ghost" : "btn-primary") + '" data-mr-done="' + escapeAttr(ym) + '">' + (r.done ? "Reviewed ✓ — undo" : "Mark " + escapeAttr(r.label) + " reviewed") + '</button>'
    : '<button class="btn btn-ghost" data-mr-to="'+(STEPS_NOW.length-1)+'">Summary</button>'+
      '<button class="btn btn-primary" data-mr-to="'+next+'">'+(statuses[stepShown]==="todo"?"Skip for now":"Next")+'</button>') + '</div>';
  return head + progress + '<section class="mr-stepcard">' + (last ? '' : '<div class="mr-step-k">Step ' + (stepShown + 1) + ' of ' + STEPS_NOW.length + '</div>') +
    '<h3>' + STEPS_NOW[stepShown].title + '</h3>' + body + '</section>' + foot +
    '<button class="link-btn" data-review-all>Review inbox · all dates →</button>';
}
export function renderMonthReview(){ return keepUi(drawMonthReview); }
function drawMonthReview(){
  var el = typeof document !== "undefined" && document.getElementById("monthReviewBody");
  if(el) el.innerHTML = monthReviewHtml();
}
