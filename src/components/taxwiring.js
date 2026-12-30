import { confirmDialog } from "../lib/dialogs.js";
// ---------------- Tax and people, wired (v3.206.1, item 237) ----------------
//
// People, the Tax & super card, Checks' fixes, the year's worksheet and documents, and Close the year.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { renderNotifBadge } from "./notifpanel.js";
import { oddCardRepayments, usualCardSource } from "../calc/bills.js";
import { applyRentalComparison, applyBudgetComparison, householdBudgetLines } from "../calc/closeyear.js";
import { recalcComputedItems } from "../calc/engine.js";
import { dataHealthChecks, dismissCheck } from "../calc/health.js";
import { appendHistorySnapshot } from "../calc/ledger.js";
import { renamePersonEverywhere, removePersonFromTax } from "../calc/people.js";
import { fyLabel } from "../calc/property.js";
import { rentCheck } from "../calc/rentcheck.js";
import { loanHoldsFees, planFromPurchase } from "../calc/purchase.js";
import { planForPurchase } from "../calc/integrity.js";
import { trimReport, setLinesToSpending, spendingDrift } from "../calc/trim.js";
import { looksLikeAgentAccount, makeAgentAccount } from "../calc/agentstatement.js";
import { getTaxPeople, unattributedShareHoldings, phiPremiumsAnnual, personTaxSettings, computePersonTax } from "../calc/tax.js";
import { setUseBudgetLines, setLineExcluded, setRentalActual } from "../calc/taxyear.js";
import { fmtCurrency0, fmtCurrency2, localDateStr } from "../lib/format.js";
import { onHorizontalSwipe } from "../lib/swipe.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { state, saveBatch, persist, commit, setState } from "../state.js";
import { openAddFlow } from "./addflowwiring.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { budgetLineItems } from "./expenses-lines.js";
import { renderHealth } from "./health.js";
import { renderHomeSummary } from "./home.js";
import { patchOpenRowBreakdowns, patchIncomeGroupTotals, patchSyntheticIncomeRows, patchIncomeSuperNotes, renderTaxSuper, withholdingCheckText, flipTaxCard, patchAllTaxPersonOutputs, patchPhiNote, modernIncomeRowOpen, taxSacOpen } from "./income.js";
import { showPage, showAssetsSubpage, showExpensesSubpage, showAccountsSubpage, showTaxSubpage, showPlanSubpage } from "./nav.js";
import { renderPeopleTab, setPersonField } from "./people.js";
import { renderProjectionOutputs } from "./projections.js";
import { renderTotals, renderAll, renderChecksBadge } from "./redraw.js";
import { findProperty, openNewRowModal } from "./rows.js";
import { saveTransfer } from "./spendingwiring.js";
import { taxYearFillStatements, renderTaxYear, setTaxYearSelected, taxYearAddRow, taxYearDeleteRow, taxYearRestoreRow, taxYearSetField, taxYearToggleEvidence, taxYearMarkLodged, worksheetText, taxYearSelected, taxYearPrintHtml } from "./taxyear.js";
import { rentalLogged } from "../calc/propertyactuals.js";
import { claimItems } from "../calc/claims.js";
import { withUndo } from "./redraw.js";
import { readInput } from "../lib/validate.js";
import { strays, moveTransactions } from "../calc/tidy.js";

var peopleTable, taxYearBody, taxDocsBody;

