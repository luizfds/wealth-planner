import { confirmDialog } from "../lib/dialogs.js";
import { merchantCompletions, repeatPurchases, usualMerchantAccount, quickLogItemSuggestion } from "./expenses-quicklog.js";
import { purchaseShares } from "../calc/cashflowlist.js";
import { openEventSplit } from "./eventsplits.js";
import { purchaseAllocations } from "../calc/cashflowlist.js";
import { setRowAccount } from "../calc/accounts.js";
import { eventBudget } from "../calc/projects.js";
import { eventItemHint } from "./eventitems.js";
import { keepUi } from "../lib/keepui.js";
import { propertyPaymentTarget, purchaseBillBalance } from "../calc/propertymoney.js";
import { depositBalance, nextDepositPayment, purchaseDuePayments, syncDepositAsset, usesLinkedDeposit } from "../calc/purchase.js";
import { purchaseCardFigures } from "./buying.js";
import { openFullTransaction } from "./spendingwiring.js";
import { recordPropertyPayment } from "./propertymoney.js";
// ---------------- Cash flow, wired (v3.206.1, item 237) ----------------
//
// Cash flow's sheets and panels: a scenario's override panel, bills to confirm, quick log, money received, the
// bills calendar, the balance forecast, subscriptions, the budget's grouping and automatic payments.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { renderNotifBadge } from "./notifpanel.js";
import { defineSection, defineRowAction } from "../lib/sections.js";
import { answerAutoPay, dueAutoPays, makeAutoPay } from "../calc/autopay.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { logIncomeReceived, deleteIncomeReceived, expectedReceived } from "../calc/received.js";
import { setTakeHomeAdjust } from "../calc/takehome.js";
import { takeHomeAdjust } from "../calc/tax.js";
import { fmtCurrency2, localDateStr, fmtDate, parseAmountInput } from "../lib/format.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { state, persist, commit, commitAppendedTransactions, genId, onPendingWork, storageWriteProblem } from "../state.js";
import { billsView, transferForm } from "./cashflow.js";
import { setBillOccurrenceDismissed } from "../calc/bills.js";
import { autoPayConfirmationHtml } from "./autopay.js";
import { renderTrips } from "./trips.js";
import { loggableBudgetLineItems, budgetLineItems, transactionCategoryOptionsHtml } from "./expenses-lines.js";
import { expenseReview, openExpenseReview, closeExpenseReview, renderExpenseReviewPanel, confirmReviewBills, reviewBillDismissal, reviewBillTitle, openBillPaid, isSingleBillReview, singleBillName, renderBillsCalendar } from "./expenses-bills.js";
import { openQuickLog, closeQuickLog, renderQuickLogSheet, setQuickLogLink, setQuickLogDateOpen, setQuickLogShowAllChips, setQuickLogChipFilter, setQuickLogSign, setQuickLogRefundOf, submitQuickLog, quickLogPropertyTarget, quickLogContextText, quickLog, quickLogTripHtml } from "./expenses-quicklog.js";
import { canSplitQuickLog, quickLogSplitStatus, quickLogSplitLines, quickLogMerchantSuggestion, patchQuickLogSuggestion } from "./expenses-quicklog.js";
import { renderTransactions, renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { closeScenarioOverridePanel, renderScenarioOverridePanel, setScenarioOverride, resetScenarioOverride, copyScenarioAmountToAll } from "./expenses-budget.js";
import { renderAccounts } from "./expenses-accounts.js";
import { renderHomeSummary } from "./home.js";
import { renderTaxSuper } from "./income.js";
import { renderReceived, toggleReceivedRow, receivedSheet, openReceivedSheet, closeReceivedSheet, setReceivedTarget, receivedSheetHtml } from "./received.js";
import { renderAll } from "./redraw.js";
import { addExpenseByFlow, refreshAfterLedgerChange, rerenderTableFor } from "./rows.js";
import { renderSubscriptions, subsUi } from "./subscriptions.js";
import { recalcComputedItems } from "../calc/engine.js";
import { appendHistorySnapshot } from "../calc/ledger.js";
import { fmtCurrency0 } from "../lib/format.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { showPage, showExpensesSubpage } from "./nav.js";
import { modernSharedRowOpen } from "./expenses-lines.js";
import { renderSharedGroups, openScenarioOverridePanel, renderBudgetPlan } from "./expenses-budget.js";
import { personBreakdownHtml, renderIncomeGroups, patchOpenRowBreakdowns, patchIncomeGroupTotals, patchSyntheticIncomeRows, patchIncomeAfterTax, patchIncomeSuperNotes, modernIncomeRowOpen } from "./income.js";
import { renderProjectionsWhenSeen } from "./projections.js";
import { renderTotals, updatePersonSuggestions, afterReceivedChange } from "./redraw.js";
import { pushActiveOverlay, pushModalOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";


// ---------------- Cash flow's lists, registered (v3.206.2, item 237b) ----------------
// Income and the Budget's lines, as the generic row code sees them (lib/sections.js).
defineSection("income", {
  rows: function(){ return state.income; },
  redraw: function(){ keepUi(renderIncomeGroups); },
  editor: { container: "incomeGroups", openState: modernIncomeRowOpen },
  noClassification: true,
  newRow: function(item, person){ item.id = genId("inc"); item.person = person != null ? person : ""; item.incomeType = "Net"; },
  freqRebuilds: true,
  taxes: true,
  // A single row's edit can shift the Maximum Super Contribution Base cap for every one of this person's
  // Gross rows (the cap is shared across all of them), so refresh every note, not just this row's.
  beforeRecalc: function(arg, e){
    if(e.target.classList.contains("f-amount") || e.target.classList.contains("f-freq") || e.target.classList.contains("f-superincluded")) patchIncomeSuperNotes();
  },
  afterEdit: function(arg, ctx){
    if(ctx.structural){ rerenderTableFor("income"); updatePersonSuggestions(); return; }
    patchSyntheticIncomeRows();
    // v3.152.0: each pay row's after-tax figure and the take-home line, from the recomputed tax.
    patchIncomeAfterTax();
    patchIncomeGroupTotals();
    patchOpenRowBreakdowns();
  }
});
defineSection("shared", {
  rows: function(){ return state.shared; },
  // "+ Add expense" on the Set aside card: a Lifestyle pot (the card's key isn't a classification).
  newRow: function(item, group){ if(group === "SetAside"){ item.classification = "Wants"; item.irregular = true; } },
  redraw: function(){ renderSharedGroups(); },
  inBudget: function(){ return true; },
  editor: { container: "sharedGroups", openState: modernSharedRowOpen }
});
// "sharedcat:<name>" is the same add as "shared:" but presets the category instead of the
// classification — what "+ Add expense" on a card means while the list is grouped by category.
defineSection("sharedcat", { add: function(category){ addExpenseByFlow("shared", null, category || ""); return true; } });
defineRowAction(".row-breakdown-toggle", function(breakdownBtn){
  var tr = breakdownBtn.closest("tr");
  var next = tr.nextElementSibling;
  if(next && next.classList.contains("row-breakdown-row")){
    next.remove();
    breakdownBtn.setAttribute("aria-expanded", "false");
    breakdownBtn.textContent = "▸ Breakdown";
  } else {
    var person = breakdownBtn.getAttribute("data-breakdown-person");
    var newRow = document.createElement("tr");
    newRow.className = "row-breakdown-row";
    newRow.setAttribute("data-breakdown-person", person);
    var td = document.createElement("td");
    td.colSpan = tr.children.length;
    td.innerHTML = personBreakdownHtml(person);
    newRow.appendChild(td);
    tr.parentNode.insertBefore(newRow, tr.nextSibling);
    breakdownBtn.setAttribute("aria-expanded", "true");
    breakdownBtn.textContent = "▾ Breakdown";
  }
});
defineRowAction("[data-vary-scenario]", function(varyBtn){
  openScenarioOverridePanel(varyBtn.getAttribute("data-vary-section") || "shared", Number(varyBtn.getAttribute("data-vary-scenario")), varyBtn);
});
// "Record a pay change" (Income). Distinct from [data-log] below, which snapshots whatever is
// already in the Amount field: this takes the new figure directly and *applies* it, which is
// what a pay rise actually is — the amount changes, as of a date.
defineRowAction("[data-pay-change]", function(payChangeBtn){
  var pIdx = Number(payChangeBtn.getAttribute("data-pay-change"));
  var pItem = state.income[pIdx];
  var pWrap = payChangeBtn.closest(".pay-change");
  var amountEl = pWrap && pWrap.querySelector(".pay-change-amount");
  var dateEl = pWrap && pWrap.querySelector(".pay-change-date");
  var newAmount = amountEl ? parseFloat(amountEl.value) : NaN;
  if(!pItem || isNaN(newAmount)){ showToast("Enter the new amount first."); return; }
  // MO-13: a negative amount was accepted and written straight onto the row.
  if(newAmount < 0){ showToast("The new amount can't be negative."); return; }
  if(dateEl?.required && !dateEl.reportValidity()) return;
  var effectiveFrom = (dateEl && dateEl.value) || undefined;
  // MO-13: the date used to be a label on a change that applied immediately, whatever it said —
  // a rise dated next February inflated every current figure from the day it was recorded, and
  // there is no staging to apply it later (history is a record, nothing reads it as the amount).
  // A future date is refused instead: record the change on or after the day it takes effect.
  if(effectiveFrom && effectiveFrom > localDateStr()){ showToast("That date is in the future — record the change on or after " + fmtDate(effectiveFrom) + ", so today's figures stay as they are until then."); return; }
  const originalHistory=structuredClone(pItem.history);
  var previousAmount = Number(pItem.amount) || 0;
  if(!Array.isArray(pItem.history)) pItem.history = [];
  // Seed the history with what it was *before* this change, so a first-ever recorded rise
  // still produces a comparison rather than a lone entry with nothing to be a change from.
  // Dated the day before, since the old amount applied right up until the new one started.
  if(!pItem.history.length && previousAmount && previousAmount !== newAmount){
    var dayBefore = new Date((effectiveFrom || localDateStr()) + "T00:00:00");
    dayBefore.setDate(dayBefore.getDate() - 1);
    pItem.history.push({ date: localDateStr(dayBefore), value: previousAmount });
  }
  pItem.amount = newAmount;
  var recordedOn = appendHistorySnapshot(pItem.history, newAmount, effectiveFrom);
  recalcComputedItems();
  rerenderTableFor("income");
  renderTaxSuper();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionsWhenSeen();
  persist();
  var move = newAmount - previousAmount;
  const historyAtSave=JSON.stringify(pItem.history);
  showUndoToast(move === 0
    ? pItem.what + " recorded at " + fmtCurrency0.format(newAmount) + " from " + fmtDate(recordedOn)
    : pItem.what + " " + (move > 0 ? "up" : "down") + " " + fmtCurrency0.format(Math.abs(move)) +
      " to " + fmtCurrency0.format(newAmount) + " from " + fmtDate(recordedOn),()=>{
        if(!state.income.includes(pItem) || pItem.amount!==newAmount || JSON.stringify(pItem.history)!==historyAtSave){
          showToast("Pay has changed since this edit.");return;
        }
        pItem.amount=previousAmount;
        pItem.history=originalHistory;
        recalcComputedItems();
        commit(["income"]);
      });
});

// ---------------- Per-scenario override panel (shared expenses and income) ----------------
// The panel carries its own section now, because the same dialog serves state.shared and
// state.income. An income change has to go through refreshAfterLedgerChange("income"), which
// re-runs recalcComputedItems() — a Gross row's override changes that person's tax, and so the
// synthetic net row and every total derived from it.
function overrideBackdropTarget(e){
  var backdrop = e.target.closest("[data-override-backdrop]");
  if(!backdrop) return null;
  return { section: backdrop.getAttribute("data-override-section") || "shared", idx: Number(backdrop.getAttribute("data-override-idx")) };
}
// ---------------- Bills to confirm (v3.113.0) ----------------
function performReviewConfirm(){
  var values = [].map.call(document.querySelectorAll("#expenseReviewRoot [data-confirm-key]:not([hidden])"), function(row){
    return { key: Number(row.getAttribute("data-confirm-key")), checked: row.querySelector(".bc-confirm-check").checked,
      amount: parseFloat(row.querySelector(".bc-confirm-amount").value), date: row.querySelector(".bc-confirm-date").value };
  });
  var account = document.querySelector("#expenseReviewRoot [data-review-account]");
  if(account) values.forEach(function(v){ v.account = account.value; });
  var single = isSingleBillReview();
  var what = single ? singleBillName() : "";
  const transactionCount = state.transactions.length;
  var n = confirmReviewBills(values);
  if(n && !commitAppendedTransactions(transactionCount)){
    expenseReview.confirmed = null;
    return;
  }
  // One bill marked paid: a payment, saved — its commit redraws what reads payments (Today's Bills card, Money → Bills,
  // the property's Activity). Then close and say so, rather than a "Done" panel to close as well.
  if(single){ requestCloseActiveOverlay(); if(n) showToast(what + " logged as paid"); return; }
  renderExpenseReviewPanel();
}
function updateReviewSelection(root){
  const count = root.querySelectorAll("[data-confirm-key]:not([hidden])").length;
  const checked = root.querySelectorAll("[data-confirm-key]:not([hidden]) .bc-confirm-check:checked").length;
  root.querySelector(".review-head h2").textContent = reviewBillTitle(count);
  const button = root.querySelector("[data-review-confirm]");
  button.textContent = "Confirm " + checked;
  button.disabled = checked === 0;
}
function dismissReviewOccurrence(button){
  const row = button.closest("[data-confirm-key]");
  const result = reviewBillDismissal(Number(row.dataset.confirmKey));
  if(!result){ showToast("Could not dismiss this reminder"); return; }
  const root = document.getElementById("expenseReviewRoot");
  row.hidden = true;
  const message = result.what + " reminder dismissed";
  if(!root.querySelector("[data-confirm-key]:not([hidden])")){
    requestCloseActiveOverlay();
    showUndoToast(message, () => { if(!result.undo()) showToast("Could not restore this reminder"); });
    return;
  }
  const notice = document.createElement("div");
  notice.className = "bc-dismissed-note";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.textContent = message;
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "btn btn-sm btn-ghost";
  undo.textContent = "Undo";
  undo.setAttribute("aria-label", "Undo dismissal of " + result.what);
  undo.addEventListener("click", () => {
    if(!result.undo()){ status.textContent = "Could not restore this reminder"; return; }
    row.hidden = false;
    notice.remove();
    updateReviewSelection(root);
    button.focus();
  });
  notice.append(status, undo);
  row.after(notice);
  updateReviewSelection(root);
  undo.focus();
}
// ---------------- Quick log ----------------
// The everyday "I just spent money" path — the Expenses page's primary action and what the
// mobile quick-action fab points at there. Deliberately a thin controller: expenses.js owns the
// sheet's markup and session state, this owns the DOM events and the cross-cutting refresh.
function openQuickLogSheet(projectId, itemId, payment, opener, receipt, draft){
  openQuickLog(projectId, itemId, payment, receipt, draft);
  if(document.querySelector("[data-qlog-backdrop]")) pushActiveOverlay(function(){
    closeQuickLog();
    if(typeof opener === "function") opener();
    else if(opener?.isConnected) opener.focus({preventScroll:true});
  }, false, document.getElementById("quickLogRoot"));
}
export function openPurchaseBillPayment(id, billId, opener, instalmentId){
  const property = state.properties.find(row => row.id === id);
  const bill = property?.purchaseBills?.find(row => row.id === billId);
  if(!bill) return;
  const balance = purchaseBillBalance(state, property, bill, localDateStr());
  if(!balance.open) return;
  const payment = balance.schedule && purchaseDuePayments({ ...balance, dueDate:bill.dueDate, tbc:balance.pending })
    .find(row=>instalmentId === undefined || row.instalmentId === instalmentId);
  openQuickLogSheet(null, null, { id, cost:bill.id, amount:balance.pending ? 0 : (payment?.remaining ?? balance.remaining),
    accountId:bill.accountId, instalmentId:payment?.instalmentId, dueDate:payment?.dueDate }, opener);
}
export function openBuyingPayment(id, cost, opener, instalmentId){
  if(!propertyPaymentTarget(state, id, cost, true)) return;
  const purchase = state.purchases.find(row => row.id === id);
  if(cost === "deposit"){
    const amount = nextDepositPayment(depositBalance(purchase, state.transactions, localDateStr()));
    if(amount != null) openQuickLogSheet(null, null, { id, cost, amount }, opener);
    return;
  }
  const figure = purchaseCardFigures(purchase).costs.find(row => row.id === cost);
  if(!figure || (figure.byTx && figure.paid)) return;
  const payment = figure.schedule && purchaseDuePayments(figure).find(row=>instalmentId === undefined || row.instalmentId === instalmentId);
  openQuickLogSheet(null, null, { id, cost, amount:payment?.remaining ?? (figure.byTx ? figure.remaining : figure.amount),
    accountId:figure.accountId, instalmentId:payment?.instalmentId, dueDate:payment?.dueDate }, opener);
}
// Chip changes and expanding the date row re-render the sheet, which would otherwise discard
// whatever's already been typed into the amount/note. Read them out first, put them back after.
function rerenderQuickLogPreservingInput(apply){
  var scroll = document.querySelector(".qlog-panel")?.scrollTop || 0;
  var amountEl = document.getElementById("quickLogAmount");
  var noteEl = document.getElementById("quickLogNote");
  var amount = amountEl ? amountEl.value : "";
  var note = noteEl ? noteEl.value : "";
  apply();
  var newAmount = document.getElementById("quickLogAmount");
  var newNote = document.getElementById("quickLogNote");
  if(newAmount) newAmount.value = amount;
  if(newNote) newNote.value = note;
  const picks=document.querySelector(".qlog-repeat");
  if(picks) picks.hidden=!!note.trim();
  var panel = document.querySelector(".qlog-panel");
  if(panel) panel.scrollTop = scroll;
  updateQuickLogItemHint();
  patchQuickLogSuggestion();
  patchQuickLogSplitStatus();
}
function patchQuickLogSplitStatus(){
  const slot = document.getElementById("quickLogSplitStatus");
  if(!slot) return;
  const amount = document.getElementById("quickLogAmount").value;
  const date = document.getElementById("quickLogDate").value;
  const problem = quickLogSplitStatus(amount,date);
  slot.textContent = problem || "All allocated";
  document.querySelector("[data-qlog-submit]").disabled = !!problem;
}
function updateQuickLogItemHint(){
  var hint = document.getElementById("quickLogItemHint");
  if(!hint) return;
  var amount = Number(document.getElementById("quickLogAmount").value) || 0;
  hint.textContent = eventItemHint(eventBudget(state, quickLog.projectId), quickLog.eventItemId, Math.abs(amount) * quickLog.sign);
}
// The trip question follows the sheet's date and line (expenses.js quickLogTripHtml).
function patchQuickLogTrip(){
  var box = document.getElementById("quickLogTrip");
  if(!box) return;
  var dateEl = document.getElementById("quickLogDate");
  box.innerHTML = quickLogTripHtml(dateEl && dateEl.value ? dateEl.value : undefined);

}
function saveQuickLogPayment(t, receipt, target, rows = [t]){
  const restoreReceipt = receipt?.move(t);
  if(receipt && !restoreReceipt) return false;
  const { transactions, assets } = state;
  const purchase = target?.type === "purchase" && target.cost === "deposit" ? state.purchases.find(p => p.id === target.id) : null;
  const depositAsset = purchase?.depositAssetId && assets.find(asset => asset.id === purchase.depositAssetId);
  const undoPayment = target && recordPropertyPayment(t, target);
  const at = transactions.length;
  transactions.push(...rows);
  const keys = receipt ? ["transactions", "receiptInbox"] : ["transactions"];
  if(target) keys.push("purchases", "accounts", "assets", "properties", "debts");
  let saved = true;
  commit(keys, { rollback(){
    saved = false;
    transactions.splice(at, rows.length);
    undoPayment?.();
    restoreReceipt?.();
    // Persistence derives the deposit holding from the new payment before writing storage.
    if(purchase && usesLinkedDeposit(purchase)){
      if(depositAsset && !assets.includes(depositAsset)) assets.push(depositAsset);
      if(depositAsset) purchase.depositAssetId = depositAsset.id;
      syncDepositAsset(state, purchase, genId, localDateStr());
    }
  } });
  if(!saved) showToast(receipt ? "Couldn’t save the transaction. The receipt is still in Needs filing." : rows.length > 1 ? "Couldn’t save the split. Try again." : "Couldn’t save the cost and payment. Try again.");
  return saved;
}
function performQuickLogSplit(){
  const amount = Number(document.getElementById("quickLogAmount").value);
  const date = document.getElementById("quickLogDate").value;
  const note = document.getElementById("quickLogNote").value.trim();
  const account = state.accounts.find(row => row.id === quickLog.splitAccountId);
  if(!date){ showToast("Enter the purchase date."); return; }
  const problem = quickLogSplitStatus(amount,date);
  if(problem){ showToast(problem); return; }
  if(state.accounts.length && !account){ showToast("Choose the account you paid from."); document.getElementById("quickLogAccount")?.focus(); return; }
  const lineAccounts = new Set(quickLogSplitLines(date)
    .filter(line => quickLog.parts.some(part => part.linkedExpenseId === line.id) && line.account).map(line => line.account));
  if(!account && lineAccounts.size > 1){ showToast("Add the account this purchase was paid from before saving the split."); return; }
  const draft = { id:genId("t"), date, what:note, amount, account:[...lineAccounts][0] || "" };
  if(account) setRowAccount(draft,"account",account.id);
  const rows = purchaseAllocations(draft,quickLog.parts);
  if(!rows) return;
  quickLog.submitting = true;
  if(!saveQuickLogPayment(rows[0],quickLog.receipt,null,rows)){ quickLog.submitting = false; return; }
  requestCloseActiveOverlay();
  renderTransactions();
  renderActualVsPlannedPanel();
  showToast("Logged " + fmtCurrency2.format(amount) + " in " + rows.length + " parts");
}
async function performQuickLog(full = false){
  if(!quickLog || quickLog.submitting) return;
  if(quickLog.parts){ performQuickLogSplit(); return; }
  const creatingCost = quickLog.propertyMode && quickLog.costId === "new";
  var receipt = quickLog.receipt;
  var amountEl = document.getElementById("quickLogAmount");
  var noteEl = document.getElementById("quickLogNote");
  var dateEl = document.getElementById("quickLogDate");
  var amount = amountEl ? (parseFloat(amountEl.value) || 0) : 0;
  // A zero/blank amount is the one thing this sheet genuinely can't infer, so it's the only
  // thing it refuses — everything else has a sensible default (today, One-off, no note).
  //
  // This used to reject `amount <= 0`, which quietly made refunds impossible to log: a refund
  // *is* a negative transaction here (see the Amount field's own note in transactionRowHtml),
  // and every path that could produce one — typing a minus, pasting one in — died on this line
  // with "Enter an amount first", which is not what was wrong. Magnitude is what has to be
  // non-zero; the sign comes from the Spend/Refund toggle.
  if(receipt) amount = Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) / 100 : 0;
  if(!amount && (!full || receipt || creatingCost)){
    showToast("Enter an amount first.");
    if(amountEl) amountEl.focus();
    return;
  }
  if(receipt && !dateEl?.value){
    showToast("Enter the transaction date.");
    dateEl?.focus();
    return;
  }
  var target;
  if(quickLog.propertyMode && (!full || receipt || creatingCost)){
    target = quickLogPropertyTarget();
    var missing = !target ? (quickLog.propertyId ? "Choose a property cost." : "Choose a property.") :
      !state.accounts.some(a => a.id === quickLog.accountId) ? "Choose the account you paid from." :
      dateEl && !dateEl.value ? "Enter the payment date." : "";
    if(missing){ showToast(missing); return; }
    if(creatingCost && !noteEl?.value.trim()){
      showToast("Enter a name for the new cost.");
      noteEl?.focus();
      return;
    }
  }
  if(quickLog.scheduledPurchase && !state.accounts.some(account => account.id === quickLog.accountId)){
    showToast("Choose the account you paid from.");
    document.getElementById("quickLogAccount")?.focus();
    return;
  }
  if(!full && quickLog.sign>0 && !quickLog.propertyMode && amount){
    const date=dateEl?.value || quickLog.date || localDateStr();
    const what=noteEl?.value.trim().toLowerCase();
    const match=state.transactions.find(t=>t.date===date && Math.round(t.amount*100)===Math.round(amount*100) &&
      (!quickLog.accountId || !t.accountId || t.accountId===quickLog.accountId) &&
      ((what && t.what?.trim().toLowerCase()===what) ||
        (quickLog.eventItemId && t.eventItemId===quickLog.eventItemId && (t.project||t.trip)===quickLog.projectId)));
    if(match){
      const draft=quickLog;
      draft.submitting=true;
      const proceed=await confirmDialog((match.what || "A purchase")+" for "+fmtCurrency2.format(match.amount)+" is already recorded on "+fmtDate(date)+". Is this another payment?",
        {title:"Possible duplicate",accept:"Log another",cancel:"Go back"});
      draft.submitting=false;
      if(!proceed || draft!==quickLog || !state.transactions.includes(match)) return;
    }
  }
  var sharing = quickLog.sign > 0 && eventBudget(state, quickLog.projectId)?.splitWithFriends === true && !!document.getElementById("quickLogShare")?.checked;
  if(!sharing || (full && !receipt)) quickLog.submitting = true;
  var catEl = document.getElementById("quickLogCategory");
  const transactionCount = state.transactions.length;
  var t = submitQuickLog(amount, noteEl ? noteEl.value : "", dateEl && dateEl.value ? dateEl.value : undefined, catEl ? catEl.value : "", sharing || full || !!receipt || creatingCost);
  if(!t) return;
  if(full && !receipt && !creatingCost){
    var propertyId = quickLog.propertyMode ? quickLog.propertyId : null;
    var propertyMode = quickLog.propertyMode;
    requestCloseActiveOverlay().then(closed => { if(closed) openFullTransaction(t, propertyMode, propertyId); });
    return;
  }
  const closeSpend = () => requestCloseActiveOverlay().then(closed => {
    if(closed && full) openFullTransaction(t, !!target, target?.id, true);
  });
  if(sharing){
    openEventSplit(quickLog.projectId, { draft:t, afterSave:closeSpend, moveReceipt:receipt?.move });
    return;
  }
  if(receipt || creatingCost){
    if(!saveQuickLogPayment(t, receipt, target)){ quickLog.submitting = false; return; }
    closeSpend();
    showToast(creatingCost
      ? "Added " + t.what + " and logged " + fmtCurrency2.format(t.amount)
      : "Logged " + fmtCurrency2.format(Math.abs(t.amount)) + (t.amount < 0 ? " refund" : "") + " and attached the receipt");
    return;
  }
  if(quickLog.scheduledPurchase){
    if(!commitAppendedTransactions(transactionCount)){ quickLog.submitting = false; return; }
    requestCloseActiveOverlay();
    showToast("Logged " + fmtCurrency2.format(Math.abs(t.amount)) + (t.amount < 0 ? " refund" : " payment"));
    return;
  }
  requestCloseActiveOverlay();
  if(t.forProperty) commit(["transactions", "purchases", "accounts", "assets", "properties", "debts"]);
  refreshAfterLedgerChange("shared");
  renderTransactions();
  // The whole point of logging is watching this move — refreshAfterLedgerChange only covers the
  // planned-budget side, so the actual-vs-planned bars need their own refresh to include the
  // transaction that was just recorded.
  renderActualVsPlannedPanel();
  if(!storageWriteProblem) showToast(t.amount < 0
    ? "Logged a " + fmtCurrency2.format(Math.abs(t.amount)) + " refund against " + transactionDisplayName(t, budgetLineItems())
    : "Logged " + fmtCurrency2.format(t.amount) + " to " + transactionDisplayName(t, budgetLineItems()) + (t.trip ? " · part of " + tripName(t.trip) : ""));
  if(t.project || t.trip || t.tripNo) renderTrips();
}
function tripName(id){ var tr = (state.trips || []).find(function(x){ return x.id === id; }); return tr ? tr.name : "the trip"; }
// ---------------- Income → Received (v3.46.0) ----------------
function renderReceivedSheet(){
  var root = document.getElementById("receivedRoot");
  if(root) root.innerHTML = receivedSheetHtml();
  focusOnOpen(root?.querySelector("#rcvAmount"), root?.querySelector("[data-rcv-close]"), { preventScroll:true });
}
var receivedOpener = null;
function closeReceivedSheetDom(){
  closeReceivedSheet();
  var root = document.getElementById("receivedRoot");
  if(root) root.innerHTML = "";
  if(receivedOpener && receivedOpener.isConnected) receivedOpener.focus({ preventScroll: true });
  receivedOpener = null;
}
function openReceivedSheetFor(target, date){
  receivedOpener = document.activeElement;
  openReceivedSheet(target, date);
  renderReceivedSheet();
  pushActiveOverlay(closeReceivedSheetDom, false, document.getElementById("receivedRoot"));
}
async function submitReceived(){
  if(!receivedSheet) return;
  var amountEl = document.getElementById("rcvAmount");
  var amount = parseAmountInput(amountEl.value || amountEl.placeholder);
  if(!(amount > 0)){ amountEl.focus(); showToast("Type the amount that arrived"); return; }
  // MO-14: the franking credit travels with a payout log (the field only exists for those).
  var creditEl = document.getElementById("rcvCredit");
  const date=document.getElementById("rcvDate").value || localDateStr();
  const account=document.getElementById("rcvAccount")?.value || "";
  if(state.incomeLog.some(r=>r.target===receivedSheet.target && r.date===date && Math.round(r.amount*100)===Math.round(amount*100))){
    const draft=receivedSheet;
    if(!await confirmDialog("This income and amount are already logged on "+fmtDate(date)+". Did you receive another payment?",{title:"Possible duplicate",accept:"Log another"}) || draft!==receivedSheet) return;
  }
  var rec = logIncomeReceived({ target: receivedSheet.target, amount: amount, date, account, what: document.getElementById("rcvNote").value, credit: creditEl ? Number(creditEl.value) || 0 : 0 });
  if(!rec){ showToast("Pick what it was"); return; }
  requestCloseActiveOverlay();
  afterReceivedChange();
  showUndoToast("Logged " + fmtCurrency2.format(amount) + " received", function(){ deleteIncomeReceived(rec.id); afterReceivedChange(); });
}
// ---------------- Every subscription in one list (v3.179.0, item 205) ----------------
function subNote(key){ if(!state.subscriptionNotes) state.subscriptionNotes = {}; return (state.subscriptionNotes[key] = state.subscriptionNotes[key] || {}); }
function tidySubNote(key){ var n = state.subscriptionNotes[key]; if(n && !n.cancelBy && !n.ignored) delete state.subscriptionNotes[key]; }
// ---------------- Automatic payments (v3.196.0, item 231) ----------------
// Set up on an account's card; Needs you and the bell open the same confirmation.
function afterAutoPay(){ commit(["autoPayments", "transfers"]); }
function answerAndUndo(p, answer, said){
  var before = p.ap.amount;
  var r = answerAutoPay(state, p.id, p.date, answer, genId);
  if(!r) return;
  var savedAmount = p.ap.amount, savedAnswer = p.ap.answers[p.date];
  afterAutoPay();
  showUndoToast(said, function(){
    var latest = state.autoPayments.find(ap => ap.id === p.id);
    if(latest?.answers?.[p.date] !== savedAnswer) return;
    answerAutoPay(state, p.id, p.date, { undo: true });
    if(answer.keep && latest.amount === savedAmount) latest.amount = before;
    afterAutoPay();
  });
}

export function openAutoPayConfirmation(id, date, opener){
  var pending = () => dueAutoPays(state, localDateStr()).find(p => p.id === id && p.date === date);
  var payment = pending();
  if(!payment || document.querySelector("dialog[open]")) return;
  var dialog = document.createElement("dialog");
  dialog.className = "app-dialog";
  dialog.setAttribute("aria-labelledby", "autoPayConfirmTitle");
  dialog.setAttribute("aria-describedby", "autoPayConfirmDetails");
  dialog.innerHTML = autoPayConfirmationHtml(payment, false);
  document.body.append(dialog);
  var close = pushModalOverlay(function(){
    dialog.close(); dialog.remove();
    var focus = opener?.isConnected && opener.getClientRects().length ? opener : [...document.querySelectorAll(".notif-bell-btn")].find(el => el.getClientRects().length);
    if(focus) focus.focus({ preventScroll:true });
  });
  function answer(fields, label){
    var p = pending();
    if(p) answerAndUndo(p, fields, label);
    close();
  }
  dialog.addEventListener("cancel", function(e){ e.preventDefault(); close(); });
  dialog.addEventListener("click", function(e){
    if(e.target.closest("[data-ap-cancel]")){ close(); return; }
    if(e.target.closest("[data-ap-yes]")){ answer({ paid:true }, "Recorded as a transfer"); return; }
    if(e.target.closest("[data-ap-skip]")){ answer({ skipped:true }, "Automatic payment marked as skipped"); return; }
    if(!e.target.closest("[data-ap-other]")) return;
    dialog.innerHTML = autoPayConfirmationHtml(payment, true);
    var amount = dialog.querySelector(".ap-other-amount");
    focusOnOpen(amount, dialog.querySelector("[data-ap-cancel]"), { select:true });
  });
  dialog.addEventListener("submit", function(e){
    e.preventDefault();
    var amount = dialog.querySelector(".ap-other-amount");
    if(!amount || !amount.reportValidity()) return;
    var keep = dialog.querySelector(".ap-other-keep").checked;
    answer({ paid:true, amount:amount.valueAsNumber, keep:keep }, "Recorded " + fmtCurrency2.format(amount.valueAsNumber) + (keep ? " and updated the scheduled amount" : ""));
  });
  dialog.showModal();
  dialog.querySelector("[data-ap-cancel]").focus();
}

export function wireOverrides(){  document.getElementById("scenarioOverrideRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-override-close]") || e.target === e.target.closest("[data-override-backdrop]")){
      closeScenarioOverridePanel();
      return;
    }
    var target = overrideBackdropTarget(e);
    if(!target) return;
    var resetBtn = e.target.closest("[data-override-reset]");
    if(resetBtn){
      resetScenarioOverride(target.section, target.idx, resetBtn.getAttribute("data-override-reset"));
      refreshAfterLedgerChange(target.section);
      renderScenarioOverridePanel();
      return;
    }
    var useBtn = e.target.closest("[data-override-use-everywhere]");
    if(useBtn){
      copyScenarioAmountToAll(target.section, target.idx, useBtn.getAttribute("data-override-use-everywhere"));
      refreshAfterLedgerChange(target.section);
      renderScenarioOverridePanel();
      return;
    }
  });
  document.getElementById("scenarioOverrideRoot").addEventListener("change", function(e){
    var input = e.target.closest(".scen-override-input");
    if(!input) return;
    var target = overrideBackdropTarget(e);
    if(!target) return;
    var scenarioName = input.getAttribute("data-override-scenario");
    setScenarioOverride(target.section, target.idx, scenarioName, parseFloat(input.value) || 0);
    refreshAfterLedgerChange(target.section);
    // Deferred to the next tick: this handler runs synchronously inside the input's own
    // 'change' dispatch, and rebuilding #scenarioOverrideRoot's innerHTML (an ancestor of the
    // input that's still mid-event) right now throws "the node to be removed is no longer a
    // child of this node" in Chromium — the same class of reentrant-DOM-mutation issue as the
    // checkbox preventDefault gotcha elsewhere in this codebase, just triggered by innerHTML
    // replacement instead of a checked-state revert.
    setTimeout(renderScenarioOverridePanel, 0);
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    if(document.querySelector("[data-override-backdrop]")) closeScenarioOverridePanel();
  });
}

