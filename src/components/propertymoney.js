import { eventBudgetTransactions } from "../calc/eventsplits.js";
import { tripSpend } from "../calc/trips.js";
import { projectSpent } from "../calc/projects.js";
// ---------------- Property money on screen (November 2026) — calc/propertymoney.js ----------------
//
// A transaction's "What it's for" (Budget line · A property · One-off), the property chip a row wears, a purchase's
// costs fed by the transactions that paid them, the settlement checklist, a property's money. Listeners:
// spendingwiring.js (a transaction), buyingwiring.js (a purchase), propertieswiring.js (a property).
import { genId, state } from "../state.js";
import { propertyTargets, propertyOf, propertyCache, purchaseCostChoices, cashPurchaseCosts, propertyPurchaseBills, purchaseBillBalance, propertyPaymentChoices, linkEffect, linkTransaction, costTransactions, shortDate, settlementCheck, settlementPaymentCandidates, propertySuggestions, propertyYear, purchaseFromTransactions } from "../calc/propertymoney.js";
import { purchaseBillCostChoices, purchaseBillCostRecord } from "../calc/propertymoney.js";
import { propertyYearActual, actualFyFor } from "../calc/propertyactuals.js";
import { claimItems } from "../calc/claims.js";
import { periodsOf } from "../calc/ledger.js";
import { emptyStateHtml } from "../lib/empty.js";
import { canCarryPurchaseBill, normalisePurchaseInstalments, paymentDate, purchaseDuePayments, purchaseFigures, scheduledPurchaseCosts, separatePurchaseBills, setCostPaid } from "../calc/purchase.js";
import { accountBalance, restoreImportedBalance } from "../calc/accounts.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { fieldHtml } from "../lib/field.js";
import { forecastAccountOptions } from "../calc/dailyforecast.js";
import { purchaseInvoiceFieldHtml } from "./receipts.js";
import { markField, readInput } from "../lib/validate.js";

