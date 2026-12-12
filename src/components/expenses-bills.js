// ---------------- Bills: the month's calendar, the one-at-a-time review flow, and the property-loan summary on the Budget page. Split out of components/expenses.js (item 272). ----------------
import { renderSubscriptions } from "./subscriptions.js";
import { state, commit } from "../state.js";
import { monthAnchorDate, selectedMonth, sumFieldForScenario } from "../calc/ledger.js";
import { billsForMonth, billsToConfirm, billOccurrenceKey, setBillOccurrenceDismissed } from "../calc/bills.js";
import { autoPaysForMonth } from "../calc/autopay.js";
import { localDateStr, fmtCurrency0, fmtDate } from "../lib/format.js";
import { billsCalendarHtml } from "./cashflow.js";
import { loanRepaymentMonthly, ipProperties, investmentLoanBudgetActive } from "../calc/property.js";
import { currentScenario } from "../calc/engine.js";
import { escapeAttr } from "../lib/html.js";
import { showToast } from "../lib/toast.js";
import { budgetLineItems, logExpenseTransaction, loggableBudgetLineItems, transactionAccountOptionsHtml } from "./expenses-lines.js";

// Cash flow → Bills (v3.60.0) — calc/bills.js, laid out by components/cashflow.js.
export function renderBillsCalendar(){
  var el = typeof document !== "undefined" && document.getElementById("billsCalendar");
  if(!el) return;
  var ym = selectedMonth();
  // v3.196.0: an automatic payment shows on its days, in place of a Budget line it stands for.
  // Computed mortgage repayments are included too (T-4): the calendar is where a household
  // looks for what's due, and the mortgage is its largest monthly outgoing.
  var today = localDateStr();
  var data = billsForMonth(budgetLineItems(), state.transactions, ym, today, state);
  data.autoPays = autoPaysForMonth(state, ym, today).filter(function(p){ return p.status !== "before"; });
  el.innerHTML = billsCalendarHtml(data, ym);
  renderSubscriptions(); // v3.179.0 (item 205)
}

// Investment loan repayments, in the Budget list (item 247). Each property's other costs are real budget lines (see
// budgetLineSources); a repayment isn't — it's worked out from the loan's balance, rate, term and repayment type,
// so there's nothing to edit and nothing to log against, and it stays out of budgetLineItems() (bills, catch-up,
// the CSV, the Income statement's lines). But it is money that goes out every month, and the Budget total left it
// out while Home's savings took it off: a household read "Budget $12k" and "Income $22k" and couldn't find where
function loanRows(date = monthAnchorDate()){
  var out = [];
  ipProperties().forEach(function(p){
    (p.loans || []).forEach(function(l){
      var active = investmentLoanBudgetActive(l, date);
      var upcoming = l.budgetStartsOn > date && (!l.endedOn || l.endedOn > l.budgetStartsOn);
      if(!active && !upcoming) return;
      var m = loanRepaymentMonthly(l, upcoming ? l.budgetStartsOn : date);
      if(m > 0.005) out.push({ property: p, loan: l, monthly: m, ...(upcoming ? { starts: l.budgetStartsOn } : {}) });
    });
  });
  return out;
}

export function investmentLoanRepaymentsMonthly(){
  return loanRows().reduce(function(s, r){ return s + (r.starts ? 0 : r.monthly); }, 0);
}

// The Budget's "Monthly total": every budget line, as the scenario has it, and the investment loan repayments.
export function budgetMonthlyTotal(){
  return sumFieldForScenario(budgetLineItems(), currentScenario(), "monthly", monthAnchorDate()) + investmentLoanRepaymentsMonthly();
}

export function propertyLoansGroupHtml(rows){
  if(!rows.length) return "";
  var total = rows.reduce(function(s, r){ return s + (r.starts ? 0 : r.monthly); }, 0);
  return '<div class="m-people budget-loans"><div class="m-card" data-budget-loans>' +
    '<div class="m-card-head" style="cursor:default">' +
      '<span class="m-avatar m-avatar-neutral" aria-hidden="true">–</span>' +
      '<div class="m-card-name">Investment loan repayments<small class="m-card-sub">worked out from each loan — edit in Accounts → Property</small></div>' +
      '<div class="m-card-total">' + fmtCurrency0.format(total) + '<span>/mo</span></div></div>' +
    '<div class="m-rows">' + rows.map(function(r){
      return '<div class="m-row computed"><div class="m-row-summary" style="cursor:default">' +
        '<div style="flex:1 1 auto; min-width:0">' +
          '<div class="m-row-name">' + escapeAttr(r.loan.what || ((r.property.what || "Property") + " — loan")) + '</div>' +
          (r.starts ? '<div class="m-row-sub">Starts ' + escapeAttr(fmtDate(r.starts, { year:true })) + '</div>' : '') +
        '</div>' +
        '<span class="m-row-amt">' + fmtCurrency0.format(r.monthly) + '/mo</span>' +
      '</div></div>';
    }).join("") + '</div></div></div>';
}