// Bills to confirm, from the bell, Home's To do or a page's line (#415: their "catchup" action).
export function openBillsToConfirm(entries){
  openExpenseReview(entries);
  // openExpenseReview() can no-op (nothing due for review, or no expenses at all — see its own
  // early-return toasts), so check the panel actually rendered before claiming a history entry.
  if(document.querySelector("[data-review-backdrop]")) pushActiveOverlay(closeExpenseReview, false, document.getElementById("expenseReviewRoot"));
}
// "Paid" on a bill anywhere it's listed (Today's Bills card, Money → Bills): the payment, pre-filled, to check and save.
function openBillPaidSheet(btn){
  if(openBillPaid(btn.getAttribute("data-bill-paid"), btn.getAttribute("data-bill-due"), btn.getAttribute("data-bill-amount"))) pushActiveOverlay(closeExpenseReview, false, document.getElementById("expenseReviewRoot"));
}
// The same, from a To do or the bell (a bill that's due): its line's own amount.
export function openBillPaidFor(lineId, due, amount){ if(openBillPaid(lineId, due, amount)) pushActiveOverlay(closeExpenseReview, false, document.getElementById("expenseReviewRoot")); }
export function wireCashflowSheets(){
  document.getElementById("savingsBreakdown").addEventListener("toggle", function(e){
    if(e.currentTarget.open) renderBudgetPlan();
  });
  onPendingWork(() => !!quickLog?.receipt);
  document.addEventListener("click", function(e){
    var paid = e.target.closest && e.target.closest("[data-bill-paid]");
    if(paid){ e.preventDefault(); openBillPaidSheet(paid); }
  });
  // MO-8: the Bills prompt for a card with no repayment day — Accounts is where the day is set.
  document.addEventListener("click", function(e){
    if(e.target.closest && e.target.closest("[data-goto-accounts]")) showPage("accounts");
  });
  // MO-11: "Confirm" on a "to confirm" auto-pay row — the same dialog the bell opens.
  document.addEventListener("click", function(e){
    var btn = e.target.closest && e.target.closest("[data-ap-confirm]");
    if(!btn) return;
    openAutoPayConfirmation(btn.getAttribute("data-ap-confirm"), btn.getAttribute("data-ap-date"), btn);
  });
  // MO-12: "Log repayment" on an unpaid card row — the transfer form, pre-filled with this
  // card, the amount still owed and where it usually comes from. Same shape as the quick
  // action's openPayCard, but for the row's card and remainder rather than the first card.
  document.addEventListener("click", function(e){
    var btn = e.target.closest && e.target.closest("[data-log-card-repayment]");
    if(!btn) return;
    var card = btn.getAttribute("data-log-card-repayment");
    showPage("expenses", { replace: true });
    showExpensesSubpage("transactions", { replace: true });
    // Deferred like runQuickAction: the page render has to settle before the form exists.
    setTimeout(function(){
      transferForm.open = true;
      transferForm.preset = { from: btn.getAttribute("data-repay-from") || "", to: card, amount: Number(btn.getAttribute("data-repay-amount")) || 0, what: card + " repayment" };
      renderTransactions();
      transferForm.preset = null;
      var f = document.querySelector('#transactionsTable [data-tf="amount"]');
      if(f) f.scrollIntoView({ block: "center" });
      focusOnOpen(f, document.querySelector("#transactionsTable [data-tf-cancel]"), { preventScroll: true });
    }, 240);
  });
  document.getElementById("expenseReviewRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-review-close]") || e.target === e.target.closest("[data-review-backdrop]")){
      requestCloseActiveOverlay();
      return;
    }
    const dismiss = e.target.closest("[data-review-dismiss]");
    if(dismiss){ dismissReviewOccurrence(dismiss); return; }
    if(e.target.closest("[data-review-confirm]")){ performReviewConfirm(); return; }
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    if(document.querySelector("[data-review-backdrop]")) requestCloseActiveOverlay();
  });  // The Confirm button counts the ticked bills as they're ticked.
  document.getElementById("expenseReviewRoot").addEventListener("change", function(e){
    if(!e.target.classList.contains("bc-confirm-check")) return;
    if(!isSingleBillReview()) updateReviewSelection(e.currentTarget);
  });
  document.addEventListener("click", function(e){ var book = e.target.closest("[data-book-trip]"); if(book) openQuickLogSheet(book.dataset.bookTrip, book.dataset.bookItem, null, book); });
  document.addEventListener("click", function(e){
    const button = e.target.closest('#quickLogBtn, [data-budget-log-spend]');
    if(!button) return;
    const selector = button.id ? '#quickLogBtn' : '[data-budget-log-spend]';
    openQuickLogSheet(null, null, null, () => document.querySelector(selector)?.focus({ preventScroll: true }));
  });
  document.addEventListener("click", function(e){
    var button = e.target.closest("[data-purchase-bill-pay]");
    if(!button) return;
    openPurchaseBillPayment(button.closest("[data-property-id]")?.dataset.propertyId, button.dataset.purchaseBillPay, button);
  });
  document.addEventListener("click", function(e){
    var button = e.target.closest("[data-buy-log-payment]");
    if(!button) return;
    openBuyingPayment(button.closest("[data-purchase]")?.dataset.purchase, button.dataset.buyLogPayment, button);
  });
  document.getElementById("quickLogRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-qlog-close]") || e.target === e.target.closest("[data-qlog-backdrop]")){
      requestCloseActiveOverlay();
      return;
    }
    if(e.target.closest("[data-tx-add-full]")){ performQuickLog(true); return; }
    const repeat=e.target.closest("[data-qlog-repeat],[data-complete-merchant]");
    if(repeat){
      const note=document.getElementById("quickLogNote");
      const completion=repeat.dataset.completeMerchant;
      const pick=completion ? merchantCompletions(note.value).find(p=>p.name===completion) :
        quickLog.picks[repeat.dataset.qlogRepeat];
      if(!pick || (!completion && (note.value.trim() || !repeatPurchases(localDateStr()).some(p=>JSON.stringify(p)===JSON.stringify(pick))))){
        showToast("Details changed. Choose the purchase details below.");
        return;
      }
      note.value=pick.name;
      rerenderQuickLogPreservingInput(()=>{
        quickLog.repeat=pick;
        quickLog.projectId=pick.project;
        quickLog.accountId=pick.account;
        const line=budgetLineItems().find(row=>row.id===pick.line);
        quickLog.category=line?.category===pick.category ? "" : pick.category;
        quickLog.chipFilter="";
        setQuickLogLink(pick.line);
        renderQuickLogSheet();
      });
      document.querySelector(".qlog-panel").scrollTop=0;
      const amount=document.getElementById("quickLogAmount");
      (amount.value ? document.querySelector("[data-qlog-submit]") : amount).focus({preventScroll:true});
      return;
    }
    if(e.target.closest("[data-qlog-edit]")){
      delete quickLog.repeat;
      rerenderQuickLogPreservingInput(renderQuickLogSheet);
      document.getElementById("quickLogNote").focus();
      return;
    }
    if(e.target.closest("[data-qlog-suggestion]")){
      const note=document.getElementById("quickLogNote").value;
      const choice = quickLog.projectId ? null : quickLogMerchantSuggestion(note,quickLog.date || localDateStr());
      const suggested=quickLogItemSuggestion(note);
      const account=usualMerchantAccount(note,quickLog.date || localDateStr());
      if(!choice && !account && !suggested) return;
      rerenderQuickLogPreservingInput(function(){
        if(suggested) quickLog.eventItemId=suggested.id;
        if(choice?.line) setQuickLogLink(choice.line.id);
        if(account && !quickLog.accountId) quickLog.accountId=account.id;
        if(choice?.category) quickLog.category = choice.category === choice.line?.category ? "" : choice.category;
        renderQuickLogSheet();
      });
      document.getElementById("quickLogCategory")?.focus({preventScroll:true});
      return;
    }
    if(e.target.closest("[data-qlog-split]") && canSplitQuickLog()){
      const item = budgetLineItems().find(line => line.id === quickLog.linkedId);
      quickLog.parts = [{ linkedExpenseId:item?.id || "", category:quickLog.category || "", amount:"" }, { linkedExpenseId:"", category:"", amount:"" }];
      quickLog.splitAccountId = quickLog.accountId || state.accounts.find(account => account.id === item?.accountId || account.name === item?.account)?.id || "";
      rerenderQuickLogPreservingInput(renderQuickLogSheet);
      document.querySelector(".qlog-panel").scrollTop = 0;
      document.querySelector("[data-qlog-close]")?.focus({preventScroll:true});
      return;
    }
    if(e.target.closest("[data-qlog-split-back]")){
      delete quickLog.parts;
      rerenderQuickLogPreservingInput(renderQuickLogSheet);
      document.querySelector("[data-qlog-split]")?.focus({preventScroll:true});
      return;
    }
    if(e.target.closest("[data-qlog-even]")){
      const amounts=purchaseShares(document.getElementById("quickLogAmount").valueAsNumber,quickLog.parts.length);
      if(!amounts){ showToast("Enter a total with at least one cent per part."); return; }
      quickLog.parts.forEach((part,i)=>{
        part.amount=String(amounts[i]);
        document.querySelector('[data-qlog-part-amount="'+i+'"]').value=part.amount;
      });
      patchQuickLogSplitStatus();
      return;
    }
    const removePart = e.target.closest("[data-qlog-part-remove]");
    const addPart = e.target.closest("[data-qlog-part-add]");
    if(addPart || removePart){
      if(addPart) quickLog.parts.push({ linkedExpenseId:"", category:"", amount:"" });
      else if(quickLog.parts.length > 2) quickLog.parts.splice(Number(removePart.dataset.qlogPartRemove),1);
      rerenderQuickLogPreservingInput(renderQuickLogSheet);
      document.querySelector(addPart ? '[data-qlog-part-line="' + (quickLog.parts.length - 1) + '"]' : '[data-qlog-part-add]')?.focus();
      return;
    }
    if(e.target.closest("[data-qlog-property]")){
      rerenderQuickLogPreservingInput(function(){
        quickLog.projectId = null;
        quickLog.eventItemId = "";
        quickLog.share = false;
        setQuickLogLink(null);
        quickLog.propertyMode = true;
        quickLog.dateOpen = true;
        renderQuickLogSheet();
      });
      document.getElementById("quickLogProperty")?.focus({preventScroll:true});
      return;
    }
    // On a trip's days: part of the trip? (November 2026) — patched in place, so what's typed stays.

    var choice = e.target.closest("[data-event-answer], [data-event-chip], [data-qlog-chip]");
    if(choice){
      var eventId = choice.dataset.eventChip || choice.dataset.eventAnswer || "";
      var lineId = choice.dataset.qlogChip || "";
      rerenderQuickLogPreservingInput(function(){
        quickLog.propertyMode = false;
        if(quickLog.projectId !== eventId){ quickLog.eventItemId = ""; quickLog.share = false; }
        quickLog.projectId = eventId;
        // MO-6: an explicit "No, everyday" tap on the trip question — and only that tap —
        // records the trip as answered-no, so the submit can stamp tripNo for it.
        if(choice.hasAttribute("data-event-answer") && !eventId && choice.dataset.tripNo) quickLog.tripNo = choice.dataset.tripNo;
        setQuickLogLink(lineId);
        renderQuickLogSheet();
      });
      document.querySelector(eventId ? '[data-event-chip="' + CSS.escape(eventId) + '"]' : '[data-qlog-chip="' + CSS.escape(lineId) + '"]')?.focus({preventScroll:true});
      return;
    }
    var merchantChip = e.target.closest("[data-qlog-merchant]");
    if(merchantChip){
      // Fill the note without submitting. On touch, leave the keyboard closed until a field is tapped.
      var noteInput = document.getElementById("quickLogNote");
      if(noteInput){
        noteInput.value = merchantChip.getAttribute("data-qlog-merchant") || "";
        noteInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
      var amountInput = document.getElementById("quickLogAmount");
      focusOnOpen(amountInput, merchantChip, { preventScroll:true });
      return;
    }
    var refundChip = e.target.closest("[data-qlog-refund-of]");
    if(refundChip){
      var refundId = refundChip.getAttribute("data-qlog-refund-of");
      var refundTarget = state.transactions.find(function(x){ return x.id === refundId; });
      var wasSelected = quickLog.refundOf === refundId;
      rerenderQuickLogPreservingInput(function(){ setQuickLogRefundOf(refundId); renderQuickLogSheet(); });
      // Prefill the amount with what was actually paid — the whole point of picking a purchase —
      // unless the tap just deselected it, where leaving whatever is already typed alone is more
      // useful than clearing it back to blank.
      if(!wasSelected && refundTarget){
        var refundAmountInput = document.getElementById("quickLogAmount");
        if(refundAmountInput){
          refundAmountInput.value = Math.abs(Number(refundTarget.amount) || 0);
          refundAmountInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      return;
    }
    var signBtn = e.target.closest("[data-qlog-sign]");
    if(signBtn){
      rerenderQuickLogPreservingInput(function(){ setQuickLogSign(Number(signBtn.getAttribute("data-qlog-sign"))); });
      return;
    }
    if(e.target.closest("[data-qlog-more]")){
      rerenderQuickLogPreservingInput(function(){ setQuickLogShowAllChips(true); });
      return;
    }
    if(e.target.closest("[data-qlog-date-open]")){
      rerenderQuickLogPreservingInput(function(){ setQuickLogDateOpen(true); });
      return;
    }
    if(e.target.closest("[data-qlog-submit]")){ performQuickLog(); return; }
  });  // Typing in the sheet's search box narrows the chips. Patched, not re-rendered (see
  // setQuickLogChipFilter) — a re-render per keystroke would drop the caret out of the field
  // being typed into, the same reason picking a chip patches in place.
  document.getElementById("quickLogRoot").addEventListener("change", function(e){
    if(e.target.id === "quickLogCategory"){ quickLog.category = e.target.value; patchQuickLogSuggestion(); return; }
    if(quickLog.parts){
      const target = e.target;
      if(target.id === "quickLogAccount") quickLog.splitAccountId = target.value;
      if(target.id === "quickLogDate"){
        quickLog.date = target.value;
        quickLog.dateOpen = true;
        if(target.value){
          rerenderQuickLogPreservingInput(renderQuickLogSheet);
          document.getElementById("quickLogDate")?.focus({preventScroll:true});
        }
      }
      if(target.hasAttribute("data-qlog-part-category")) quickLog.parts[target.dataset.qlogPartCategory].category = target.value;
      if(target.hasAttribute("data-qlog-part-line")){
        const part = quickLog.parts[target.dataset.qlogPartLine];
        part.linkedExpenseId = target.value;
        const line = budgetLineItems().find(row => row.id === part.linkedExpenseId);
        const category = document.querySelector('[data-qlog-part-category="' + target.dataset.qlogPartLine + '"]');
        if(category) category.innerHTML = transactionCategoryOptionsHtml(part.category,line?.category);
      }
      patchQuickLogSplitStatus();
      return;
    }
    if(e.target.id === "quickLogProperty"){
      quickLog.propertyId = e.target.value;
      quickLog.costId = "";
      rerenderQuickLogPreservingInput(renderQuickLogSheet);
      document.getElementById("quickLogCost")?.focus({preventScroll:true});
      return;
    }
    if(e.target.id === "quickLogCost"){
      const refresh = quickLog.costId === "new" || e.target.value === "new";
      quickLog.costId = e.target.value;
      if(refresh){
        rerenderQuickLogPreservingInput(renderQuickLogSheet);
        const note = document.getElementById("quickLogNote");
        if(quickLog.costId === "new" && note && !note.value.trim()) note.value = quickLog.chipFilter || "";
        document.getElementById("quickLogCost")?.focus({ preventScroll:true });
      }
    }
    if(e.target.id === "quickLogAccount"){ quickLog.accountId = e.target.value; patchQuickLogSuggestion(); }
    if(e.target.id === "quickLogShare"){
      quickLog.share = e.target.checked;
      document.querySelector("[data-qlog-submit]").textContent = quickLog.share ? "Continue to split" : "Log spend";
      if(quickLog.receipt) document.querySelector("[data-tx-add-full]").textContent = quickLog.share ? "Continue to split and edit details →" : "Log spend and edit details →";
    }
    if(e.target.id === "quickLogItem"){
      quickLog.eventItemId = e.target.value;
      patchQuickLogSuggestion();
      updateQuickLogItemHint();
    }
    if(e.target.id === "quickLogDate"){
      quickLog.date = e.target.value;
      setQuickLogChipFilter(quickLog.chipFilter);
      patchQuickLogTrip();
      var context = document.querySelector(".qlog-context");
      if(context) context.textContent = quickLogContextText(budgetLineItems().find(function(l){ return l.id === quickLog.linkedId; }));
      patchQuickLogSuggestion();
    }
  });
  document.getElementById("quickLogRoot").addEventListener("input", function(e){
    if(quickLog.parts){
      if(e.target.hasAttribute("data-qlog-part-amount")) quickLog.parts[e.target.dataset.qlogPartAmount].amount = e.target.value;
      if(e.target.id === "quickLogAmount" || e.target.hasAttribute("data-qlog-part-amount")) patchQuickLogSplitStatus();
      return;
    }
    if(e.target.id === "quickLogNote"){
      const picks=document.querySelector(".qlog-repeat");
      if(picks) picks.hidden=!!e.target.value.trim();
      patchQuickLogSuggestion();
      return;
    }
    if(e.target.id === "quickLogSearch"){ setQuickLogChipFilter(e.target.value); return; }
    // A desktop keyboard has a minus key, so a negative amount typed straight into the field is
    // the natural thing to do there — and it must mean the same as tapping Refund, not quietly
    // disagree with a toggle still reading "Spend". The magnitude stays in the field and the
    // toggle carries the sign, which is the one rule this sheet has about the two of them.
    if(e.target.id !== "quickLogAmount") return;
    var typed = parseFloat(e.target.value);
    if(!(typed < 0)){ updateQuickLogItemHint(); return; }
    e.target.value = String(Math.abs(typed));
    rerenderQuickLogPreservingInput(function(){ setQuickLogSign(-1); });
  });  // Enter anywhere in the sheet logs it — on a phone that's the keyboard's own "go" key, so the
  // whole flow can be amount, chip, go without ever reaching for the button. The one exception is
  // the search box, where Enter means "the thing I just searched for": it picks the top match, so
  // a keyboard user can type three letters, press Enter and be on the right line without leaving
  // the field to hunt for the chip.
  document.getElementById("quickLogRoot").addEventListener("keydown", function(e){
    if(e.key !== "Enter" || e.target.matches("select, button")) return;
    e.preventDefault();
    if(e.target.id === "quickLogSearch"){
      var topMatch = document.querySelector(".qlog-chips [data-qlog-chip]");
      if(topMatch) topMatch.click();
      return;
    }
    performQuickLog();
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    if(document.querySelector("[data-qlog-backdrop]")) requestCloseActiveOverlay();
  });
  document.addEventListener("click",e=>{
    const deposit=e.target.closest("[data-deposit]");
    if(deposit) openReceivedSheetFor(deposit.dataset.deposit);
  });
  document.getElementById("logReceivedBtn").addEventListener("click", function(){ openReceivedSheetFor(); });
  document.getElementById("receivedBody").addEventListener("click", function(e){
    var del = e.target.closest("[data-rcv-del]");
    if(del){
      var restore = deleteIncomeReceived(del.getAttribute("data-rcv-del"));
      afterReceivedChange();
      if(restore) showUndoToast("Record deleted", function(){ restore(); afterReceivedChange(); });
      return;
    }
    var th = e.target.closest("[data-th-apply]");
    if(th){
      var who = th.getAttribute("data-th-apply"), before = takeHomeAdjust(who);
      setTakeHomeAdjust(who, Number(th.getAttribute("data-th-value")) || 0);
      renderAll(); persist();
      showUndoToast(Number(th.getAttribute("data-th-value")) ? who + "'s take-home planned at what lands" : who + "'s take-home back to the tax estimate", function(){ setTakeHomeAdjust(who, before); renderAll(); persist(); });
      return;
    }
    var log = e.target.closest("[data-rcv-log]");
    if(log){ openReceivedSheetFor(log.getAttribute("data-rcv-log")); return; }
    var tog = e.target.closest("[data-rcv-toggle]");
    if(tog){ toggleReceivedRow(tog.getAttribute("data-rcv-toggle")); renderReceived(); }
  });
  document.getElementById("receivedRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-rcv-close]") || e.target === e.target.closest("[data-rcv-backdrop]")){ requestCloseActiveOverlay(); return; }
    var chip = e.target.closest("[data-rcv-chip]");
    if(chip){
      var amountEl = document.getElementById("rcvAmount"), noteEl = document.getElementById("rcvNote"), dateEl = document.getElementById("rcvDate");
      var keep = [amountEl ? amountEl.value : "", noteEl ? noteEl.value : "", dateEl ? dateEl.value : ""];
      // Item 276: a typed amount survives the switch, but an untouched prediction is the
      // old target's — let the new sheet offer the new target's instead.
      var oldExp = expectedReceived(receivedSheet.target);
      var wasPred = keep[0] !== "" && oldExp && Math.abs(Number(keep[0]) - oldExp.amount) < 0.005;
      setReceivedTarget(chip.getAttribute("data-rcv-chip"));
      renderReceivedSheet();
      if(!wasPred) document.getElementById("rcvAmount").value = keep[0];
      document.getElementById("rcvNote").value = keep[1];
      if(keep[2]) document.getElementById("rcvDate").value = keep[2];
      return;
    }
    if(e.target.closest("[data-rcv-submit]")) submitReceived();
  });
  document.getElementById("receivedRoot").addEventListener("keydown", function(e){
    if(e.key === "Enter" && (e.target.id === "rcvAmount" || e.target.id === "rcvNote" || e.target.id === "rcvCredit")){ e.preventDefault(); submitReceived(); }
  });
  // MO-14: typing the cash fills the credit at the holding's usual rate — until the user types
  // a credit of their own, after which their figure stands and no longer follows the cash.
  document.getElementById("receivedRoot").addEventListener("input", function(e){
    if(e.target.id !== "rcvAmount") return;
    var creditEl = document.getElementById("rcvCredit");
    if(!creditEl || creditEl.value !== "" || !creditEl.getAttribute("data-credit-ratio")) return;
    var ratio = Number(creditEl.getAttribute("data-credit-ratio")) || 0;
    var cash = Number(e.target.value) || 0;
    if(cash > 0) creditEl.value = (Math.round(cash * ratio * 100) / 100).toFixed(2);
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && document.querySelector("[data-rcv-backdrop]")) requestCloseActiveOverlay();
  });
}