export function purchasePaymentAmountText(amount){
  return (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
}

export function purchaseInstalmentsHtml(base, schedule, total){
  const rows = schedule?.entries || [];
  if(!(total > 0) && !rows.length) return "";
  const next = rows.find(row => row.remaining > 0);
  const inputFields = (key, row) =>
    fieldHtml({ id:base+key+"-date", label:"Instalment due date", type:"date", box:true, value:row?.dueDate || "", attrs:{"data-instalment-date":""} }) +
    fieldHtml({ id:base+key+"-amount", label:"Instalment amount", type:"money", value:row?.amount ?? "", attrs:{"data-instalment-amount":""} });
  return '<details id="' + escapeAttr(base+"-instalments") + '" data-remember-fold><summary>' +
    (rows.length ? 'Instalments' + (next ? ' · ' + purchasePaymentAmountText(next.remaining) + ' due ' + escapeAttr(fmtDate(next.dueDate)) : '') : 'Add instalments') + '</summary>' +
    '<div class="bc-edit">' + (schedule?.excess ? '<p class="field-help">The forecast uses the invoice total. Reduce the scheduled amounts by ' +
      purchasePaymentAmountText(schedule.excess) + ' to match it.</p>' : '') + rows.map(row =>
      '<details><summary>' + escapeAttr(fmtDate(row.dueDate)) + ' · ' + purchasePaymentAmountText(row.amount) +
      (row.remaining === row.amount ? '' : '<small> · ' + (row.remaining ? purchasePaymentAmountText(row.remaining) + ' remaining' : 'No balance due') + '</small>') + '</summary>' +
      '<div class="bc-edit" data-instalment-fields="' + escapeAttr(row.id) + '">' + inputFields("-"+row.id,row) +
      '<button type="button" class="btn btn-sm" data-instalment-save>Save instalment</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-instalment-remove>Remove instalment</button></div></details>'
    ).join("") + (schedule?.unscheduled ? '<p class="field-help">' + purchasePaymentAmountText(schedule.unscheduled) + ' remaining outside these instalments.</p>' : '') +
    '<div class="bc-edit" data-instalment-fields>' + inputFields("-new",null) +
    '<button type="button" class="btn btn-sm" data-instalment-save>+ Add instalment</button></div></div></details>';
}

export function editPurchaseInstalments(button, cost, total, genId){
  const fields = button.closest("[data-instalment-fields]");
  const id = fields.dataset.instalmentFields;
  const rows = normalisePurchaseInstalments(cost.instalments).filter(row => row.id !== id);
  if(!button.hasAttribute("data-instalment-remove")){
    const date = fields.querySelector("[data-instalment-date]");
    const dueDate = paymentDate(date.value);
    if(!dueDate){ markField(date, { ok:false, message:"Enter an instalment due date." }); date.focus(); return false; }
    markField(date, {ok:true});
    const maxCents = Math.round(Number(total) * 100) - rows.reduce((sum,row)=>sum + Math.round(row.amount * 100),0);
    const amount = readInput(fields.querySelector("[data-instalment-amount]"), { min:.01, max:maxCents / 100,
      empty:"Enter the instalment amount.", range:"Keep the instalments within the full invoice total." });
    if(!amount) return false;
    rows.push({id:id || genId("inst"),dueDate,amount:amount.value});
  }
  if(rows.length) cost.instalments = normalisePurchaseInstalments(rows);
  else delete cost.instalments;
  return true;
}

export function propertyPaymentFieldsHtml(prefix, propertyId, costId, purchasesOnly = false, fixed = false, allowNew = false){
  var targets = propertyPaymentChoices(state, purchasesOnly);
  var selected = targets.find(x => x.id === propertyId);
  var options = (label, choices, value) => '<option value="">' + label + '</option>' + choices.map(x =>
    '<option value="' + escapeAttr(x.id) + '"' + (x.id === value ? ' selected' : '') + '>' + escapeAttr(x.what) + '</option>').join("");
  var costs = selected?.purchase ? cashPurchaseCosts(selected.purchase) : propertyPurchaseBills(selected?.property);
  if(selected?.purchase && allowNew && !fixed) costs = [{ id:"new", what:"Create a new cost" }, ...costs];
  if(selected?.kind === "investment" && !purchasesOnly){
    costs = costs.concat((selected.property.expenses || []).filter(l => l.id), [{ id:"other", what:"Other cost" }]);
  }
  return '<div class="property-payment-fields">' +
    (fixed && selected ? '<div class="field-help">' + escapeAttr(selected.name) + ' · ' + escapeAttr(costs.find(c => c.id === costId)?.what || "Purchase cost") + '</div>' :
      '<div><label for="' + prefix + 'Property">Property</label><select class="field-control" id="' + prefix + 'Property" data-payment-property>' +
      options("Choose a property", targets.map(x => ({ id:x.id, what:x.name + (x.purchase ? " · Buying" : "") })), propertyId) + '</select></div>' +
      '<div><label for="' + prefix + 'Cost">' + (selected?.kind === "investment" ? "Property cost" : "Cost of the purchase") + '</label><select class="field-control" id="' + prefix + 'Cost" data-payment-cost' +
      (selected ? "" : " disabled") + '>' + options("Choose a cost", costs, costId) + '</select></div>') + '</div>';
}

// Replace the manual balance adjustment when a transaction takes over a paid cost.
export function recordPropertyPayment(t, target){
  var balanceChange;
  var undo = linkTransaction(state, t, target, { genId, giveBack(p, c){
    if(t.amount <= 0) return;
    var account = state.accounts.find(a => a.id === c.paidFrom);
    var before = account && accountBalance(account);
    // A payment on or before the account's last snapshot is already in that balance.
    if(account?.name === t.account && before?.date && t.date <= before.date){
      delete c.paidTaken;
      c.paid = false;
      return;
    }
    setCostPaid(state, p, c, false, undefined, before?.date || localDateStr());
    var after = account && accountBalance(account);
    if(before && after.balance !== before.balance){
      balanceChange = { id:account.id, prev:before.balance, prevDate:before.date, value:after.balance, date:after.date };
    }
  } });
  return function(){
    if(balanceChange) restoreImportedBalance(balanceChange);
    undo();
  };
}

// Which "What it's for" a transaction's editor shows, by its index, this visit — before a property's been picked.
export var txForUi = { mode: {} };

export function txForMode(t, idx, st){
  st = st || state;
  if(txForUi.mode[idx]) return txForUi.mode[idx];
  if(t.forProperty) return "prop";
  var o = propertyOf(t, st);
  if(o && o.kind === "investment") return "prop";
  return t.linkedExpenseId ? "line" : "oneoff";
}

// A property's chip: purple for a home (or one being bought), blue for an investment.
export function propertyChipHtml(o){
  if(!o) return "";
  return '<span class="pm-chip' + (o.kind === "investment" ? " is-ip" : "") + '"><span aria-hidden="true">⌂ </span>' + escapeAttr(o.name) + '</span>';
}
// The words under a transaction's name when it's a property's: "⌂ 1 Example St · Deposit".
export function propertySubHtml(t, st, cache){
  var o = propertyOf(t, st || state, cache);
  if(!o) return "";
  return propertyChipHtml(o) + (o.what ? " " + escapeAttr(o.what) : "");
}

// The "What it's for" part of a transaction's editor. lineSelectHtml: the existing budget-line <select>.
export function txForHtml(t, idx, lineSelectHtml, st){
  st = st || state;
  var mode = txForMode(t, idx, st);
  var seg = function(key, label){ var on = mode === key; return '<button type="button" class="seg-option' + (on ? " active" : "") + '" aria-pressed="' + on + '" data-tx-for="' + key + '" data-tx-index="' + idx + '">' + label + '</button>'; };
  var targets = propertyTargets(st);
  var html = '<div class="m-edit-field span3 txfor"><span class="field-label" id="txfor-' + idx + '">What it\'s for</span>' +
    '<div class="seg-control txfor-seg" role="group" aria-labelledby="txfor-' + idx + '">' + seg("line", "Budget line") + (targets.length ? seg("prop", "A property") : "") + seg("oneoff", "One-off") + '</div>';
  var target = null;
  if(mode === "line"){
    html += '<div class="txfor-body"><label class="field-label" for="txline-' + idx + '">Budget line</label>' + lineSelectHtml.replace('<select ', '<select id="txline-' + idx + '" ') + '</div>';
    target = { type: "line", lineId: t.linkedExpenseId };
  } else if(mode === "prop"){
    var cache = propertyCache(st), o = propertyOf(t, st, cache);
    var current = o ? o.id : (txForUi.prop && txForUi.prop[idx]) || "";
    html += '<div class="txfor-body"><span class="field-label">Which property</span><div class="txfor-props">' + targets.map(function(x){
      var on = current === x.id;
      return '<button type="button" class="txfor-prop' + (on ? " is-on" : "") + (x.kind === "investment" ? " is-ip" : "") + '" aria-pressed="' + on + '" data-tx-prop="' + escapeAttr(x.id) + '" data-tx-index="' + idx + '">' +
        '<span class="txfor-prop-icon" aria-hidden="true">⌂</span><span class="txfor-prop-text"><b>' + escapeAttr(x.name) + '</b><small>' + escapeAttr(x.sub) + '</small></span></button>';
    }).join("") + '</div>';
    var x = targets.find(function(y){ return y.id === current; });
    var bills = propertyPurchaseBills(x?.property);
    if(x?.purchase || bills.length){
      var today = localDateStr();
      var fed = x.purchase && purchaseFromTransactions(st, x.purchase, today);
      var figures = fed && purchaseFigures(fed.purchase, today, null);
      var choices = x.purchase ? purchaseCostChoices(x.purchase, true).concat([{ id: "new", what: "+ A new cost" }]) : bills;
      html += '<span class="field-label">Which cost of the purchase</span><div class="bl-chips txfor-costs">' + choices.map(function(c){
        var on = t.forProperty === x.id && t.forCost === c.id;
        var paid = fed && c.id !== "new" ? costNote(figures, c.id, fed.linked[c.id] || []) : "";
        if(on) target = { type:x.purchase ? "purchase" : "property", id:x.id, cost:c.id };
        return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-tx-cost="' + escapeAttr(c.id) + '" data-tx-prop-for="' + escapeAttr(x.id) + '" data-tx-index="' + idx + '">' + escapeAttr(c.what) + (paid ? ' <span>' + escapeAttr(paid) + '</span>' : '') + '</button>';
      }).join("") + '</div>';
    }
    if(x?.kind === "investment"){
      html += '<span class="field-label">Which of its lines</span><div class="bl-chips txfor-costs">' + (x.property.expenses || []).filter(function(l){ return l && l.id; }).map(function(l){
        var on = t.linkedExpenseId === l.id;
        return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-tx-propline="' + escapeAttr(l.id) + '" data-tx-prop-for="' + escapeAttr(x.id) + '" data-tx-index="' + idx + '">' + escapeAttr(l.what || "A line") + '</button>';
      }).join("") + '<button type="button" class="bl-chip' + (t.forProperty === x.id && !t.linkedExpenseId && !t.forCost ? " is-on" : "") + '" aria-pressed="' + (t.forProperty === x.id && !t.linkedExpenseId && !t.forCost) + '" data-tx-propline="" data-tx-prop-for="' + escapeAttr(x.id) + '" data-tx-index="' + idx + '">Other cost <span>no line</span></button></div>';
      if(!target && o && o.id === x.id) target = { type: "property", id: x.id, lineId: t.linkedExpenseId || "" };
    } else if(x && x.kind === "home"){
      html += '<p class="field-help">Your home\'s running costs are household spending: pick its budget line (rates, insurance) under Budget line — a line can say which home it\'s for.</p>';
    }
    html += '</div>';
  } else {
    target = { type: "oneoff" };
  }
  var eff = target ? linkEffect(st, t, target) : null;
  if(eff && eff.lines.length){
    html += '<div class="txfor-effect is-' + eff.tone + '" role="status"><b>' + (mode === "oneoff" ? "A one-off" : "What this does") + '</b>' +
      eff.lines.map(function(l){ return '<span><span aria-hidden="true">' + escapeAttr(l[0]) + '</span> ' + escapeAttr(l[1]) + '</span>'; }).join("") + '</div>';
  }
  return html + '</div>';
}
// "$60,000 · paid", "$28,000 · not paid", "added to the loan", "to come" beside a purchase's cost.
function costNote(figures, costId, txs){
  if(costId === "deposit"){
    var paid = txs.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
    return txs.length ? purchasePaymentAmountText(paid) + " linked" : (figures.deposit > 0 ? fmtCurrency0.format(figures.deposit) : "");
  }
  if(costId === "settlement") return figures.settlementPaid > 0 ? purchasePaymentAmountText(figures.settlementPaid) + " linked" : "";
  var c = figures.costs.find(x => x.id === costId);
  if(!c) return "";
  if(c.financed) return "added to the loan";
  if(c.withheld) return "taken from the loan";
  if(c.byTx){
    if(c.paid) return purchasePaymentAmountText(c.paidAmount) + " · paid";
    if(c.remaining > 0) return purchasePaymentAmountText(c.remaining) + " remaining";
    if(c.tbc) return "total to come";
  }
  if(c.paid) return "ticked paid";
  if(c.tbc) return "to come";
  return c.amount > 0 ? purchasePaymentAmountText(c.amount) + " · not paid" : "not paid";
}

// A purchase's cost, opened: the transactions that paid it. → html (inside the cost's editor).
export function costTransactionsHtml(st, p, costId, readOnly = false){
  var txs = costTransactions(st, p.id, costId);
  if(!txs.length) return '<p class="field-help buy-cost-tx-none">Link an existing payment from Transactions → What it\'s for → A property.</p>';
  return '<ul class="buy-cost-txs" aria-label="Paid by">' + txs.map(function(t){
    return '<li><span>' + escapeAttr(t.what || "Transaction") + ' <small>· ' + escapeAttr(shortDate(t.date)) + (t.account ? ' · ' + escapeAttr(t.account) : '') + '</small></span><b>' + fmtCurrency2.format(Number(t.amount) || 0) + '</b>' +
      (readOnly ? "" : '<button type="button" class="btn btn-sm btn-ghost" data-buy-unlink="' + st.transactions.indexOf(t) + '" aria-label="' + escapeAttr("Unlink " + (t.what || "this transaction")) + '">Unlink</button>') + '</li>';
  }).join("") + '</ul>';
}

// Under the Property chip: what the shown property money was for, by property — "$62,500 toward buying 1 Example St
// and $300 on 2 Sample Rd. None of it is spending." txs: the transactions shown.
export function propertyNoteHtml(txs, st){
  st = st || state;
  var cache = propertyCache(st), by = {}, order = [];
  (txs || []).forEach(function(t){
    var o = propertyOf(t, st, cache);
    if(!o || !o.capital) return;
    if(!by[o.id]){ by[o.id] = { o: o, sum: 0 }; order.push(o.id); }
    by[o.id].sum += Number(t.amount) || 0;
  });
  if(!order.length) return "";
  var parts = order.map(function(id){ var x = by[id]; return fmtCurrency0.format(x.sum) + (x.o.kind === "purchase" ? " toward buying " : " on ") + x.o.name; });
  var said = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0];
  return '<p class="cf-prop-note">' + escapeAttr(said) + '. None of it is spending — it\'s the property\'s, so it stays out of your budget and household Spending report. Open a property\'s page for all of its money.</p>';
}

