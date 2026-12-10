// ---------------- Buying a home: its listeners (November 2026) — buying.js draws it ----------------
import { focusOnOpen } from "../lib/formfocus.js";
import { state, commit, genId, setState } from "../state.js";
import { isPurchaseMortgageLine, syncDepositAsset, settlePurchase, scheduledPurchaseCosts, separatePurchaseBills, removePurchase,
  costAmount, setCostPaid, setPurchaseCostAmount, paymentDate, COMMON_PURCHASE_COSTS } from "../calc/purchase.js";
import { localDateStr } from "../lib/format.js";
import { showUndoToast } from "../lib/toast.js";
import { buyUi, purchaseCardFigures } from "./buying.js";
import { canLinkSettlementPayment, linkTransaction, purchaseFromTransactions, moveToProperty } from "../calc/propertymoney.js";
import { currentScenario } from "../calc/engine.js";
import { markTidyOk } from "../calc/tidy.js";
import { editPurchaseInstalments, settleUi, settlementSheetHtml, settlementDifferenceHtml, settlementPaymentOptionsHtml } from "./propertymoney.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { showPage } from "./nav.js";

// November 2026: a transaction linked to a purchase's cost, or unlinked from it — one commit, with Undo.
var LINK_KEYS = ["transactions", "purchases", "accounts"];
function linkUndoable(t, target, message){
  var undo = linkTransaction(state, t, target, { genId: genId, giveBack: function(p, c){ setCostPaid(state, p, c, false, undefined, localDateStr()); } });
  commit(LINK_KEYS);
  showUndoToast(message, function(){ undo(); commit(LINK_KEYS); });
}
// A rent line still running — offered to end at settlement (state.shared, and the household's own scenario rows).
function rentLines(){
  var out = [], scen = currentScenario();
  (state.shared || []).forEach(function(l, i){ if(l && /\brent\b/i.test(l.what || "") && !l.endDate) out.push({ ref: "shared:" + i, line: l, what: l.what }); });
  ((state.home && state.home[scen]) || []).forEach(function(l, i){ if(l && /\brent\b/i.test(l.what || "") && !l.endDate) out.push({ ref: "home:" + i, line: l, what: l.what }); });
  out.forEach(function(r){ var last = (state.transactions || []).filter(function(t){ return t && t.linkedExpenseId && t.linkedExpenseId === r.line.id; }).map(function(t){ return t.date; }).sort().pop(); r.last = last || ""; });
  return out;
}
function settleHost(){
  var host = document.getElementById("settleHost");
  if(!host){ host = document.createElement("div"); host.id = "settleHost"; document.body.appendChild(host); }
  return host;
}
function plannedSettlement(p){
  return separatePurchaseBills(purchaseCardFigures(p), settleUi.laterBills);
}
function renderSettle(){
  var host = settleHost(), p = settleUi.open && findPurchase(settleUi.open);
  var scroll = host.querySelector(".settle-panel")?.scrollTop || 0;
  var bankOpen = host.querySelector(".settle-bank")?.open;
  host.innerHTML = p ? settlementSheetHtml(p, state, rentLines(), plannedSettlement(p).figures) : "";
  if(p){
    if(bankOpen) host.querySelector(".settle-bank").open = true;
    host.querySelector(".settle-panel").scrollTop = scroll;
  }
  return host;
}
function openSettle(p){
  settleUi.open = p.id;
  const manualLines = (state.shared || []).concat(state.home[currentScenario()] || []);
  // Default to the loan-linked repayment unless an ordinary recurring line is
  // already linked to this purchase and looks like the same mortgage.
  settleUi.budgetMortgage = !manualLines.some(line => line.propertyId === p.id && isPurchaseMortgageLine(line) &&
    (!line.endDate || line.endDate > (p.settlementDate || localDateStr())));
  settleUi.paymentSearch = "";
  settleUi.bankAction = null;
  settleUi.laterBills = scheduledPurchaseCosts(purchaseCardFigures(p), p.settlementDate || localDateStr());
  var host = renderSettle();
  pushActiveOverlay(function(){ settleUi.open = null; renderSettle(); var b = document.querySelector('[data-purchase="' + p.id + '"] [data-buy-settled]'); if(b) b.focus({ preventScroll: true }); }, false, host);
  var first = host.querySelector("[data-settle-go]");
  if(first) first.focus({ preventScroll: true });
}
function changeSettlementPayment(t, target, message){
  settleUi.bankAction = { message, undo:linkTransaction(state, t, target) };
  commit(LINK_KEYS);
  renderSettle().querySelector(".settle-bank > summary")?.focus({preventScroll:true});
}
function settleNow(p){
  var rents = rentLines().filter(function(r){ return settleUi.endRent[r.ref] !== false; });
  var fed = purchaseFromTransactions(state, p, localDateStr()).purchase;
  var bills = plannedSettlement(p).bills;
  var name = p.what || "The home";
  settleUi.open = null;
  requestCloseActiveOverlay();
  undoable(name + " is settled — it's on Property now", ["purchases", "properties", "assets", "transactions", "shared", "home", "projects", "trips", "offsetPlanning"], function(){
    var prop = settlePurchase(state, fed, localDateStr(), genId, bills, settleUi.budgetMortgage);
    moveToProperty(state, p.id, prop.id, fed);
    (state.projects || []).concat(state.trips || []).forEach(function(event){
      if(event.purchaseId === p.id){ event.purchaseId = prop.id; event.propertyName = prop.what; }
    });
    rents.forEach(function(r){ r.line.endDate = settleUi.rentDate[r.ref] || p.settlementDate || localDateStr(); });
  });
}
export function wireSettlement(){
  document.addEventListener("click", function(e){
    if(!settleUi.open) return;
    var p = findPurchase(settleUi.open);
    if(e.target.closest("[data-settle-close]") || e.target === e.target.closest("[data-settle-backdrop]")){ requestCloseActiveOverlay(); return; }
    if(!p) return;
    if(e.target.closest("[data-settle-go]")){ settleNow(p); return; }
    if(e.target.closest("[data-settle-review]")){
      requestCloseActiveOverlay().then(function(closed){
        if(!closed) return;
        var card = document.getElementById("buying-" + p.id);
        card?.querySelector('[data-buy-edit="what"]')?.click();
        var costs = card?.querySelector('details[id$="-costs"]');
        if(costs) costs.open = true;
      });
      return;
    }
    if(e.target.closest("[data-settle-bank-link]")){
      var selected = settleHost().querySelector("[data-settle-bank-choice]").value;
      var payment = state.transactions.find(t => t.id === selected);
      if(canLinkSettlementPayment(state, payment, localDateStr())){
        changeSettlementPayment(payment, { type:"purchase", id:p.id, cost:"settlement" }, "Settlement payment linked");
      }
      return;
    }
    if(e.target.closest("[data-settle-bank-undo]") && settleUi.bankAction){
      settleUi.bankAction.undo();
      settleUi.bankAction = null;
      commit(LINK_KEYS);
      renderSettle().querySelector(".settle-bank > summary")?.focus({preventScroll:true});
      return;
    }
    var unlink = e.target.closest("#settleHost [data-buy-unlink]");
    if(unlink){
      var linked = state.transactions[Number(unlink.dataset.buyUnlink)];
      if(linked?.forProperty === p.id && linked.forCost === "settlement"){
        changeSettlementPayment(linked, { type:"oneoff" }, "Settlement payment unlinked");
      }
      return;
    }
    var link = e.target.closest("[data-settle-link]");
    if(link){
      var t = state.transactions[Number(link.getAttribute("data-settle-link"))];
      if(t){ linkUndoable(t, { type: "purchase", id: p.id, cost: link.getAttribute("data-settle-link-cost") || "new" }, "Linked to " + (p.what || "the purchase")); renderSettle(); }
    }
  });
  document.addEventListener("change", function(e){
    if(!settleUi.open) return;
    var billId = e.target.getAttribute("data-settle-pay-separately");
    if(billId){
      var cost = findPurchase(settleUi.open)?.costs?.find(c => c.id === billId);
      if(e.target.checked) settleUi.laterBills.set(billId, { dueDate:paymentDate(cost?.dueDate), accountId:cost?.paidFrom || "" });
      else settleUi.laterBills.delete(billId);
      renderSettle().querySelector('[data-settle-pay-separately="' + CSS.escape(billId) + '"]')?.focus({preventScroll:true});
      return;
    }
    var dueId = e.target.getAttribute("data-settle-bill-date");
    var accountId = e.target.getAttribute("data-settle-bill-account");
    if(dueId || accountId){
      var bill = settleUi.laterBills.get(dueId || accountId);
      if(bill) bill[dueId ? "dueDate" : "accountId"] = e.target.value;
      return;
    }
    if(e.target.matches("[data-settle-bank-choice]")){
      settleHost().querySelector("[data-settle-bank-link]").disabled = !e.target.value;
      return;
    }
    if(e.target.matches("[data-settle-statement]")){
      var p = findPurchase(settleUi.open);
      if(!p) return;
      var amount = amountOf(e.target.value);
      var comparison = settleHost().querySelector("[data-settle-compare]");
      if(e.target.value.trim() && amount === ""){
        e.target.setAttribute("aria-invalid", "true");
        comparison.textContent = "Enter a positive amount or zero.";
        return;
      }
      e.target.removeAttribute("aria-invalid");
      if(amount === "") delete p.settlementStatementCash;
      else p.settlementStatementCash = Math.round(amount * 100) / 100;
      commit(["purchases"]);
      comparison.innerHTML = settlementDifferenceHtml(p.settlementStatementCash, plannedSettlement(p).figures);
      return;
    }
    if(e.target.matches("[data-settle-budget-mortgage]")){ settleUi.budgetMortgage = e.target.checked; return; }
    var a = e.target.getAttribute && e.target.getAttribute("data-settle-endrent");
    if(a){ settleUi.endRent[a] = e.target.checked; return; }
    var d = e.target.getAttribute && e.target.getAttribute("data-settle-rentdate");
    if(d) settleUi.rentDate[d] = e.target.value;
  });
  document.addEventListener("input", function(e){
    if(!settleUi.open || !e.target.matches("[data-settle-bank-search]")) return;
    var p = findPurchase(settleUi.open);
    if(!p) return;
    settleUi.paymentSearch = e.target.value;
    var host = settleHost();
    host.querySelector("[data-settle-bank-choice]").innerHTML =
      settlementPaymentOptionsHtml(state, p, localDateStr(), plannedSettlement(p).figures, settleUi.paymentSearch);
    host.querySelector("[data-settle-bank-link]").disabled = true;
  });
}

