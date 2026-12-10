// ---------------- Transactions: real dated spend, separate from the planned budget — the list, its rows, scopes, add/delete, actual vs. planned, and the export. Split out of components/expenses.js (item 272). ----------------
import { state, commit, genId } from "../state.js";
import { propertyCache, isPropertyMoney } from "../calc/propertymoney.js";
import { householdShare, sharedPurchaseFor } from "../calc/eventsplits.js";
import { transactionDisplayName, selectedMonth, selectedYearWindow } from "../calc/ledger.js";
import { fmtCurrency2, fmtDate, fmtCurrency0, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { txForHtml, propertySubHtml, propertyNoteHtml, propertyAsideHtml } from "./propertymoney.js";
import { receiptsFieldHtml, txOwnerKey } from "./receipts.js";
import { modernRowSummaryHtml, modernRowEditHtml, modernRowShellHtml } from "../lib/ledger-table.js";
import { categoryIconHtml, iconSvg } from "../lib/caticons.js";
import { eventItem, sharedEventForTransaction } from "../calc/projects.js";
import { eventItemOptions } from "./eventitems.js";
import { projectOptions } from "./furnishing.js";
import { txSelect, selectBoxHtml, txGrid, txGridHtml, txFilters, transferForm, splitEditing, currentTxFilter, filterBarHtml, dayHeaderHtml, totalsLineHtml, inRowHtml, transferRowHtml, bulkBarHtml, transferFormHtml, splitEditorHtml, kindChipsHtml, txFiltersActive } from "./cashflow.js";
import { keepUi } from "../lib/keepui.js";
import { cashflowEntries, filterEntries, entryTotals, periodSummary, retainSplitReceipts } from "../calc/cashflowlist.js";
import { splitPurchases } from "../calc/splitpurchases.js";
import { hasOwnDates } from "../calc/txviews.js";
import { emptyStateHtml } from "../lib/empty.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { purchaseCardFigures } from "./buying.js";
import { exportYearTransactionsCsv } from "../lib/backup.js";
import { budgetLineItems, transactionAccount, transactionAccountOptionsHtml, transactionCategory, transactionCategoryOptionsHtml, transactionDescriptionPlaceholder, transactionLinkOptionsHtml, transactionSummaryText, txClassSelectHtml, withOptgroupBase } from "./expenses-lines.js";
import { renderBillsCalendar } from "./expenses-bills.js";

// ---------------- Transactions: real dated spend, separate from the planned budget ----------------
// Deliberately not built on ledger-table.js's machinery — a transaction has a different shape
// (date/description/amount/link, no freq/period math) and, like debts, is simple enough that a
// small bespoke renderer beats fighting the generic row's amount+frequency assumptions.
// Session-only (not persisted) — collapsed to the most recent TRANSACTIONS_RECENT_COUNT by
// default so a real transaction history doesn't turn the Expenses page into a mile-long scroll;
export var transactionsShowAll = false;

export function setTransactionsShowAll(value){
  transactionsShowAll = value;
  renderTransactions();
}

// The recent list leaves room for the import and spending tools below it.
var TRANSACTIONS_RECENT_COUNT = 10;

var PHONE_TRANSACTIONS_RECENT_COUNT = 5;
// resort) so an in-progress edit stays open across the rebuild a date edit triggers.

// Modern-mode open/closed state per row, same lifetime/shape as modernSharedRowOpen etc. — keyed
// "tx:<idx>" (idx is the transaction's real state.transactions[] position, stable across a
export var modernTransactionRowOpen = {};
// (which on a phone is a full-screen wheel) headings to move between instead of one long run.

// One property lookup per list draw, not per row (calc/propertymoney.js propertyCache).
var propCache = { at: null, cache: null };

function propertyCacheFor(){ if(propCache.at !== state.transactions){ propCache.at = state.transactions; propCache.cache = propertyCache(state); } return propCache.cache; }

export function resetPropertyCache(){ propCache.at = null; }

function transactionRowHtml(t, idx, allocationName = ""){
  var dateInput = '<input type="date" class="tx-date field-control" data-tx-index="' + idx + '" value="' + escapeAttr(t.date || "") + '" aria-label="Date">';
  var whatInput = '<input type="text" class="tx-what field-control" data-tx-index="' + idx + '" value="' + escapeAttr(t.what || "") + '" placeholder="' + escapeAttr(transactionDescriptionPlaceholder(t)) + '" aria-label="Description (optional)" title="Optional — only worth filling in when the budget line\'s own name doesn\'t say enough (e.g. what the Miscellaneous spend actually was)">';
  // No min="0": a refund is a real transaction with a negative amount, and every sum downstream
  // already reads `s + (Number(t.amount) || 0)` rather than clamping.
  // The −/+ button is not decoration: a phone's numeric keypad has no minus key, so without it a
  // refund cannot be entered on the surface this app is mostly used from. It flips the sign of
  // whatever is in the field, which is also the only way to *undo* a refund with a thumb.
  var amountInput = '<div class="tx-amount-wrap">' +
    '<input type="number" step="0.01" class="tx-amount field-control" data-tx-index="' + idx + '" value="' + t.amount + '" aria-label="Amount (negative for a refund)">' +
    '<button type="button" class="tx-sign" data-tx-sign="' + idx + '" aria-label="' +
      (Number(t.amount) < 0 ? "Currently a refund — make it a spend" : "Make this a refund") + '"' +
      ' title="Switch between spend and refund">' + (Number(t.amount) < 0 ? "+" : "−") + '</button>' +
  '</div>';
  var linkSelect = '<select class="tx-link field-control" data-tx-index="' + idx + '" aria-label="Linked expense" title="Pick a budget line to log this transaction against — fills in its description and amount for you, or leave it as One-off for spend that has no matching budget line">' + transactionLinkOptionsHtml(t.linkedExpenseId) + '</select>';
  var acctSelect = '<select class="tx-account field-control" data-tx-index="' + idx + '" aria-label="Account">' + transactionAccountOptionsHtml(t.account || "") + '</select>';
  const lineCategory = t.linkedExpenseId && budgetLineItems().find(line => line.id === t.linkedExpenseId)?.category;
  var eventId = t.project || t.trip;
  var event = eventId && (state.projects || []).concat(state.trips || []).find(function(b){ return b.id === eventId; });
  var plannedItem = eventItem(event, t.eventItemId);
  var share = sharedPurchaseFor(state, t);
  var propSub = propertySubHtml(t, state, propertyCacheFor());
  var displayName = allocationName || transactionDisplayName(t, state.shared);
  var summary = modernRowSummaryHtml({
    leadHtml: propSub ? '<span class="pm-icon' + (/is-ip/.test(propSub) ? ' is-ip' : '') + '" aria-hidden="true">⌂</span>' : categoryIconHtml(transactionCategory(t)),
    name: displayName,
    // v3.111.0: the bank's own text, when the name shown is a cleaned-up version of it.
    nameTitle: (t.what || "").trim() && transactionDisplayName(t, state.shared) !== t.what.trim() ? t.what.trim() : "",
    // November 2026: a property's money says which property and what for (calc/propertymoney.js).
    subLines: [propSub ? propSub + (transactionAccount(t) ? ' · ' + escapeAttr(transactionAccount(t)) : '') : transactionSummaryText(t), event ? '<span class="event-tag"><span class="visually-hidden">Event budget: </span>' + iconSvg("calendar",14) + ' ' + escapeAttr(event.name) + (plannedItem ? ' · ' + escapeAttr(plannedItem.name) : '') + '</span>' : ""],
    // November 2026: spending on no line says so beside its amount — it's kept out of the budget's figures.
    amountHtml: fmtCurrency2.format(Number(t.amount) || 0) + (t.splitGroup && !allocationName ? '<small class="cf-tag">Split allocation</small>' : '') + (share ? '<small class="cf-tag">Your share ' +
      fmtCurrency2.format(householdShare(t.amount, share.shares) / 100) + '</small>' : '') + (t.linkedExpenseId || propSub || event ? '' : '<small class="cf-tag">one-off</small>')
  });
  // "Linked to" leads (not Description) and autoFocus (see openNewRowModal) lands there for a
  // freshly-added transaction — picking a budget line first, before typing anything, mirrors the
  // quick-log sheet's chips and keeps this form from opening on a blank Description with no
  // obvious way to connect the transaction to a budget line at all. This is the deliberate
  // long-form path ("Add with full details"); the sheet is the everyday one.
  var fieldsHtml =
    // November 2026: What it's for — a budget line, a property (and which of its costs or lines), or a one-off.
    txForHtml(t, idx, linkSelect, state) +
    '<label class="m-edit-field">Event budget<select class="tx-project field-control" data-tx-index="' + idx + '">' + projectOptions(t.project || t.trip) + '</select></label>' +
    '<label class="m-edit-field tx-item-field"' + (event && event.items && event.items.length ? "" : " hidden") + '>Item (optional)<select class="tx-event-item field-control" data-tx-index="' + idx + '">' + eventItemOptions(event, t.eventItemId) + '</select></label>' +
    '<div class="m-edit-field span3"><label>Description <span class="label-optional">(optional)</span></label>' + whatInput + '</div>' +
    '<div class="m-edit-field"><label>Amount</label>' + amountInput + '</div>' +
    '<div class="m-edit-field"><label>Date</label>' + dateInput + '</div>' +
    '<div class="m-edit-field"><label>Account</label>' + acctSelect + '</div>' +
    (state.categories.length || t.category ? '<label class="m-edit-field">Category<select class="tx-category field-control" data-tx-index="' + idx + '">' +
      transactionCategoryOptionsHtml(t.category,lineCategory) + '</select></label>' : '') +
    // Budget → Tidy up: Essential or Lifestyle on this purchase, whatever its line is (the dog's toys on an Essential line).
    '<div class="m-edit-field"><label>Counts as</label>' + txClassSelectHtml(t, idx) + '</div>' +
    // v3.170.0 (item 201): the receipt — a photo or PDF, kept on this device and in the backup.
    '<div class="m-edit-field span3"><label>Receipt</label>' + receiptsFieldHtml(txOwnerKey(t, idx), t.receipts) + '</div>';
  // See modernPlainRowHtml's identical doneButtonHtml for why: every field here already
  // auto-saves as you type, but a transaction reads as a deliberate, dated action, not a setting
  // you tweak, so it gets an explicit confirm button the generic rows don't. data-row-toggle
  // re-uses wireModernRowToggle's existing "tap anything so-marked closes an open row" handling.
  var actionsHtml =
    '<button type="button" class="btn btn-primary btn-sm" data-row-toggle>Done</button>' +
    // v3.59.0: one bank line paid for several things → that many transactions; or merge them back.
    (t.splitGroup
      ? '<button type="button" class="btn btn-ghost btn-sm" data-tx-unsplit="' + escapeAttr(t.splitGroup) + '">Merge split</button>'
      : '<button type="button" class="btn btn-ghost btn-sm" data-tx-split="' + idx + '">Split</button>') +
    (event?.splitWithFriends === true && t.id && !t.splitGroup && !t.forProperty && t.amount > 0 ? '<button type="button" class="btn btn-ghost btn-sm" data-level="advanced" data-sharing-tx="' +
      escapeAttr(t.id) + '">' + (share ? "Edit shared split" : "Split with friends") + '</button>' : '') +
    '<button type="button" class="btn btn-danger btn-sm row-del" data-tx-del="' + idx + '">Delete</button>';
  var edit = modernRowEditHtml(fieldsHtml, actionsHtml);
  var actions = '<button type="button" class="icon-btn tx-actions-toggle" data-tx-actions aria-expanded="false" aria-label="Actions for ' +
    escapeAttr(displayName) + '">⋯</button>';
  return modernRowShellHtml("tx", idx, modernTransactionRowOpen, summary, edit, {
    extraClass: "tx-row" + (t.splitGroup ? " is-split" : ""), accessoryHtml: actions
  });
}

function splitPurchaseRowHtml(purchase, selectedRefs, lines, inTable){
  const open = purchase.parts.some(({index})=>modernTransactionRowOpen["tx:"+index]);
  const rows = purchase.parts.map(({tx,index})=>{
    const label = lines.find(line=>line.id===tx.linkedExpenseId)?.what || tx.category || (tx.forProperty || tx.project || tx.trip ? "" : "One-off");
    const row = transactionRowHtml(tx,index,label);
    return txSelect.on && selectedRefs.has(index) ? '<div class="cf-row-wrap">' + selectBoxHtml(index) + row + '</div>' : row;
  }).join("");
  const count = purchase.parts.length;
  const receipts = purchase.receipts.map(ref=>'<button type="button" class="link-btn" data-rc-open="' + escapeAttr(ref.id) +
    '" aria-label="' + escapeAttr("Open receipt " + ref.name) + '">' + escapeAttr(ref.name) + '</button>').join("");
  const categories = new Set(purchase.parts.map(({tx})=>transactionCategory(tx)));
  const category = categories.size === 1 ? categories.values().next().value : "";
  const context = [inTable ? fmtDate(purchase.date) : "", purchase.account].filter(Boolean).map(escapeAttr);
  context.push('<span class="tx-split-badge">Split · ' + count + '<span class="visually-hidden"> allocations</span><span class="tx-split-caret" aria-hidden="true"></span></span>');
  const summary = modernRowSummaryHtml({ disclosure:true, name:purchase.what || purchase.bankWhat || "Split purchase",
    leadHtml:category ? categoryIconHtml(category) : categoryIconHtml("", { icon:"receipt" }), subLines:[context.join(" · ")],
    amountHtml:fmtCurrency2.format(purchase.amount) });
  return '<details class="m-row tx-split-purchase" id="' + escapeAttr("split-purchase-" + purchase.id) + '" data-tx-split-purchase' + (open ? ' open' : '') + '>' + summary +
    '<div class="tx-split-allocations">' + (selectedRefs.size < count ?
      '<p class="ledger-note">' + selectedRefs.size + ' of ' + count + ' allocations match the current filters.</p>' : '') +
    (receipts ? '<div class="tx-split-receipts">' + receipts + '</div>' : '') + rows + '</div></details>';
}
// the selected month, "Year" the selected year, "All" everything.

// Which slice of history the Transactions list shows. Session-only, matching the Shares picker it
// shares a definition with: a time window is a thing you look through, not a setting you configure,
// and one that persisted would have you wondering next week why half your spending is missing.
// Since v3.55.0 the window is the header's period rather than its own 1M/3M/6M picker: "Month" is
export var TX_SCOPES = [{ key: "month", label: "Month" }, { key: "year", label: "Year" }, { key: "all", label: "All" }];

export var transactionsRange = "month";

var quickEditorId = null, openingQuickEditor = false;

export function transactionScopeWindow(scope, todayStr){
  if(scope === "all") return null;
  if(scope === "year"){ var w = selectedYearWindow(todayStr); return { start: w.start, end: w.end, label: w.label }; }
  var ym = selectedMonth(todayStr), y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return { start: ym + "-01", end: ym + "-" + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0"), label: fmtDate(ym + "-01", {year:true}).replace(/^1 /, "") };
}

// The visible list heading states its effective window, including dated filter/trip overrides.
export function transactionDatesLabel(scope, filter, today){
  if(filter && filter.trip && !filter.from && !filter.to) return 'All dates';
  if(filter && (filter.from || filter.to)){
    if(filter.from && filter.to) return fmtDate(filter.from, {year:true}) + ' – ' + fmtDate(filter.to, {year:true});
    return filter.from ? 'From ' + fmtDate(filter.from, {year:true}) : 'Through ' + fmtDate(filter.to, {year:true});
  }
  var win = transactionScopeWindow(scope, today);
  return win ? win.label : 'All dates';
}

export function transactionScopeControlHtml(scope){
  return '<div class="cf-list-dates"><span class="cf-own-dates">List dates</span><div class="seg-control time-range-control" id="transactionsRange" role="group" aria-label="Spending list dates" aria-describedby="txScopeHelp">' +
    TX_SCOPES.map(function(r){
      var on = scope === r.key;
      return '<button type="button" class="seg-option' + (on ? " active" : "") + '" aria-pressed="' + on + '" data-tx-range="' + r.key + '">' + r.label + '</button>';
    }).join("") + '</div><span class="field-help" id="txScopeHelp">Month and Year use the selected period. All shows every date.</span></div>';
}

export function setTransactionsRange(value){
  transactionsRange = TX_SCOPES.some(function(r){ return r.key === value; }) ? value : "month";
  transactionsShowAll = false; // a new window is a new list; "show all" was about the old one
  renderTransactions();
}

export function renderTransactions(){ return keepUi(function(){ return withOptgroupBase(drawTransactions); }); }

function drawTransactions(){
  var container = document.getElementById("transactionsTable");
  var totalEl = document.getElementById("totalTransactionsAmount");
  if(!container) return;
  var lines = budgetLineItems();
  resetPropertyCache();
  var pc = propertyCacheFor();
  const splits = splitPurchases(state.transactions, transactionAccount);
  var all = cashflowEntries({ lines: lines, accountOf: transactionAccount, categoryOf: transactionCategory, splits,
    nameOf: function(t){ return transactionDisplayName(t, state.shared); }, isPropertyMoney: function(t){ return isPropertyMoney(t, state, pc); } });
  var ownDates = hasOwnDates(txFilters);
  var dateLabel = transactionDatesLabel(transactionsRange, ownDates ? currentTxFilter() : null);
  var top = (transferForm.open ? transferFormHtml() : "");
  if(!all.length){
    if(totalEl) totalEl.textContent = fmtCurrency0.format(0);
    container.innerHTML = top + filterBarHtml([], lines, { dateLabel:dateLabel, scopeHtml: ownDates ? '<span class="cf-own-dates">Dates from the filter</span>' : transactionScopeControlHtml(transactionsRange) }) + emptyStateHtml("Nothing logged yet — log what you spend (or import a bank statement), and money received on the Income tab; both show up here, together with transfers between your accounts.", { add: "#quickLogBtn", label: "+ Log spend" });
    return;
  }
  // v3.168.0: a view or filter with its own dates (or a trip) decides the dates, not the header's period.
  var win = ownDates ? null : transactionScopeWindow(transactionsRange);
  var inScope = all.filter(function(e){ return !win || (e.date >= win.start && e.date <= win.end); });
  var shown = filterEntries(inScope, currentTxFilter());
  var quickIdx = quickEditorId ? state.transactions.findIndex(t => t.id === quickEditorId) : -1;
  function includeQuickEditor(entries){
    if(quickIdx < 0 || (!openingQuickEditor && !modernTransactionRowOpen["tx:" + quickIdx]) ||
        entries.some(e => e.kind === "out" && (e.ref === quickIdx || splits.get(e.splitGroup)?.parts.some(part=>part.index===quickIdx)))) return "";
    return '<div class="quick-tx-editor">' + transactionRowHtml(state.transactions[quickIdx], quickIdx) + '</div>';
  }
  var totals = entryTotals(shown);
  // November 2026: the period as chips over the list — the budget's lines, one-offs, moved, money in (its own, whatever's
  // filtered), each a filter.
  var period = periodSummary(inScope);
  var filtered = txFiltersActive();
  // The header figure stays what it always was — spending — but now follows the filters too.
  if(totalEl) totalEl.textContent = fmtCurrency0.format(totals.out);
  var controlHtml = filterBarHtml(inScope, lines, { dateLabel:dateLabel, total: fmtCurrency0.format(totals.out), kinds: kindChipsHtml(period), scopeActive: !ownDates && transactionsRange !== 'month', scopeLabel: win ? win.label : 'All dates',
    scopeHtml: ownDates ? '<span class="cf-own-dates">Dates from the filter</span>' : transactionScopeControlHtml(transactionsRange) });
  var bulk = txSelect.on ? bulkBarHtml(transactionLinkOptionsHtml(null, false), transactionAccountOptionsHtml("", false),
    (state.projects?.length || state.trips?.length) ? projectOptions("") : "") : "";
  if(!shown.length){
    container.innerHTML = top + controlHtml + bulk + includeQuickEditor([]) +
      '<p class="ledger-note" style="margin:10px 0 0">' + (inScope.length ? "Nothing matches these filters." : "Nothing logged in " + escapeAttr(win ? win.label : "this window") + ". " +
        all.length + (all.length === 1 ? " entry sits" : " entries sit") + " outside it — choose Year or All in Filters, or another period in the header.") + '</p>';
    return;
  }
  var onPhone = typeof window !== "undefined" && window.innerWidth <= 720;
  var recentCount = onPhone ? PHONE_TRANSACTIONS_RECENT_COUNT : TRANSACTIONS_RECENT_COUNT;
  const matchedRefs = new Map();
  const postings = shown.filter(entry=>{
    if(!splits.has(entry.splitGroup)) return true;
    const first = !matchedRefs.has(entry.splitGroup);
    if(first) matchedRefs.set(entry.splitGroup,new Set());
    matchedRefs.get(entry.splitGroup).add(entry.ref);
    return first;
  });
  const splitRow = (entry, inTable = false) => {
    const purchase = splits.get(entry.splitGroup);
    return purchase ? splitPurchaseRowHtml(purchase,matchedRefs.get(entry.splitGroup),lines,inTable) : "";
  };
  var hasMore = postings.length > recentCount;
  var visible = (transactionsShowAll || !hasMore) ? postings : postings.slice(0, recentCount);
  // v3.117.0: the table, on a wide screen when chosen.
  if(txGrid.on && (typeof window === "undefined" || window.innerWidth > 720)){
    container.innerHTML = top + controlHtml + bulk + includeQuickEditor(visible.filter(e=>splits.has(e.splitGroup))) + (filtered ? totalsLineHtml(totals, postings.length, shown) : '') +
      txGridHtml(visible, { transactions: state.transactions, lineOptions: transactionLinkOptionsHtml, propertySub: function(t){ return propertySubHtml(t, state, pc); }, accountOptions: transactionAccountOptionsHtml, today: localDateStr(), picking: txSelect.on, splitRow:entry=>splitRow(entry,true) }) +
      (hasMore ? '<div class="ledger-footer"><button type="button" class="btn btn-sm btn-ghost" data-tx-show-all-toggle="' + (transactionsShowAll ? "0" : "1") + '">' + (transactionsShowAll ? "Show recent only" : "Show all " + postings.length) + '</button></div>' : '');
    return;
  }
  var lastDay = null, today = localDateStr();
  var rows = visible.map(function(e){
    var day = e.date && e.date !== lastDay ? dayHeaderHtml(e.date, today) : "";
    if(e.date) lastDay = e.date;
    return day + entryRowHtml(e);
  }).join("");
  function entryRowHtml(e){
    if(e.kind === "in") return inRowHtml(e);
    if(e.kind === "transfer") return transferRowHtml(e);
    if(splits.has(e.splitGroup)) return splitRow(e);
    var t = state.transactions[e.ref];
    var row = transactionRowHtml(t, e.ref);
    if(txSelect.on) row = '<div class="cf-row-wrap">' + selectBoxHtml(e.ref) + row + '</div>';
    if(splitEditing.idx === e.ref) row += splitEditorHtml(t, e.ref, function(id){ return transactionLinkOptionsHtml(id); });
    return row;
  }
  var toggleHtml = hasMore
    ? '<div class="ledger-footer"><button type="button" class="btn btn-sm btn-ghost" data-tx-show-all-toggle="' + (transactionsShowAll ? "0" : "1") + '">' +
        (transactionsShowAll ? "Show recent only" : "Show all " + postings.length) +
      '</button></div>'
    : "";
  var propNote = txFilters.direction === "property" ? propertyNoteHtml(shown.filter(function(e){ return e.kind === "out"; }).map(function(e){ return state.transactions[e.ref]; }), state) : '';
  container.innerHTML = top + controlHtml + bulk + includeQuickEditor(visible) + propNote + (filtered && !propNote ? totalsLineHtml(totals, postings.length, shown) : '') + '<div class="m-rows">' + rows + '</div>' + toggleHtml;
}

// The entries currently on screen that are spending rows — what "Select all shown" picks.
export function visibleSpendingIndices(){
  var all = cashflowEntries({ lines: budgetLineItems(), accountOf: transactionAccount, categoryOf: transactionCategory });
  var win = hasOwnDates(txFilters) ? null : transactionScopeWindow(transactionsRange);
  return filterEntries(all.filter(function(e){ return !win || (e.date >= win.start && e.date <= win.end); }), currentTxFilter())
    .filter(function(e){ return e.kind === "out"; }).map(function(e){ return e.ref; });
}

export function addTransaction(draft, alreadySaved = false){
  if(!alreadySaved) state.transactions.push(draft || { id: genId("t"), date: localDateStr(), amount: 0, what: "", linkedExpenseId: null, account: "" });
  quickEditorId = draft?.id || null;
  openingQuickEditor = !!draft;
  renderTransactions();
  renderActualVsPlannedPanel();
  if(!alreadySaved) commit(draft?.amount && draft.forCost ? ["transactions", "purchases", "accounts", "assets", "properties", "debts"] : ["transactions"]);
  openingQuickEditor = false;
}

export function deleteTransaction(idx){
  var removed = state.transactions[idx];
  if(!removed) return;
  if(sharedEventForTransaction(state, removed)){ showToast("Remove the shared link in Event budgets before deleting this transaction"); return; }
  state.transactions.splice(idx, 1);
  const undoReceipts = retainSplitReceipts([removed],state.transactions);
  renderTransactions();
  renderActualVsPlannedPanel();
  commit(["transactions"]);
  showUndoToast("Deleted transaction", function(){
    undoReceipts();
    state.transactions.splice(Math.min(idx, state.transactions.length), 0, removed);
    renderTransactions();
    renderActualVsPlannedPanel();
    commit(["transactions"]);
  });
}
// first, most over first, then the rest by size. Returns { shown, hidden } — hidden is a count.

// November 2026: Transactions' "Actual vs. planned" list is gone — Budget answers it (what's left, Needs a look, each
// line in words, a line's own sheet). The name stays: every edit that changes spending calls it, and it redraws the
export function renderActualVsPlannedPanel(){
  renderPropertyAside();
  renderBillsCalendar();
}

// November 2026: beside Transactions, each property's money at a glance — only when there's a property.
function renderPropertyAside(){
  if(typeof document === "undefined") return;
  var card = document.getElementById("propertyMoneyCard"), body = document.getElementById("propertyMoneyBody");
  if(!card || !body) return;
  var html = propertyAsideHtml(state, localDateStr(), purchaseCardFigures);
  body.innerHTML = html;
  card.hidden = !html;
}
// backups readable rather than full of opaque ids.

export function exportHouseholdTransactions(){
  var lines = budgetLineItems();
  var lineFor = t => lines.find(l => l.id && l.id === t.linkedExpenseId) || null;
  exportYearTransactionsCsv({
    displayName: t => transactionDisplayName(t, lines),
    categoryFor: transactionCategory,
    budgetLineFor: lineFor,
    budgetLineName: t => lineFor(t)?.what || "",
    accountFor: t => t.account || ""
  });
}
// the label it writes uses the same household year as the CSV export.