export function renderPropertyExpensesSummary(){
  var wrap = document.getElementById("propertyExpensesModern");
  if(!wrap) return;
  wrap.innerHTML = propertyLoansGroupHtml(loanRows());
  var totalEl = document.getElementById("totalSharedMonthly");
  if(totalEl) totalEl.textContent = fmtCurrency0.format(budgetMonthlyTotal());
}
// queue resolves through budgetLineItems() and works across every source without an index model.

// ---------------- Review expenses: one-at-a-time swipe/confirm flow ----------------
// Session-only (not persisted) — which state.shared indices are queued for review and how far
// through the queue the user has gotten. null when the review flow is closed. A snapshot of
// indices taken at open time (not re-derived live), so deleting/reordering rows elsewhere while
// a review is somehow still open can't shift what "next" points at mid-review.
// queue holds budget-line *ids*, not indices. It used to hold positions in state.shared, which
// made the flow structurally incapable of covering housing (a different array) and quietly wrong
// if a row was added or deleted mid-review. Every budget line carries a stable id now, so the
export var expenseReview = null;
// The control that opened the review panel, for focus to return to on close (A1).
var expenseReviewOpener = null;
// import flags the hand-logged one (item 113).

// A shared expense's amount/freq is purely the planned budget — logging against it (below,
// and the row's own Log button) records a transaction instead, so "when was this last paid" now
// lives on state.transactions[], not a field on the budget line itself. lastTransactionDateFor()
// reads that back out.
//
// v3.113.0: Catch up is the bills that have fallen due and not been logged (calc/bills.js
// billsToConfirm), each with its expected date and amount, confirmed together — not every line
// overdue against its own frequency one card at a time, which put the weekly groceries in the same
// queue as the electricity bill and asked for an amount and a date each time. A bill on a card is
// offered too (item 274): confirming it logs the transaction on the card, so the card's balance
// and the month's repayment forecast include it. A bill the property manager pays comes in with
// their statement, so it isn't offered. When a statement later brings the same payment in, the
function billsDue(){
  return billsToConfirm(loggableBudgetLineItems(currentScenario()), state.transactions, localDateStr(), state);
}
// a button in the header, which wrapped it to two rows and said the same thing a second time.

// #415: bills to confirm are a To do (lib/notifications.js, action "catchup"), on the page's line and in the bell — not
export function openExpenseReview(entries){
  var due = billsDue();
  if(entries) due = due.filter(b => entries.includes(billOccurrenceKey(b)));
  if(!due.length){ showToast("No bill payments to confirm."); return; }
  expenseReview = { bills: due.map(function(b, i){ return Object.assign({ key: i, checked: true }, b); }), confirmed: null };
  expenseReviewOpener = document.activeElement;
  renderExpenseReviewPanel();
}
// from — logging a property's council rates was a hunt through Log spend's line picker (the owner, November 2026).

// "Paid" on one bill (Today's Bills card, Money → Bills): the same panel for just that bill, with where it was paid
// Where a bill payment lands when nobody says otherwise: the account it was last paid
// from, else the line's own, else the everyday account; paid on its due date when that
// has passed, else today. One place, so the Paid sheet and Pip's proposal (V4 slice 3)
// offer the same payment.
export function billPaymentDefaults(item, due, today){
  today = today || localDateStr();
  var last = state.transactions.filter(function(t){ return t.linkedExpenseId === item.id && t.account; }).sort(function(a, b){ return a.date < b.date ? 1 : -1; })[0];
  var everyday = (state.accounts || []).find(function(a){ return a && a.type === "everyday"; });
  return { account: (last && last.account) || item.account || (everyday ? everyday.name : ""),
    paidOn: due && due < today ? due : today };
}
export function openBillPaid(lineId, due, amount){
  var item = budgetLineItems(currentScenario()).find(function(i){ return i.id === lineId; });
  if(!item){ showToast("That bill's budget line isn't there any more."); return false; }
  var today = localDateStr();
  var defaults = billPaymentDefaults(item, due, today);
  expenseReview = { single: true, account: defaults.account, bills: [{ key: 0, checked: true, id: item.id, what: item.what, due: due || today, paidOn: defaults.paidOn, amount: Number(amount) || Number(item.amount) || 0 }], confirmed: null };
  expenseReviewOpener = document.activeElement;
  renderExpenseReviewPanel();
  return true;
}