// ---------------- Tax & super ----------------
// People (v3.44.0): the rename and remove themselves live in calc/people.js, which walks every
// row and record that names a person; this is the refresh after either.
function afterPeopleChange(){
  recalcComputedItems();
  commit(["income", "assets", "shared", "home", "properties", "tax", "taxYears", "fire"]);
}
function renameTaxPerson(oldName, newName){
  var res = renamePersonEverywhere(oldName, newName);
  if(res.error){ showToast(res.error); renderPeopleTab(); return; }
  if(res.changed) afterPeopleChange();
}
async function removeTaxPerson(name){
  if(!(await confirmDialog('Remove "' + name + '" from tax? Their income rows go back to Type "Net" (counted as-is, at face value) and keep their current amounts; their date of birth, HELP and property shares are cleared.', {"title":"Remove person","accept":"Remove person","danger":true}))) return;
  removePersonFromTax(name);
  afterPeopleChange();
}
function openPeopleTab(){
  showAccountsSubpage("people");
  renderPeopleTab();
}
function flipTaxCardFromSwipe(e){
  if(!window.matchMedia("(max-width: 880px)").matches) return;
  var panel = e.target.closest("[data-tax-person]");
  if(!panel) return;
  flipTaxCard(panel, panel.getAttribute("data-tax-person"));
}
// ---------------- Tax return worksheet ----------------
// Every edit re-runs the year's figures and re-renders the section. Inputs commit on "change"
// (blur / Enter / select), not per keystroke, so a re-render never takes focus mid-number.
function afterTaxYearEdit(kind){
  if(kind === "int"){
    // Bank interest also feeds the model and the cash flow it derives from assessed tax.
    recalcComputedItems();
    commit(["taxYears", "income"]);
    return;
  }
  renderTaxYear();
  persist();
}
// Close the year (v3.48.0): the ticked lines become the plan. Undo puts back exactly what was
// there — the rows' amounts and histories — so it's a snapshot rather than a reversed edit.
function closeYear(fy){
  var body = document.getElementById("taxYearBody");
  var rentPicks = {}, linePicks = [];
  body.querySelectorAll("[data-cy-rent]:checked").forEach(function(b){
    var pid = b.getAttribute("data-cy-rent");
    (rentPicks[pid] = rentPicks[pid] || []).push(b.getAttribute("data-cy-key"));
  });
  body.querySelectorAll("[data-cy-line]:checked").forEach(function(b){ linePicks.push(b.getAttribute("data-cy-line")); });
  if(!Object.keys(rentPicks).length && !linePicks.length){ showToast("Tick the lines to carry into the plan"); return; }
  var before = JSON.stringify({ properties: state.properties, shared: state.shared, home: state.home });
  var today = localDateStr();
  var changed = 0;
  Object.keys(rentPicks).forEach(function(pid){
    var p = findProperty(pid);
    if(p) changed += applyRentalComparison(p, fy, rentPicks[pid], today);
  });
  if(linePicks.length) changed += applyBudgetComparison(householdBudgetLines(budgetLineItems(), state.properties), state.transactions, fy, linePicks, today);
  afterCloseYear();
  showUndoToast(changed + " line" + (changed === 1 ? "" : "s") + " updated from " + fyLabel(fy), function(){
    var snap = JSON.parse(before);
    state.properties = snap.properties; state.shared = snap.shared; state.home = snap.home;
    afterCloseYear();
  });
}
// A loan's balance or offset edited on Property or Investments → Offsets is the same number the
// matching account shows (v3.56.0) — record it in that history too, so the account's chart, its
// savings-goal pace and the net worth comparison see the change wherever it was typed (v3.67.1).
// Same-day edits replace each other, so typing doesn't pile up snapshots.
function recordLoanSnapshot(loan, key, value){
  if(!Array.isArray(loan[key])) loan[key] = [];
  appendHistorySnapshot(loan[key], Math.round((Number(value) || 0) * 100) / 100, localDateStr());
}
function afterCloseYear(){
  recalcComputedItems();
  renderAll();
  persist();
}
// Builds the static print copy at the top level, prints, and takes it away again. afterprint
// fires once the dialog closes, whatever the user chose.
function printTaxYear(){ printStatic(taxYearPrintHtml()); }
function printStatic(html){
  var root = document.getElementById("printRoot");
  if(!root){ root = document.createElement("div"); root.id = "printRoot"; document.body.appendChild(root); }
  root.innerHTML = html;
  document.body.classList.add("printing-worksheet");
  var done = function(){
    document.body.classList.remove("printing-worksheet");
    root.innerHTML = "";
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
// ---------------- Reading Tax's number fields (#263) ----------------
// Each field is saved only when it reads as a value its rule allows (lib/validate.js, docs/design/validation.md): a
// cleared field isn't saved as 0, and a negative one is said rather than clamped. Blank keeps its meaning where it
// has one: a payslip's figures and the top-up show blank for none; hours a week blank is 38; a year's home hours blank
// is none; an interest account's share blank is 100%.
function money(empty, what){ return { empty: empty, min: 0, range: what + " can't be negative." }; }
// Each figure as it's asked for, and as the subject of "can't be negative".
var TY_NAMES = { gross: ["the gross", "Gross"], allowances: ["the allowances", "Allowances"], withheld: ["the tax withheld", "Tax withheld"],
  resc: ["the RESC", "RESC"], rfba: ["the RFBA", "RFBA"], amount: ["the amount", "An amount"] };
function taxYearRule(key){
  if(key === "sharePct") return { min: 0, max: 100, range: "Enter your share from 0 to 100% — blank is all of it." };
  var name = TY_NAMES[key] || ["the figure", "A figure"];
  return money("Enter " + name[0] + " — 0 if none.", name[1]);
}
var PEOPLE_RULES = {
  "pp-help": money("Enter what's owed — 0 if nothing.", "A HELP balance"),
  "pp-cap": { min: 0, range: "A cap can't be negative." },
  "pp-carry": money("Enter the carry-forward — 0 if none.", "A carry-forward"),
  "pp-losses": money("Enter the losses — 0 if none.", "Losses"),
  "pp-week": { min: 0, max: 168, range: "Enter hours from 0 to 168 — blank counts as 38." },
  "pp-wfh": { min: 0, range: "Hours can't be negative — leave it blank for none." }
};
var TAX_RULES = {
  "tax-sacrifice": money("Enter the sacrifice — 0 for none.", "A sacrifice"),
  "tax-ytd-gross": { min: 0, range: "Gross pay can't be negative." },
  "tax-ytd-withheld": { min: 0, range: "Tax withheld can't be negative." },
  "tax-topup-amt": { min: 0, range: "A contribution can't be negative." },
  taxSgRate: { min: 0, max: 30, range: "Enter a rate from 0 to 30%." },
  taxMedicareDependentChildren: { min: 0, whole: true, range: "Enter a whole number of children, 0 or more." },
  taxPhiPremiums: money("Enter the premiums — 0 if none.", "Premiums")
};

function onTaxYearChange(e){
  var t = e.target;
  if(t.hasAttribute("data-ty-evidence")){
    taxYearToggleEvidence(t.getAttribute("data-ty-evidence"), t.checked);
    var boxes = taxDocsBody.querySelectorAll("[data-ty-evidence]");
    var on = Array.prototype.filter.call(boxes, function(b){ return b.checked; }).length;
    var count = taxDocsBody.querySelector(".ty-docs-count");
    if(count) count.textContent = on + " of " + boxes.length;
    persist();
    return;
  }
  if(t.hasAttribute("data-ty-uselines")){
    setUseBudgetLines(taxYearSelected(), t.getAttribute("data-ty-uselines"), t.checked);
    afterTaxYearEdit();
    return;
  }
  if(t.hasAttribute("data-ty-line")){
    setLineExcluded(taxYearSelected(), t.getAttribute("data-ty-person"), t.getAttribute("data-ty-line"), !t.checked);
    afterTaxYearEdit();
    return;
  }
  if(t.hasAttribute("data-ty-rent")){
    setRentalActual(taxYearSelected(), t.getAttribute("data-ty-rent"), t.getAttribute("data-ty-key"), t.value);
    afterTaxYearEdit();
    return;
  }
  if(t.hasAttribute("data-ty-kind")){
    var tyKey = t.getAttribute("data-ty-key");
    if(t.type === "number" && !readInput(t, taxYearRule(tyKey))) return;
    var kind = t.getAttribute("data-ty-kind");
    taxYearSetField(kind, t.getAttribute("data-ty-person"), Number(t.getAttribute("data-ty-index")), t.getAttribute("data-ty-key"), t.value);
    afterTaxYearEdit(kind);
  }
}


// Checks' one-tap fixes (calc/integrity.js): the state keys each touches, and what it does → the toast's words, or ""
// when there's nothing to do (the record's gone since the check was drawn).
var HC_FIXES = {
  "loan-holds-fees": { keys: ["purchases"], apply: function(id){
    var p = (state.purchases || []).find(function(x){ return x.id === id; }), h = p && loanHoldsFees(p);
    if(!h) return "";
    p.grossLoan = Number(p.loanAmount) || 0; p.loanAmount = h.base;
    return "Lender's approved loan " + fmtCurrency0.format(p.grossLoan) + " · loan before fees " + fmtCurrency0.format(h.base);
  } },
  "plan-from-purchase": { keys: ["purchase"], apply: function(id){
    var p = (state.purchases || []).find(function(x){ return x.id === id; }), name = p && planForPurchase(state, p);
    if(!name) return "";
    planFromPurchase(state.purchase[name], p);
    return "“" + name + "” now plans with what's agreed";
  } },
  "budget-to-spending": { keys: ["shared"], apply: function(){
    var r = trimReport({ today: localDateStr() });
    var done = setLinesToSpending(state, spendingDrift(r));
    return done.length ? done.length + " budget line" + (done.length === 1 ? "" : "s") + " set to what you spend" : "";
  } },
  // Budget → Tidy up: every purchase that looks misfiled, onto its merchant's usual line.
  "tidy-strays": { keys: ["transactions"], apply: function(){
    var list = strays(state.transactions, (state.shared || []).filter(function(l){ return l && !l.computed; }), { today: localDateStr(), ok: state.tidyOk || {}, trips: state.trips || [] });
    var n = list.reduce(function(a, x){ return a + moveTransactions(state.transactions, x.txIds, x.toLineId).length; }, 0);
    return n ? n + " purchase" + (n === 1 ? "" : "s") + " moved to the usual line" : "";
  } },
  "agent-account": { keys: ["accounts", "transactions"], apply: function(){
    var list = (state.accounts || []).filter(looksLikeAgentAccount);
    list.forEach(function(a){ makeAgentAccount(state, a); });
    return list.length ? (list.length === 1 ? list[0].name + " is" : list.length + " accounts are") + " now a property manager's" : "";
  } }
};

export function wireTax(){
  document.getElementById("taxActions")?.addEventListener("submit",e=>{
    const form=e.target;
    if(!form.matches("[data-tax-owner]")) return;
    e.preventDefault();
    const id=form.dataset.taxOwner, person=form.elements.owner.value;
    const holding=state.assets.find(a=>a.id===id && a.category==="Shares" && !a.person);
    if(!id || !holding || !getTaxPeople().includes(person) || !unattributedShareHoldings().some(h=>h.id===id)) return;
    saveBatch(["assets","income"],"Ownership assigned",()=>{
      holding.person=person;
      recalcComputedItems();
    });
    renderTaxYear();
  });
  peopleTable = document.getElementById("peopleTable");
  // A person's manual sacrifice fold stays as it was left across the card's redraws (toggle doesn't bubble: caught).
  document.addEventListener("toggle", function(e){
    var f = e.target && e.target.matches && e.target.matches("[data-tax-sac-fold]") ? e.target : null;
    if(f) taxSacOpen[f.getAttribute("data-tax-sac-fold")] = f.open;
  }, true);
  peopleTable.addEventListener("change", function(e){
    var t = e.target, person = t.getAttribute("data-pp-person");
    if(!person) return;
    if(t.classList.contains("pp-name")){ renameTaxPerson(person, t.value); return; }
    var cls = ["pp-dob", "pp-help", "pp-cap", "pp-carry", "pp-losses", "pp-wfh", "pp-week", "pp-var", "pp-sapto"].find(function(c){ return t.classList.contains(c); });
    if(cls && PEOPLE_RULES[cls] && !readInput(t, PEOPLE_RULES[cls])) return;
    if(!cls || !setPersonField(person, cls, t.type === "checkbox" ? t.checked : t.value, t.getAttribute("data-fy"))) return;
    afterPeopleChange();
  });
  peopleTable.addEventListener("click", function(e){
    var rm = e.target.closest("[data-pp-remove]");
    if(rm) removeTaxPerson(rm.getAttribute("data-pp-remove"));
  });
  // November 2026: adding a person asks one question at a time — their name, their pay before tax, their date of birth
  // (addflowwiring.js) — and makes their Gross income row with it, then shows it on Income.
  document.getElementById("addPersonBtn").addEventListener("click", function(){
    openAddFlow("person", { onPerson: function(row){
      afterPeopleChange();
      showPage("income");
      setTimeout(function(){ openNewRowModal("incomeGroups", "income", state.income.indexOf(row), modernIncomeRowOpen, row); }, 240);
    } });
  });
  document.addEventListener("click", function(e){
    if(e.target.closest("[data-goto-people]")) openPeopleTab();
  });
  document.getElementById("taxSuperBody").addEventListener("click", function(e){
    var flipBtn = e.target.closest("[data-tax-flip]");
    if(flipBtn){
      var flipPanel = flipBtn.closest("[data-tax-person]");
      if(flipPanel) flipTaxCard(flipPanel, flipBtn.getAttribute("data-tax-flip"));
      return;
    }
    var maxCapBtn = e.target.closest("[data-tax-maxcap]");
    if(maxCapBtn){
      var maxPerson = maxCapBtn.getAttribute("data-tax-maxcap");
      var maxSettings = personTaxSettings(maxPerson);
      var maxR = computePersonTax(maxPerson);
      maxSettings.superSacrificeAnnual = Math.max(0, Math.round(maxR.capAvailable - maxR.sg - maxR.autoSacrifice));
      recalcComputedItems();
      patchSyntheticIncomeRows();
      patchIncomeGroupTotals();
      patchOpenRowBreakdowns();
      renderTaxSuper();
      renderCards();
      renderDetail();
      renderTotals();
      renderProjectionOutputs();
      persist();
    }
  });
  // Swipe a Tax & Super card (either direction) to flip it to/from the calculation breakdown on
  // mobile — same reach-vs-thumb reasoning as the Assets subnav swipe above. Only two faces exist,
  // so there's no "which direction reveals what" to get wrong — either direction just flips it.
  onHorizontalSwipe(document.getElementById("taxSuperBody"), {
    onSwipeLeft: function(e){ flipTaxCardFromSwipe(e); },
    onSwipeRight: function(e){ flipTaxCardFromSwipe(e); }
  });
  document.getElementById("taxSuperBody").addEventListener("input", function(e){
    var panel = e.target.closest("[data-tax-person]");
    if(panel){
      var person = panel.getAttribute("data-tax-person");
      var settings = personTaxSettings(person);
      var t = e.target;
      // v3.44.0 moved date of birth, HELP, caps, losses and home hours to Tax → People (setPersonField); what's left
      // here is this year's sacrifice and the payslip check.
      var taxCls = ["tax-sacrifice", "tax-topup-amt", "tax-ytd-gross", "tax-ytd-withheld"].find(function(c){ return t.classList.contains(c); });
      var taxRead = taxCls ? readInput(t, TAX_RULES[taxCls]) : null;
      if(taxCls && !taxRead) return;
      if(taxCls === "tax-sacrifice") settings.superSacrificeAnnual = taxRead.value;
      else if(taxCls === "tax-topup-amt") settings.topUpAmount = taxRead.value || 0;
      else if(taxCls || t.classList.contains("tax-ytd-asof")){
        if(!settings.ytd || typeof settings.ytd !== "object") settings.ytd = {};
        if(t.classList.contains("tax-ytd-asof")) settings.ytd.asOf = t.value || "";
        else settings.ytd[taxCls === "tax-ytd-gross" ? "gross" : "withheld"] = taxRead.value || 0;
        var ytdOut = panel.querySelector(".tax-ytd-out");
        if(ytdOut) ytdOut.innerHTML = withholdingCheckText(person);
        persist();
        return;
      }
      else return;
    } else if(e.target.id === "taxSgRate"){
      var sg = readInput(e.target, TAX_RULES.taxSgRate);
      if(!sg) return;
      state.tax.sgRate = sg.value;
    } else if(e.target.id === "taxPrivateCover"){
      state.tax.privateHospitalCover = e.target.checked;
    } else if(e.target.id === "taxFamilyThresholds" || e.target.id === "taxMedicareDependentChildren"){
      var familySwitch = e.target.id === "taxFamilyThresholds";
      var familySetting = familySwitch ? { value: e.target.checked } : readInput(e.target, TAX_RULES.taxMedicareDependentChildren);
      if(!familySetting) return;
      state.tax[familySwitch ? "familyThresholds" : "medicareDependentChildren"] = familySetting.value ?? 0;
      recalcComputedItems();
      commit(["tax", "income"]);
      return;
    } else if(e.target.id === "taxPhiPremiums"){
      var phi = readInput(e.target, TAX_RULES.taxPhiPremiums);
      if(!phi) return;
      state.tax.phiPremiums = phi.value;
    } else if(e.target.id === "taxPhiTier"){
      state.tax.phiTierClaimed = Number(e.target.value);
      var premEl = document.getElementById("taxPhiPremiums");
      if(premEl && state.tax.phiLineId) premEl.value = phiPremiumsAnnual();
    } else if(e.target.id === "taxPhiLine"){
      state.tax.phiLineId = e.target.value || "";
      var premInput = document.getElementById("taxPhiPremiums");
      if(premInput){
        premInput.disabled = !!state.tax.phiLineId;
        premInput.value = state.tax.phiLineId ? phiPremiumsAnnual() : (Number(state.tax.phiPremiums) || 0);
      }
    } else return;

    recalcComputedItems();
    patchSyntheticIncomeRows();
    patchIncomeGroupTotals();
    patchOpenRowBreakdowns();
    patchAllTaxPersonOutputs();
    patchPhiNote();
    patchIncomeSuperNotes();
    renderCards();
    renderDetail();
    renderTotals();
    renderProjectionOutputs();
    persist();
  });  // Checks → "Open …": straight to where the fix is.
  document.getElementById("healthBody").addEventListener("click", function(e){
    // "Looks right" / "Show again" (v3.70.0)
    var ok = e.target.closest("[data-hc-dismiss], [data-hc-undismiss]");
    if(ok){
      var id = ok.getAttribute("data-hc-dismiss") || ok.getAttribute("data-hc-undismiss");
      var c = dataHealthChecks({ includeDismissed: true }).find(function(x){ return x.id === id; });
      if(c){
        var on = ok.hasAttribute("data-hc-dismiss");
        dismissCheck(c, on);
        persist(); renderHealth(); renderChecksBadge(); renderHomeSummary(); renderNotifBadge();
        if(on) showUndoToast("Marked as looking right", function(){ dismissCheck(c, false); persist(); renderHealth(); renderChecksBadge(); renderHomeSummary(); renderNotifBadge(); });
      }
      return;
    }
    // v3.144.0: a check that can fix itself.
    var fix = e.target.closest("[data-hc-fix]");
    if(fix){
      // v3.146.0: a card repayment nobody logged, at the amount checked against the statement.
      // v3.153.0: the rent the agent's statements add up to, into the plan (kept in its history).
      if(fix.getAttribute("data-hc-fix") === "rent-from-statements"){
        var rp = (state.properties || []).find(function(x){ return x.id === fix.getAttribute("data-hc-fix-arg"); });
        var rc = rp && rentCheck(rp);
        if(!rc) return;
        var rrow = rp.income[0], wasAmt = rrow.amount, wasHist = (rrow.history || []).slice();
        rrow.amount = rc.fromStatements;
        if(!Array.isArray(rrow.history)) rrow.history = [];
        appendHistorySnapshot(rrow.history, rc.fromStatements, localDateStr());
        recalcComputedItems(); persist(); renderAll(); renderHealth(); renderChecksBadge(); renderNotifBadge();
        showUndoToast("Rent set to " + fmtCurrency2.format(rc.fromStatements) + " " + rc.freq.toLowerCase(), function(){ rrow.amount = wasAmt; rrow.history = wasHist; recalcComputedItems(); persist(); renderAll(); renderHealth(); renderChecksBadge(); renderNotifBadge(); });
        return;
      }
      if(fix.getAttribute("data-hc-fix") === "card-log"){
        var arg = (fix.getAttribute("data-hc-fix-arg") || "").split("|");
        var item = fix.closest(".hc-item"), amtEl = item && item.querySelector("[data-hc-fix-amount]");
        var amount = Math.round((Number(amtEl && amtEl.value) || 0) * 100) / 100;
        if(!(amount > 0)){ showToast("Enter the statement balance"); return; }
        var card = state.accounts.find(function(a){ return a.name === arg[0]; });
        var from = card && usualCardSource(card, state.accounts, state.transfers);
        if(!card || !from){ showToast("Couldn't tell which account pays this card — log it on Money → Transactions"); return; }
        saveTransfer({ date: arg[1], amount: amount, from: from, to: card.name, what: card.name + " repayment" }, true, "Repayment saved");
        renderHealth(); renderChecksBadge(); renderNotifBadge();
        return;
      }
      // November 2026: the fixes for what a real backup got wrong (calc/integrity.js). Each puts back what it changed.
      var hcKind = fix.getAttribute("data-hc-fix"), hcArg = fix.getAttribute("data-hc-fix-arg") || "";
      var hcFix = HC_FIXES[hcKind];
      if(hcFix){
        var snap = JSON.stringify(hcFix.keys.map(function(k){ return state[k]; }));
        var said = hcFix.apply(hcArg);
        if(!said) return;
        var redoFix = function(){ recalcComputedItems(); commit(hcFix.keys); };
        redoFix();
        showUndoToast(said, function(){ var back = JSON.parse(snap), was = {}; hcFix.keys.forEach(function(k, i){ was[k] = back[i]; }); setState(Object.assign({}, state, was)); redoFix(); });
        return;
      }
      if(fix.getAttribute("data-hc-fix") === "card-from"){
        var was = [];
        oddCardRepayments(state.accounts, state.transfers).forEach(function(o){ if(o.usual){ was.push([o.transfer, o.transfer.from]); o.transfer.from = o.usual; } });
        var redo = function(){ persist(); renderAll(); renderHealth(); renderChecksBadge(); renderNotifBadge(); };
        redo();
        showUndoToast(was.length + " repayment" + (was.length === 1 ? "" : "s") + " moved to " + (was[0] ? was[0][0].from : "the usual account"), function(){ was.forEach(function(w){ w[0].from = w[1]; }); redo(); });
      }
      return;
    }
    var go = e.target.closest(".hc-go");
    if(!go) return;
    var page = go.getAttribute("data-hc-page"), sub = go.getAttribute("data-hc-sub"), fy = go.getAttribute("data-hc-fy");
    if(page === "accounts" && sub){ showAccountsSubpage(sub); if(sub === "people") renderPeopleTab(); }
    else showPage(page);
    if(page === "expenses" && sub) showExpensesSubpage(sub, { replace: true });
    if(page === "assets" && sub) showAssetsSubpage(sub, { replace: true });
    if(page === "plan" && sub) showPlanSubpage(sub, { replace: true });
    if(page === "tax" && sub && sub !== "returns") showTaxSubpage(sub, { replace: true });
    else if(page === "tax"){
      if(fy) setTaxYearSelected(fy);
      showTaxSubpage(sub || "returns", { replace: true });
      renderTaxYear();
      var close = document.querySelector("#taxYearBody .ty-close");
      if(close){ close.open = true; setTimeout(function(){ close.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60); }
    }
  });
  taxYearBody = document.getElementById("taxYearBody");
  taxDocsBody = document.getElementById("taxDocsBody");
  taxYearBody.addEventListener("change", onTaxYearChange);
  taxDocsBody.addEventListener("change", onTaxYearChange);  // "Open FY25/26" while the current year is still running: moves the whole app's period there.
  [taxYearBody, taxDocsBody].forEach(function(body){
    body.addEventListener("click", function(e){
      var b = e.target.closest("button[data-ty-year]");
      if(b) setTaxYearSelected(b.getAttribute("data-ty-year"));
    });
  });
  taxDocsBody.addEventListener("click", function(e){
    if(e.target.closest("[data-ty-import]")) document.getElementById("taxYearImportFile").click();
  });
  document.getElementById("taxSubnav").addEventListener("click", function(e){
    var btn = e.target.closest("[data-tax-sub]");
    if(!btn) return;
    showTaxSubpage(btn.getAttribute("data-tax-sub"));
    if(btn.getAttribute("data-tax-sub") === "people") renderPeopleTab();
    renderTaxYear();
  });
  taxYearBody.addEventListener("click", function(e){
    var cyApply = e.target.closest("[data-cy-apply]");
    if(cyApply){ closeYear(Number(cyApply.getAttribute("data-cy-apply"))); return; }
    var fill = e.target.closest("[data-ty-fill]");
    if(fill){ taxYearFillStatements(fill.getAttribute("data-ty-fill")); afterTaxYearEdit(); return; }
    // v3.210.0 (item 242): every return line with something logged takes the logged figure; the rest keep theirs.
    var useLogged = e.target.closest("[data-ty-uselogged]");
    if(useLogged){
      var lp = findProperty(useLogged.getAttribute("data-ty-uselogged"));
      if(!lp) return;
      var lfy = taxYearSelected(), lg = rentalLogged(lp, lfy, localDateStr(), state, claimItems()), keys = Object.keys(lg.has);
      if(!keys.length) return;
      withUndo("Filled " + keys.length + " line" + (keys.length === 1 ? "" : "s") + " of " + (lp.what || "the property") + "'s schedule from what's logged", function(){
        keys.forEach(function(k){ setRentalActual(lfy, lp.id, k, lg.lines[k]); });
        renderTaxYear();
      });
      return;
    }
    var add = e.target.closest("[data-ty-add]");
    if(add){
      taxYearAddRow(add.getAttribute("data-ty-add"), add.getAttribute("data-ty-person"));
      afterTaxYearEdit();
      return;
    }
    var del = e.target.closest("[data-ty-del]");
    if(del){
      var kind = del.getAttribute("data-ty-del"), who = del.getAttribute("data-ty-person"), i = Number(del.getAttribute("data-ty-index"));
      var removed = taxYearDeleteRow(kind, who, i);
      afterTaxYearEdit(kind);
      if(removed) showUndoToast("Row deleted", function(){ taxYearRestoreRow(kind, who, i, removed); afterTaxYearEdit(kind); });
      return;
    }
    var lodge = e.target.closest("[data-ty-lodge]");
    if(lodge){
      taxYearMarkLodged(lodge.getAttribute("data-ty-lodge"));
      afterTaxYearEdit();
      showToast("Saved as lodged — next year's worksheet will compare against it");
      return;
    }
    if(e.target.closest("[data-ty-print]")){ printTaxYear(); return; }
    if(e.target.closest("[data-ty-import]")){ document.getElementById("taxYearImportFile").click(); return; }
    var copy = e.target.closest("[data-ty-copy]");
    if(copy){
      var text = worksheetText(copy.getAttribute("data-ty-copy"));
      try {
        navigator.clipboard.writeText(text).then(function(){ showToast("Worksheet copied"); }, function(){ showToast("Couldn't copy — select the worksheet and copy it instead"); });
      } catch(err){ showToast("Couldn't copy — select the worksheet and copy it instead"); }
    }
  });
}

export { printStatic, recordLoanSnapshot };
