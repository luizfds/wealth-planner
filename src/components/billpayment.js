import { state, commit, commitAppendedTransactions } from "../state.js";
import { billsForMonth, billOccurrenceKey, billPaymentOccurrence } from "../calc/bills.js";
import { currentScenario } from "../calc/engine.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { linkedName, link } from "../calc/accountlinks.js";
import { daysBetween } from "../lib/calendar.js";
import { fmtCurrency2, fmtDate, localDateStr, parseAmountInput } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";
import { showToast } from "../lib/toast.js";
import { budgetLineItems, logExpenseTransaction, transactionAccountOptionsHtml } from "./expenses-lines.js";
import { currentView, goBackInApp, showPage, showExpensesSubpage } from "./nav.js";

const WINDOW_DAYS = 14;
let review;

function billForKey(key){
  const due = key.slice(-10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const id = key.slice(0, -11);
  const items = budgetLineItems(currentScenario());
  const item = items.find(row => row.id === id);
  if(!item || item.computed) return null;
  const month = billsForMonth(items, state.transactions, due.slice(0, 7), localDateStr(), state);
  const bill = month.days[due]?.find(row => row.id === id && !row.agent);
  return bill ? { ...bill, due, item } : null;
}

function awaitingPayment(key){
  const bill = billForKey(key);
  return bill && !bill.paid && !bill.dismissed ? bill : null;
}

function payer(transaction){
  return linkedName(transaction, "account", state);
}

function candidates(bill){
  const today = localDateStr();
  return state.transactions.filter(tx =>
    tx.id && tx.date <= today && Number(tx.amount) > 0 && Number.isFinite(Number(tx.amount)) &&
    Math.abs(daysBetween(tx.date, bill.due)) <= WINDOW_DAYS &&
    (typeof tx.reviewed === "boolean" || tx.bankWhat) &&
    (!tx.linkedExpenseId || tx.linkedExpenseId === bill.id) &&
    !(tx.billOccurrence && tx.billOccurrence.lineId === tx.linkedExpenseId) &&
    !tx.splitGroup && !tx.project && !tx.trip && !tx.forProperty && !tx.forCost
  ).sort((a, b) => {
    const accountRank = tx => Number(payer(tx) !== bill.account);
    const amountGap = tx => Math.abs(Number(tx.amount) - bill.remaining);
    const dateGap = tx => Math.abs(daysBetween(tx.date, bill.due));
    return amountGap(a) - amountGap(b) || accountRank(a) - accountRank(b) || dateGap(a) - dateGap(b);
  });
}

function candidateRows(rows){
  return rows.map(tx => '<label class="bill-payment-option"><input type="radio" name="payment" value="' + esc(tx.id) + '">' +
    '<span><strong>' + esc(transactionDisplayName(tx, [])) + '</strong><small>' +
    esc(fmtDate(tx.date)) + ' · ' + esc(payer(tx) || "Account not recorded") + '</small></span><b>' +
    esc(fmtCurrency2.format(tx.amount)) + '</b></label>').join("");
}

function reviewHtml(bill){
  const matches = candidates(bill);
  const matchForm = matches.length ? '<form data-bill-review-form="match"><fieldset><legend>Match an imported payment</legend>' +
    '<p class="home-note">Choose a transaction for this bill.</p>' + candidateRows(matches.slice(0, 3)) +
    (matches.length > 3 ? '<details class="bill-payment-more"><summary>' + (matches.length - 3) + ' more transactions</summary>' +
      candidateRows(matches.slice(3)) + '</details>' : '') +
    '<p class="field-error" data-bill-review-error role="alert" hidden></p>' +
    '<button type="submit" class="btn btn-primary">Match payment</button></fieldset></form>' : '';
  const paidDate = bill.due < localDateStr() ? bill.due : localDateStr();
  const manualForm = '<form data-bill-review-form="log"><div class="bill-payment-fields">' +
    '<label><span>Amount paid ($)</span><input class="field-control" name="amount" inputmode="decimal" required value="' +
    esc(bill.remaining.toFixed(2)) + '"></label>' +
    '<label><span>Date paid</span><input class="field-control" type="date" name="date" required max="' + localDateStr() + '" value="' + esc(paidDate) + '"></label>' +
    '<label><span>Paid from</span><select class="field-control" name="account">' + transactionAccountOptionsHtml(bill.account) + '</select></label></div>' +
    '<p class="field-error" data-bill-review-error role="alert" hidden></p>' +
    '<button type="submit" class="btn ' + (matches.length ? '' : 'btn-primary') + '">Save payment</button></form>';
  const manual = matches.length ? '<details class="bill-payment-manual"><summary>Log a payment instead</summary>' + manualForm + '</details>' :
    '<div class="bill-payment-manual"><h3>Log a payment</h3><p class="home-note">No available bank transactions within ' + WINDOW_DAYS +
    ' days of the due date.</p>' + manualForm + '</div>';
  const settlement = bill.paymentId ? '<form class="bill-payment-manual" data-bill-review-form="settle">' +
    '<p class="home-note">If the amount already paid settles this bill, close it without recording another payment.</p>' +
    '<p class="field-error" data-bill-review-error role="alert" hidden></p><button type="submit" class="btn btn-sm">Mark settled</button></form>' : '';
  return '<p class="bill-payment-context">' + (bill.overdue ? 'Overdue' : 'Due') + ' <time datetime="' + esc(bill.due) + '">' +
    esc(fmtDate(bill.due, { year:true })) + '</time>' + (bill.account ? ' · ' + esc(bill.account) : '') + '</p>' +
    '<div class="bill-payment-total"><span>' + (bill.paidAmount ? 'Still due' : 'Expected payment') + '</span><strong>' +
    esc(fmtCurrency2.format(bill.remaining)) + '</strong></div>' +
    (bill.paidAmount ? '<p class="bill-payment-context">' + esc(fmtCurrency2.format(bill.paidAmount)) + ' paid of ' +
      esc(fmtCurrency2.format(bill.amount)) + ' expected</p>' : '') + matchForm + manual + settlement;
}

function renderReview(){
  const root = document.getElementById("billPaymentReview");
  root.hidden = !review;
  if(!review){ root.replaceChildren(); return; }
  const bill = awaitingPayment(review.key);
  const result = review.result;
  const pending = review.keys.filter(key => key !== review.key).map(awaitingPayment).filter(Boolean);
  const title = bill?.what || (result?.settled ? "Bill settled" : result ? "Payment confirmed" : "Bill review");
  const exit = review.fromToday ? "Back to Today" : "All bills";
  const feedback = result?.settled ? '<p role="status">' + esc(result.bill) + ' is settled. Payments already recorded total ' +
    esc(fmtCurrency2.format(result.amount)) + '.</p>' : result ? '<p class="bill-payment-context">' + esc(result.bill) + ' · ' + esc(fmtCurrency2.format(result.amount)) +
    ' paid on ' + esc(fmtDate(result.date, { year:true })) + (result.account ? ' · ' + esc(result.account) : '') + '</p><p role="status">' +
    (result.matched ? 'Matched to the existing bank transaction.' : 'Payment logged in Transactions.') + '</p>' :
    '';
  const body = feedback + (bill ? reviewHtml(bill) : result ? '' : '<p role="status">This bill is no longer waiting for a payment.</p>');
  const complete = !!result && !bill;
  const exitButton = '<button type="button" class="' + (complete ? 'btn btn-primary' : 'link-btn') +
    ' bill-payment-exit" data-bill-review-exit>' + exit + '</button>';
  root.innerHTML = (complete ? '' : exitButton) +
    '<div class="bill-payment-card"><h2 id="billPaymentTitle" tabindex="-1">' + esc(title) + '</h2>' + body + (complete ? exitButton : '') + '</div>' +
    (pending.length ? '<div class="bill-payment-queue"><h3>Other bills to confirm</h3><ul>' +
      pending.map(row => '<li><button type="button" class="bill-payment-next" data-bill-review-next="' + esc(billOccurrenceKey(row)) + '">' +
        '<span><strong>' + esc(row.what) + '</strong><small>Due ' + esc(fmtDate(row.due)) + '</small></span><b>' +
        esc(fmtCurrency2.format(row.remaining)) + '</b><span class="bill-payment-review-label">Review</span></button></li>').join("") + '</ul></div>' : '');
}

function focusReview(){
  window.scrollTo(0, 0);
  const title = document.getElementById("billPaymentTitle");
  title?.focus({ preventScroll:true });
}

export async function openBillPaymentReview(keys, opener){
  const pending = (keys || []).filter(awaitingPayment);
  if(!pending.length){ showToast("No bill payments to review."); return; }
  const view = currentView();
  const fromToday = view.page === "dashboard";
  if(view.page !== "expenses"){
    if(!await showPage("expenses")) return;
    await showExpensesSubpage("bills", { replace:true });
  }else if(view.sub !== "bills") await showExpensesSubpage("bills");
  review = { keys:pending, key:pending[0], fromToday, opener };
  renderReview();
  focusReview();
}

function showReviewError(form, message){
  const error = form.querySelector("[data-bill-review-error]");
  error.textContent = message;
  error.hidden = !message;
}

function resolvePayment(form){
  const bill = awaitingPayment(review.key);
  if(!bill){ renderReview(); focusReview(); return; }
  const fields = new FormData(form);
  const match = form.dataset.billReviewForm === "match";
  if(form.dataset.billReviewForm === "settle"){
    const payment = state.transactions.find(tx => tx.id === bill.paymentId && tx.linkedExpenseId === bill.id &&
      tx.billOccurrence?.lineId === bill.id && tx.billOccurrence.due === bill.due);
    if(!payment){ showReviewError(form, "The payment changed. Reopen the bill to review it."); return; }
    const previous = payment.billOccurrence;
    let saved = true;
    payment.billOccurrence = { ...billPaymentOccurrence(bill), settled:true };
    commit(["transactions"], { rollback(){ payment.billOccurrence = previous; saved = false; } });
    if(!saved){ showReviewError(form, "The bill could not be settled. Try again."); return; }
    review.result = { bill:bill.what, amount:bill.paidAmount, settled:true };
    renderReview();
    focusReview();
    return;
  }
  let payment, saved = true;
  if(match){
    payment = candidates(bill).find(tx => tx.id === fields.get("payment"));
    if(!payment){
      showReviewError(form, fields.get("payment") ? "That payment changed. Reopen the bill to review the available transactions." : "Choose a bank transaction to match.");
      return;
    }
    const previous = { ...payment };
    payment.linkedExpenseId = bill.id;
    payment.billOccurrence = billPaymentOccurrence(bill);
    if(typeof payment.reviewed === "boolean") payment.reviewed = true;
    commit(["transactions"], { rollback(){
      saved = false;
      for(const key of ["linkedExpenseId", "billOccurrence", "reviewed"]){
        if(Object.hasOwn(previous, key)) payment[key] = previous[key];
        else delete payment[key];
      }
    } });
  }else{
    const amount = parseAmountInput(fields.get("amount"));
    const date = fields.get("date");
    if(amount == null || Math.round(amount * 100) <= 0 || !Number.isFinite(amount * 100) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(daysBetween(date, bill.due)) || date > localDateStr()){
      showReviewError(form, "Enter a positive amount and a payment date on or before today.");
      return;
    }
    const account = fields.get("account");
    if(account && account !== bill.account && !state.accounts.some(row => row.name === account)){
      showReviewError(form, "Choose an available paying account.");
      return;
    }
    const previousLength = state.transactions.length;
    payment = logExpenseTransaction(bill.item, Math.round(amount * 100) / 100, date);
    link(payment, "account", account, state);
    payment.billOccurrence = billPaymentOccurrence(bill);
    saved = commitAppendedTransactions(previousLength);
  }
  if(!saved){ showReviewError(form, "The payment could not be saved. Try again."); return; }
  review.result = { bill:bill.what, date:payment.date, amount:payment.amount, account:payer(payment), matched:match };
  renderReview();
  focusReview();
}

export function wireBillPaymentReview(){
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-review-bill]");
    if(button) openBillPaymentReview([button.dataset.reviewBill], button);
  });
  const root = document.getElementById("billPaymentReview");
  root.addEventListener("click", event => {
    const next = event.target.closest("[data-bill-review-next]");
    if(next){
      review.key = next.dataset.billReviewNext;
      delete review.result;
      renderReview();
      focusReview();
    }
    if(event.target.closest("[data-bill-review-exit]")){
      const { fromToday, opener } = review;
      review = null;
      renderReview();
      if(fromToday) goBackInApp();
      else if(opener?.isConnected) opener.focus({ preventScroll:true });
      else document.querySelector('[data-expenses-sub="bills"]')?.focus({ preventScroll:true });
    }
  });
  root.addEventListener("submit", event => {
    if(!event.target.matches("[data-bill-review-form]")) return;
    event.preventDefault();
    if(review) resolvePayment(event.target);
  });
  root.addEventListener("input", event => {
    const form = event.target.closest("[data-bill-review-form]");
    if(form) showReviewError(form, "");
  });
}
