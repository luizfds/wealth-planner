import { canAllocate } from "../calc/eventreview.js";
import { openAllocation } from "./eventreview.js";
import { eventItemOptions } from "./eventitems.js";
import { canFileEvent, fileProject, eventBudget, eventItem, sharedEventForTransaction } from "../calc/projects.js";
// ---------------- Spending, wired (v3.206.1, item 237) ----------------
//
// Cash flow → Spending: the list's filters, money in, transfers, splits, bulk edit, the transaction table, trips,
// the review queue for new transactions and receipts.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { setAccountBalance, accountBalance } from "../calc/accounts.js";
import { linkTransaction, targetById, purchaseCostChoices, propertyPurchaseBills, propertyPaymentTarget } from "../calc/propertymoney.js";
import { txForUi, recordPropertyPayment } from "./propertymoney.js";
import { purchaseShares, addTransfer, deleteTransfer, splitTransaction, unsplit, bulkEditTransactions, bulkDeleteTransactions, retainSplitReceipts } from "../calc/cashflowlist.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { attachReceipt, detachReceipt } from "../calc/receipts.js";
import { deleteIncomeReceived } from "../calc/received.js";
import { instalmentChoices } from "../calc/bills.js";
import { removableDuplicate, merchantEvidence, toReview, keepTransaction, refileTransaction, applyRuleFromReview, keepAll, ruleOfferFor } from "../calc/reviewqueue.js";
import { saveView, deleteView, applyView, FILTER_FIELDS } from "../calc/txviews.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, parseAmountInput } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { saveReceiptFile, openReceipt, pruneReceipts } from "../lib/receipts.js";
import { hasArchivedHousehold } from "../lib/safekeeping.js";
import { onHorizontalSwipe } from "../lib/swipe.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { state, saveBatch, persist, commit, genId, storageWriteProblem } from "../state.js";
import { txFilters, txSelect, transferForm, splitEditing, resetTxFilters, setTxGrid, txFilterPanel, transferHint, txViewForm } from "./cashflow.js";
import { afterReceivedChange } from "./redraw.js";
import { transactionSummaryText, budgetLineItems, transactionAccount, transactionCategoryOptionsHtml } from "./expenses-lines.js";
import { renderTransactions, addTransaction, deleteTransaction, renderActualVsPlannedPanel, setTransactionsShowAll, setTransactionsRange, modernTransactionRowOpen, visibleSpendingIndices } from "./expenses-transactions.js";
import { firstRun, firstRunHtml } from "./firstrun.js";
import { offerTour } from "./tourwiring.js";
import { showPage, showExpensesSubpage } from "./nav.js";
import { receiptHolder } from "./receipts.js";
import { reviewPurchaseInvoice } from "./purchaseinvoicewiring.js";
import { txReview, txReviewHtml, filedImports } from "./reviewqueue.js";
import { rerenderTableFor, closeActiveModernRow, wireModernRowToggle, openNewRowModal, defineSavedValue } from "./rows.js";
import { renderTaxYear } from "./taxyear.js";
import { defineSection } from "../lib/sections.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { readInput, markField } from "../lib/validate.js";

var txTable, cfSearchTimer, txGridWide, txGridTimer, firstRunRoot, txReviewRoot, receiptInput, receiptFor;

export function openFilteredTransactions(filters){
  resetTxFilters();
  Object.assign(txFilters,filters);
  txFilterPanel.open = false;
  setTransactionsShowAll(false);
  if(showPage("expenses") === false) return;
  showExpensesSubpage("spending", { replace:true });
  renderTransactions();
  setTimeout(function(){ var t = document.getElementById("transactionsTable"); if(t) t.scrollIntoView({ behavior:"smooth", block:"start" }); },350);
}

export async function openFullTransaction(draft, propertyMode, propertyId, alreadySaved = false){
  if(await showPage("expenses") === false) return;
  showExpensesSubpage("spending", { replace:true });
  if(!alreadySaved && draft.amount && draft.forCost){
    var target = propertyPaymentTarget(state, draft.forProperty, draft.forCost);
    if(target?.type === "purchase") recordPropertyPayment(draft, target);
  }
  var idx = alreadySaved ? state.transactions.indexOf(draft) : state.transactions.length;
  if(idx < 0) return;
  if(propertyMode){
    txForUi.mode[idx] = "prop";
    txForUi.prop ||= {};
    txForUi.prop[idx] = propertyId || "";
  } else {
    delete txForUi.mode[idx];
  }
  addTransaction(draft, alreadySaved);
  openNewRowModal("transactionsTable", "tx", idx, modernTransactionRowOpen, draft.amount ? null : draft);
}

// ---------------- Spending's list, registered (v3.206.2, item 237b) ----------------
// "tx": a transaction, edited by Spending's own handlers — the generic row code only discards an untouched new one.
// Closing a transaction cancels a draft amount (rows.js restoreInvalidFields).
defineSavedValue("tx-amount", function(t){ return t.amount; });
defineSection("tx", {
  discardRows: function(){ return state.transactions; },
  discard: function(){ renderTransactions(); renderActualVsPlannedPanel(); persist(); }
});