// ---------------- Settlement: check these, then it's a property (board Q) ----------------
// rentLines: [{ ref, what, last }] — a rent line still running, to end at settlement (asked, never assumed).
export var settleUi = { open: null, budgetMortgage: true, endRent: {}, rentDate: {}, paymentSearch: "", bankAction: null, laterBills:new Map() };
export function settlementDifferenceHtml(statement, figures){
  if(statement == null || statement === "") return "";
  var difference = Math.round((statement - figures.cashAtSettlement) * 100) / 100;
  var comparison = difference ? 'Statement is <b>' + purchasePaymentAmountText(Math.abs(difference)) + '</b> ' +
    (difference > 0 ? 'higher' : 'lower') + ' than the calculated cash.' : 'The statement matches the calculated cash.';
  var linked = figures.settlementPaid || 0;
  var bankDifference = Math.round((statement - linked) * 100) / 100;
  var bank = linked === 0 ? "" : !bankDifference ? '<p class="field-help">The linked bank payments match the statement.</p>' :
    '<p class="field-help">The linked bank payments are ' + purchasePaymentAmountText(Math.abs(bankDifference)) +
      (bankDifference > 0 ? ' below' : ' above') + ' the statement.</p>';
  return '<p class="field-help">' + comparison + '</p>' + bank;
}
export function settlementPaymentOptionsHtml(st, p, today, figures, search){
  return purchaseDebitOptionsHtml(st, p, today, p.settlementStatementCash ?? figures.cashAtSettlement, search);
}
export function purchaseDebitOptionsHtml(st, dateSource, today, expected, search){
  return '<option value="">Choose a transaction</option>' +
    settlementPaymentCandidates(st, dateSource, today, expected, search).map(t =>
      '<option value="' + escapeAttr(t.id) + '">' + escapeAttr((t.what || t.bankWhat || "Transaction") + " · " +
        shortDate(t.date) + " · " + purchasePaymentAmountText(Number(t.amount))) + '</option>').join("");
}
function settlementCashHtml(st, p, figures, row){
  var statement = p.settlementStatementCash;
  var txs = costTransactions(st, p.id, "settlement");
  return '<div class="settle-sec"><div class="settle-k"><b>Check the settlement statement</b></div>' +
    '<div class="settle-box">' +
      row("Deposit paid", purchasePaymentAmountText(figures.deposit || 0)) +
      row("Lender funds released", purchasePaymentAmountText(figures.released || 0)) +
      row("Fees and adjustments at settlement", purchasePaymentAmountText(figures.costsToPay || 0)) +
      (figures.paySeparately || figures.unpricedSeparateBills ? row("Bills to pay separately",
        figures.paySeparately ? purchasePaymentAmountText(figures.paySeparately) : "Amount pending",
        figures.unpricedSeparateBills ? figures.unpricedSeparateBills + " awaiting an invoice total" : "Carried to Property → Money") : "") +
      row("Calculated cash at settlement", purchasePaymentAmountText(figures.cashAtSettlement ?? figures.cashNeeded), "", "is-total") +
    '</div>' +
    fieldHtml({ id:"settle-statement-cash", label:"Cash on settlement statement", type:"money", value:statement ?? "",
      attrs:{"data-settle-statement":""}, help:"Use the amount your conveyancer says you need to pay." }) +
    '<div data-settle-compare role="status">' + settlementDifferenceHtml(statement, figures) + '</div>' +
    '<button type="button" class="link-btn" data-settle-review>Edit purchase figures</button>' +
    '<details class="settle-bank" ' + (settleUi.paymentSearch ? "open" : "") + '><summary>Link a bank payment</summary>' +
      '<p class="field-help">Choose a debit you already logged. Linking files it under this purchase.</p>' +
      fieldHtml({ id:"settle-bank-search", label:"Search transactions", type:"search", box:true, value:settleUi.paymentSearch,
        attrs:{"data-settle-bank-search":""}, help:"Shows transactions near settlement. Search by description, date or amount for others." }) +
      '<label class="field-label" for="settle-bank-choice">Settlement transaction</label>' +
      '<select class="field-control" id="settle-bank-choice" data-settle-bank-choice>' +
        settlementPaymentOptionsHtml(st, p, localDateStr(), figures, settleUi.paymentSearch) + '</select>' +
      '<button class="btn btn-sm" type="button" data-settle-bank-link disabled>Link payment</button></details>' +
    (settleUi.bankAction ? '<p class="field-help"><span role="status">' + escapeAttr(settleUi.bankAction.message) + '</span> ' +
      '<button class="link-btn" type="button" data-settle-bank-undo>Undo</button></p>' : '') +
    (txs.length ? '<div class="settle-box">' + row("Bank payments linked", purchasePaymentAmountText(figures.settlementPaid || 0)) + '</div>' +
      costTransactionsHtml(st, p, "settlement") : '') + '</div>';
}
function settlementBillsHtml(st, figures){
  var costs = figures.costs.filter(canCarryPurchaseBill);
  if(!costs.length) return "";
  return '<section class="settle-sec"><b>Which bills will you pay separately?</b>' +
    '<p class="field-help">Select any bills that aren’t included in the settlement statement. You can confirm pending invoice totals in Property → Money.</p>' +
    costs.map(c => {
      const selection = settleUi.laterBills.get(c.id);
      const base = "settle-bill-" + c.id;
      return '<div class="settle-rent settle-purchase-bill"><label class="settle-check"><input type="checkbox" data-settle-pay-separately="' +
        escapeAttr(c.id) + '"' + (selection ? ' checked' : '') + '><span><b>Pay ' + escapeAttr(c.what) + ' separately</b><small>' +
        (c.tbc && !c.remaining ? 'Invoice total pending' : purchasePaymentAmountText(c.remaining) + ' remaining') + '</small></span></label>' +
        (selection ? fieldHtml({ id:base+"-date", label:"Due date", type:"date", box:true, value:selection.dueDate,
          attrs:{"data-settle-bill-date":c.id} }) +
          fieldHtml({ id:base+"-account", label:"Pay from", type:"select", box:true, value:selection.accountId,
            options:forecastAccountOptions(st, selection.accountId), attrs:{"data-settle-bill-account":c.id} }) : "") + '</div>';
    }).join("") + '</section>';
}
export function settlementSheetHtml(p, st, rentLines, figures){
  st = st || state;
  var chk = settlementCheck(st, p, localDateStr());
  var price = Number(p.price) || 0;
  var rows = chk.rows.filter(function(r){ return r.amount != null || figures.costs.some(function(c){ return c.id === r.raw.id && c.amount > 0; }); });
  var costRows = rows.map(function(r){
    var fc = figures.costs.find(function(c){ return c.id === r.raw.id; }) || {};
    var amount = r.amount != null ? r.amount : fc.amount || 0;
    var note = r.amount != null ? r.note : (r.raw.auto ? "worked out — check the settlement statement" : r.note);
    if(fc.byTx && fc.remaining > 0) note += " · " + purchasePaymentAmountText(fc.remaining) + " remaining";
    if(fc.byTx && fc.tbc) note += " · total to confirm";
    return { what: r.what, amount: amount, linked: r.amount != null, note };
  });
  var base = price + costRows.reduce(function(s, r){ return s + r.amount; }, 0);
  var loanCosts = figures.costs.filter(function(c){ return c.kind === "loan" && c.amount > 0; });
  var row = function(k, v, sub, cls, linked){ return '<div class="settle-row' + (cls ? " " + cls : "") + '"><span>' + escapeAttr(k) + (sub ? '<small' + (linked ? ' class="is-tx"' : '') + '>' + escapeAttr(sub) + '</small>' : '') + '</span><b>' + v + '</b></div>'; };
  var when = p.settlementDate || "";
  var rent = (rentLines || []).map(function(r){
    var on = settleUi.endRent[r.ref] !== false, date = settleUi.rentDate[r.ref] || when;
    return '<div class="settle-rent"><label class="settle-check"><input type="checkbox" data-settle-endrent="' + escapeAttr(r.ref) + '"' + (on ? ' checked' : '') + '> <span><b>End ' + escapeAttr(r.what) + '</b>' +
      (r.last ? '<small>last paid ' + escapeAttr(shortDate(r.last)) + ' — change the date if your lease runs longer</small>' : '<small>change the date if your lease runs longer</small>') + '</span></label>' +
      '<label class="settle-date"><span class="field-label">Ends</span><input type="date" class="field-control" data-settle-rentdate="' + escapeAttr(r.ref) + '" value="' + escapeAttr(date) + '"></label></div>';
  }).join("");
  var loose = propertyLooseOnes(st, p);
  return '<div class="review-backdrop" data-settle-backdrop><div class="review-panel settle-panel" role="dialog" aria-modal="true" aria-labelledby="settleTitle">' +
    '<div class="review-head"><h4 id="settleTitle">' + escapeAttr(p.what || "The home") + ' has settled</h4><button type="button" class="icon-btn" data-settle-close aria-label="Close">✕</button></div>' +
    '<p class="settle-sub">' + (when ? escapeAttr(shortDate(when) + " " + when.slice(0, 4)) + " · " : "") + 'check these, then it becomes ' + (p.kind === "IP" ? "an investment" : "your home") + ' in the app.</p>' +
    settlementBillsHtml(st, figures) + settlementCashHtml(st, p, figures, row) +
    '<div class="settle-sec"><div class="settle-k"><b>Cost base</b><small>what it cost you</small></div><div class="settle-box">' +
      row("Price", fmtCurrency0.format(price)) + costRows.map(function(r){ return row(r.what, purchasePaymentAmountText(r.amount), r.note, "", r.linked); }).join("") +
      row("Cost base", purchasePaymentAmountText(Math.round(base * 100) / 100), "", "is-total") + '</div></div>' +
    (figures.borrowed > 0 ? '<div class="settle-sec"><div class="settle-k"><b>The loan</b><small>' + (figures.lender ? "from the lender's letter" : "from the purchase") + '</small></div><div class="settle-box">' +
      row("Borrowed", fmtCurrency0.format(figures.borrowed)) +
      (p.kind !== "IP" ? '<label class="settle-check"><input type="checkbox" data-settle-budget-mortgage' + (settleUi.budgetMortgage ? ' checked' : '') +
        '> <span><b>Use this loan in my budget</b><small>Starts the month after settlement. Clear this if you already budget for this repayment.</small></span></label>' : '') + (loanCosts.length ? row("Borrowing costs", fmtCurrency0.format(loanCosts.reduce(function(s, c){ return s + c.amount; }, 0)), loanCosts.map(function(c){ return c.what; }).join(", ")) : '') + '</div></div>' : '') +
    '<div class="settle-sec"><b>What changes in the app</b><ul class="settle-list">' +
      (figures.deposit > 0 ? '<li><span aria-hidden="true">✓</span><span>The deposit held (' + purchasePaymentAmountText(figures.deposit) + ') goes into the property' + (chk.txs.length ? '; the purchase\'s ' + chk.txs.length + ' transaction' + (chk.txs.length === 1 ? '' : 's') + ' stay linked to it' : '') + '.</span></li>' : '') +
      '<li><span aria-hidden="true">✓</span><span>' + (figures.borrowed > 0 ? 'The loan moves to Property with the settlement date.' : 'It joins your properties and net worth at its price.') + '</span></li>' +
      ((st.shared || []).some(function(l){ return l && l.propertyId === p.id; }) ? '<li><span aria-hidden="true">✓</span><span>Its budget lines (' + escapeAttr((st.shared || []).filter(function(l){ return l && l.propertyId === p.id; }).map(function(l){ return l.what; }).join(", ")) + ') say which property they\'re for.</span></li>' : '') +
    '</ul>' + rent +
    (loose.length ? '<p class="settle-loose"><span aria-hidden="true">◦</span> ' + loose.length + ' transaction' + (loose.length === 1 ? ' is' : 's are') + ' still a one-off that may belong here: “' + escapeAttr(loose[0].t.what || "A transaction") + '” ' + fmtCurrency0.format(Number(loose[0].t.amount) || 0) + ', ' + escapeAttr(shortDate(loose[0].t.date)) + '. <button type="button" class="link-btn" data-settle-link="' + loose[0].index + '" data-settle-link-cost="' + escapeAttr(loose[0].cost || "new") + '">Link it</button></p>' : '') +
    '</div>' +
    '<div class="txr-actions"><button type="button" class="btn btn-ghost" data-settle-close>Not yet</button><button type="button" class="btn btn-primary" data-settle-go>It\'s ours — settle it</button></div></div></div>';
}
function propertyLooseOnes(st, p){ return propertySuggestions(st, p.settlementDate || new Date().toISOString().slice(0, 10), st.tidyOk || {}).filter(function(x){ return x.to.id === p.id; }); }