function findPurchase(id){ return (state.purchases || []).find(function(p){ return p.id === id; }); }

export async function openBuyingCost(purchaseId, costId){
  if(!await showPage("properties")) return;
  focusBuyingCost(document.getElementById("buying-" + purchaseId), costId);
}

function focusBuyingCost(card, costId){
  const row = card?.querySelector('[data-buy-cost="' + CSS.escape(costId) + '"]');
  if(!row) return;
  row.parentElement.closest("details").open = true;
  row.open = true;
  const field = row.querySelector('[data-cost-field="amount"]');
  field?.scrollIntoView({ block:"center" });
  focusOnOpen(field, row.querySelector("summary"), { preventScroll:true });
}

// A change, saved and redrawn, with Undo back to how it was (Settled and Remove change two lists at once).
function undoable(message, keys, change){
  var before = JSON.stringify(state);
  change();
  commit(keys);
  showUndoToast(message, function(){ setState(JSON.parse(before)); commit(keys); });
}

var NUMBER_FIELDS = { price: 1, deposit: 1, depositTarget: 1, loanAmount: 1, rate: 1, grossLoan: 1 };
// A money field shows "575,000" (lib/field.js): read "$575,000" as 575000. Blank, or not a number, is "".
function amountOf(v){ var t = String(v == null ? "" : v).replace(/[\s,$]/g, ""); var n = Number(t); return t === "" || !isFinite(n) || n < 0 ? "" : n; }
export function wireBuying(){
  var body = document.getElementById("buyingBody");
  if(!body) return;
  body.addEventListener("change", function(e){
    var card = e.target.closest("[data-purchase]");
    var p = card && findPurchase(card.getAttribute("data-purchase"));
    if(!p) return;
    var field = e.target.getAttribute("data-buy-field");
    if(field){
      var v = e.target.value;
      if(NUMBER_FIELDS[field]) v = amountOf(v);
      if(field === "firstHome") v = v === "yes";
      if(field === "depositFromTransactions") v = e.target.checked;
      if(field === "kind") v = v === "IP" ? "IP" : "PPOR";
      p[field] = v;
      var keys = ["purchases"];
      if(field === "deposit" || field === "depositFromTransactions" || field === "what"){ syncDepositAsset(state, p, genId, localDateStr()); keys.push("assets"); }
      commit(keys);
      return;
    }
    var row = e.target.closest("[data-buy-cost]");
    var cost = row && (p.costs || []).find(function(c){ return c.id === row.getAttribute("data-buy-cost"); });
    var cf = e.target.getAttribute("data-cost-field");
    if(!cost || !cf) return;
    // #452: paid from an account comes off its balance (and goes back if unticked) — so the account's figures redraw too.
    var moneyKeys = ["purchases", "accounts", "assets", "debts", "properties"];
    if(cf === "paid"){ setCostPaid(state, p, cost, e.target.checked, undefined, localDateStr()); commit(moneyKeys); return; }
    if(cf === "paidFrom"){ setCostPaid(state, p, cost, !!cost.paid, e.target.value || "", localDateStr()); commit(moneyKeys); return; }
    if(cf === "amount") setPurchaseCostAmount(cost, amountOf(e.target.value));
    else if(cf === "what") cost.what = e.target.value;
    else if(cf === "dueDate"){
      var due = paymentDate(e.target.value);
      if(due) cost.dueDate = due;
      else delete cost.dueDate;
    }
    else if(cf === "tbc") cost.tbc = e.target.checked;
    else if(cf === "kind"){ cost.kind = e.target.value === "loan" ? "loan" : "purchase"; if(cost.kind !== "loan" && cost.financed){ cost.financed = false; cost.withheld = true; } }
    // Paid with: cash (yours), taken by the lender from the money it releases, or added to the loan (and taken back) —
    // the last two aren't cash, so not ticked off as paid (an account it came from gets it back).
    else if(cf === "paidWith"){
      var how = e.target.value;
      cost.financed = how === "loan" && cost.kind === "loan";
      cost.withheld = how === "withheld" || (how === "loan" && !cost.financed);
      if(cost.financed || cost.withheld){ setCostPaid(state, p, cost, false, undefined, localDateStr()); commit(moneyKeys); return; }
    }
    commit(["purchases"]);
  });
  // Which costs are open stays open through a redraw (a cost edited redraws the card).
  body.addEventListener("toggle", function(e){
    var d = e.target;
    if(d && d.matches && d.matches("details[data-buy-cost]")) buyUi.open[d.getAttribute("data-buy-cost")] = d.open;
  }, true);
  body.addEventListener("click", function(e){
    var card = e.target.closest("[data-purchase]");
    var p = card && findPurchase(card.getAttribute("data-purchase"));
    if(!p) return;
    var cashCost = e.target.closest("[data-buy-cash-cost]");
    if(cashCost){ focusBuyingCost(card, cashCost.dataset.buyCashCost); return; }
    var instalment = e.target.closest("[data-instalment-save], [data-instalment-remove]");
    if(instalment){
      var cost = p.costs?.find(c => c.id === instalment.closest("[data-buy-cost]")?.dataset.buyCost);
      if(cost && editPurchaseInstalments(instalment, cost, costAmount(p,cost), genId)) commit(["purchases"]);
      return;
    }
    // Edit / the settlement chip: open "The purchase" and put the cursor in that field.
    var editBtn = e.target.closest("[data-buy-edit]");
    if(editBtn){
      var target = card.querySelector('[data-buy-field="' + editBtn.getAttribute("data-buy-edit") + '"]');
      if(target){
        const fold = target.closest("details");
        if(fold) fold.open = true;
        target.scrollIntoView({ behavior: "smooth", block:"center" });
        focusOnOpen(target, fold?.querySelector("summary") || editBtn, { preventScroll:true });
      }
      return;
    }
    // One of the usual costs, named and filed (calc/purchase.js), or another: it opens ready for its amount (its name).
    var quick = e.target.closest("[data-buy-cost-quick]");
    if(quick || e.target.closest("[data-buy-cost-add]")){
      var preset = quick ? COMMON_PURCHASE_COSTS.find(function(q){ return q.what === quick.getAttribute("data-buy-cost-quick"); }) : null;
      p.costs = p.costs || [];
      // One of the usual ones knows what it's for; another says once it's chosen (flagged until then, #452).
      var c = Object.assign({ id: genId("pc"), what: "", amount: 0, paid: false, kind: "", financed: false, tbc: false }, preset || {});
      p.costs.push(c);
      buyUi.open[c.id] = true;
      commit(["purchases"]);
      var input = document.getElementById("buy-" + p.id + "-" + c.id + (preset ? "-amount" : "-what"));
      if(input){
        input.scrollIntoView({ behavior:"smooth", block:"center" });
        focusOnOpen(input, input.closest("[data-buy-cost]")?.querySelector("summary"), { preventScroll:true });
      }
      return;
    }
    var del = e.target.closest("[data-buy-cost-del]");
    if(del){
      var rowId = del.closest("[data-buy-cost]").getAttribute("data-buy-cost");
      var gone = (p.costs || []).find(function(x){ return x.id === rowId; });
      undoable("Removed " + ((gone && gone.what) || "the cost"), ["purchases"], function(){ p.costs = p.costs.filter(function(x){ return x.id !== rowId; }); });
      return;
    }
    // November 2026: Settled opens a check first — the cost base from the transactions, the loan, what changes.
    if(e.target.closest("[data-buy-settled]")){ openSettle(p); return; }
    var unlink = e.target.closest("[data-buy-unlink]");
    if(unlink){
      var ut = state.transactions[Number(unlink.getAttribute("data-buy-unlink"))];
      if(ut) linkUndoable(ut, { type: "oneoff" }, "Unlinked — it's a one-off again");
      return;
    }
    var sug = e.target.closest("[data-buy-suggest]");
    if(sug){
      var st2 = state.transactions[Number(sug.getAttribute("data-buy-suggest"))];
      if(st2) linkUndoable(st2, { type: "purchase", id: p.id, cost: sug.getAttribute("data-buy-suggest-cost") || "new" }, "Linked to " + (p.what || "the purchase"));
      return;
    }
    var sugNo = e.target.closest("[data-buy-suggest-no]");
    if(sugNo){
      var undoOk = markTidyOk(state, sugNo.getAttribute("data-buy-suggest-no"));
      commit(["tidyOk"]);
      showUndoToast("Not this purchase — it won't be asked again", function(){ if(undoOk) undoOk(); commit(["tidyOk"]); });
      return;
    }
    if(e.target.closest("[data-buy-remove]")){
      undoable("Removed " + (p.what || "the purchase"), ["purchases", "assets"], function(){
        removePurchase(state, p);
      });
    }
  });
}