export function wireBillsCalendar(){
  // MO-29: "Dismiss" on an overdue Bills row — the same dismissal the Catch-up panel offers,
  // with the same undo. The key is the line id + due date, as the calendar reads it.
  document.addEventListener("click", function(e){
    var btn = e.target.closest && e.target.closest("[data-bill-dismiss]");
    if(!btn) return;
    var key = btn.getAttribute("data-bill-dismiss");
    var save = function(dismissed){
      var rollback = setBillOccurrenceDismissed(state, key, dismissed);
      var saved = true;
      commit(["dismissedBillOccurrences"], { rollback: function(){ rollback(); saved = false; } });
      return saved;
    };
    if(!save(true)){ showToast("Could not dismiss this reminder"); return; }
    renderBillsCalendar();
    showUndoToast("Reminder dismissed", function(){ if(save(false)) renderBillsCalendar(); else showToast("Could not restore this reminder"); });
  });
  // v3.83.0: Bills calendar — a line is a bill or a spending budget (auto, or set here).
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-bc-kind]")) return;
    var id = e.target.getAttribute("data-bc-kind");
    var line = loggableBudgetLineItems().find(function(i){ return i.id === id; });
    if(!line) return;
    if(e.target.value === "bill" || e.target.value === "spending") line.billKind = e.target.value;
    else delete line.billKind;
    persist();
    renderBillsCalendar();
    var kinds = document.querySelector("#billsCalendar .bc-kinds");
    if(kinds) kinds.open = true;
  });
  // November 2026: Bills as a list or a calendar — this visit's choice. "Stopped?" is asked in the Budget inbox now.
  document.addEventListener("click", function(e){
    var btn = e.target.closest && e.target.closest("[data-bills-view]");
    if(!btn) return;
    billsView.view = btn.getAttribute("data-bills-view");
    renderBillsCalendar();
    var again = document.querySelector('#billsCalendar [data-bills-view="' + billsView.view + '"]');
    if(again) again.focus({ preventScroll: true });
  });
}