// ---------------- Cash flow → Spending: filters, money in, transfers, splits, bulk edit (v3.59.0) ----------------
// v3.206.0 (item 236b): the commit redraws what reads them (lib/views.js) — on screen now, the rest when opened.
function afterTransactionsChange(){ commit(["transactions", "transfers", "incomeLog"]); }
function saveTxView(){
  var el = document.querySelector("#transactionsTable [data-cf-view-name]");
  var name = el ? el.value.trim() : "";
  if(!name){ if(el) el.focus(); showToast("Give the view a name"); return; }
  var v = saveView(state.txViews, name, txFilters, function(){ return genId("view"); });
  txViewForm.open = false;
  commit(["txViews"]); renderTransactions();
  if(v) showToast('Saved "' + v.name + '" — it\'s a chip above the list');
}
function pickedIndices(){
  return Object.keys(txSelect.picked).filter(function(k){ return txSelect.picked[k]; }).map(Number).filter(function(i){ return state.transactions[i]; });
}
// November 2026: a transaction's What it's for — a budget line, a property (and which of its costs or lines), a one-off.
// One commit; the undo puts every field back, and a hand-ticked cost's balance with it.
function linkFromEditor(idx, target, said){
  var t = state.transactions[idx];
  if(!t) return;
  var existingCost = target.type === "purchase" && target.cost !== "new";
  var undo = existingCost ? recordPropertyPayment(t, target) : linkTransaction(state, t, target, { genId });
  var touched = ["transactions", "purchases", "accounts", "assets", "properties", "debts"];
  modernTransactionRowOpen[idx] = true;
  commit(touched);
  if(said) showUndoToast(said, function(){ undo(); commit(touched); });
}
function onTxForClick(b){
  var idx = Number(b.getAttribute("data-tx-index"));
  var t = state.transactions[idx];
  if(!t) return true;
  if(b.hasAttribute("data-tx-for")){
    var mode = b.getAttribute("data-tx-for");
    txForUi.mode[idx] = mode;
    if(mode === "line" && t.forProperty) linkFromEditor(idx, { type: "line", lineId: null });
    else if(mode === "oneoff") linkFromEditor(idx, { type: "oneoff" });
    else { modernTransactionRowOpen[idx] = true; renderTransactions(); }
    var again = document.querySelector('#transactionsTable [data-tx-for="' + mode + '"][data-tx-index="' + idx + '"]');
    if(again) again.focus({ preventScroll: true });
    return true;
  }
  if(b.hasAttribute("data-tx-prop")){
    var pid = b.getAttribute("data-tx-prop"), x = targetById(state, pid);
    txForUi.prop = txForUi.prop || {}; txForUi.prop[idx] = pid;
    txForUi.mode[idx] = "prop";
    // A home's running costs are its budget lines; an investment or a purchase waits for which line or cost.
    modernTransactionRowOpen[idx] = true; renderTransactions();
    var next = document.querySelector('#transactionsTable [data-tx-prop-for="' + pid + '"][data-tx-index="' + idx + '"]');
    if(next && x) next.focus({ preventScroll: true });
    return true;
  }
  if(b.hasAttribute("data-tx-cost")){
    var forId = b.getAttribute("data-tx-prop-for"), cost = b.getAttribute("data-tx-cost"), px = targetById(state, forId);
    if(!px) return true;
    var choice = (px.purchase ? purchaseCostChoices(px.purchase, true) : propertyPurchaseBills(px.property)).find(c => c.id === cost);
    if(choice || (px.purchase && cost === "new")) linkFromEditor(idx, { type:px.purchase ? "purchase" : "property", id:forId, cost },
      "For " + px.name + " — " + (choice?.what || "a new cost"));
    return true;
  }
  if(b.hasAttribute("data-tx-propline")){
    var ipId = b.getAttribute("data-tx-prop-for"), lineId = b.getAttribute("data-tx-propline"), ix = targetById(state, ipId);
    linkFromEditor(idx, { type: "property", id: ipId, lineId: lineId }, "For " + (ix ? ix.name : "the property"));
    return true;
  }
  return false;
}
function onCashflowListClick(e){
  var b = e.target.closest("button");
  if(!b || b.disabled) return;
  if(b.closest(".txfor") && onTxForClick(b)) return;
  if(b.hasAttribute("data-cf-dir")){ txFilters.direction = b.getAttribute("data-cf-dir"); setTransactionsShowAll(false); renderTransactions(); return; }
  if(b.hasAttribute("data-cf-clear")){ resetTxFilters(); setTransactionsRange('month'); var clearFocus = document.querySelector('#transactionsTable [data-cf-panel]'); if(clearFocus) clearFocus.focus(); return; }
  if(b.hasAttribute('data-cf-search')){
    txFilterPanel.search = !txFilterPanel.search;
    renderTransactions();
    var table = document.getElementById("transactionsTable");
    var search = table.querySelector('[data-cf-filter="text"]');
    focusOnOpen(search?.getClientRects().length ? search : null, table.querySelector("[data-cf-search]"));
    return;
  }
  // v3.168.0: saved views — pick one, name the filters as one, or delete the one you're on.
  if(b.hasAttribute("data-cf-view")){
    var view = (state.txViews || []).find(function(v){ return v.id === b.getAttribute("data-cf-view"); });
    if(view){ Object.assign(txFilters, applyView(view)); txFilterPanel.open = false; setTransactionsShowAll(false); renderTransactions(); document.querySelector('#transactionsTable .record-toolbar [data-cf-panel]').focus(); }
    return;
  }
  if(b.hasAttribute("data-cf-view-save")){
    txViewForm.open = true; renderTransactions();
    const view = document.getElementById("transactionsTable");
    focusOnOpen(view.querySelector("[data-cf-view-name]"), view.querySelector("[data-cf-view-cancel]"));
    return;
  }
  if(b.hasAttribute("data-cf-view-cancel")){ txViewForm.open = false; renderTransactions(); return; }
  if(b.hasAttribute("data-cf-view-confirm")){ saveTxView(); return; }
  if(b.hasAttribute("data-cf-view-del")){
    var gone = deleteView(state.txViews, b.getAttribute("data-cf-view-del"));
    if(gone){
      commit(["txViews"]); renderTransactions();
      showUndoToast('Deleted the view "' + gone.name + '"', function(){ state.txViews.push(gone); commit(["txViews"]); renderTransactions(); });
    }
    return;
  }
  if(b.hasAttribute("data-cf-panel")){ txFilterPanel.open = !txFilterPanel.open; renderTransactions(); var first = document.querySelector(txFilterPanel.open ? '#transactionsTable #cfFilterRow select' : '#transactionsTable .record-toolbar [data-cf-panel]'); if(first) first.focus(); return; }
  if(b.hasAttribute("data-cf-chip-clear")){ txFilters[b.getAttribute("data-cf-chip-clear")] = ""; setTransactionsShowAll(false); renderTransactions(); var fb = document.querySelector('#transactionsTable [data-cf-panel]'); if(fb) fb.focus(); return; }
  if(b.hasAttribute("data-cf-select")){ txSelect.on = !txSelect.on; txSelect.picked = {}; renderTransactions(); var selectionFocus = document.querySelector(txSelect.on ? '#transactionsTable > .cf-filters > [data-cf-select]' : '#transactionsTable [data-overflow-toggle]'); if(selectionFocus) selectionFocus.focus(); return; }
  // November 2026: Import folds away under the list; the list's tools open it.
  if(b.hasAttribute("data-cf-import")){
    var menu = b.closest("details"); if(menu) menu.open = false;
    var card = document.getElementById("bankImportCard");
    if(card){ card.open = true; card.scrollIntoView({ behavior: "smooth", block: "start" }); var pick = document.getElementById("bankImportPickBtn"); if(pick) pick.focus({ preventScroll: true }); }
    return;
  }
  if(b.hasAttribute("data-cf-transfer")){
    transferForm.open = true; renderTransactions();
    var transfer = document.getElementById("transactionsTable");
    focusOnOpen(transfer.querySelector('[data-tf="amount"]'), transfer.querySelector("[data-tf-cancel]"));
    return;
  }
  if(b.hasAttribute("data-tf-cancel")){ transferForm.open = false; renderTransactions(); document.querySelector('#transactionsTable [data-overflow-toggle]').focus(); return; }
  if(b.hasAttribute("data-tf-save")){
    var get = function(k){ var el = document.querySelector('#transactionsTable [data-tf="' + k + '"]'); return el ? (el.type === "checkbox" ? el.checked : el.value) : ""; };
    var amt = Number(get("amount"));
    if(!(amt > 0)){ showToast("Enter the amount moved"); return; }
    if(!get("from") || get("from") === get("to")){ showToast("Pick two different accounts"); return; }
    transferForm.open = false;
    saveTransfer({ date: get("date") || localDateStr(), amount: amt, from: get("from"), to: get("to"), what: get("what") }, get("balances"), "Transfer saved");
    return;
  }
  if(b.hasAttribute("data-cf-del-transfer")){
    var goneTransfer = deleteTransfer(b.getAttribute("data-cf-del-transfer"));
    renderTransactions(); commit(["transfers"]);
    if(goneTransfer) showUndoToast("Transfer deleted (balances unchanged)", function(){ state.transfers.splice(goneTransfer.index, 0, goneTransfer.record); renderTransactions(); commit(["transfers"]); });
    return;
  }
  if(b.hasAttribute("data-cf-del-in")){
    var restore = deleteIncomeReceived(b.getAttribute("data-cf-del-in"));
    afterReceivedChange();
    if(restore) showUndoToast("Record deleted", function(){ restore(); afterReceivedChange(); });
    return;
  }
  if(b.hasAttribute("data-cf-pick-all")){ visibleSpendingIndices().forEach(function(i){ txSelect.picked[i] = true; }); renderTransactions(); return; }
  if(b.hasAttribute("data-cf-bulk-apply")){
    var idxs = pickedIndices();
    var lineSel = document.querySelector('#transactionsTable [data-cf-bulk="line"]').value;
    var acctSel = document.querySelector('#transactionsTable [data-cf-bulk="account"]').value;
    var classEl = document.querySelector('#transactionsTable [data-cf-bulk="class"]');
    var classSel = classEl ? classEl.value : "__keep";
    var eventId = document.querySelector('#transactionsTable [data-cf-bulk="event"]')?.value ?? "__keep";
    var changes = {};
    var skipped = 0;
    if(eventId !== "__keep"){
      if(eventId && !eventBudget(state, eventId)){ showToast("Choose an event budget that still exists"); return; }
      if(eventId && lineSel !== "__keep"){ showToast("Set Line to keep when assigning an event budget"); return; }
      changes.eventId = eventId;
      const itemId=document.querySelector('#transactionsTable [data-cf-bulk="item"]')?.value;
      if(itemId){
        const event=eventBudget(state,eventId);
        if(event?.archived || !eventItem(event,itemId)){ showToast("Choose an available event item"); return; }
        changes.eventItemId=itemId;
      }
      const eligible = idxs.filter(i => canFileEvent(state, state.transactions[i], eventId) &&
        (!itemId || (state.transactions[i].amount>0 && canAllocate(state,state.transactions[i]))));
      skipped = idxs.length - eligible.length;
      idxs = eligible;
    }
    if(lineSel !== "__keep") changes.linkedExpenseId = lineSel;
    if(acctSel !== "__keep") changes.account = acctSel;
    if(classSel !== "__keep") changes.classification = classSel;
    if(!Object.keys(changes).length){ showToast("Choose a line, event budget, account or classification to set"); return; }
    if(!idxs.length){ showToast(skipped ? "No eligible purchases selected" : "Select transactions to update"); return; }
    var before = idxs.map(function(i){ return { row: state.transactions[i], values: { ...state.transactions[i] } }; });
    var n = bulkEditTransactions(idxs, changes);
    txSelect.picked = {};
    afterTransactionsChange();
    showUndoToast("Updated " + n + " transaction" + (n === 1 ? "" : "s") + (skipped ? " · " + skipped + " ineligible skipped" : ""), function(){
      before.forEach(function(x){ const i = state.transactions.indexOf(x.row); if(i !== -1) state.transactions[i] = x.values; });
      afterTransactionsChange();
    });
    return;
  }
  if(b.hasAttribute("data-cf-bulk-delete")){
    var del = pickedIndices();
    if(!del.length) return;
    var removed = bulkDeleteTransactions(del);
    if(!removed.length){ showToast("Remove the shared links in Event budgets before deleting these transactions"); return; }
    const undoReceipts = retainSplitReceipts(removed.map(row=>row.t),state.transactions);
    txSelect.picked = {};
    afterTransactionsChange();
    showUndoToast("Deleted " + removed.length + " transaction" + (removed.length === 1 ? "" : "s") + (removed.length < del.length ? " · shared history kept" : ""), function(){ undoReceipts(); removed.forEach(function(x){ state.transactions.splice(x.index, 0, x.t); }); afterTransactionsChange(); });
    return;
  }
  if(b.matches("[data-split-even], [data-split-percent]")){
    const purchase=state.transactions[splitEditing.idx];
    const percent=b.hasAttribute("data-split-even")?null:b.closest(".cf-split").querySelector("[data-first-percent]").valueAsNumber;
    const amounts=purchaseShares(purchase?.amount,splitEditing.parts.length,percent);
    if(!amounts){ showToast("Choose a split with at least one cent per part."); return; }
    splitEditing.parts.forEach((part,i)=>{ part.amount=amounts[i]; });
    renderTransactions();
    return;
  }
  if(b.hasAttribute("data-cf-split-add")){ splitEditing.parts.push({ linkedExpenseId: null, amount: "" }); renderTransactions(); return; }
  if(b.hasAttribute("data-cf-split-del")){ splitEditing.parts.splice(Number(b.getAttribute("data-cf-split-del")), 1); renderTransactions(); return; }
  if(b.hasAttribute("data-cf-split-cancel")){ splitEditing.idx = null; splitEditing.parts = []; renderTransactions(); return; }
  if(b.hasAttribute("data-cf-split-save")){
    const purchase = state.transactions[splitEditing.idx];
    var made = splitTransaction(splitEditing.idx, splitEditing.parts, purchase && transactionAccount(purchase));
    splitEditing.idx = null; splitEditing.parts = [];
    if(made){ afterTransactionsChange(); showToast("Purchase split into " + made.length + " allocations"); }
    else { renderTransactions(); showToast("Use at least two amounts that add up to the purchase total"); }
    return;
  }
}
// The collapsed row's title/subline (built once, at render time, from t.what and
// transactionSummaryText()) is also what's visible in an *open* row's sticky header — but
// editing tx-what/tx-link/tx-account only ever mutated state.transactions directly, with
// nothing re-deriving that header text afterward. The edit was always saved correctly; the
// header just silently went stale until something else (navigating away and back, etc.)
// happened to trigger a full renderTransactions(). tx-date doesn't need this: it already forces
// a full re-render itself (see below) since a date edit can also re-sort the row's position.
function patchTransactionRowHeader(row, t){
  var nameEl = row.querySelector(".m-row-name");
  if(nameEl) nameEl.textContent = transactionDisplayName(t, budgetLineItems());
  var subEl = row.querySelector(".m-row-sub");
  if(subEl) subEl.innerHTML = transactionSummaryText(t);
}
// A transfer saved, and with `moveBalances` both accounts' balances moved by it (where each has
// one) — the transfer form and Checks' "Save repayment" (v3.146.0). Undo puts both back (v3.144.0).
// What a transfer touches (v3.206.0, item 236b: its commit redraws what reads them): the transfers, and —
// when it moved both balances — "balances": the money in the accounts and the records that hold it (a Cash
// asset, a debt, a property's loan or offset). Not "accounts" — nothing about an account but its balance
// changed, and every Cash flow list reads accounts for their names.
function transferTouched(balancesMoved){ return balancesMoved ? ["transfers", "balances"] : ["transfers"]; }
function saveTransfer(t, moveBalances, message){
  var rec = addTransfer(t);
  var moved = [], before = [];
  if(moveBalances){
    [[rec.from, -1], [rec.to, 1]].forEach(function(pair){
      var acct = state.accounts.find(function(a){ return a.name === pair[0]; });
      if(!acct) return;
      var bal = accountBalance(acct);
      if(bal.balance == null) return;
      before.push([acct, bal.balance]);
      // Money into a card or loan lowers what's owed; out of one raises it.
      var delta = (bal.owed ? -pair[1] : pair[1]) * rec.amount;
      setAccountBalance(acct, bal.balance + delta, rec.date);
      moved.push(acct.name);
    });
  }
  commit(transferTouched(moved.length > 0));
  showUndoToast(message + (moved.length ? " — " + moved.join(" and ") + " updated" : ""), function(){
    deleteTransfer(rec.id);
    before.forEach(function(b){ setAccountBalance(b[0], b[1], rec.date); });
    commit(transferTouched(before.length > 0));
  });
  return rec;
}
var firstRunReturnFocus = null, firstRunInertSiblings = [];
function renderFirstRun(){
  var wasOpen = !!firstRunRoot.querySelector('[role="dialog"]');
  var focused = document.activeElement;
  var field = firstRunRoot.contains(focused) && focused.getAttribute("data-fr");
  if(firstRun.open && !wasOpen){
    firstRunReturnFocus = focused;
    // Hide the background from keyboard and accessibility-tree navigation while modal.
    firstRunInertSiblings = Array.from(document.body.children).filter(function(el){ return el !== firstRunRoot && !el.inert; });
    firstRunInertSiblings.forEach(function(el){ el.inert = true; });
  }
  firstRunRoot.innerHTML = firstRun.open ? firstRunHtml() : "";
  if(firstRun.open){
    var target = field && Array.from(firstRunRoot.querySelectorAll("[data-fr]")).find(function(el){ return el.getAttribute("data-fr") === field; });
    if(target) target.focus();
    else focusOnOpen(firstRunRoot.querySelector("input,select"), firstRunRoot.querySelector("[data-fr-close]"));
  } else if(wasOpen){
    firstRunInertSiblings.forEach(function(el){ el.inert = false; });
    firstRunInertSiblings = [];
    // #339: the setup is over, finished or not — now, and not beside it, is when the tour is offered.
    offerTour();
    var opener = firstRunReturnFocus;
    firstRunReturnFocus = null;
    // A redraw may have replaced the opener while the sheet was open, and the one drawn in its place may not show
    // yet (#282: one try found it hidden, and focus stayed on the page body). So it tries each frame for a second,
    // only while focus is still nowhere, and stops as soon as it lands.
    var tries = 0;
    setTimeout(function restore(){
      if(firstRun.open) return;
      var active = document.activeElement;
      if(active && active !== document.body && active.isConnected) return;
      var shown = function(el){ return el.isConnected && el.getClientRects().length > 0 && !el.closest("[inert]"); };
      var target = opener && shown(opener) ? opener : Array.from(document.querySelectorAll('[data-firstrun-open]')).find(shown);
      if(target) target.focus();
      if(document.activeElement === target && target) return;
      if(++tries < 60) requestAnimationFrame(restore);
    }, 0);
  }
}
function renderTxReview(){
  txReviewRoot.innerHTML = txReview.open ? txReviewHtml() : "";
  var card = txReviewRoot.querySelector("[data-txr-card]");
  if(card) onHorizontalSwipe(card, { onSwipeRight: function(){ txrKeep(); }, onSwipeLeft: function(){ txrChange(); } });
  var f = txReviewRoot.querySelector(".txr-actions .btn-primary");
  if(f) f.focus({ preventScroll: true });
}
function openTxReview(button){
  if(txReview.open) return;
  var range = button.dataset.txrFrom ? { start: button.dataset.txrFrom, end: button.dataset.txrTo } : null;
  var fromBudget = !!button.closest("#budgetSplitBody");
  const fromToday = !!button.closest("#homeSummary");
  var fallback = fromToday ? "#homeNeedsHeading" : range ? '#monthReviewBody [aria-current="step"]' : fromBudget ? "#moneyReviewInbox" : "#quickLogBtn";
  Object.assign(txReview, { open: true, range: range, mode: "card", choice: null, kept: 0, fromToday });
  renderTxReview();
  pushActiveOverlay(function(){
    txReview.open = false; txReview.range = null; renderTxReview();
    var target = button.isConnected ? button : document.querySelector(fallback);
    if(!target && fromBudget) target = document.getElementById("budgetSplitCard");
    if(target && target.getClientRects().length) target.focus({ preventScroll: true });
  }, false, document.getElementById("txReviewRoot"));
}
function txrCurrent(){ return toReview(state.transactions, txReview.range)[0]; }
function saveTxReview(rows, change, saveRule = false){
  const before = rows.map(row => [row, { ...row }]);
  const ruleList = state.importRules;
  const rules = saveRule ? structuredClone(ruleList) : null;
  const n = change();
  if(!n){ finishTxReview(0); return false; }
  let saved = true;
  commit(saveRule ? ["transactions", "importRules"] : ["transactions"], { rollback:() => {
    saved = false;
    for(const [row, previous] of before){
      for(const key of ["reviewed", "linkedExpenseId", "category"]){
        if(Object.hasOwn(previous, key)) row[key] = previous[key];
        else delete row[key];
      }
    }
    if(rules) ruleList.splice(0, ruleList.length, ...rules);
  } });
  if(saved) finishTxReview(n);
  return saved;
}
function finishTxReview(n){
  txReview.mode = "card"; txReview.choice = null;
  txReview.kept += n;
  if(n && txReview.fromToday && !txrCurrent()){
    const count = txReview.kept;
    requestCloseActiveOverlay().then(closed => {
      if(closed) showToast(count + (count === 1 ? " transaction reviewed" : " transactions reviewed"));
    });
    return;
  }
  renderTxReview();
}
function txrKeep(){
  var t = txrCurrent();
  if(!t || txReview.mode !== "card") return;
  saveTxReview([t], () => { keepTransaction(t); return 1; });
}
function txrChange(){
  var t = txrCurrent();
  if(!t || txReview.mode !== "card") return;
  txReview.editingId = t.id; txReview.mode = "change"; renderTxReview();
}
function afterReceiptChange(owner){
  if(owner.startsWith("event-item:")) commit(["projects","trips"]);
  else if(owner.startsWith("purchase-invoice:")) commit(["purchases"]);
  else if(owner.startsWith("property-invoice:")) commit(["properties"]);
  else { persist(); renderTransactions(); rerenderTableFor("shared"); renderTaxYear(); }
}