// ---------------- A property's money (board P): its year, its lines, its transactions, what's claimable ----------------
export function propertyEventsHtml(id, st){
  var events = (st.projects || []).concat(st.trips || []).filter(function(e){ return e.purchaseId === id; });
  if(!events.length) return "";
  return '<section class="pmoney-sec"><h4>Event budgets</h4>' + events.map(function(e){
    var transactions = eventBudgetTransactions(st, e);
    var spent = e.lineId ? tripSpend(e, transactions) : projectSpent(e, transactions);
    return '<button type="button" class="btn" data-sv data-sv-trip="' + escapeAttr(e.id) + '">' + escapeAttr(e.name) +
      ' · ' + fmtCurrency0.format(spent) + ' spent of ' + fmtCurrency0.format(e.budget) + ' ›</button>';
  }).join("") + '</section>';
}
function purchaseBillCostHtml(property, bill, base){
  const record = purchaseBillCostRecord(property, bill);
  if(record){
    const label = bill.costRecord.type === "loan" ?
      (record.what || "Loan") + " · " + purchasePaymentAmountText(bill.costRecord.includedAmount) + " in borrowing costs" :
      (record.what || "Cost") + " · " + purchasePaymentAmountText(Number(record.amount) || 0) + " in acquisition costs";
    return '<details class="settle-bank" data-property-bill-cost-record><summary>Linked cost record</summary><p class="field-help">' +
      escapeAttr(label) + '</p><button class="btn btn-sm" type="button" data-property-bill-cost-unlink>Unlink cost record</button></details>';
  }
  const options = [{ value:"", label:"Choose a cost record" }].concat(purchaseBillCostChoices(property).map(choice => ({
    value:choice.key,
    label:!choice.row ? "Add an acquisition cost" : (choice.row.what || (choice.type === "loan" ? "Loan" : "Cost")) +
      " · " + (choice.type === "loan" ? "borrowing costs " : "") + purchasePaymentAmountText(choice.amount)
  })));
  return '<details class="settle-bank" data-property-bill-cost-record><summary>Link a cost record</summary>' +
    fieldHtml({ id:base+"-cost-record", label:"Cost record", type:"select", box:true, options,
      attrs:{"data-property-bill-cost-choice":""},
      help:bill.invoicePending || bill.amount == null ? "The final invoice total will update this record." :
        "Linking applies the saved " + purchasePaymentAmountText(bill.amount) + " invoice to this record." }) +
    '<div data-property-bill-loan-share hidden>' +
    fieldHtml({ id:base+"-loan-share", label:"Amount already included", type:"money", value:"",
      attrs:{"data-property-bill-included":""}, help:"Enter how much of this fee is already in the loan’s borrowing costs. Use $0 if none." }) +
    '</div><button class="btn btn-sm" type="button" data-property-bill-cost-save disabled>Link cost record</button></details>';
}
function carriedPurchaseBillsHtml(p, st, today){
  var bills = propertyPurchaseBills(p);
  if(!bills.length) return "";
  return '<section class="pmoney-sec"><h4>Purchase bills after settlement</h4><ul class="buy-cost-list">' +
    bills.map(bill => {
      const balance = purchaseBillBalance(st, p, bill, today);
      const base = "property-bill-" + p.id + "-" + bill.id;
      const status = balance.pending ? "Invoice total pending" : balance.remaining > 0 ? purchasePaymentAmountText(balance.remaining) + " remaining" :
        bill.amount > 0 ? "Paid" : "No balance due";
      const next = balance.schedule && purchaseDuePayments({ ...balance, dueDate:bill.dueDate, tbc:balance.pending })[0];
      const dueDate = next?.dueDate ?? bill.dueDate;
      const due = dueDate ? (next?.instalmentId ? "Next instalment due " : "Due ") + fmtDate(dueDate, {year:true}) : "No due date";
      const total = bill.amount == null ? "" : purchasePaymentAmountText(bill.amount) + (balance.pending ? " estimate" : "");
      return '<li><details class="buy-cost' + (balance.open ? "" : " is-paid") + '" data-property-bill="' + escapeAttr(bill.id) + '" id="' +
        escapeAttr(base) + '"><summary><span class="bc-name">' + escapeAttr(bill.what) + '<small>' +
        '<span class="bc-chip ' + (balance.open ? "warn" : "good") + '">' + status + '</span>' +
        (bill.receipts?.length ? ' <span class="bc-chip">Invoice attached</span>' : '') +
        (balance.open ? ' ' + escapeAttr(due) : '') + '</small></span>' +
        (total ? '<b class="bc-amt">' + total + '</b>' : '') + '</summary><div class="bc-edit">' +
        fieldHtml({ id:base+"-invoice", label:"Final invoice total", type:"money", value:balance.pending ? "" : bill.amount,
          attrs:{"data-property-bill-invoice":""},
          help:(balance.paid > 0 ? purchasePaymentAmountText(balance.paid) + " already paid. Enter the full invoice total. " : "") +
            (purchaseBillCostRecord(p, bill) ? "Updates the cash forecast and the linked cost record." :
            "Updates the cash forecast.") }) +
        purchaseInvoiceFieldHtml("property", p.id, bill, true) +
        purchaseInstalmentsHtml(base, balance.schedule, bill.amount) +
        purchaseBillCostHtml(p, bill, base) +
        (balance.open ? fieldHtml({ id:base+"-date", label:"Due date", type:"date", box:true, value:bill.dueDate,
          attrs:{"data-property-bill-date":""} }) +
          fieldHtml({ id:base+"-account", label:"Pay from", type:"select", box:true, value:bill.accountId,
            options:forecastAccountOptions(st, bill.accountId), attrs:{"data-property-bill-account":""} }) +
          '<button class="btn btn-sm" type="button" data-purchase-bill-pay="' + escapeAttr(bill.id) + '">Log payment</button>' +
          '<details class="settle-bank"><summary>Link a bank payment</summary>' +
          fieldHtml({ id:base+"-search", label:"Search transactions", type:"search", box:true, value:"",
            attrs:{"data-property-bill-search":""} }) +
          '<label class="field-label" for="' + escapeAttr(base+"-tx") + '">Transaction for ' + escapeAttr(bill.what) + '</label>' +
          '<select class="field-control" id="' + escapeAttr(base+"-tx") + '" data-property-bill-tx>' +
          purchaseDebitOptionsHtml(st, bill, today, balance.remaining || null, "") + '</select>' +
          '<button type="button" class="btn btn-sm" data-property-bill-link disabled>Link payment</button></details>' : '') +
        (costTransactions(st, p.id, bill.id).length ? costTransactionsHtml(st, p, bill.id) : '') +
        '</div></details></li>';
    }).join("") + '</ul></section>';
}
function settledPurchaseInvoicesHtml(p, st){
  if(!p.purchaseInvoices?.length) return "";
  return '<section class="pmoney-sec"><h4>Purchase invoices</h4><ul class="buy-cost-list">' +
    p.purchaseInvoices.map(invoice =>
      '<li><details class="buy-cost" data-settled-invoice="' + escapeAttr(invoice.id) + '"><summary>' +
      '<span class="bc-name">' + escapeAttr(invoice.what) + '</span>' +
      (invoice.amount == null ? '' : '<b class="bc-amt">' + purchasePaymentAmountText(invoice.amount) + '</b>') +
      '</summary><div class="bc-edit">' + purchaseInvoiceFieldHtml("property", p.id, invoice) +
      (costTransactions(st, p.id, invoice.id).length ? costTransactionsHtml(st, p, invoice.id, true) : '') + '</div></details></li>'
    ).join("") + '</ul></section>';
}
export function propertyMoneyHtml(p, st, today){
  st = st || state;
  today = today || localDateStr();
  var fy = actualFyFor(today, today);
  var act = p.kind === "IP" ? propertyYearActual(p, fy, today, st, claimItems()) : null;
  var win = act ? { start: act.start, end: act.end } : { start: fyStart(today), end: today };
  var y = propertyYear(st, p.id, win, { planOf: function(l){ return periodsOf(Number(l.amount) || 0, l.freq).yearly; } });
  var money = function(v){ return (v < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(v))); };
  var hero, tax;
  if(act){
    var rent = act.rows[0].actual, costs = act.rows[1].actual, interest = act.rows[2].actual;
    var months = Math.max(1, Math.round(act.share * 12));
    var claim = -act.rows.slice(1).reduce(function(s, r){ return s + r.actual; }, 0);
    hero = '<section class="pmoney-hero"><span class="pmoney-k">This financial year so far</span><b class="pmoney-v ' + (act.net < 0 ? "is-bad" : "is-good") + '">' + money(act.net) + '</b>' +
      '<span class="pmoney-sub">what it ' + (act.net < 0 ? "cost you" : "made") + ' after rent — about ' + money(act.net / months) + ' a month</span>' +
      '<div class="pmoney-split"><div><span>Rent in</span><b class="is-good">' + money(rent) + '</b></div><div><span>Costs, on its lines and off them</span><b>' + money(costs) + '</b></div><div><span>Loan interest</span><b>' + money(interest) + '</b></div></div></section>';
    tax = '<section class="pmoney-tax is-ip"><b>Claimable this year so far: ' + money(claim) + '</b><span>Its costs, interest and the rest against rent of ' + money(rent) + ' — ' + (act.net < 0 ? 'a ' + money(-act.net) + ' loss that comes off your taxable income' : 'a ' + money(act.net) + ' gain that\'s taxed') + '. Each linked transaction is on the rental schedule under its heading (Tax → Rental), with its receipt.</span></section>';
  } else {
    var costBase = (Number(p.purchasePrice) || 0) + (p.acquisitionCosts || []).reduce(function(s, c){ return s + (Number(c.amount) || 0); }, 0);
    hero = '<section class="pmoney-hero"><span class="pmoney-k">Its running costs this year so far</span><b class="pmoney-v">' + money(y.lines.filter(function(l){ return l.household; }).reduce(function(s, l){ return s + l.spent; }, 0)) + '</b>' +
      '<span class="pmoney-sub">on the budget lines that say they\'re for it — household spending</span>' +
      (costBase > 0 ? '<div class="pmoney-split"><div><span>Cost base</span><b>' + money(costBase) + '</b></div></div>' : '') + '</section>';
    tax = '<section class="pmoney-tax"><b>Your home: kept for the record</b><span>A home you live in isn\'t taxed when sold, so these aren\'t claimed — its purchase costs are kept as its cost base, in case it\'s ever rented out or partly used for income.</span></section>';
  }
  var lines = '<section class="pmoney-sec"><div class="pmoney-sec-head"><h4>Its lines</h4><small>plan · spent this year</small></div>' +
    (y.lines.length ? '<ul class="pmoney-lines">' + y.lines.map(function(l){
      var over = l.planYear > 0 && l.spent > l.planYear * act_share(act) + 0.5;
      return '<li><span><b>' + escapeAttr(l.what) + '</b><small' + (over ? ' class="is-warn"' : '') + '>' + (l.household ? "a household line" : "the property's") + (over ? " · over the plan so far" : "") + '</small></span><span class="pmoney-fig"><b>' + money(l.spent) + '</b><small>of ' + money(l.planYear) + ' a year</small></span></li>';
    }).join("") + '</ul>' : emptyStateHtml("No lines for " + (p.what || "this property") + " yet. A budget line (rates, insurance, strata) can say which property it's for — open it on Budget.", { go: "expenses/budget", label: "Go to Budget →" })) + '</section>';
  var txs = '<section class="pmoney-sec"><div class="pmoney-sec-head"><h4>Transactions</h4><small>' + y.txs.length + ' this year</small></div>' +
    (y.txs.length ? '<ul class="pmoney-txs">' + y.txs.slice(0, 6).map(function(t){
      var o = propertyOf(t, st);
      return '<li><span class="pmoney-date">' + escapeAttr(shortDate(t.date)) + '</span><span><span>' + escapeAttr(t.what || "Transaction") + '</span><small>' + escapeAttr((o && o.what) || "") + (t.account ? ' · ' + escapeAttr(t.account) : '') + '</small></span><b>' + fmtCurrency0.format(Number(t.amount) || 0) + '</b></li>';
    }).join("") + '</ul><button type="button" class="link-btn" data-pmoney-tx="' + escapeAttr(p.id) + '">See them in Transactions →</button>'
      : '<p class="field-help">None linked this year. In Transactions, open one and pick What it\'s for → A property.</p>') + '</section>';
  var statement = Number.isFinite(p.settlementStatementCash) ? '<section class="pmoney-sec"><h4>Settlement statement</h4><p class="field-help">' +
    purchasePaymentAmountText(p.settlementStatementCash) + ' due at settlement</p></section>' : "";
  return '<div class="pmoney">' + hero + statement + carriedPurchaseBillsHtml(p, st, today) + settledPurchaseInvoicesHtml(p, st) +
    propertyEventsHtml(p.id, st) + lines + txs + tax + '</div>';
}
function act_share(act){ return act ? act.share : 1; }
function fyStart(today){ var y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); return (m >= 7 ? y : y - 1) + "-07-01"; }