export function isSingleBillReview(){ return !!(expenseReview && expenseReview.single); }

export function singleBillName(){ var b = expenseReview && expenseReview.bills[0]; return b ? (b.what || "Bill") : ""; }

export function closeExpenseReview(){
  expenseReview = null;
  var root = document.getElementById("expenseReviewRoot");
  if(root) root.innerHTML = "";
  if(expenseReviewOpener && expenseReviewOpener.isConnected) expenseReviewOpener.focus({ preventScroll: true });
  expenseReviewOpener = null;
}
// Returns how many were logged. Caller refreshes and persists. Never touches a line's planned amount.

// Logs the ticked bills at the amounts and dates in the panel. values: [{ key, checked, amount, date }].
export function confirmReviewBills(values){
  if(!expenseReview) return 0;
  var items = budgetLineItems(currentScenario());
  var n = 0;
  (values || []).forEach(function(v){
    var b = expenseReview.bills.find(function(x){ return x.key === v.key; });
    var item = b && items.find(function(i){ return i.id === b.id; });
    if(!b || !item || !v.checked) return;
    var amount = Number(v.amount);
    var t = logExpenseTransaction(item, amount > 0 ? amount : b.amount, v.date || b.due);
    // A bill on a card is logged on the card — the line's own account may be an everyday account
    // it was paid from before it moved to the card, and the card's balance and repayment forecast
    // only see a transaction on the card. An explicit account (the single-bill sheet's "Paid from")
    // still wins.
    if(b.card && v.account == null) t.account = b.card;
    if(v.account != null) t.account = v.account;
    (expenseReview.logged = expenseReview.logged || []).push(t);
    n++;
  });
  expenseReview.confirmed = n;
  return n;
}

// One bill, confirmed without the panel: Pip's proposal card (V4 slice 3) has already
// shown the amount, date and account and taken the tap, so this runs the same
// confirmReviewBills the panel's Save runs and hands back the transaction for Undo.
// The caller commits, as performReviewConfirm does for a single bill.
export function confirmSingleBillPayment(opts){
  var item = budgetLineItems(currentScenario()).find(function(i){ return i.id === opts.lineId; });
  if(!item) return null;
  var prev = expenseReview;
  expenseReview = { single: true, account: opts.account || "",
    bills: [{ key: 0, checked: true, id: item.id, what: item.what, due: opts.due || opts.paidOn,
      paidOn: opts.paidOn, amount: opts.amount, card: opts.card || "" }], confirmed: null, logged: [] };
  var n = confirmReviewBills([{ key: 0, checked: true, amount: opts.amount, date: opts.paidOn, account: opts.account }]);
  var t = expenseReview.logged[0] || null;
  expenseReview = prev;
  return n && t ? t : null;
}

export function reviewBillDismissal(key){
  const bill = expenseReview?.bills.find(b => b.key === key);
  if(!bill || expenseReview.single || expenseReview.confirmed != null) return null;
  const occurrence = billOccurrenceKey(bill);
  const save = dismissed => {
    const rollback = setBillOccurrenceDismissed(state, occurrence, dismissed);
    let saved = true;
    commit(["dismissedBillOccurrences"], { rollback: () => {
      rollback();
      saved = false;
    } });
    return saved;
  };
  if(!save(true)) return null;
  return { what: bill.what, undo: () => save(false) };
}

export function reviewBillTitle(count){
  return count + " bill payment" + (count === 1 ? "" : "s") + " to confirm";
}
// activation and let the general phone checkbox-label rule override the row's grid.