export function wireSpending(){
  // ---------------- Transactions: real dated spend, separate from the planned budget ----------------
  // The Transactions time-range picker. Delegated off the card because renderTransactions()
  // rebuilds the control itself on every change.
  // v3.144.0: the transfer form's word about a card repayment's From, as the accounts are picked.
  document.getElementById("transactionsTable").addEventListener("change", function(e){
    if(e.target.matches('[data-cf-bulk="event"]')){
      const event=eventBudget(state,e.target.value);
      const bar=e.target.closest(".cf-bulk");
      bar.querySelector("[data-bulk-item-field]")?.remove();
      if(event?.items?.length && !event.archived){
        e.target.closest("label").insertAdjacentHTML("afterend",
          '<label class="cf-filter" data-bulk-item-field><span id="cfBulkItemLabel">Event item</span><select class="field-control" aria-labelledby="cfBulkItemLabel" data-cf-bulk="item">'+
          eventItemOptions(event,null,"Keep if already in this event")+'</select></label>');
      }
      return;
    }
    var k = e.target.getAttribute && e.target.getAttribute("data-tf");
    if(k !== "from" && k !== "to") return;
    var q = function(x){ var el = document.querySelector('#transactionsTable [data-tf="' + x + '"]'); return el ? el.value : ""; };
    var hintEl = document.querySelector("#transactionsTable [data-tf-hint]");
    if(!hintEl) return;
    var text = transferHint(q("from"), q("to"), state.accounts, state.transfers);
    hintEl.textContent = text; hintEl.hidden = !text;
  });
  document.getElementById("transactionsTable").addEventListener("click", function(e){
    var rangeBtn = e.target.closest("[data-tx-range]");
    if(rangeBtn){ setTransactionsRange(rangeBtn.getAttribute("data-tx-range")); return; }
    onCashflowListClick(e);
  });  // "Show me in Spending" from anywhere: a button with data-sv and a data-sv-<filter> per filter to set
  // (data-sv-category, data-sv-line, data-sv-from …) opens Spending filtered to exactly that.
  document.addEventListener("click", function(e){
    var b = e.target.closest && e.target.closest("[data-sv]");
    if(!b) return;
    e.preventDefault();
    var filters = {};
    FILTER_FIELDS.forEach(function(k){ var v = b.getAttribute("data-sv-" + k); if(v != null) filters[k] = v; });
    openFilteredTransactions(filters);
  });  // Split / Merge live inside a transaction's edit area, which on a phone opens as a sheet — so these
  // are delegated from the document rather than the list.
  document.addEventListener("click", function(e){
    var sp = e.target.closest("[data-tx-split]");
    if(sp){
      var idx = Number(sp.getAttribute("data-tx-split")), t = state.transactions[idx];
      if(!t) return;
      if(sharedEventForTransaction(state, t)){ showToast("Remove the shared link in Event budgets before splitting"); return; }
      var half = Math.round((Number(t.amount) || 0) / 2 * 100) / 100;
      splitEditing.idx = idx;
      splitEditing.parts = [{ linkedExpenseId: t.linkedExpenseId || null, amount: half }, { linkedExpenseId: null, amount: Math.round(((Number(t.amount) || 0) - half) * 100) / 100 }];
      closeActiveModernRow();
      renderTransactions();
      var ed = document.querySelector("#transactionsTable .cf-split");
      if(ed) ed.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    var un = e.target.closest("[data-tx-unsplit]");
    if(un){
      var merged = unsplit(un.getAttribute("data-tx-unsplit"));
      closeActiveModernRow();
      if(merged){ afterTransactionsChange(); showToast("Merged back into one transaction — link it to a line"); }
      else showToast("Remove the shared links in Event budgets before merging");
    }
  });
  txTable = document.getElementById("transactionsTable");  // v3.167.0 (item 197): on a phone, swipe a transaction left for Edit, Split and Delete (with the
  // usual undo); swipe it back, or tap anywhere else, to put them away. The tray's buttons carry the
  // same data-tx-* attributes as the editor's, so the document's handlers do the work.
  (function(){
    var phone = window.matchMedia("(max-width: 880px)"), sw = null, shown = null, TRAY = 216;
    function trayHtml(idx, disclosure = false){
      var t = state.transactions[idx] || {};
      const event=eventBudget(state,t.project||t.trip);
      const assign=event?.items?.length && !event.archived && t.amount>0 && canAllocate(state,t);
      return (disclosure ? '<div class="tx-action-list">' : '<div class="row-swipe-tray" inert>') +
        '<button type="button" class="btn btn-sm" data-swipe-edit>Edit</button>' +
        (assign ? '<button type="button" class="btn btn-sm" data-swipe-item>Item</button>' : '') +
        (t.splitGroup ? '<button type="button" class="btn btn-sm" data-tx-unsplit="' + escapeAttr(t.splitGroup) + '">Merge</button>'
          : '<button type="button" class="btn btn-sm" data-tx-split="' + idx + '">Split</button>') +
        '<button type="button" class="btn btn-sm btn-danger" data-tx-del="' + idx + '">Delete</button></div>';
    }
    function putAway(){
      if(!shown) return;
      var row = shown; shown = null;
      row.querySelector("[data-tx-actions]")?.setAttribute("aria-expanded", "false");
      row.querySelector(":scope > .tx-action-list")?.remove();
      row.classList.remove("swiped");
      row.querySelector(":scope > .row-swipe-tray")?.setAttribute("inert", "");
      setTimeout(function(){ if(!row.classList.contains("swiped")){ var t = row.querySelector(":scope > .row-swipe-tray"); if(t) t.remove(); } }, 200);
    }
    txTable.addEventListener("touchstart", function(e){
      sw = null;
      if(!phone.matches || e.touches.length !== 1 || e.target.closest(".row-swipe-tray, .tx-action-list, [data-tx-actions]")) return;
      var row = e.target.closest(".m-row.tx-row:not(.open)");
      if(!row || row.querySelector(":scope > .tx-action-list")) return;
      sw = { row: row, x0: e.touches[0].clientX, y0: e.touches[0].clientY, dx: 0, horiz: null, base: row === shown ? -TRAY : 0 };
    }, { passive: true });
    txTable.addEventListener("touchmove", function(e){
      if(!sw) return;
      var dx = e.touches[0].clientX - sw.x0, dy = e.touches[0].clientY - sw.y0;
      if(sw.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sw.horiz = Math.abs(dx) > Math.abs(dy) * 1.5;
      if(!sw.horiz) return;
      if(sw.row !== shown) putAway();
      if(!sw.row.querySelector(":scope > .row-swipe-tray")) sw.row.insertAdjacentHTML("beforeend", trayHtml(Number(sw.row.getAttribute("data-index"))));
      sw.dx = dx;
      var s = sw.row.querySelector(":scope > .m-row-summary");
      s.style.transition = "none";
      s.style.transform = "translateX(" + Math.max(-TRAY, Math.min(0, sw.base + dx)) + "px)";
    }, { passive: true });
    txTable.addEventListener("touchend", function(){
      if(!sw || !sw.horiz){ sw = null; return; }
      var row = sw.row, at = sw.base + sw.dx, s = row.querySelector(":scope > .m-row-summary");
      sw = null;
      s.style.transition = s.style.transform = "";
      if(at < -TRAY / 3){
        row.classList.add("swiped");
        row.querySelector(":scope > .row-swipe-tray")?.removeAttribute("inert");
        shown = row;
      }
      else { shown = row; putAway(); }
    });
    // The disclosure and swipe tray offer the same actions and can be dismissed independently.
    document.addEventListener("click", function(e){
      var toggle = e.target.closest("[data-tx-actions]");
      if(toggle){
        const row = toggle.closest(".tx-row");
        const expanded = toggle.getAttribute("aria-expanded") === "true";
        putAway();
        if(!expanded){
          row.insertAdjacentHTML("beforeend", trayHtml(Number(row.getAttribute("data-index")), true));
          toggle.setAttribute("aria-expanded", "true");
          shown = row;
        }
        return;
      }
      if(!shown) return;
      if(e.target.closest("[data-swipe-item]")){
        const payment=state.transactions[Number(shown.dataset.index)];
        putAway();
        if(payment) openAllocation(payment);
        return;
      }
      var edit = e.target.closest("[data-swipe-edit]");
      if(edit){
        const row = shown;
        putAway();
        row.querySelector("[data-tx-actions]")?.focus({ preventScroll:true });
        row.querySelector(":scope > .m-row-summary")?.click();
        return;
      }
      if(!e.target.closest(".row-swipe-tray, .tx-action-list")) putAway();
    }, true);
    txTable.addEventListener("keydown", function(e){
      if(e.key !== "Escape" || !shown?.contains(e.target)) return;
      var toggle = shown.querySelector("[data-tx-actions]");
      putAway();
      toggle?.focus();
    });
  })();
  txTable.addEventListener("keydown", function(e){
    if(e.key === 'Escape' && e.target.closest('#cfFilterRow') && !e.target.hasAttribute('data-cf-view-name')){ txFilterPanel.open = false; renderTransactions(); document.querySelector('#transactionsTable .record-toolbar [data-cf-panel]').focus(); return; }
    if(e.key === "Enter" && e.target.hasAttribute && e.target.hasAttribute("data-cf-view-name")){ e.preventDefault(); saveTxView(); }
    if(e.key === "Escape" && e.target.hasAttribute && e.target.hasAttribute("data-cf-view-name")){ txViewForm.open = false; renderTransactions(); document.querySelector('#transactionsTable [data-cf-view-save]').focus(); }
  });
  txTable.addEventListener("change", function(e){
    var t = e.target;
    if(t.hasAttribute("data-cf-filter") && t.getAttribute("data-cf-filter") !== "text"){ txFilters[t.getAttribute("data-cf-filter")] = t.value; setTransactionsShowAll(false); renderTransactions(); return; }
    if(t.hasAttribute("data-cf-pick")){ txSelect.picked[t.getAttribute("data-cf-pick")] = t.checked; renderTransactions(); return; }
    if(t.hasAttribute("data-cf-split-line")){ splitEditing.parts[Number(t.getAttribute("data-cf-split-line"))].linkedExpenseId = t.value || null; return; }
  });
  cfSearchTimer = null;
  txTable.addEventListener("input", function(e){
    var t = e.target;
    if(t.getAttribute("data-cf-filter") === "text"){
      txFilters.text = t.value;
      clearTimeout(cfSearchTimer);
      cfSearchTimer = setTimeout(function(){
        var pos = document.activeElement === t ? t.selectionStart : null;
        renderTransactions();
        var again = document.querySelector('#transactionsTable [data-cf-filter="text"]');
        if(again && pos !== null){ again.focus(); again.setSelectionRange(pos, pos); }
      }, 200);
      return;
    }
    if(t.hasAttribute("data-cf-split-amt")){
      splitEditing.parts[Number(t.getAttribute("data-cf-split-amt"))].amount = t.value;
      var tx = state.transactions[splitEditing.idx];
      var placed = splitEditing.parts.reduce(function(s2, p){ return s2 + (Number(p.amount) || 0); }, 0);
      var left = Math.round(((Number(tx && tx.amount) || 0) - placed) * 100) / 100;
      var leftEl = document.querySelector("#transactionsTable .cf-split-left"), saveEl = document.querySelector("#transactionsTable [data-cf-split-save]");
      if(leftEl){ leftEl.textContent = Math.abs(left) < 0.01 ? "All placed" : fmtCurrency2.format(Math.abs(left)) + (left > 0 ? " left to place" : " too much"); leftEl.classList.toggle("warn", Math.abs(left) >= 0.01); }
      if(saveEl) saveEl.disabled = Math.abs(left) >= 0.01;
    }
  });
  wireModernRowToggle("transactionsTable", modernTransactionRowOpen);
  document.addEventListener("click", function(e){
    var delTxBtn = e.target.closest("[data-tx-del]");
    if(delTxBtn){ deleteTransaction(Number(delTxBtn.getAttribute("data-tx-del"))); return; }
    var txShowAllBtn = e.target.closest("[data-tx-show-all-toggle]");
    if(txShowAllBtn){ setTransactionsShowAll(txShowAllBtn.getAttribute("data-tx-show-all-toggle") === "1"); return; }
    // Flip spend/refund on an existing transaction. Patched in place rather than re-rendered, for
    // the same reason every other field in this row is: a re-render would collapse the row the
    // user is still editing. The button's own label has to move with it, since it says what the
    // *next* press will do.
    var txSignBtn = e.target.closest("[data-tx-sign]");
    if(txSignBtn){
      var signIdx = Number(txSignBtn.getAttribute("data-tx-sign"));
      var signT = state.transactions[signIdx];
      if(!signT) return;
      if(sharedEventForTransaction(state, signT)){ showToast("Remove the shared link in Event budgets before changing the payment type"); return; }
      signT.amount = -(Number(signT.amount) || 0);
      var signRow = txSignBtn.closest(".m-row");
      var signField = signRow && signRow.querySelector(".tx-amount");
      // The field shows the saved figure, flipped — so a message about a draft it held no longer applies.
      if(signField){ signField.value = signT.amount; markField(signField, { ok: true }); }
      var negative = signT.amount < 0;
      txSignBtn.textContent = negative ? "+" : "\u2212";
      txSignBtn.setAttribute("aria-label", negative ? "Currently a refund — make it a spend" : "Make this a refund");
      var signAmountEl = signRow && signRow.querySelector(".m-row-amt");
      if(signAmountEl) signAmountEl.textContent = fmtCurrency2.format(signT.amount);
      var signTotalEl = document.getElementById("totalTransactionsAmount");
      if(signTotalEl) signTotalEl.textContent = fmtCurrency0.format(state.transactions.reduce(function(s, x){ return s + (Number(x.amount) || 0); }, 0));
      persist();
      renderActualVsPlannedPanel();
      return;
    }
  });  // Pasting an amount.
  //
  // An <input type="number"> silently reads back "" for anything that isn't a bare number literal
  // — "-$24.99", "−24.99" (the Unicode minus a bank app or phone keyboard copies), "1,299.00",
  // a stray trailing space \u2014 with no error and no badInput flag to test. The field looks right
  // and `parseFloat(value) || 0` stores zero. Sanitising the clipboard text before it lands is
  // the only place this is catchable, so that is what this does; anything already valid is left
  // to the browser, caret behaviour and all.
  document.addEventListener("paste", function(e){
    var el = e.target;
    if(!el || (el.id !== "quickLogAmount" && !(el.classList && el.classList.contains("tx-amount")))) return;
    var text = (e.clipboardData && e.clipboardData.getData("text")) || "";
    if(String(Number(text.trim())) === text.trim()) return;
    var n = parseAmountInput(text);
    if(n === null) return;
    e.preventDefault();
    el.value = String(n);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  document.addEventListener("input", function(e){
    if(!e.target.closest("#transactionsTable")) return;
    var idx = Number(e.target.getAttribute("data-tx-index"));
    var t = state.transactions[idx];
    if(!t) return;
    var txRow = e.target.closest(".m-row");
    var paymentTarget;
    if(e.target.classList.contains("tx-what")){
      t.what = e.target.value;
      if(txRow) patchTransactionRowHeader(txRow, t);
    }
    else if(e.target.classList.contains("tx-amount")){
      // #263: a cleared amount isn't $0 — said beside the field, nothing saved until it reads. Negative is a refund.
      var txRead = readInput(e.target, { empty: "Enter the amount — negative for a refund." });
      if(!txRead) return;
      if(Math.sign(txRead.value) !== Math.sign(t.amount) && sharedEventForTransaction(state, t)){
        e.target.value = t.amount;
        showToast("Remove the shared link in Event budgets before changing the payment type");
        return;
      }
      if(!t.amount && txRead.value > 0 && t.forCost) paymentTarget = propertyPaymentTarget(state, t.forProperty, t.forCost, true);
      t.amount = txRead.value;
      if(paymentTarget) recordPropertyPayment(t, paymentTarget);
      var totalEl = document.getElementById("totalTransactionsAmount");
      if(totalEl) totalEl.textContent = fmtCurrency0.format(state.transactions.reduce(function(s, x){ return s + (Number(x.amount) || 0); }, 0));
      // The −/+ button says what the next press will do, so typing a minus by hand (or pasting
      // one) has to move it too, or the row offers to "make this a refund" when it already is.
      var signToggle = txRow && txRow.querySelector("[data-tx-sign]");
      if(signToggle){
        var isRefund = t.amount < 0;
        signToggle.textContent = isRefund ? "+" : "\u2212";
        signToggle.setAttribute("aria-label", isRefund ? "Currently a refund — make it a spend" : "Make this a refund");
      }
      // The collapsed row's own figure, which patchTransactionRowHeader doesn't cover (it owns the
      // name and sub-line). Without this the header keeps the pre-edit amount until something
      // else forces a full re-render — most visible when flipping a spend to a refund, where the
      // sign in the header would disagree with the field right above it.
      var amtEl = txRow && txRow.querySelector(".m-row-amt");
      if(amtEl) amtEl.textContent = fmtCurrency2.format(t.amount);
    }
    else if(e.target.classList.contains("tx-project")){
      if(!fileProject(state, t, e.target.value)){
        e.target.value = t.project || t.trip || "";
        showToast("Resolve the shared split or property link before refiling this transaction");
        return;
      }
      var event = eventBudget(state, t.project || t.trip);
      var field = txRow && txRow.querySelector(".tx-item-field");
      if(field){
        field.hidden = !(event && event.items && event.items.length);
        field.querySelector("select").innerHTML = eventItemOptions(event, t.eventItemId);
      }
    }
    else if(e.target.classList.contains("tx-event-item")){
      if(eventItem(eventBudget(state, t.project || t.trip), e.target.value)) t.eventItemId = e.target.value;
      else delete t.eventItemId;
      delete t.eventGeneral;
      delete t.autoEventItem;
      setTimeout(function(){ commit(["transactions"]); }, 0);
      return;
    }
    else if(e.target.classList.contains("tx-link")){
      var linkedId = e.target.value || null;
      t.linkedExpenseId = linkedId;
      const linkedItem = linkedId && budgetLineItems().find(line => line.id === linkedId);
      const category = txRow?.querySelector(".tx-category");
      if(category) category.innerHTML = transactionCategoryOptionsHtml(t.category,linkedItem?.category);
      // Picking a budget line to log against does most of the work for you, the same way an
      // existing expense row's own "Log a transaction" control already does — but only fills in
      // fields the user hasn't touched yet (still zero), never overwriting something they've
      // already typed. Description is deliberately *not* auto-filled: it's optional, and a blank
      // one already displays as the linked line's name (transactionDisplayName), so copying the
      // text in would only create a duplicate that goes stale when the line is renamed. The
      // placeholder is repointed instead, so the field still shows what it'll be listed as.
      if(linkedId){
        if(linkedItem && txRow){
          var whatField = txRow.querySelector(".tx-what");
          if(whatField) whatField.placeholder = linkedItem.what || "Optional note";
          var amtField = txRow.querySelector(".tx-amount");
          if(amtField && (parseFloat(amtField.value) || 0) === 0){
            amtField.value = linkedItem.amount;
            markField(amtField, { ok: true });
            t.amount = Number(linkedItem.amount) || 0;
            var totalEl2 = document.getElementById("totalTransactionsAmount");
            if(totalEl2) totalEl2.textContent = fmtCurrency0.format(state.transactions.reduce(function(s, x){ return s + (Number(x.amount) || 0); }, 0));
          }
        }
      } else if(txRow){
        var whatFieldOff = txRow.querySelector(".tx-what");
        if(whatFieldOff) whatFieldOff.placeholder = "Optional note";
      }
      if(txRow) patchTransactionRowHeader(txRow, t);
    }
    else if(e.target.classList.contains("tx-category")){
      t.category = e.target.value;
      setTimeout(function(){
        commit(["transactions"]);
        document.querySelector('#transactionsTable .tx-category[data-tx-index="' + idx + '"]')?.focus();
      },0);
      return;
    }
    else if(e.target.classList.contains("tx-class")){
      // Budget → Tidy up: Needs or Wants on the purchase itself; blank follows its line.
      if(e.target.value === "Needs" || e.target.value === "Wants") t.classification = e.target.value; else delete t.classification;
      // Saved a tick later, as tx-date is: the redraw rebuilds the list this select is still dispatching inside.
      setTimeout(function(){
        commit(["transactions"]);
        var back = document.querySelector('#transactionsTable .tx-class[data-tx-index="' + idx + '"]');
        if(back) back.focus();
      }, 0);
      return;
    }
    else if(e.target.classList.contains("tx-account")){
      t.account = e.target.value || "";
      if(txRow) patchTransactionRowHeader(txRow, t);
      renderActualVsPlannedPanel();
      persist();
      return;
    }
    else if(e.target.classList.contains("tx-date")){
      t.date = e.target.value;
      renderActualVsPlannedPanel();
      persist();
      // Deferred to the next tick: re-sorting the list (a date edit can move this row) means
      // rebuilding #transactionsTable's innerHTML — an ancestor of the input still mid-event
      // right now — which throws in Chromium, the same reentrant-DOM-mutation issue already
      // hit by the scenario-override panel's own date-adjacent edit.
      setTimeout(renderTransactions, 0);
      return;
    }
    else return;
    renderActualVsPlannedPanel();
    if(paymentTarget) commit(["transactions", "purchases", "accounts", "assets", "properties", "debts"]);
    else persist();
  });
  // ---------------- The transaction table (v3.117.0) ----------------
  document.addEventListener("click", function(e){
    var v = e.target.closest("[data-tx-view]");
    if(!v) return;
    setTxGrid(v.getAttribute("data-tx-view") === "table");
    renderTransactions();
    document.querySelector('#transactionsTable [data-overflow-toggle]').focus();
  });  // Narrowed past a phone's width (or widened back), the table and the list swap.
  txGridWide = window.innerWidth > 720;
  txGridTimer = null;
  window.addEventListener("resize", function(){
    clearTimeout(txGridTimer);
    txGridTimer = setTimeout(function(){ var w = window.innerWidth > 720; if(w !== txGridWide){ txGridWide = w; renderTransactions(); } }, 200);
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Enter" || !e.target.closest || !e.target.closest(".tx-grid")) return;
    var newRow = e.target.closest(".txg-new");
    if(newRow){
      e.preventDefault();
      var val = function(c){ var el = newRow.querySelector(c); return el ? el.value : ""; };
      var link = val(".txg-new-link") || null;
      var line = link && budgetLineItems().find(function(i){ return i.id === link; });
      var amount = parseFloat(val(".txg-new-amount"));
      if(!(amount || 0) && line) amount = Number(line.amount) || 0;
      if(!(amount || 0) && !val(".txg-new-what").trim()){ showToast("Type an amount, or pick a line"); return; }
      state.transactions.push({ id: genId("t"), date: val(".txg-new-date") || localDateStr(), what: val(".txg-new-what").trim(), linkedExpenseId: link,
        account: val(".txg-new-account") || (line && line.account) || "", amount: amount || 0 });
      persist(); renderTransactions(); renderActualVsPlannedPanel();
      var again = document.querySelector("#transactionsTable .txg-new-what");
      if(again) again.focus();
      return;
    }
    // Enter in a cell moves down the column, the way a spreadsheet does.
    var cell = e.target.closest("td"), row = e.target.closest("tr");
    if(!cell || !row || !row.nextElementSibling) return;
    e.preventDefault();
    var next = row.nextElementSibling.children[cell.cellIndex];
    var input = next && next.querySelector("input, select");
    if(input) input.focus();
  });
}

export function wireReviewQueue(){
  // ---------------- First-run setup (v3.74.0) ----------------
  // Offered once to an empty app; also from Home's setup card ("Guided setup"). Answers are held in
  // components/firstrun.js until Finish, so closing half-way writes nothing.
  firstRunRoot = document.getElementById("firstRunRoot");
  // ---------------- The review queue for new transactions (v3.163.0, item 193) ----------------
  txReviewRoot = document.getElementById("txReviewRoot");
  txReviewRoot.addEventListener("click", function(e){
    if(e.target.closest("[data-txr-close]") || e.target === e.target.closest("[data-txr-backdrop]")){ requestCloseActiveOverlay(); return; }
    if(e.target.closest("[data-txr-keep]")){ txrKeep(); return; }
    if(e.target.closest("[data-txr-change]")){ txrChange(); return; }
    if(e.target.closest("[data-txr-back]")){ txReview.mode = "card"; renderTxReview(); return; }
    if(e.target.closest("[data-keep-filed]")){
      const rows=filedImports(toReview(state.transactions,txReview.range));
      saveTxReview(rows,()=>{ rows.forEach(keepTransaction); return rows.length; });
      return;
    }
    if(e.target.closest("[data-txr-keepall]")){
      const queue = toReview(state.transactions, txReview.range);
      const saved = saveTxReview(queue, () => keepAll(state.transactions, txReview.range));
      if(saved && !txReview.fromToday) showToast("Kept " + queue.length + " as filed");
      return;
    }
    const correction=e.target.closest("[data-drop-copy],[data-instalment]");
    if(correction){
      const tx=txrCurrent();
      if(!tx) return;
      if(correction.dataset.dropCopy){
        if(removableDuplicate(state.transactions,tx)?.id!==correction.dataset.dropCopy || sharedEventForTransaction(state,tx)) return;
        if(saveBatch(["transactions"],"Duplicate removed",household=>{
          household.transactions=household.transactions.filter(r=>r!==tx);
        })) finishTxReview(1);
      }else{
        const line=budgetLineItems().find(r=>r.id===tx.linkedExpenseId);
        const bill=instalmentChoices(line,state.transactions,tx,state).find(b=>b.date===correction.dataset.instalment);
        if(bill && saveBatch(["transactions"],"Bill payment matched",()=>{
          tx.billOccurrence={lineId:bill.id,due:bill.date,expected:bill.amount};
          keepTransaction(tx);
        })) finishTxReview(1);
      }
      return;
    }
    if(e.target.closest("[data-txr-event]")){
      const charge=txrCurrent();
      if(charge) requestCloseActiveOverlay().then(closed=>{ if(closed && state.transactions.includes(charge)) openAllocation(charge); });
      return;
    }
    if(e.target.closest("[data-txr-save]")){
      var t = txrCurrent();
      if(!t || t.id !== txReview.editingId){ finishTxReview(0); return; }
      var line = txReviewRoot.querySelector("[data-txr-line]").value, cat = txReviewRoot.querySelector("[data-txr-cat]").value;
      txReview.choice = { linkedExpenseId: line || null, category: line ? "" : cat };
      // Something to file it to, and a shop to learn: ask whether it's always so. Otherwise just file it.
      if((line || cat) && ruleOfferFor(t)){ txReview.mode = "rule"; renderTxReview(); return; }
      saveTxReview([t], () => { refileTransaction(t, txReview.choice); return 1; });
      return;
    }
    var rule = e.target.closest("[data-txr-rule]");
    if(rule){
      var cur = txrCurrent();
      if(!cur || cur.id !== txReview.editingId){ finishTxReview(0); return; }
      const always = rule.getAttribute("data-txr-rule") === "always";
      const rows = always ? toReview(state.transactions, txReview.range) : [cur];
      const ids=new Set([...txReviewRoot.querySelectorAll("[data-correct-old]:checked")].map(el=>el.dataset.correctOld));
      const older=merchantEvidence(state.transactions,cur).eligible.filter(row=>ids.has(row.id));
      rows.push(...older);
      let also = 0;
      const saved = saveTxReview(rows, () => {
        for(const row of older) refileTransaction(row,txReview.choice);
        refileTransaction(cur, txReview.choice);
        if(always) also = applyRuleFromReview(state.importRules, state.transactions, cur, txReview.choice, () => genId("rule"), txReview.range);
        return also + 1;
      }, always);
      if(saved && always && (!txReview.fromToday || txrCurrent())) showToast("Rule saved" + (also ? " · " + also + " more filed the same way" : ""));
    }
  });
  document.addEventListener("keydown", function(e){
    if(!txReview.open || txReview.mode !== "card" || /input|select|textarea/i.test((e.target && e.target.tagName) || "")) return;
    if(e.key === "ArrowRight" || e.key === "k"){ e.preventDefault(); txrKeep(); }
    else if(e.key === "ArrowLeft" || e.key === "c"){ e.preventDefault(); txrChange(); }
  });
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && txReview.open) requestCloseActiveOverlay(); });
  document.addEventListener("click", function(e){
    var button = e.target.closest("[data-txr-open]");
    if(button) openTxReview(button);
  });
}

export function wireReceipts(){
  // ---------------- Receipts (v3.170.0, item 201) ----------------
  // Attach: a hidden file input, told whose receipt it's for. The file goes to IndexedDB (shrunk if
  // it's a photo) and the row gets its reference. Remove takes the reference (with undo); the file
  // goes at the next start once nothing refers to it.
  receiptInput = document.getElementById("receiptFile");
  receiptFor = null;
  document.addEventListener("click", function(e){
    if(!e.target.closest) return;
    const readInvoice = e.target.closest("[data-purchase-invoice-read]");
    if(readInvoice){ reviewPurchaseInvoice(readInvoice); return; }
    var add = e.target.closest("[data-rc-add]");
    if(add){ receiptFor = add.getAttribute("data-rc-add"); receiptInput.value = ""; receiptInput.click(); return; }
    var op = e.target.closest("[data-rc-open]");
    if(op){ openReceipt(op.getAttribute("data-rc-open")).then(function(ok){ if(!ok) showToast("That receipt's file isn't on this device yet — it arrives with the next sync or backup"); }); return; }
    var del = e.target.closest("[data-rc-del]");
    if(del){
      var owner = del.getAttribute("data-rc-owner"), holder = receiptHolder(owner, false);
      var gone = holder && detachReceipt(holder, del.getAttribute("data-rc-del"));
      if(!gone) return;
      afterReceiptChange(owner);
      if(/^(purchase|property)-invoice:/.test(owner)) document.querySelector('[data-rc-add="' + CSS.escape(owner) + '"]')?.focus({preventScroll:true});
      showUndoToast('Removed "' + gone.name + '"', function(){ var h = receiptHolder(owner, true); if(h){ attachReceipt(h, gone); afterReceiptChange(owner); } });
    }
  });
  receiptInput.addEventListener("change", function(){
    var file = receiptInput.files && receiptInput.files[0], owner = receiptFor;
    receiptFor = null;
    if(!file || !owner) return;
    saveReceiptFile(file, localDateStr()).then(function(ref){
      var holder = receiptHolder(owner, true);
      if(!holder){ showToast("That row has gone — the receipt wasn't attached"); return; }
      // A transaction without an id gets one, so the receipt follows it through sync.
      if(/^txi:/.test(owner) && !holder.id) holder.id = genId("t");
      attachReceipt(holder, ref);
      afterReceiptChange(owner);
      showToast((/^(purchase|property)-invoice:/.test(owner) ? "Invoice" : "Receipt") + " attached — " + ref.name);
      if(/^(purchase|property)-invoice:/.test(owner)){
        const reader = document.querySelector('[data-purchase-invoice-read="' + CSS.escape(ref.id) + '"][data-rc-owner="' +
          CSS.escape(owner) + '"]');
        if(reader?.getClientRects().length){
          reader.focus({preventScroll:true});
          reviewPurchaseInvoice(reader);
        }
      }
    }, function(err){ showToast((err && err.reason) || "Couldn't keep that file on this device"); });
  });
  // A damaged household may still refer to files absent from the restored backup.
  setTimeout(async function(){
    if(!await hasArchivedHousehold()) await pruneReceipts(() => storageWriteProblem ? null : state).catch(function(){});
  }, 4000);
}

export { firstRunRoot, renderFirstRun, saveTransfer };
