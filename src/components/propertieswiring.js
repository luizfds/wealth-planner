import { confirmDialog } from "../lib/dialogs.js";
// ---------------- Properties, wired (v3.206.1, item 237) ----------------
//
// A property's card — its loans, offsets, depreciation, rent and costs, a loan strategy, "If you sold" — the
// comparison list and + Add property.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { renderNotifBadge } from "./notifpanel.js";
import { logAgentStatement, removeAgentStatement, statementTotals } from "../calc/agentstatement.js";
import { recalcComputedItems } from "../calc/engine.js";
import { agentStatementFromLines } from "../calc/pdfstatement.js";
import { propertyGearingAnnual, loanPaidOut, refinanceEstimate, loanBalance, financialYearOf, fyLabel, recordRateChange, sortedRateHistory, loanRateOn } from "../calc/property.js";
import { recordRentReview } from "../calc/propertylife.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "../lib/format.js";
import { pdfLines } from "../lib/pdftext.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { state, persist, genId, commit, onStateReplaced, onSaved } from "../state.js";
import { renderAssetsSummary, patchOffsetsRow } from "./assets.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { patchIncomeGroupTotals, patchSyntheticIncomeRows, renderTaxSuper } from "./income.js";
import { renderProjectionOutputs } from "./projections.js";
import { modernPropRowOpen, renderProperties, patchPropertyCardComputed, logPropertySnapshot, PROPERTY_SECTION_KEYS, borrowingNoteText, moveAcquisitionCostToLoan, setSaleWhatIfField, patchSaleWhatIf, setLoanStrategyField, patchLoanStrategy, propertyTabs, propertyEditing, fixedExpiryHtml, rentPanelHtml, fixedWhatIf, agentStatementUi, agentStatementFormValues, rememberAgentStatementForm } from "./properties.js";
import { renderTotals, withUndo, renderAll } from "./redraw.js";
import { findProperty, rerenderTableFor, openNewRowModal, defineSavedValue } from "./rows.js";
import { recordLoanSnapshot } from "./taxwiring.js";
import { openAddFlow } from "./addflowwiring.js";
import { defineSection } from "../lib/sections.js";
import { propertyComparisonHtml, renderPropListModern, loanUi } from "./properties.js";
import { renderSharedGroups } from "./expenses-budget.js";
import { openStatementForm } from "./rentstatement.js";
import { removeLedgerRecord } from "../calc/propertyactuals.js";
import { recordCashRateMove, setCashRateMoveAside } from "../calc/cashrate.js";
import { requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { markField, readInput } from "../lib/validate.js";
import { onTabKey, selectTab } from "../lib/tabs.js";
// ---------------- A property's lists, registered (v3.206.2, item 237b) ----------------
// "propinc:<id>" and "propexp:<id>": a property's income and costs; "loan:<id>": its loans (edited by their own
// handlers here — the generic row code only discards an untouched new one).
function propertyCardFigures(id){ var p = findProperty(id); if(p) patchPropertyCardComputed(p); }
defineSection("propinc", {
  qualified: true,
  ledgerKey: "properties",
  rows: function(id){ var p = findProperty(id); return p ? p.income : null; },
  redraw: function(id){ var p = findProperty(id); if(p) renderPropListModern(p.id, "propinc:" + id, p.income, false); },
  editor: { container: "propertiesBody", openState: modernPropRowOpen },
  noClassification: true,
  taxes: true,
  afterEdit: function(id){ rerenderTableFor("propexp:" + id); patchSyntheticIncomeRows(); },
  afterAnyEdit: propertyCardFigures,
  afterAdd: function(id){ recalcComputedItems(); rerenderTableFor("propexp:" + id); patchSyntheticIncomeRows(); propertyCardFigures(id); },
  afterRemove: function(id){ patchSyntheticIncomeRows(); renderTaxSuper(); propertyCardFigures(id); }
});
defineSection("propexp", {
  qualified: true,
  ledgerKey: "properties",
  rows: function(id){ var p = findProperty(id); return p ? p.expenses : null; },
  redraw: function(id){
    var p = findProperty(id);
    if(p) renderPropListModern(p.id, "propexp:" + id, p.expenses, true);
    // Same two-renderer situation as a scenario's housing: an IP's costs are shown both on its
    // Properties card and as budget lines on the Expenses page, off the one array.
    if(p && p.kind === "IP") renderSharedGroups();
  },
  // An IP's costs are editable from either end (its Properties card, or the budget list), and both write to
  // the same p.expenses array, so both need the same follow-up either way.
  inBudget: function(id){ var p = findProperty(id); return !!(p && p.kind === "IP"); },
  editor: { container: "propertiesBody", openState: modernPropRowOpen },
  taxes: true,
  afterAnyEdit: propertyCardFigures,
  afterAdd: function(id){ recalcComputedItems(); propertyCardFigures(id); },
  afterRemove: function(id){ patchSyntheticIncomeRows(); renderTaxSuper(); propertyCardFigures(id); }
});
defineSection("loan", {
  qualified: true,
  discardRows: function(id){ var p = findProperty(id); return p ? p.loans : null; },
  discard: function(){ renderProperties(); renderProjectionOutputs(); persist(); }
});

// ---------------- Reading Property's number fields (#263) ----------------
// Each field is saved only when it reads as a value its rule allows (lib/validate.js, docs/design/validation.md): a
// cleared field isn't saved as 0, and a share outside 0–100 is said, not clamped into range.
function money(empty, what){ return { empty: empty, min: 0, range: what + " can't be negative." }; }
var PROPERTY_RULES = {
  "loan-balance": money("Enter the balance — 0 if it's paid off.", "A loan balance"),
  "loan-rate": money("Enter the interest rate — 0 if it's interest-free.", "A rate"),
  "loan-term": money("Enter the years left on the loan.", "A term"),
  "loan-manual-amount": money("Enter the repayment — 0 if none.", "A repayment"),
  "loan-revert-rate": { min: 0, range: "A rate can't be negative — or leave it blank to keep today's." },
  "loan-invest-pct": { min: 0, max: 100, range: "Enter a share from 0 to 100%, or leave it blank for all of it." },
  "loan-borrowing": money("Enter the borrowing costs — 0 if none.", "Borrowing costs"),
  "loan-borrowing-term": { min: 0, range: "A term can't be negative — or leave it blank for five years." },
  "loan-offset": money("Enter the offset balance — 0 if it's empty.", "An offset balance"),
  "prop-pmfee-percent": { empty: "Enter the fee — 0 if none.", min: 0, max: 100, range: "Enter a fee from 0 to 100% of the rent." },
  "prop-pmfee-flat": money("Enter the fee — 0 if none.", "A fee"),
  "prop-value": money("Enter the value.", "A value"),
  "prop-ownership": { min: 0, max: 100, range: "Enter a share from 0 to 100% — blank means none." },
  "dep-sched-cw": money("Enter the capital works — 0 if none.", "Capital works"),
  "dep-sched-plant": money("Enter the plant and equipment — 0 if none.", "Plant and equipment"),
  "prop-construction-cost": money("Enter the construction cost — 0 if none.", "A construction cost"),
  "prop-plant-value": money("Enter the plant and equipment value — 0 if none.", "A value"),
  "prop-plant-life": { empty: "Enter the effective life in years.", min: 1, range: "An effective life is at least 1 year." },
  "prop-land-value": money("Enter the land value — 0 if you don't have it.", "A land value"),
  "prop-purchase-price": { min: 0, range: "A purchase price can't be negative — or leave it blank if unknown." },
  "cc-amount": { empty: "Enter the amount — 0 if there isn't one." }
};
function readProp(input, cls){ return readInput(input, PROPERTY_RULES[cls]); }
// A loan is a row editor: closing it cancels a draft (rows.js restoreInvalidFields).
defineSavedValue("loan-balance", function(l){ return Number(l.balance) || 0; });
defineSavedValue("loan-rate", function(l){ return l.rate; });
defineSavedValue("loan-term", function(l){ return Number(l.termYears) || 0; });
defineSavedValue("loan-manual-amount", function(l){ return Number(l.manualRepaymentAmount) || 0; });
defineSavedValue("loan-revert-rate", function(l){ return l.revertRate; });
defineSavedValue("loan-invest-pct", function(l){ return l.investPct != null && l.investPct !== "" ? l.investPct : null; });
defineSavedValue("loan-borrowing", function(l){ return Number(l.borrowingCosts) || 0; });
defineSavedValue("loan-borrowing-term", function(l){ return Number(l.borrowingTermYears) || null; });
defineSavedValue("loan-offset", function(l){ return Number(l.offsetBalance) || 0; });

// Depreciation changes the property's taxable result, which changes each owner's taxable income,
// their synthetic net-income row, and every total derived from it — and the depreciation
// section prints a live summary, hence the full property re-render.
function refreshAfterDepreciationChange(){
  recalcComputedItems();
  renderProperties();
  renderTaxSuper();
  patchSyntheticIncomeRows();
  patchIncomeGroupTotals();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionOutputs();
  persist();
}

function offerStatementUndo(prop, rec, household){
  // Item 275: the fee is a transaction too, so it isn't one of the bills.
  var bills = (rec.txIds || []).filter(function(id){ return id !== rec.feeTxId; }).length;
  showUndoToast("Statement logged — " + fmtCurrency2.format(rec.net) + " to you" + (bills ? ", " + bills + " bill" + (bills === 1 ? "" : "s") + " paid from the rent" : "") + (rec.feeTxId ? ", fee logged on the property" : ""), function(){
    if(state !== household || findProperty(prop.id) !== prop){ showToast("The household or property changed; Undo kept the newer data."); return; }
    removeAgentStatement(state, prop, rec.id); commit(["properties", "incomeLog", "transactions"]);
  });
}

var propertyStatementReads = new WeakMap(), statementSaveRevision = 0;
import { txFilters } from "./cashflow.js";
import { currentView, showPage, showExpensesSubpage } from "./nav.js";
import { canLinkSettlementPayment, confirmPurchaseBillInvoice, linkedBorrowingCosts, linkPurchaseBillCost, linkTransaction, purchaseBillBalance, purchaseBillCostChoices } from "../calc/propertymoney.js";
import { editPurchaseInstalments, purchaseDebitOptionsHtml } from "./propertymoney.js";

export async function openPurchaseBillInvoice(propertyId, billId){
  if(currentView().page !== "properties" && !await showPage("properties")) return;
  const card = document.getElementById("property-card-" + propertyId);
  const bill = card?.querySelector('[data-property-bill="' + CSS.escape(billId) + '"]');
  if(!bill) return;
  card.querySelector('[data-prop-tab][data-tab="money"]')?.click();
  bill.open = true;
  const invoice = bill.querySelector("[data-property-bill-invoice]");
  focusOnOpen(invoice, bill.querySelector("summary"), { preventScroll:true });
  invoice.scrollIntoView({block:"center"});
}

function purchaseBillFrom(element){
  const row = element.closest("[data-property-bill]");
  const id = row?.closest("[data-property-id]")?.dataset.propertyId;
  if(!id) return null;
  const property = findProperty(id);
  const bill = property?.purchaseBills?.find(rowBill => rowBill.id === row.dataset.propertyBill);
  return bill ? { row, property, bill } : null;
}

function savePurchaseBillCostRecord(button){
  const record = purchaseBillFrom(button);
  if(!record) return;
  const { row, property, bill } = record;
  if(button.hasAttribute("data-property-bill-cost-unlink")){
    const link = bill.costRecord;
    if(!link) return;
    delete bill.costRecord;
    commit(["properties"]);
    document.getElementById(row.id)?.querySelector("summary")?.focus({preventScroll:true});
    showUndoToast("Cost record unlinked", function(){
      if(bill.costRecord) return;
      if(link.type === "acquisition" && !purchaseBillCostChoices(property).some(choice => choice.key === "acquisition:" + link.id)) return;
      if(link.type === "loan" && !purchaseBillCostChoices(property).some(choice => choice.key === "loan:" + link.id && choice.available >= link.includedAmount)) return;
      bill.costRecord = link;
      commit(["properties"]);
    });
    return;
  }
  const select = row.querySelector("[data-property-bill-cost-choice]");
  const choice = purchaseBillCostChoices(property).find(option => option.key === select.value);
  if(!choice) return;
  let includedAmount = 0;
  if(choice.type === "loan"){
    const included = readInput(row.querySelector("[data-property-bill-included]"), {
      min:0, max:choice.available, empty:"Enter the amount already included. Use $0 if none.",
      range:"Enter an amount between $0 and " + fmtCurrency2.format(choice.available) + "."
    });
    if(!included) return;
    includedAmount = included.value;
  }
  const undo = linkPurchaseBillCost(property, bill, choice.key, includedAmount, genId);
  if(!undo){
    markField(select, { ok:false, message:"Review the cost record before linking it to this bill." });
    return;
  }
  commit(["properties"]);
  document.getElementById(row.id)?.querySelector("summary")?.focus({preventScroll:true});
  showUndoToast("Cost record linked", function(){ undo(); commit(["properties"]); });
}

function wirePurchaseBills(){
  document.addEventListener("change", function(e){
    if(!e.target.matches("[data-property-bill-date], [data-property-bill-account], [data-property-bill-tx], [data-property-bill-invoice], [data-property-bill-cost-choice]")) return;
    const record = purchaseBillFrom(e.target);
    if(!record) return;
    if(e.target.matches("[data-property-bill-cost-choice]")){
      const loanShare = record.row.querySelector("[data-property-bill-loan-share]");
      loanShare.hidden = !e.target.value.startsWith("loan:");
      const included = loanShare.querySelector("input");
      included.value = "";
      markField(included, {ok:true});
      markField(e.target, {ok:true});
      record.row.querySelector("[data-property-bill-cost-save]").disabled = !e.target.value;
      return;
    }
    if(e.target.matches("[data-property-bill-tx]")){
      record.row.querySelector("[data-property-bill-link]").disabled = !e.target.value;
      return;
    }
    if(e.target.matches("[data-property-bill-invoice]")){
      const read = readInput(e.target, { min:0, max:Number.MAX_SAFE_INTEGER / 100,
        empty:"Enter the invoice total.", range:"Enter zero or a positive invoice total." });
      if(!read) return;
      if(!confirmPurchaseBillInvoice(record.property, record.bill, read.value)){
        markField(e.target, { ok:false, message:"Review the loan’s borrowing costs or unlink the cost record before saving this total." });
        return;
      }
    } else {
      const field = e.target.matches("[data-property-bill-date]") ? "dueDate" : "accountId";
      record.bill[field] = e.target.value;
    }
    commit(["properties"]);
  });
  document.addEventListener("input", function(e){
    if(!e.target.matches("[data-property-bill-search]")) return;
    const record = purchaseBillFrom(e.target);
    if(!record) return;
    const { row, property, bill } = record;
    const today = localDateStr();
    const { remaining } = purchaseBillBalance(state, property, bill, today);
    row.querySelector("[data-property-bill-tx]").innerHTML =
      purchaseDebitOptionsHtml(state, bill, today, remaining || null, e.target.value);
    row.querySelector("[data-property-bill-link]").disabled = true;
  });
  document.addEventListener("click", function(e){
    const instalment = e.target.closest("[data-property-bill] [data-instalment-save], [data-property-bill] [data-instalment-remove]");
    if(instalment){
      const record = purchaseBillFrom(instalment);
      if(record && editPurchaseInstalments(instalment, record.bill, record.bill.amount, genId)) commit(["properties"]);
      return;
    }
    const costButton = e.target.closest("[data-property-bill-cost-save], [data-property-bill-cost-unlink]");
    if(costButton){ savePurchaseBillCostRecord(costButton); return; }
    const button = e.target.closest("[data-property-bill-link], [data-property-bill] [data-buy-unlink]");
    if(!button) return;
    const record = purchaseBillFrom(button);
    if(!record) return;
    const { row, property, bill } = record;
    const unlinking = button.hasAttribute("data-buy-unlink");
    const tx = unlinking ? state.transactions[Number(button.dataset.buyUnlink)] :
      state.transactions.find(t => t.id === row.querySelector("[data-property-bill-tx]").value);
    if(unlinking ? tx?.forProperty !== property.id || tx?.forCost !== bill.id :
      !canLinkSettlementPayment(state, tx, localDateStr())) return;
    const target = unlinking ? { type:"oneoff" } : { type:"property", id:property.id, cost:bill.id };
    const undo = linkTransaction(state, tx, target);
    commit(["transactions", "properties"]);
    document.getElementById(row.id)?.querySelector("summary")?.focus({preventScroll:true});
    showUndoToast(unlinking ? "Purchase bill payment unlinked" : "Purchase bill payment linked", function(){
      undo();
      commit(["transactions", "properties"]);
    });
  });
}

export function wireProperties(){
  const overview=document.getElementById("propertyOverview");
  function compareRentals(){
    overview.querySelector("[data-rental-results]").innerHTML=propertyComparisonHtml(Number(overview.querySelector("[data-rental-shock]").value));
  }
  overview?.addEventListener("toggle",e=>{
    if(e.target.matches("[data-compare-rentals]") && e.target.open && e.target.isConnected) compareRentals();
  },true);
  overview?.addEventListener("change",e=>{
    if(e.target.matches("[data-rental-shock]")) compareRentals();
    if(!e.target.matches("[data-pick-property]")) return;
    for(const row of overview.querySelectorAll("[data-property-snapshot]")){
      row.hidden=!!e.target.value && row.dataset.propertySnapshot!==e.target.value;
    }
  });
  overview?.addEventListener("click",e=>{
    const jump=e.target.closest("[data-property-jump]");
    if(!jump) return;
    const card=document.getElementById("property-card-"+jump.dataset.propertyJump);
    if(!card) return;
    const tab=card.querySelector('[data-prop-tab][data-tab="'+CSS.escape(jump.dataset.sectionKey || "overview")+'"]');
    tab?.click();
    (tab || card).scrollIntoView({block:"center"});
    tab?.focus({preventScroll:true});
  });
  overview?.addEventListener("input",e=>{ if(e.target.form) e.target.form.querySelector("output").textContent=""; });
  overview?.addEventListener("submit",e=>{
    e.preventDefault();
    const form=e.target;
    if(form.matches("[data-hold]")){
      const p=state.properties.find(row=>row.id===form.dataset.hold);
      if(!p) return;
      const v=Object.fromEntries(new FormData(form));
      const debt=(p.loans||[]).filter(l=>!l.endedOn && !loanPaidOut(l)).reduce((n,l)=>n+loanBalance(l),0);
      const insurance=v.renewal-v.premium;
      const flow=propertyGearingAnnual(p)-insurance-v.maintenance+52*v.rent;
      form.querySelector("output").textContent="Insurance change "+fmtCurrency2.format(insurance)+"/yr · reserve "+fmtCurrency2.format(v.maintenance/12)+
        "/mo · hold cash flow "+fmtCurrency2.format(flow/12)+"/mo · sell now "+(p.value?fmtCurrency2.format(p.value-debt-v.selling):"enter a property value")+" before tax.";
      return;
    }
    const loan=state.properties.flatMap(p=>p.loans || []).find(l=>l.id===form.elements.loan.value);
    if(!loan) return;
    const result=refinanceEstimate(loanBalance(loan),Number(loan.offsetBalance)||0,loanRateOn(loan,localDateStr()),form.elements.rate.valueAsNumber,form.elements.fees.valueAsNumber);
    form.querySelector("output").textContent=!result?"Check the loan balance.":result.months==null?"No interest saving at this rate.":
      fmtCurrency2.format(result.annual)+" estimated interest saved a year · "+result.months+" months to recover costs.";
  });
  wirePurchaseBills();
  // November 2026: a property's Money → its transactions, under Transactions' Property chip.
  document.addEventListener("click", function(e){
    if(e.target.closest && e.target.closest("[data-pm-open]")){ showPage("properties"); return; }
    var b = e.target.closest && e.target.closest("[data-pmoney-tx]");
    if(!b) return;
    txFilters.direction = "property";
    showPage("expenses");
    showExpensesSubpage("spending");
  });
  onSaved(function(){ statementSaveRevision++; });
  onStateReplaced(function(){ agentStatementUi.reviews = {}; });

  // Item 249: the RBA moved the cash rate — record it on the loans ticked, or let it be. #305: in a dialog
  // (components/cashrate.js openCashRateDialog), opened from the To do; closing it without answering leaves the To do.
  // Escape closes it; Tab containment is the shared sheet trap (lib/sheetfocus.js), which also
  // inerts the page behind it — this panel used to wrap Tab itself, and kept the shortcuts live.
  document.getElementById("cashRateRoot").addEventListener("keydown", function(e){
    if(e.key === "Escape"){ e.preventDefault(); requestCloseActiveOverlay(); }
  });
  document.getElementById("cashRateRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-cr-close]") || e.target === e.target.closest("[data-cr-backdrop]")){ requestCloseActiveOverlay(); return; }
    var rec = e.target.closest("[data-cr-record]"), dis = e.target.closest("[data-cr-dismiss]");
    if(!rec && !dis) return;
    if(dis){ setCashRateMoveAside(state); commit(["cashRate"]); renderNotifBadge(); requestCloseActiveOverlay(); return; }
    var panel = e.target.closest("[data-cr-panel]");
    var date = panel.querySelector("[data-cr-date]").value;
    if(!date){ showToast("Pick the date the new rate starts"); return; }
    var picks = Array.prototype.map.call(panel.querySelectorAll("[data-cr-loan]:checked"), function(x){ return x.getAttribute("data-cr-loan"); });
    requestCloseActiveOverlay();
    withUndo(picks.length ? "Rate change recorded on " + picks.length + " loan" + (picks.length === 1 ? "" : "s") : "Rate change set aside", function(){
      recordCashRateMove(state, picks, date, localDateStr());
      recalcComputedItems();
      commit(["cashRate", "properties"]);
    });
    renderNotifBadge();
  });
  document.getElementById("propertiesBody").addEventListener("keydown", function(e){
    if(e.key !== "Enter" && e.key !== " ") return;
    var sectionToggleBtn = e.target.closest("[data-prop-section-toggle]");
    if(!sectionToggleBtn) return;
    e.preventDefault();
    sectionToggleBtn.click();
  });  // Fixed-rate what-if and the rent panel (v3.72.0).
  document.getElementById("propertiesBody").addEventListener("input", function(e){
    var wi = e.target.getAttribute("data-fixed-whatif");
    if(wi == null) return;
    fixedWhatIf[wi] = e.target.value === "" ? null : Number(e.target.value);
    var c = e.target.closest("[data-property-id]"), prop = c && findProperty(c.getAttribute("data-property-id"));
    var panel = c && c.querySelector("[data-fixed-panel]");
    if(!prop || !panel) return;
    var pos = e.target.selectionStart;
    panel.innerHTML = fixedExpiryHtml(prop);
    var again = panel.querySelector('[data-fixed-whatif="' + wi + '"]');
    if(again){ again.focus(); try{ again.setSelectionRange(pos, pos); }catch(err){} }
  });
  // Item 244: a payment in a property's Activity moved to another of its cost lines.
  document.getElementById("propertiesBody").addEventListener("change", function(e){
    var sel = e.target.closest("[data-pa-line]");
    if(!sel || !sel.value) return;
    var t = state.transactions.find(function(x){ return x.id === sel.getAttribute("data-pa-line"); });
    if(!t || t.linkedExpenseId === sel.value) return;
    withUndo("Moved to " + (sel.options[sel.selectedIndex].text || "another line"), function(){
      t.linkedExpenseId = sel.value;
      t.category = "";
      commit(["transactions"]);
    });
  });
  document.getElementById("propertiesBody").addEventListener("change", function(e){
    if(!e.target.hasAttribute("data-rent-next")) return;
    var c = e.target.closest("[data-property-id]"), prop = c && findProperty(c.getAttribute("data-property-id"));
    if(prop){ prop.nextRentReview = e.target.value || ""; persist(); renderAll(); }
  });
  document.getElementById("propertiesBody").addEventListener("click", async function(e){
    var c = e.target.closest("[data-property-id]"), prop = c && findProperty(c.getAttribute("data-property-id"));
    if(!prop) return;
    var rentPanel = function(){ var el = c.querySelector("[data-rent-panel]"); if(el) el.innerHTML = rentPanelHtml(prop); };
    if(e.target.closest("[data-rent-review]")){
      var v = c.querySelector("[data-rent-new]").value;
      if(v === "" || isNaN(Number(v))){ showToast("Type the new rent"); return; }
      var rev = recordRentReview(prop, localDateStr(), Number(v));
      if(!rev) return;
      if(prop.nextRentReview && prop.nextRentReview <= localDateStr()) prop.nextRentReview = "";
      recalcComputedItems(); persist(); renderAll();
      showUndoToast("Rent now " + fmtCurrency0.format(rev.to) + " " + String(rev.freq).toLowerCase(), function(){ prop.income[0].amount = rev.from; prop.rentReviews.pop(); recalcComputedItems(); persist(); renderAll(); });
      return;
    }
    if(e.target.closest("[data-vac-add]")){
      var from = c.querySelector("[data-vac-from]").value, to = c.querySelector("[data-vac-to]").value;
      if(!from){ showToast("Pick the date it became vacant"); return; }
      if(!Array.isArray(prop.vacancies)) prop.vacancies = [];
      prop.vacancies.push({ from: from, to: to || "" });
      persist(); rentPanel();
      return;
    }
    var vd = e.target.closest("[data-vac-del]");
    if(vd){ prop.vacancies.splice(Number(vd.getAttribute("data-vac-del")), 1); persist(); rentPanel(); return; }
    if(e.target.closest("[data-as-pick]")){ c.querySelector("[data-as-pdf]").click(); return; }
    if(e.target.closest("[data-as-discard]")){
      propertyStatementReads.delete(prop);
      var read = agentStatementUi.reviews[prop.id];
      if(read && read.logged){ removeAgentStatement(state, prop, read.logged.id); recalcComputedItems(); }
      delete agentStatementUi.reviews[prop.id];
      if(read && read.logged) renderAll(); else renderProperties();
      var panel = document.querySelector('[data-as-panel="' + CSS.escape(prop.id) + '"]');
      var picker = panel && panel.querySelector("[data-as-pdf]"); if(picker) panel.querySelector("[data-as-pick]").focus();
      return;
    }
    // v3.79.0: a property manager's statement in one step.
    if(e.target.closest("[data-as-log]")){
      var asPanel = e.target.closest("[data-as-panel]");
      var review = agentStatementUi.reviews[prop.id], household = state;
      var current = function(){ return state === household && findProperty(prop.id) === prop && (!review || agentStatementUi.reviews[prop.id] === review && review.isCurrent()); };
      if(!current()){ showToast("This statement or property changed. Read the statement again before logging."); return; }
      if(review && review.logged) return;
      var vals = agentStatementFormValues(asPanel);
      // Rent already logged by hand for this statement would count twice.
      var net = statementTotals(vals).net, dayMs = 86400000;
      var already = (state.incomeLog || []).find(function(r){ return r.target === "rent:" + prop.id && Math.abs((Number(r.amount) || 0) - net) < 0.01 && Math.abs(Date.parse(r.date) - Date.parse(vals.date)) <= 31 * dayMs; });
      if(already && !(await confirmDialog("Rent of " + fmtCurrency2.format(net) + " was already logged on " + fmtDate(already.date, { year: true }) + ". Log this statement anyway? (Remove the earlier one on Money → Budget → Money in if it's the same payment.)", {title:"Possible duplicate payment",accept:"Log anyway"}))) return;
      if(!current()){ showToast("This statement or property changed. Read the statement again before logging."); return; }
      var rec = logAgentStatement(state, prop, vals);
      if(!rec){ showToast("Type at least the rent collected"); return; }
      var saveRevision = statementSaveRevision;
      if(review) review.logged = rec;
      agentStatementUi.open[prop.id] = true;
      commit(["properties", "incomeLog", "transactions"]);
      if(review && statementSaveRevision !== saveRevision){
        delete agentStatementUi.reviews[prop.id]; renderProperties();
        if(review.onLogged) review.onLogged();
      }
      if(review && statementSaveRevision === saveRevision){ showToast("The statement could not be saved. Export a backup before closing, or discard the unsaved statement. The inbox file remains pending."); return; }
      offerStatementUndo(prop, rec, household);
      return;
    }
    var asDel = e.target.closest("[data-as-del]");
    if(asDel){
      withUndo("Removed the statement and the rent and bills it logged", function(){
        removeAgentStatement(state, prop, asDel.getAttribute("data-as-del"));
        agentStatementUi.open[prop.id] = true;
        recalcComputedItems(); renderAll();
      });
    }
  });  // v3.92.0: fill the statement form from the manager's PDF; the person checks it and logs it.
  document.getElementById("propertiesBody").addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-as-pdf]")) return;
    var file = e.target.files && e.target.files[0];
    var asPanel = e.target.closest("[data-as-panel]");
    e.target.value = "";
    if(!file || !asPanel) return;
    var prop = findProperty(asPanel.getAttribute("data-as-panel")), household = state, request = {};
    if(!prop) return;
    propertyStatementReads.set(prop, request);
    delete agentStatementUi.reviews[prop.id]; renderProperties();
    var current = function(){ return state === household && findProperty(prop.id) === prop && propertyStatementReads.get(prop) === request; };
    showToast("Reading the statement…");
    Promise.resolve().then(function(){ return file.arrayBuffer(); }).then(function(buf){
      if(!current()) return null;
      return pdfLines(new Uint8Array(buf));
    }).then(function(lines){
      if(!current()) return;
      var r = agentStatementFromLines(lines);
      if(!(r.rent > 0)){ showToast("Couldn't find the rent in that PDF — type it in"); return; }
      openStatementForm(prop, r, { name: file.name, isCurrent: current });
    }).catch(function(){ if(current()) showToast("Couldn't read that PDF"); });
  });
  document.getElementById("propertiesBody").addEventListener("input", function(e){
    if(!e.target.matches || !e.target.matches("[data-as]")) return;
    var asPanel = e.target.closest("[data-as-panel]"), out = asPanel && asPanel.querySelector("[data-as-net]");
    if(out){ rememberAgentStatementForm(asPanel); out.textContent = fmtCurrency2.format(statementTotals(agentStatementFormValues(asPanel)).net); }
  });
  document.getElementById("propertiesBody").addEventListener("change", function(e){
    if(e.target.matches && e.target.matches("[data-as]")) rememberAgentStatementForm(e.target.closest("[data-as-panel]"));
  });
  document.getElementById("propertiesBody").addEventListener("toggle", function(e){
    if(e.target.matches && e.target.matches("[data-as-panel]")) agentStatementUi.open[e.target.getAttribute("data-as-panel")] = e.target.open;
  }, true);
  document.getElementById("propertiesBody").addEventListener("input", function(e){
    var card = e.target.closest("[data-property-id]");
    if(!card) return;
    var property = findProperty(card.getAttribute("data-property-id"));
    if(!property) return;
    var loanTr = e.target.closest("[data-loan-index]");
    if(loanTr){
      var loan = property.loans[Number(loanTr.getAttribute("data-loan-index"))];
      if(!loan) return;
      if(e.target.classList.contains("loan-what")){
        loan.what = e.target.value;
        var loanNameEl = loanTr.querySelector(".m-row-name");
        if(loanNameEl) loanNameEl.textContent = loan.what;
      }
      else if(e.target.classList.contains("loan-fixed-until") || e.target.classList.contains("loan-revert-rate")){
        // v3.72.0: the fixed period's end and the rate after — only the "when fixed rates end" panel reads them.
        if(e.target.classList.contains("loan-fixed-until")) loan.fixedUntil = e.target.value || "";
        else{
          var revert = readProp(e.target, "loan-revert-rate");
          if(!revert) return;
          loan.revertRate = revert.value;
        }
        var fxp = card.querySelector("[data-fixed-panel]");
        if(fxp) fxp.innerHTML = fixedExpiryHtml(property);
        persist();
        return;
      }
      else if(["loan-balance", "loan-rate", "loan-term", "loan-manual-amount"].some(function(c){ return e.target.classList.contains(c); })){
        var loanCls = ["loan-balance", "loan-rate", "loan-term", "loan-manual-amount"].find(function(c){ return e.target.classList.contains(c); });
        var loanRead = readProp(e.target, loanCls);
        if(!loanRead) return;
        if(loanCls === "loan-balance"){ loan.balance = loanRead.value; recordLoanSnapshot(loan, "balanceHistory", loan.balance); }
        else if(loanCls === "loan-rate") loan.rate = loanRead.value;
        else if(loanCls === "loan-term") loan.termYears = loanRead.value;
        else loan.manualRepaymentAmount = loanRead.value;
      }
      else if(e.target.classList.contains("loan-settled") || e.target.classList.contains("loan-borrowing") || e.target.classList.contains("loan-borrowing-term") || e.target.classList.contains("loan-ended") || e.target.classList.contains("loan-invest-pct")){
        if(e.target.classList.contains("loan-settled")) loan.settlementDate = e.target.value || "";
        else if(e.target.classList.contains("loan-invest-pct")){
          var investRead = readProp(e.target, "loan-invest-pct");
          if(!investRead) return;
          if(investRead.value == null) delete loan.investPct;
          else loan.investPct = investRead.value;
        }
        else if(e.target.classList.contains("loan-ended")) loan.endedOn = e.target.value || "";
        else if(e.target.classList.contains("loan-borrowing")){
          var linkedCosts = linkedBorrowingCosts(property, loan.id);
          var borrowRead = linkedCosts > 0 ? readInput(e.target, { ...PROPERTY_RULES["loan-borrowing"],
            min:linkedCosts, range:"Enter at least " + fmtCurrency2.format(linkedCosts) + " to cover the linked purchase bills." }) :
            readProp(e.target, "loan-borrowing");
          if(!borrowRead) return;
          loan.borrowingCosts = borrowRead.value;
        }
        else{
          // Blank is the five-year default (0 to the calculation), as before.
          var bTermRead = readProp(e.target, "loan-borrowing-term");
          if(!bTermRead) return;
          loan.borrowingTermYears = bTermRead.value == null ? 0 : bTermRead.value;
        }
        var borrowNote = loanTr.querySelector('[data-computed="borrow"]');
        if(borrowNote) borrowNote.textContent = borrowingNoteText(loan);
        // Moves taxable income, not cash: the tax card is what has to catch up.
        recalcComputedItems();
        renderTaxSuper();
        patchSyntheticIncomeRows();
        patchIncomeGroupTotals();
      }
      else if(e.target.classList.contains("loan-offset")){
        var offRead = readProp(e.target, "loan-offset");
        if(!offRead) return;
        loan.offsetBalance = offRead.value;
        recordLoanSnapshot(loan, "offsetHistory", loan.offsetBalance);
        // The mirror of this file's own offset-balance-input handler — without it, editing the
        // offset from here would leave the Assets → Offsets tab showing a stale figure until the
        // next full renderAssets().
        patchOffsetsRow(property.id, Number(loanTr.getAttribute("data-loan-index")), loan.offsetBalance);
        renderAssetsSummary();
      }
      else return;
      patchPropertyCardComputed(property);
      renderProjectionOutputs();
      persist();
      return;
    }
    if(e.target.classList.contains("prop-pmfee-percent") || e.target.classList.contains("prop-pmfee-flat")){
      var feeCls = e.target.classList.contains("prop-pmfee-percent") ? "prop-pmfee-percent" : "prop-pmfee-flat";
      var feeRead = readProp(e.target, feeCls);
      if(!feeRead) return;
      if(feeCls === "prop-pmfee-percent") property.pmFee.percent = feeRead.value;
      else property.pmFee.flat = feeRead.value;
      recalcComputedItems();
      rerenderTableFor("propexp:" + property.id);
      patchPropertyCardComputed(property);
      renderProjectionOutputs();
      persist();
      return;
    }
    if(e.target.classList.contains("prop-what")) property.what = e.target.value;
    else if(e.target.classList.contains("prop-value")){
      var valRead = readProp(e.target, "prop-value");
      if(!valRead) return;
      property.value = valRead.value;
      patchPropertyCardComputed(property);
    }
    else return;
    renderProjectionOutputs();
    persist();
  });
  document.getElementById("propertiesBody").addEventListener("change", function(e){
    var card = e.target.closest("[data-property-id]");
    if(!card) return;
    var property = findProperty(card.getAttribute("data-property-id"));
    if(!property) return;
    var loanTr = e.target.closest("[data-loan-index]");
    if(loanTr){
      var loan = property.loans[Number(loanTr.getAttribute("data-loan-index"))];
      if(!loan) return;
      var uiKey = property.id + ":" + loanTr.getAttribute("data-loan-index");
      if(e.target.classList.contains("loan-budget-repayment") || e.target.classList.contains("loan-budget-start")){
        if(e.target.classList.contains("loan-budget-repayment")) loan.budgetRepayment = e.target.checked;
        else loan.budgetStartsOn = e.target.value || "";
        commit(["properties"]);
        return;
      }
      if(e.target.classList.contains("loan-type")) loan.repaymentType = e.target.value;
      else if(e.target.classList.contains("loan-repay-mode")) loan.repaymentMode = e.target.value;
      // November 2026: the loan's switches. "I pay a set amount" is the manual repayment; turning the offset or the
      // fixed rate on opens its fields (loanUi keeps it open till there's a balance or a date), off clears them.
      else if(e.target.classList.contains("loan-repay-mode-switch")) loan.repaymentMode = e.target.checked ? "manual" : "auto";
      else if(e.target.classList.contains("loan-offset-switch")){
        loanUi[uiKey] = Object.assign({}, loanUi[uiKey], { offset: e.target.checked });
        if(!e.target.checked && (Number(loan.offsetBalance) || 0) !== 0){
          loan.offsetBalance = 0;
          recordLoanSnapshot(loan, "offsetHistory", 0);
          patchOffsetsRow(property.id, Number(loanTr.getAttribute("data-loan-index")), 0);
          renderAssetsSummary();
        }
      }
      else if(e.target.classList.contains("loan-fixed-switch")){
        loanUi[uiKey] = Object.assign({}, loanUi[uiKey], { fixed: e.target.checked });
        if(!e.target.checked){ loan.fixedUntil = ""; delete loan.revertRate; }
      }
      else if(e.target.classList.contains("loan-repay-freq")) loan.manualRepaymentFreq = e.target.value;
      else return;
      renderProperties();
      renderProjectionOutputs();
      persist();
      return;
    }
    if(e.target.classList.contains("prop-kind")){
      property.kind = e.target.value;
      recalcComputedItems();
      renderProperties();
      rerenderTableFor("income");
      renderTaxSuper();
      renderProjectionOutputs();
      persist();
      return;
    }
    // Ownership %. On `change` (blur/Enter), not `input`, so a full card rebuild can't yank the
    // field out from under someone mid-keystroke — same trade-off the depreciation fields below
    // already make, and the section header total and the "doesn't add to 100%" warning both have
    // to move with the value. A blank field means 0%, not "unset": leaving one person out is how
    // you say a property is owned solely by the other, so it has to be expressible.
    if(e.target.classList.contains("prop-ownership")){
      var ownershipPerson = e.target.getAttribute("data-ownership-person");
      if(!property.ownership) property.ownership = {};
      var ownRead = readProp(e.target, "prop-ownership");
      if(!ownRead) return;
      property.ownership[ownershipPerson] = ownRead.value == null ? 0 : ownRead.value;
      renderProperties();
      // Same downstream set as depreciation: whose taxable income carries this property's result
      // is exactly what just changed.
      renderTaxSuper();
      patchSyntheticIncomeRows();
      patchIncomeGroupTotals();
      renderCards(); renderDetail(); renderTotals();
      renderProjectionOutputs();
      persist();
      return;
    }
    // Quantity surveyor's schedule rows — same full re-render as the depreciation fields below, for
    // the same reason: the section total and every owner's tax figures move with them.
    if(e.target.hasAttribute("data-dep-sched-index")){
      var schedRow = property.depreciationSchedule[Number(e.target.getAttribute("data-dep-sched-index"))];
      if(!schedRow) return;
      if(e.target.classList.contains("dep-sched-fy")) schedRow.fy = Number(e.target.value);
      else if(e.target.classList.contains("dep-sched-cw") || e.target.classList.contains("dep-sched-plant")){
        var isCw = e.target.classList.contains("dep-sched-cw"), schedRead = readProp(e.target, isCw ? "dep-sched-cw" : "dep-sched-plant");
        if(!schedRead) return;
        if(isCw) schedRow.capitalWorks = schedRead.value; else schedRow.plant = schedRead.value;
      }
      else return;
      refreshAfterDepreciationChange();
      return;
    }
    // Depreciation. Full re-render for the same reason prop-purchase-price uses one: the section
    // prints a live "capital works + plant = $X/yr" summary and a section total in its header, and
    // both have to move together with the tax figures below.
    if(e.target.classList.contains("prop-construction-cost") || e.target.classList.contains("prop-construction-date") ||
       e.target.classList.contains("prop-plant-value") || e.target.classList.contains("prop-plant-life") ||
       e.target.classList.contains("prop-plant-secondhand")){
      if(e.target.classList.contains("prop-plant-secondhand")) property.plantSecondHand = e.target.checked;
      else if(e.target.classList.contains("prop-construction-date")) property.constructionDate = e.target.value;
      else{
        var depKey = { "prop-construction-cost": "constructionCost", "prop-plant-value": "plantValue", "prop-plant-life": "plantEffectiveLife" };
        var depCls = Object.keys(depKey).find(function(c){ return e.target.classList.contains(c); });
        var depRead = readProp(e.target, depCls);
        if(!depRead) return;
        property[depKey[depCls]] = depRead.value;
      }
      refreshAfterDepreciationChange();
      return;
    }
    if(e.target.classList.contains("prop-land-value") || e.target.classList.contains("prop-state")){
      // Full re-render of every property, not a patch and not just this card: land tax is assessed
      // on the *combined* land value of all this state's investment properties, so changing one
      // property's land value or state changes what every other property in that state owes, and
      // the explanatory note under each of them. recalcComputedItems() (called by renderAll's
      // chain) is what turns that into each property's "Land Tax" expense row.
      if(e.target.classList.contains("prop-land-value")){
        var landRead = readProp(e.target, "prop-land-value");
        if(!landRead) return;
        property.landValue = landRead.value;
      }
      else property.state = e.target.value;
      renderAll();
      persist();
      return;
    }
    if(e.target.classList.contains("prop-purchase-price") || e.target.classList.contains("prop-purchase-date")){
      // Full re-render (like prop-kind above), not a patch — Capital gain and the yield-on-cost
      // badge only exist in the DOM once purchasePrice is set, so a patch here could be patching
      // an element that was never rendered in the first place (going from unset to set).
      if(e.target.classList.contains("prop-purchase-price")){
        var paidRead = readProp(e.target, "prop-purchase-price");
        if(!paidRead) return;
        property.purchasePrice = paidRead.value;
      }
      else property.purchaseDate = e.target.value;
      renderProperties();
      persist();
      return;
    }
    if(e.target.hasAttribute("data-acq-cost-index")){
      // Editing an existing row's fields, not adding/removing one — Capital gain and yield-on-cost
      // already exist in the DOM whenever purchasePrice is set (unaffected by whether any
      // acquisition-cost rows exist yet), so this can use the fast patch path, same as prop-value.
      // cc-what/cc-amount are the same shared classes scenarios.js's own cost list uses (see
      // properties.js's acquisitionCostRowHtml) — safe to key off directly since this whole
      // handler is already scoped to #propertiesBody, nowhere near that other list's container.
      var acqIdx = Number(e.target.getAttribute("data-acq-cost-index"));
      var costItem = property.acquisitionCosts[acqIdx];
      if(!costItem) return;
      if(e.target.classList.contains("cc-what")) costItem.what = e.target.value;
      else{
        var costRead = readProp(e.target, "cc-amount");
        if(!costRead) return;
        costItem.amount = costRead.value;
      }
      patchPropertyCardComputed(property);
      persist();
      return;
    }
    if(e.target.classList.contains("prop-income-paid-freq")){
      // Informational only (see propertyCardHtml's incomePaidPanel comment) — nothing else on
      // screen depends on this value, so no recompute/re-render needed beyond persisting it.
      property.incomePaidFreq = e.target.value;
      persist();
    }
  });
  // Error links reveal fields without redrawing away the invalid draft.
  document.getElementById("propertiesBody").addEventListener("reveal-field-error", function(e){
    var input = e.target, card = input.closest('[data-property-id]');
    if(!card) return;
    var property = findProperty(card.getAttribute('data-property-id'));
    if(!property) return;
    if(input.closest('.prop-edit')){ propertyEditing[property.id] = true; card.classList.add('is-editing'); }
    var panel = input.closest('[data-prop-panel]');
    if(panel){
      var tab = Array.from(card.querySelectorAll('[data-prop-tab]')).find(function(t){ return t.getAttribute('data-tab') === panel.getAttribute('data-prop-panel'); });
      if(tab) tab.click();
    }
    for(var section = input.parentElement; section && section !== card; section = section.parentElement){
      if(!section.classList.contains('property-section')) continue;
      section.classList.remove('is-collapsed');
      var head = section.querySelector('[data-prop-section-toggle]');
      if(head){
        head.setAttribute('aria-expanded', 'true');
        if(property.sectionsCollapsed) property.sectionsCollapsed[head.getAttribute('data-prop-section-toggle')] = false;
      }
    }
  });
  // v3.107.0: Edit details / Done on a property's Overview. Both views are rendered; the card's class
  // picks one, so nothing typed is lost. Done re-renders so the summary shows what was just edited.
  document.getElementById("propertiesBody").addEventListener("click", function(e){
    var edit = e.target.closest("[data-prop-edit]"), done = e.target.closest("[data-prop-edit-done]");
    if(!edit && !done) return;
    var pid = (edit || done).getAttribute(edit ? "data-prop-edit" : "data-prop-edit-done");
    propertyEditing[pid] = !!edit;
    if(edit){
      var card = edit.closest(".property-card");
      card.classList.add("is-editing");
      var first = card.querySelector('.prop-edit input');
      focusOnOpen(first, card.querySelector("[data-prop-edit-done]"));
    } else renderProperties();
  });  // A property's tabs (v3.61.0): every panel is already rendered, so switching is a visibility
  // toggle — no re-render, nothing typed in another tab is lost.
  // #262: arrow keys, Home and End move between a property card's tabs (lib/tabs.js); the click handler below shows the panel.
  document.getElementById("propertiesBody").addEventListener("keydown", onTabKey);
  document.getElementById("propertiesBody").addEventListener("click", function(e){
    // v3.208.0 (item 240): the Overview tab's "Log a statement" opens the form on Income & costs.
    var asOpen = e.target.closest("[data-as-open]");
    if(asOpen){ var asProp = findProperty(asOpen.getAttribute("data-as-open")); if(asProp) openStatementForm(asProp); return; }
    var tab = e.target.closest("[data-prop-tab]");
    if(!tab) return;
    var pid = tab.getAttribute("data-prop-tab"), key = tab.getAttribute("data-tab");
    propertyTabs[pid] = key;
    var card = tab.closest(".property-card");
    card.querySelectorAll("[data-prop-tab]").forEach(function(b){ b.classList.toggle("active", b === tab); });
    selectTab(tab);
    card.querySelectorAll("[data-prop-panel]").forEach(function(pn){ pn.hidden = pn.getAttribute("data-prop-panel") !== key; });
  });
  document.getElementById("propertiesBody").addEventListener("click", function(e){
    var sectionToggleBtn = e.target.closest("[data-prop-section-toggle]");
    if(sectionToggleBtn){
      var toggleCard = sectionToggleBtn.closest("[data-property-id]");
      var toggleProperty = toggleCard && findProperty(toggleCard.getAttribute("data-property-id"));
      if(!toggleProperty) return;
      var sectionKey = sectionToggleBtn.getAttribute("data-prop-section-toggle");
      if(!toggleProperty.sectionsCollapsed) toggleProperty.sectionsCollapsed = {};
      toggleProperty.sectionsCollapsed[sectionKey] = !toggleProperty.sectionsCollapsed[sectionKey];
      renderProperties();
      persist();
      return;
    }
    var collapseAllBtn = e.target.closest("[data-prop-collapse-toggle]");
    if(collapseAllBtn){
      var collapseProperty = findProperty(collapseAllBtn.getAttribute("data-prop-collapse-toggle"));
      if(!collapseProperty) return;
      if(!collapseProperty.sectionsCollapsed) collapseProperty.sectionsCollapsed = {};
      var wasAllCollapsed = PROPERTY_SECTION_KEYS.every(function(k){ return !!collapseProperty.sectionsCollapsed[k]; });
      PROPERTY_SECTION_KEYS.forEach(function(k){ collapseProperty.sectionsCollapsed[k] = !wasAllCollapsed; });
      renderProperties();
      persist();
      return;
    }
    var addLoanBtn = e.target.closest("[data-loan-add]");
    if(addLoanBtn){
      var forProperty = findProperty(addLoanBtn.getAttribute("data-loan-add"));
      if(forProperty){
        // December 2026: a loan on its own asks one question at a time too — what it's called, how
        // much is owing, the rate, how it's paid off. The plain form is untouched for editing; adding
        // opens the wizard, and the new loan opens in its editor afterwards, as it always has.
        openAddFlow("loan", { propertyId: forProperty.id, propertyName: forProperty.what || "Property", propertyKind: forProperty.kind || "",
          onAdd: function(fields){
            var newLoan = Object.assign({ id: genId("l") }, fields);
            forProperty.loans.push(newLoan);
            renderProperties();
            openNewRowModal("propertiesBody", "loan:" + forProperty.id, forProperty.loans.length - 1, modernPropRowOpen, newLoan);
            renderProjectionOutputs();
            persist();
          } });
      }
      return;
    }
    // Item 244: a property's Activity — remove a record, or type a loan interest charge.
    var paDel = e.target.closest("[data-pa-del]");
    if(paDel){
      var paCard = e.target.closest("[data-property-id]"), paProp = paCard && findProperty(paCard.getAttribute("data-property-id"));
      if(!paProp) return;
      var parts = paDel.getAttribute("data-pa-del").split(":");
      withUndo("Removed from " + (paProp.what || "the property"), function(){
        if(!removeLedgerRecord(state, paProp, parts[0], parts[1], parts[2])) return false;
        commit(["properties", "transactions", "incomeLog"]);
      });
      return;
    }
    var paAdd = e.target.closest("[data-pa-charge-add]");
    if(paAdd){
      var aProp = findProperty(paAdd.getAttribute("data-pa-charge-add")), box = paAdd.closest(".pa-add-row");
      var aLoan = aProp && (aProp.loans || []).find(function(l){ return l.id === box.querySelector("[data-pa-charge-loan]").value; });
      var aDate = box.querySelector("[data-pa-charge-date]").value, aAmt = parseFloat(box.querySelector("[data-pa-charge-amount]").value);
      if(!aLoan || !aDate || !(aAmt > 0)){ showToast("Type the date and the interest charged"); return; }
      withUndo("Interest charge added to " + (aLoan.what || "the loan"), function(){
        if(!Array.isArray(aLoan.charges)) aLoan.charges = [];
        aLoan.charges.push({ id: genId("lc"), date: aDate, amount: Math.round(aAmt * 100) / 100, kind: "interest", what: "Interest charge (typed)" });
        commit(["properties"]);
      });
      return;
    }
    // Item 243: the bank's repayment, from the loan's last imported statement, becomes the one it uses.
    var useBank = e.target.closest("[data-loan-usebank]");
    if(useBank){
      var bCard = e.target.closest("[data-property-id]"), bRow = e.target.closest("[data-loan-index]");
      var bProp = bCard && findProperty(bCard.getAttribute("data-property-id"));
      var bLoan = bProp && bRow && bProp.loans[Number(bRow.getAttribute("data-loan-index"))];
      if(!bLoan || !bLoan.bankRepayment) return;
      withUndo((bLoan.what || "The loan") + " now uses the bank's repayment", function(){
        bLoan.repaymentMode = "manual";
        bLoan.manualRepaymentAmount = Number(bLoan.bankRepayment.amount) || 0;
        bLoan.manualRepaymentFreq = bLoan.bankRepayment.freq || "Monthly";
        commit(["properties"]);
      });
      return;
    }
    // Rate changes (v3.53.0): recorded with their date; a past year's interest follows them.
    var rateRec = e.target.closest("[data-rate-record]"), rateDel = e.target.closest("[data-rate-del]");
    if(rateRec || rateDel){
      var rCard = e.target.closest("[data-property-id]"), rRow = e.target.closest("[data-loan-index]");
      var rProp = rCard && findProperty(rCard.getAttribute("data-property-id"));
      var rLoan = rProp && rRow && rProp.loans[Number(rRow.getAttribute("data-loan-index"))];
      if(!rLoan) return;
      if(rateRec){
        var newRate = parseFloat(rRow.querySelector(".loan-rate-new").value);
        var onDate = rRow.querySelector(".loan-rate-date").value;
        if(!(newRate > 0) || !onDate){ showToast("Type the new rate and the date it applies from"); return; }
        recordRateChange(rLoan, onDate, newRate, localDateStr());
      } else {
        var hist = sortedRateHistory(rLoan);
        hist.splice(Number(rateDel.getAttribute("data-rate-del")), 1);
        rLoan.rateHistory = hist;
        if(hist.length) rLoan.rate = loanRateOn(rLoan, localDateStr());
      }
      recalcComputedItems();
      renderProperties();
      renderTaxSuper();
      patchSyntheticIncomeRows();
      renderProjectionOutputs();
      renderNotifBadge();
      persist();
      return;
    }
    var delLoanBtn = e.target.closest("[data-loan-del]");
    if(delLoanBtn){
      var loanCard = e.target.closest("[data-property-id]");
      var loanProperty = loanCard ? findProperty(loanCard.getAttribute("data-property-id")) : null;
      if(loanProperty){
        var li = Number(delLoanBtn.getAttribute("data-loan-del"));
        var removedLoan = loanProperty.loans[li];
        loanProperty.loans.splice(li, 1);
        renderProperties();
        renderProjectionOutputs();
        persist();
        showUndoToast('Deleted loan "' + (removedLoan.what || "Loan") + '"', function(){
          loanProperty.loans.splice(Math.min(li, loanProperty.loans.length), 0, removedLoan);
          renderProperties();
          renderProjectionOutputs();
          persist();
        });
      }
      return;
    }
    var addSchedBtn = e.target.closest("[data-dep-sched-add]");
    if(addSchedBtn){
      var schedProperty = findProperty(addSchedBtn.getAttribute("data-dep-sched-add"));
      if(schedProperty){
        var sched = schedProperty.depreciationSchedule;
        // The year after the last one listed, which is how a report is read off top to bottom;
        // the first row defaults to the year the property was bought.
        var nextFy = sched.length ? Math.max.apply(null, sched.map(function(r){ return Number(r.fy) || 0; })) + 1
          : financialYearOf(schedProperty.purchaseDate || localDateStr());
        sched.push({ fy: nextFy, capitalWorks: 0, plant: 0 });
        refreshAfterDepreciationChange();
      }
      return;
    }
    var delSchedBtn = e.target.closest("[data-dep-sched-del]");
    if(delSchedBtn){
      var schedCard = e.target.closest("[data-property-id]");
      var schedProperty2 = schedCard ? findProperty(schedCard.getAttribute("data-property-id")) : null;
      if(schedProperty2){
        var si = Number(delSchedBtn.getAttribute("data-dep-sched-del"));
        var removedRow = schedProperty2.depreciationSchedule.splice(si, 1)[0];
        refreshAfterDepreciationChange();
        showUndoToast("Deleted " + fyLabel(Number(removedRow.fy)) + " from the schedule", function(){
          schedProperty2.depreciationSchedule.splice(Math.min(si, schedProperty2.depreciationSchedule.length), 0, removedRow);
          refreshAfterDepreciationChange();
        });
      }
      return;
    }
    var addAcqCostBtn = e.target.closest("[data-acq-cost-add]");
    if(addAcqCostBtn){
      var acqCostProperty = findProperty(addAcqCostBtn.getAttribute("data-acq-cost-add"));
      if(acqCostProperty){
        acqCostProperty.acquisitionCosts.push({ id: genId("ac"), what: "New cost", amount: 0 });
        renderProperties();
        persist();
      }
      return;
    }
    var moveAcqBtn = e.target.closest("[data-acq-cost-move]");
    if(moveAcqBtn){
      var moveCard = e.target.closest("[data-property-id]");
      var moveProperty = moveCard ? findProperty(moveCard.getAttribute("data-property-id")) : null;
      if(moveProperty){
        var moved = moveAcquisitionCostToLoan(moveProperty, Number(moveAcqBtn.getAttribute("data-acq-cost-move")));
        if(moved){
          refreshAfterDepreciationChange();
          showUndoToast('Moved "' + (moved.cost.what || "cost") + '" to ' + (moved.loan.what || "the loan") + "'s borrowing costs", function(){
            moved.undo();
            refreshAfterDepreciationChange();
          });
        }
      }
      return;
    }
    var delAcqCostBtn = e.target.closest("[data-acq-cost-del]");
    if(delAcqCostBtn){
      var acqCostCard = e.target.closest("[data-property-id]");
      var acqCostProperty2 = acqCostCard ? findProperty(acqCostCard.getAttribute("data-property-id")) : null;
      if(acqCostProperty2){
        var aci = Number(delAcqCostBtn.getAttribute("data-acq-cost-del"));
        var removedCost = acqCostProperty2.acquisitionCosts[aci];
        acqCostProperty2.acquisitionCosts.splice(aci, 1);
        renderProperties();
        persist();
        showUndoToast('Deleted "' + (removedCost.what || "cost") + '"', function(){
          acqCostProperty2.acquisitionCosts.splice(Math.min(aci, acqCostProperty2.acquisitionCosts.length), 0, removedCost);
          renderProperties();
          persist();
        });
      }
      return;
    }
    var propLogBtn = e.target.closest("[data-property-log]");
    if(propLogBtn){ logPropertySnapshot(propLogBtn.getAttribute("data-property-log")); return; }
    var delPropBtn = e.target.closest("[data-property-del]");
    if(delPropBtn){
      var pid = delPropBtn.getAttribute("data-property-del");
      var pidx = state.properties.findIndex(function(p){ return p.id === pid; });
      if(pidx === -1) return;
      var removedProperty = state.properties[pidx];
      var afterPropertyDelete = function(){
        recalcComputedItems();
        renderProperties();
        rerenderTableFor("income");
        renderTaxSuper();
        renderProjectionOutputs();
        persist();
      };
      state.properties.splice(pidx, 1);
      afterPropertyDelete();
      showUndoToast('Deleted "' + (removedProperty.what || "Property") + '"', function(){
        state.properties.splice(Math.min(pidx, state.properties.length), 0, removedProperty);
        afterPropertyDelete();
      });
    }
  });
  // Portfolio-wide comparison list (rendered above #propertiesBody) doubles as jump-nav — click
  // a row to scroll straight to that property's card, useful once there's enough properties that
  // the list itself is a shorter overview than scrolling past every card to find the one you want.
  document.getElementById("propertiesCompareList").addEventListener("click", function(e){
    var jumpBtn = e.target.closest("[data-jump-property]");
    if(!jumpBtn) return;
    var target = document.getElementById("property-card-" + jumpBtn.getAttribute("data-jump-property"));
    if(target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // November 2026 (the owner): adding asks one question at a time — what kind, a name, what it's worth, its loan; or,
  // one being bought, its price, deposit, settlement and loan (addflowwiring.js).
  document.getElementById("addPropertyBtn").addEventListener("click", function(){ openAddFlow("property"); });
}

export function wirePropertyExtras(){  // v3.41.0: Loan strategy on a property card.
  document.addEventListener("change", function(e){
    if(!e.target.matches) return;
    var host = e.target.closest("[data-strategy-property]");
    if(!host) return;
    var prop = findProperty(host.getAttribute("data-strategy-property"));
    if(!prop) return;
    if(e.target.matches("[data-strategy-pick]")){ prop.strategyLoan = Number(e.target.value) || 0; persist(); patchLoanStrategy(prop); return; }
    if(e.target.matches("[data-strategy-field]")){
      // #263: blank is none; a negative extra repayment or offset was saved and ran the what-if backwards.
      if(!readInput(e.target, { min: 0, range: "Can't be negative — leave it blank for none." })) return;
      setLoanStrategyField(prop, Number(e.target.getAttribute("data-strategy-loan")), e.target.getAttribute("data-strategy-field"), e.target.value);
      patchLoanStrategy(prop);
    }
  });  // v3.39.0: "If you sold" on an investment property card.
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-sale-field]")) return;
    var host = e.target.closest("[data-sale-property]");
    var prop = host && findProperty(host.getAttribute("data-sale-property"));
    if(!prop) return;
    var saleField = e.target.getAttribute("data-sale-field");
    // Blank goes back to the estimate; a negative price or cost, or an agent's fee outside 0–10%, is said.
    var saleRule = { price: { min: 0, range: "A price can't be negative — leave it blank for the estimate." }, agentPct: { min: 0, max: 10, range: "Enter a fee from 0 to 10%." },
      otherCosts: { min: 0, range: "Costs can't be negative — leave it blank for none." } }[saleField];
    if(saleRule && !readInput(e.target, saleRule)) return;
    setSaleWhatIfField(prop, saleField, e.target.value);
    patchSaleWhatIf(prop);
  });
}