// One label per control: wrapping date and amount inside the checkbox label both confused
export function expenseReviewRowsHtml(bills, items, canDismiss = false){
  return bills.map(function(b){
    var item = items.find(function(i){ return i.id === b.id; }) || {};
    var name = b.what || "Unnamed bill", due = fmtDate(b.due, { year: true });
    var context = [item.category, b.card ? "On " + b.card : item.account].filter(Boolean).join(" · ");
    var generic = !b.what || /^(spending|bill|expense)$/i.test(b.what.trim());
    var identity = name + " due " + due;
    return '<div class="bc-confirm-row" data-confirm-key="' + escapeAttr(b.key) + '">' +
      '<label class="bc-confirm-toggle"><input type="checkbox" class="bc-confirm-check"' + (b.checked ? ' checked' : '') + ' aria-label="Confirm ' + escapeAttr(identity) + '">' +
        '<span class="bc-confirm-name">' + escapeAttr(name) + '<small>Due ' + escapeAttr(due) + (b.estimated ? ' · expected' : '') + '</small>' +
        (context ? '<small>' + escapeAttr(context) + '</small>' : '') +
        (b.card && b.payOn ? '<small>Goes out with the ' + escapeAttr(fmtDate(b.payOn, { year: true })) + ' repayment</small>' : '') +
        (generic ? '<small>This is the name saved in Budget. Rename that line to identify the bill.</small>' : '') + '</span></label>' +
      '<label class="bc-confirm-date-field"><span>Date paid</span><input type="date" class="bc-confirm-date field-control" value="' + escapeAttr(b.paidOn || b.due) + '" aria-label="Date paid for ' + escapeAttr(identity) + '"></label>' +
      '<label class="bc-confirm-amount-field"><span>Amount paid</span><span class="bc-confirm-amt"><span aria-hidden="true">$</span><input type="number" step="0.01" min="0" class="bc-confirm-amount field-control" value="' + b.amount + '" aria-label="Amount paid for ' + escapeAttr(identity) + '"></span></label>' +
      (canDismiss ? '<button type="button" class="btn btn-sm btn-ghost bc-confirm-dismiss" data-review-dismiss aria-label="Dismiss this occurrence of ' +
        escapeAttr(identity) + '">Dismiss this occurrence</button>' : '') +
    '</div>';
  }).join("");
}

export function renderExpenseReviewPanel(){
  var root = document.getElementById("expenseReviewRoot");
  if(!root) return;
  if(!expenseReview){ root.innerHTML = ""; return; }
  var head = function(title){ return '<div class="review-head"><h2>' + title + '</h2><button type="button" class="icon-btn" data-review-close aria-label="Close">✕</button></div>'; };
  if(expenseReview.confirmed != null){
    root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel" role="dialog" aria-modal="true" aria-label="Bills confirmed">' + head("Done") +
      '<p class="review-complete-note">Logged ' + expenseReview.confirmed + ' bill' + (expenseReview.confirmed === 1 ? '' : 's') + '. When a statement brings the same payment in, the import points out the one logged here.</p>' +
      '<button type="button" class="btn btn-sm" data-review-close>Close</button></div></div>';
    return;
  }
  var bills = expenseReview.bills;
  var rows = expenseReviewRowsHtml(bills, budgetLineItems(currentScenario()), !expenseReview.single);
  if(expenseReview.single){
    var one = bills[0];
    root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel" role="dialog" aria-modal="true" aria-label="Log a payment">' + head("Log a payment") +
      '<div class="bc-confirm-list is-single">' + rows + '</div>' +
      '<label class="bc-confirm-account"><span>Paid from</span><select class="field-control" data-review-account aria-label="Paid from, for ' + escapeAttr(one.what || "this bill") + '">' + transactionAccountOptionsHtml(expenseReview.account) + '</select></label>' +
      '<div class="review-actions"><button type="button" class="btn btn-primary" data-review-confirm>Save</button></div></div></div>';
    return;
  }
  var repeated = bills.some(function(b, index){ return bills.findIndex(function(other){ return other.id === b.id; }) !== index; });
  root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel review-panel-wide" role="dialog" aria-modal="true" aria-label="Bills to confirm">' +
    head(reviewBillTitle(bills.length)) +
    '<p class="review-hint" style="margin:0 0 10px">Check the amount and date for each bill you paid. Untick any you want to review later, or dismiss an occurrence to clear its reminder.</p>' +
    (bills.some(function(b){ return b.card; }) ? '<p class="review-hint">Bills on a card are logged on the card, and go out with its repayment.</p>' : '') +
    (repeated ? '<p class="review-hint">Some bills have more than one unpaid due date. Each row confirms one payment.</p>' : '') +
    '<div class="bc-confirm-list">' + rows + '</div>' +
    '<div class="review-actions"><button type="button" class="btn btn-primary" data-review-confirm>Confirm ' + bills.filter(function(b){ return b.checked; }).length + '</button></div>' +
  '</div></div>';
}
// focus and the caret position in the field the user is actually using.