export function wireForecast(){
  // ---------------- Balance forecast by the day (v3.180.0, item 206) ----------------
  document.addEventListener("change", function(e){
    var id = e.target.getAttribute && e.target.getAttribute("data-acct-buffer");
    if(id == null) return;
    var a = (state.accounts || []).find(function(x){ return x.id === id; });
    if(!a) return;
    var v = e.target.value.trim();
    const previous = a.buffer;
    if(v === "" || !Number.isFinite(Number(v))) delete a.buffer; else a.buffer = Math.max(0, Number(v));
    commit(["accounts"], { rollback(){
      if(previous === undefined) delete a.buffer;
      else a.buffer = previous;
    } });
  });
  document.addEventListener("change", function(e){
    var k = e.target.getAttribute && e.target.getAttribute("data-sub-cancel");
    if(k == null) return;
    if(e.target.value) subNote(k).cancelBy = e.target.value; else { subNote(k); delete state.subscriptionNotes[k].cancelBy; tidySubNote(k); }
    // MO-27: the row itself shows the date, so it needs the same re-render the ignore
    // handler below it already does — without it the picked date only appeared on the next
    // visit, while the toast claimed it was set.
    persist(); renderSubscriptions(); renderNotifBadge();
    showToast(e.target.value ? "A reminder comes a week before " + fmtDate(e.target.value) : "Cancel-by date cleared");
  });
  document.addEventListener("click", function(e){
    if(!e.target.closest) return;
    var ig = e.target.closest("[data-sub-ignore]");
    if(ig){
      var k = ig.getAttribute("data-sub-ignore"), n = subNote(k);
      if(n.ignored) delete n.ignored; else n.ignored = true;
      tidySubNote(k); persist(); renderSubscriptions(); renderNotifBadge();
      return;
    }
    if(e.target.closest("[data-sub-hidden]")){ subsUi.showHidden = !subsUi.showHidden; renderSubscriptions(); }
  });
}