// ---------------- Beside Transactions (board R): each property's money at a glance ----------------
// figuresOf(purchase) → purchaseFigures as its transactions say (components/buying.js purchaseCardFigures).
export function propertyAsideHtml(st, today, figuresOf){
  st = st || state;
  today = today || localDateStr();
  var money = function(v){ return (v < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(v))); };
  return propertyTargets(st).map(function(x){
    if(x.kind === "purchase"){
      var original = figuresOf(x.purchase);
      var { figures:f } = separatePurchaseBills(original, scheduledPurchaseCosts(original, x.purchase.settlementDate), true);
      var total = f.paidSoFar + f.cashNeeded + (f.paySeparately || 0);
      var pct = total > 0 ? Math.round(f.paidSoFar / total * 100) : 0;
      return '<section class="pm-aside"><span class="pm-aside-k">Buying ' + escapeAttr(x.name) + (x.purchase.settlementDate ? ' · settles ' + escapeAttr(shortDate(x.purchase.settlementDate)) : '') + '</span>' +
        '<b class="pm-aside-v">' + money(f.paidSoFar) + ' paid <small>of ' + money(total) + '</small></b>' +
        '<span class="pm-aside-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' +
        '<span class="pm-aside-sub">' + money(f.cashNeeded) + ' to bring at settlement' +
          (f.paySeparately ? ' · ' + purchasePaymentAmountText(f.paySeparately) + ' in costs due separately' : '') + '</span>' +
        '<button type="button" class="link-btn" data-pm-open="properties">Open the purchase →</button></section>';
    }
    if(x.kind === "investment"){
      var act = propertyYearActual(x.property, actualFyFor(today, today), today, st, claimItems());
      if(!act) return "";
      var claim = -act.rows.slice(1).reduce(function(s, r){ return s + r.actual; }, 0);
      return '<section class="pm-aside is-ip"><span class="pm-aside-k">' + escapeAttr(x.name) + ' · this year so far</span>' +
        '<b class="pm-aside-v ' + (act.net < 0 ? "is-bad" : "is-good") + '">' + money(act.net) + '</b>' +
        '<span class="pm-aside-sub">Rent ' + money(act.rows[0].actual) + ' · costs ' + money(-act.rows[1].actual) + ' · interest ' + money(-act.rows[2].actual) + '</span>' +
        '<span class="pm-aside-sub is-good">' + money(claim) + ' claimable</span>' +
        '<button type="button" class="link-btn" data-pm-open="properties">Open the property →</button></section>';
    }
    return "";
  }).join("");
}