export function wireAutoPay(){  document.addEventListener("click", function(e){
    var add = e.target.closest("[data-ap-add]");
    if(add){
      var name = add.getAttribute("data-ap-add");
      var acct = (state.accounts || []).find(function(x){ return x.name === name; }) || {};
      var owed = acct.type === "loan" || acct.type === "credit";
      if(!Array.isArray(state.autoPayments)) state.autoPayments = [];
      state.autoPayments.push(makeAutoPay({ from: owed ? "" : name, to: owed ? name : "", freq: "Monthly" }, localDateStr(), genId("ap")));
      commit(["autoPayments"]); renderAccounts();
      return;
    }
    var del = e.target.closest("[data-ap-del]");
    if(del){
      var di = (state.autoPayments || []).findIndex(function(x){ return x.id === del.getAttribute("data-ap-del"); });
      if(di === -1) return;
      var gone = state.autoPayments.splice(di, 1)[0];
      afterAutoPay();
      showUndoToast("Deleted the automatic payment — transfers it recorded stay", function(){ state.autoPayments.splice(di, 0, gone); afterAutoPay(); });
      return;
    }
  });
  document.addEventListener("change", function(e){
    var field = e.target.getAttribute && e.target.getAttribute("data-ap-field");
    if(!field) return;
    var ap = (state.autoPayments || []).find(function(x){ return x.id === e.target.getAttribute("data-ap-id"); });
    if(!ap) return;
    var v = e.target.value;
    if(field === "amount") ap.amount = Math.round((Number(v) || 0) * 100) / 100;
    else if(field === "line"){ if(v) ap.line = v; else delete ap.line; }
    else if(field === "what") ap.what = v.trim();
    else ap[field] = v;
    commit(["autoPayments"]);
    renderHomeSummary(); renderNotifBadge();
    // Rebuilt after the event: the note under it ("Next on …") follows the day and how often.
    if(field === "start" || field === "freq" || field === "line") setTimeout(renderAccounts, 0);
  });
}

export { openQuickLogSheet, openReceivedSheetFor };
