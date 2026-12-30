import { estimateFromUsage, supportsExpectedSpend, usageBasisText } from "../calc/expectedspend.js";
import { rowModal } from "../lib/rowmodal.js";
// ---------------- A row's editor and the ledgers' edits, wired (v3.206.1, item 237) ----------------
//
// Every list's rows — open one in its editor (a sheet on a phone), type into it, add, delete. Which list a row
// belongs to, and what else an edit to it redraws, is whatever its page registered (lib/sections.js,
// v3.206.2, item 237b): getArrayForSection and rerenderTableFor ask the registry, and nothing here names a page.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { recalcComputedItems, currentScenario } from "../calc/engine.js";
import { periodsOf, resolveSharedAmount, appendHistorySnapshot, transactionDisplayName } from "../calc/ledger.js";
import { sacrificeLabelToMode } from "../constants.js";
import { exportIncomeCsv, exportExpensesCsv, exportAssetsCsv, exportPropertyLoansCsv } from "../lib/backup.js";
import { fmtCurrency0, fmtCurrency2, localDateStr } from "../lib/format.js";
import { materializeRowEdit, editRowEditSource } from "../lib/ledger-table.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { pruneRules, replaceRules } from "../calc/import-rules.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { readNumberField, markField } from "../lib/validate.js";
import { sectionOf, parseAdd, runRowAction } from "../lib/sections.js";
import { redraw } from "../lib/views.js";
import { state, commit, persist, hasTabSaveConflict, onPendingWork, onStateReplaced, storageWriteProblem } from "../state.js";
import { modernAssetRowOpen } from "./assets.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { patchSharedGroupTotals, modernSharedRowOpen, transactionSummaryText, budgetLineItems, budgetLineItemsEverywhere, revealBudgetLine, syncClaimFields } from "./expenses-lines.js";
import { renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { renderSharedGroups, renderBudgetGroupByToggle } from "./expenses-budget.js";
import { patchIncomeGroupTotals, patchSyntheticIncomeRows, renderTaxSuper, modernIncomeRowOpen } from "./income.js";
import { renderProjectionOutputs, renderProjectionsWhenSeen } from "./projections.js";
import { modernPropRowOpen } from "./properties.js";
import { renderTotals } from "./redraw.js";
import { renderHomeBodyTotalsOnly, modernHomeRowOpen } from "./scenarios.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { openAddFlow } from "./addflowwiring.js";

// True for any section the Budget tab lists: state.shared, plus the active scenario's housing
// (see budgetLineSources in expenses.js). A housing row edited there needs the same live totals,
// charts and regrouping a shared row gets — the same scenario's block on the Scenarios page is
// updated alongside it by rerenderTableFor.
// Set when a row's category changes and cleared once the list has been rebuilt — see
// closeActiveModernRowUI for why the rebuild waits.
var budgetRegroupPending = false;

// Only one row can be a modal at a time (openModernRow closes whichever was open before opening
// a new one) — nothing enforced that before, harmless for an inline accordion where several
// could stay expanded at once, but two would visually stack as a modal.
var activeModernRow = null;

// ---------------- Rendering: cards ----------------
function findProperty(id){
  return state.properties.find(function(p){ return p.id === id; });
}
// The array a row's section lives in, and its list(s) rebuilt — whichever page registered the section
// (lib/sections.js, defineSection) says how.
function getArrayForSection(section){
  var sec = sectionOf(section);
  return sec && sec.def.rows ? sec.def.rows(sec.arg) || null : null;
}
function rerenderTableFor(section){
  var sec = sectionOf(section);
  if(sec && sec.def.redraw) sec.def.redraw(sec.arg);
}
// Live-refresh the labels of every rendered transaction that takes its display name from a
// budget line being renamed — the rows whose own description is blank. Also repoints their
// Description placeholder, which shows the same inherited name.
function patchLinkedTransactionNames(item){
  var container = document.getElementById("transactionsTable");
  if(!container || !item || !item.id) return;
  container.querySelectorAll(".m-row[data-section='tx']").forEach(function(row){
    var t = state.transactions[Number(row.getAttribute("data-index"))];
    if(!t || t.linkedExpenseId !== item.id) return;
    // A closed row's form is kept as text until it opens (v3.108.0, lib/ledger-table.js) — patch it there.
    var whatField = row.querySelector(".tx-what");
    if(whatField) whatField.placeholder = item.what || "Optional note";
    else editRowEditSource(row, function(form){ var f = form.querySelector(".tx-what"); if(f) f.setAttribute("placeholder", item.what || "Optional note"); });
    if((t.what || "").trim()) return;
    var nameEl = row.querySelector(".m-row-name");
    if(nameEl) nameEl.textContent = transactionDisplayName(t, budgetLineItems());
    var subEl = row.querySelector(".m-row-sub");
    if(subEl) subEl.innerHTML = transactionSummaryText(t);
  });
}
// "Does a row in this section appear in the Budget tab's list?" — which is what decides whether
// an edit has to keep #sharedGroups in step, not which page the edit was made from. An IP's
// costs are editable from either end (its Properties card, or the budget list), and both write
// to the same p.expenses array, so both need the same follow-up either way.
function isBudgetListSection(section){
  var sec = sectionOf(section);
  return !!(sec && sec.def.inBudget && sec.def.inBudget(sec.arg));
}
// ---------------- Event wiring ----------------
// #263: what each number field in a row's editor allows. A field that doesn't read keeps its draft, shows why and
// saves nothing; readField returns the reading, or null when there's nothing to save.
var RULES = {
  amount: { empty: "Enter an amount — 0 if there isn't one." },
  sacrifice: { empty: "Enter how much — 0 for none." },
  deductShare: { empty: "Enter the claimable share, from 0 to 100%.", min: 0, max: 100, range: "The claimable share is from 0 to 100%." }
};
function readField(input, rule){
  var r = readNumberField(input.value, Object.assign({ badInput: !!(input.validity && input.validity.badInput) }, rule));
  return markField(input, r) ? r : null;
}
// Closing a row is cancelling what couldn't be saved: a field left invalid shows its saved value again (the item's,
// not the value it was first drawn with — a valid edit earlier in this sitting may have moved it) and loses its message.
// Made on first use, not as a module-level literal: a page module that registers its fields (defineSavedValue) can run
// before this one does in the import cycle, when a `var` here would still be undefined.
var SAVED_VALUE;
function savedValues(){
  if(!SAVED_VALUE) SAVED_VALUE = {
    "f-amount": function(it){ return it.amount; },
    "f-expectedspend": function(it){ return it.expectedSpend; },
    "f-sacrificevalue": function(it){ return it.sacrificeValue; },
    "f-deductpct": function(it){ return it.deductiblePct == null ? 100 : it.deductiblePct; }
  };
  return SAVED_VALUE;
}
// Another page's row editor (Investments' holdings, lots, payouts…) registers its own fields' saved values here, so
// closing one of its rows cancels a draft the same way. get(item, input) — the input, for a field inside a list (a
// lot, a payout) that its data-* attributes locate.
export function defineSavedValue(cls, get){ savedValues()[cls] = get; }
function restoreInvalidFields(row, item){
  row.querySelectorAll('[aria-invalid="true"]').forEach(function(input){
    var saved = savedValues();
    Object.keys(saved).forEach(function(cls){
      if(!input.classList.contains(cls)) return;
      var v = item ? saved[cls](item, input) : null;
      input.value = v == null ? "" : v;
      // This is the saved baseline after cancellation, not a draft. The pending-work
      // tracker compares defaultValue, which may predate valid edits in this sitting.
      input.defaultValue = input.value;
      markField(input, { ok: true });
    });
  });
}
let pendingLedgerEdit = null, ledgerTimer;
const EDITOR_VIEWS = ["incomeGroups", "sharedGroups", "homeBody", "properties", "transactions"];

export function flushLedgerEdits(render = true){
  if(!pendingLedgerEdit) return false;
  const edit = pendingLedgerEdit;
  pendingLedgerEdit = null;
  clearTimeout(ledgerTimer);
  finishLedgerEdit(edit, render);
  return true;
}

function onLedgerInput(e){
  var tr = e.target.closest("[data-section]");
  if(!tr) return;
  if(pendingLedgerEdit && pendingLedgerEdit.e.target !== e.target) flushLedgerEdits();
  var section = tr.getAttribute("data-section");
  var idx = Number(tr.getAttribute("data-index"));
  var arr = getArrayForSection(section);
  if(!arr) return;
  var sec = sectionOf(section);
  var item = arr[idx];
  if(!item) return;
  var structural = false;
  // A deduction edit changes somebody's taxable income, which changes their net income row, which
  // changes every total on every page. Flagged here and acted on below rather than calling the
  // tax re-render from three separate branches.
  var taxDeductionsChanged = false;
  if(e.target.classList.contains("f-what")){
    if(item.what === e.target.value) return;
    item.what = e.target.value;
    var nameEl = tr.querySelector(".m-row-name");
    if(nameEl) nameEl.textContent = item.what;
  }
  else if(e.target.classList.contains("f-account")) item.account = e.target.value;
  // A line that changes card (Essentials, Lifestyle, Set aside) takes its card open with it — the editor being typed
  // into would otherwise vanish into a collapsed card.
  else if(e.target.classList.contains("f-class")){ item.classification = e.target.value; if(isBudgetListSection(section)){ structural = true; revealBudgetLine(item.id); } }
  // Not structural: category is a reporting dimension, so it changes both by-category charts
  // but never which card this row sits in — no need to rebuild the list around it.
  else if(e.target.classList.contains("f-category")){ item.category = e.target.value; }
  // v3.164.0 (item 194): which part of the flexible view a line counts in — blank is the app's guess.
  else if(e.target.classList.contains("f-flexkind")){ if(e.target.value) item.flexKind = e.target.value; else delete item.flexKind; if(state.budgetGroupBy === "flex") structural = true; }
  else if(e.target.classList.contains("f-freq")){
    if(item.freq !== e.target.value){ delete item.usageBasis; delete item.usageOnce; if(tr.querySelector(".f-usage-estimate")) structural = true; }
    item.freq = e.target.value;
    // Income only (freqRebuilds): which pay-schedule field the row offers is chosen by the frequency
    // (a weekday for Weekly, an anchor date for Fortnightly, a day of the month otherwise), so changing
    // it has to rebuild the row. Everywhere else a frequency change is still just a number change
    // and a re-render would needlessly tear down whatever row is being edited.
    if(sec.def.freqRebuilds) structural = true;
  }
  // #263: an amount is saved only when it reads — cleared to retype, or not a number, it stays as it was and says
  // why, instead of becoming $0. A negative is allowed, as before (docs/design/validation.md).
  else if(e.target.classList.contains("f-amount")){ var amountRead = readField(e.target, RULES.amount); if(!amountRead || item.amount === amountRead.value) return; item.amount = amountRead.value; }
  else if(e.target.classList.contains("f-expectedspend")){
    if(!supportsExpectedSpend(item)) return;
    const result = readField(e.target, { min: 0, max: Number(item.amount), range: "Enter an amount from zero up to the budget amount." });
    if(!result || (item.expectedSpend ?? null) === result.value) return;
    delete item.usageBasis; delete item.usageOnce;
    const basis = tr.querySelector("[data-usage-basis]");
    if(basis) basis.hidden = true;
    if(result.value == null) delete item.expectedSpend; else item.expectedSpend = result.value;
  }
  else if(e.target.classList.contains("f-person")){ item.person = e.target.value; structural = true; }
  else if(e.target.classList.contains("f-incometype")){ item.incomeType = e.target.value; structural = true; }
  else if(e.target.classList.contains("f-paid-with-salary")){ item.paidWithSalary = e.target.checked; structural = true; }
  else if(e.target.classList.contains("f-superincluded")){ item.superMode = e.target.value; }
  else if(e.target.classList.contains("f-sacrificemode")){ item.sacrificeMode = sacrificeLabelToMode(e.target.value); structural = true; }
  else if(e.target.classList.contains("f-sacrificevalue")){ var sacrificeRead = readField(e.target, RULES.sacrifice); if(!sacrificeRead) return; item.sacrificeValue = sacrificeRead.value; }
  // The pay schedule: one of these per row, whichever the frequency calls for. structural,
  // because the row's "Next pay …" sub-line is derived from it and has to be re-rendered.
  else if(e.target.classList.contains("f-variable")){ item.variable=e.target.value==="variable"; structural=true; }
  else if(e.target.classList.contains("f-payday")){ item.payDay = e.target.value === "last" ? "last" : (e.target.value ? Number(e.target.value) : null); structural = true; }
  else if(e.target.classList.contains("f-payweekday")){ item.payWeekday = e.target.value === "" ? null : Number(e.target.value); structural = true; }
  else if(e.target.classList.contains("f-payanchor")){ item.payAnchor = e.target.value || ""; structural = true; }
  else if(e.target.classList.contains("f-irregular")){
    // A checkbox ("No fixed timing", income and property rows) or, on the Budget, "When it's spent".
    item.irregular = e.target.type === "checkbox" ? e.target.checked : e.target.value === "setaside";
    var potField = tr.querySelector(".f-potstart-field");
    if(potField) potField.hidden = !item.irregular;
    // On the Budget a set-aside line has its own card (Essentials & Lifestyle grouping).
    if(e.target.type !== "checkbox" && isBudgetListSection(section) && (state.budgetGroupBy || "type") === "type"){ structural = true; revealBudgetLine(item.id); }
    // "Budget year" only means anything for a reserve line, so it lives behind this checkbox —
    // revealed in place rather than by re-rendering the row, which would close the editor the
    // user is standing in. (.m-edit-field sets no `display` of its own, so plain [hidden] works
    // here — see the CSS gotcha in CLAUDE.md for when it wouldn't.)
    var reserveField = tr.querySelector(".f-reserveyear-field");
    if(reserveField) reserveField.hidden = !item.irregular;
  }
  // What a set-aside line's pot holds today (calc/budgetsplit.js potFor). Blank: it starts empty again.
  else if(e.target.classList.contains("f-potstart")){
    if(!String(e.target.value).trim()){ delete item.potStart; delete item.potFrom; }
    else { var potRead = readField(e.target, RULES.amount); if(!potRead) return; item.potStart = potRead.value; item.potFrom = localDateStr(); }
  }
  // structural: the collapsed row carries an "Ends …" note derived from this, and on the budget
  // pages an ended line is excluded from the projection — both need the row rebuilt, not patched.
  else if(e.target.classList.contains("f-startdate")){ item.startDate = e.target.value || ""; structural = true; taxDeductionsChanged = !!item.deductible; }
  else if(e.target.classList.contains("f-enddate")){ item.endDate = e.target.value || ""; structural = true; }
  // Deduction fields. structural on the flag only: ticking it reveals the share/person fields,
  // which are already in the DOM hidden — revealed in place rather than by re-rendering the row
  // out from under the user, same as the "no fixed timing" checkbox below.
  else if(e.target.classList.contains("f-deductible")){
    item.deductible = e.target.checked;
    tr.querySelectorAll(".f-deduct-extra").forEach(function(el){ el.hidden = !e.target.checked; });
    syncClaimFields(tr, item);
    taxDeductionsChanged = true;
  }
  // #263: outside 0–100%, or blank, is said and not saved — it was clamped (150 → 100) or zeroed (blank → 0%).
  else if(e.target.classList.contains("f-deductpct")){ var shareRead = readField(e.target, RULES.deductShare); if(!shareRead) return; item.deductiblePct = shareRead.value; taxDeductionsChanged = true; }
  else if(e.target.classList.contains("f-deductperson")){
    // "property:<id>" claims the line against an investment property instead (v3.45.0).
    var claimVal = e.target.value || "";
    if(claimVal.indexOf("property:") === 0){ item.claimProperty = claimVal.slice(9); item.deductiblePerson = ""; }
    else { item.claimProperty = ""; item.deductiblePerson = claimVal; }
    syncClaimFields(tr, item);
    taxDeductionsChanged = true;
  }
  else if(e.target.classList.contains("f-rentline")){ item.rentLine = e.target.value; taxDeductionsChanged = true; }
  else if(e.target.classList.contains("f-deductlabel")){ item.deductionLabel = e.target.value; taxDeductionsChanged = true; }
  else if(e.target.classList.contains("f-deductfrom")){ item.deductibleFrom = e.target.value || ""; taxDeductionsChanged = true; }
  else if(e.target.classList.contains("f-deductuntil")){ item.deductibleUntil = e.target.value || ""; taxDeductionsChanged = true; }
  else if(e.target.classList.contains("f-duemonth")) item.dueMonth = e.target.value ? Number(e.target.value) : null;
  else if(e.target.classList.contains("f-dueday")){ var dd = parseInt(e.target.value, 10); item.dueDay = dd >= 1 && dd <= 31 ? dd : null; }
  else if(e.target.classList.contains("f-reserveyear")) item.reserveYear = e.target.value;
  else return;

  const expectedField = tr.querySelector(".f-expectedspend-field");
  if(expectedField) expectedField.hidden = !supportsExpectedSpend(item);
  const usage = tr.querySelector(".f-usage-estimate");
  if(usage) usage.hidden = !supportsExpectedSpend(item);

  if(e.target.classList.contains("f-amount") || e.target.classList.contains("f-freq")){
    // Scenario-resolved, matching what the renderer puts there — otherwise editing the default
    // on an overridden row would overwrite the headline with a figure this scenario doesn't pay.
    var p = periodsOf(resolveSharedAmount(item, currentScenario()), item.freq);
    var modernAmt = tr.querySelector('[data-computed="amt"]');
    if(modernAmt) modernAmt.textContent = fmtCurrency2.format(p.monthly) + "/mo";
  }
  const edit = { e, sec, section, item, structural, taxDeductionsChanged };
  if(!structural && e.type === "input" && e.target.matches('input[type="text"], input[type="number"]')){
    pendingLedgerEdit = edit;
    clearTimeout(ledgerTimer);
    ledgerTimer = setTimeout(flushLedgerEdits, 180);
    return;
  }
  pendingLedgerEdit = null;
  clearTimeout(ledgerTimer);
  finishLedgerEdit(edit, true);
}

function finishLedgerEdit({ e, sec, section, item, structural, taxDeductionsChanged }, render){
  const keys = [sec.def.ledgerKey || sec.kind];
  if((taxDeductionsChanged || sec.def.taxes) && !keys.includes("income")) keys.push("income");
  if(render && sec.def.beforeRecalc) sec.def.beforeRecalc(sec.arg, e);

  recalcComputedItems();
  if(!render){ commit(keys, { views:{ deferAll:true } }); return; }
  if(taxDeductionsChanged){
    // recalcComputedItems() above has already rebuilt the synthetic net-income rows from the new
    // taxable income; these repaint the Tax & super card and the Income list that show them.
    renderTaxSuper();
    patchSyntheticIncomeRows();
    patchIncomeGroupTotals();
  }

  if(sec.def.afterEdit){
    sec.def.afterEdit(sec.arg, { e: e, item: item, structural: structural });
  } else if(isBudgetListSection(section) && structural){
    rerenderTableFor(section);
  } else if(isBudgetListSection(section)){
    patchSharedGroupTotals();
    // A transaction logged against this budget line with no description of its own is listed
    // under the line's name (transactionDisplayName), so renaming the line has to move those
    // labels too. Patched in place rather than re-rendering #transactionsTable, since this
    // fires on every keystroke of the rename.
    if(e.target.classList.contains("f-what")) patchLinkedTransactionNames(item);
    if(e.target.classList.contains("f-category")){
      budgetRegroupPending = true;
      // Recategorising a line from the row editor can change which groups exist and what the
      // composition bar shows — but only when the list is grouped by category, and a full
      // renderSharedGroups() there would rebuild the very row the <select> lives in, closing the open
      // modal mid-edit. So the list is left alone until the row is closed; the Spending tab's chart
      // (rendered separately) still updates immediately.
      renderBudgetGroupByToggle();
      renderActualVsPlannedPanel();
    }
    // Toggling "irregular" moves this item between the regular monthly rows and the
    // year-to-date reserve section below on the same page — worth a live refresh rather than
    // waiting for whatever next unrelated action happens to re-render the panel.
    if(e.target.classList.contains("f-irregular")) renderActualVsPlannedPanel();
    // Changing which twelve months a reserve is measured over changes its numbers immediately —
    // and it's the one edit whose whole point is the figure on the panel below.
    if(e.target.classList.contains("f-reserveyear")) renderActualVsPlannedPanel();
  }
  if(sec.def.afterAnyEdit) sec.def.afterAnyEdit(sec.arg);

  // The editor and the related lists above are patched in place. Let the commit refresh
  // other views, and redraw those lists on the next navigation.
  if(sec.def.homeTotals) renderHomeBodyTotalsOnly();
  renderProjectionsWhenSeen();
  if(sec.def.taxes) renderTaxSuper();
  commit(keys, { views:{ preserve:EDITOR_VIEWS } });
}
function onLedgerClick(e){
  // A page's own buttons inside its rows (Income's breakdown and "Record a pay change", a line's scenario
  // override) — registered by the page (lib/sections.js, defineRowAction), tried in the order registered.
  if(runRowAction(e)) return;
  const usageButton = e.target.closest("[data-apply-usage]");
  if(usageButton){
    const row = usageButton.closest(".m-row");
    const item = getArrayForSection(row.dataset.section)?.[Number(row.dataset.index)];
    const quantity = row.querySelector(".f-usagequantity");
    if(!item || !quantity) return;
    const read = readField(quantity, { empty:"Enter the number you expect, or 0 if none.", min:0, range:"Enter zero or more." });
    if(!read) return;
    const estimate = estimateFromUsage(item, read.value);
    if(estimate == null || estimate > Number(item.amount)){
      markField(quantity, { ok:false, message:"This estimate is above the budget. Lower the quantity or raise the budget first." });
      return;
    }
    const expected = row.querySelector(".f-expectedspend");
    const once = usageButton.dataset.applyUsage === "once";
    if(once && !["Weekly","Fortnightly","Monthly"].includes(item.freq)) return;
    if(!once){
      item.expectedSpend = estimate;
      expected.value = estimate.toFixed(2);
      markField(expected, { ok:true });
    }
    item[once ? "usageOnce" : "usageBasis"] = { kind:item.pipCost.kind, price:item.pipCost.amount, quantity:read.value, freq:item.freq,
      ...(once ? { month:localDateStr().slice(0, 7) } : {}) };
    const basis = row.querySelector("[data-usage-basis]");
    basis.hidden = false;
    basis.textContent = usageBasisText(item);
    finishLedgerEdit({ e, sec:sectionOf(row.dataset.section), section:row.dataset.section, item }, true);
    expected.focus();
    return;
  }
  var logBtn2 = e.target.closest("[data-log]");
  if(logBtn2){
    var lparts = logBtn2.getAttribute("data-log").split(":");
    var lsection = lparts.length > 2 ? lparts[0] + ":" + lparts[1] : lparts[0];
    var lidx = Number(lparts[lparts.length - 1]);
    var larr = getArrayForSection(lsection);
    var litem = larr && larr[lidx];
    if(litem){
      var dateInput = logBtn2.previousElementSibling;
      var logDate = (dateInput && dateInput.classList.contains("log-date") && dateInput.value) || undefined;
      if(!Array.isArray(litem.history)) litem.history = [];
      var ldate = appendHistorySnapshot(litem.history, Number(litem.amount) || 0, logDate);
      rerenderTableFor(lsection);
      renderProjectionsWhenSeen();
      persist();
      showToast("Logged " + fmtCurrency0.format(Number(litem.amount) || 0) + " for " + litem.what + " (" + ldate + ")");
    }
    return;
  }
  var del = e.target.closest("[data-del]");
  if(del){
    var parts = del.getAttribute("data-del").split(":");
    var section = parts.length > 2 ? parts[0] + ":" + parts[1] : parts[0];
    var idx = Number(parts[parts.length - 1]);
    var arr = getArrayForSection(section);
    if(arr && arr.length > 0){
      var removedItem = arr[idx];
      var removedWhat = removedItem && removedItem.what ? removedItem.what : "Item";
      arr.splice(idx, 1);
      // ST-2: a rule pointing at this line would otherwise keep filing next month's spend
      // against a line that no longer exists. Pruned against every scenario's lines, so a
      // rule pointing at another scenario's rent line is not wrongly downgraded; the
      // snapshot below puts the rules back if the delete is undone.
      var rulesBefore = null;
      if(isBudgetListSection(section)){
        rulesBefore = (state.importRules || []).map(function(r){ return Object.assign({}, r); });
        replaceRules(state.importRules, pruneRules(state.importRules, budgetLineItemsEverywhere()));
      }
      refreshAfterLedgerChange(section);
      showUndoToast('Deleted "' + removedWhat + '"', function(){
        var arrNow = getArrayForSection(section);
        if(!arrNow) return;
        arrNow.splice(Math.min(idx, arrNow.length), 0, removedItem);
        if(rulesBefore) replaceRules(state.importRules, rulesBefore);
        refreshAfterLedgerChange(section);
      });
    }
  }
}
function refreshAfterLedgerChange(section){
  recalcComputedItems();
  rerenderTableFor(section);
  var sec = sectionOf(section);
  if(sec && sec.def.afterRemove) sec.def.afterRemove(sec.arg);
  redraw(isBudgetListSection(section) ? ["cards", "detail", "budgetSplit"] : ["cards", "detail"]); renderTotals(); renderHomeBodyTotalsOnly();
  renderProjectionsWhenSeen();
  persist();
}
// section+index does NOT identify a row uniquely across the document: the same underlying row
// can be rendered on two pages at once. The active scenario's housing appears both in the
// Scenarios block and in the Expenses page's budget list, and an investment property's costs
// appear both on its Properties card and in that same list — by design, since both ends edit
// the one array. #page-expenses comes first in index.html, so a document-wide lookup always
// returned the budget-list copy, and closing a housing row opened on the Scenarios page cleared
// "open" off a row that didn't have it while the one actually on screen stayed open forever
// (with activeModernRow then null, no further tap could close it either). So the search is
// scoped to the container the row was opened in.
function containerIdForRow(row){
  // Nearest id-bearing ancestor: every wired container has one ("homeBody", "sharedGroups",
  // "propertiesBody"…), and an inner wrapper that has one too (e.g. "propExpRows_<id>") only
  // scopes tighter, which is just as correct.
  var el = row && row.parentElement;
  while(el && !el.id) el = el.parentElement;
  return el ? el.id : null;
}
// Looked up fresh by data-section/data-index rather than a cached element reference — an
// action taken *while* a row is open (e.g. the "Log" button inside a shared expense's edit
// panel) can trigger a full re-render of that row's container (renderSharedGroups() and
// friends replace the whole innerHTML), which detaches the original element from the document
// even though openState still says it's open, so the freshly-rendered replacement row also
// renders with the "open" class. A cached reference to the old, now-detached node would have
// its "open" class removed with no visible effect, permanently stranding the new node open and
// (since activeModernRow then goes stale/null) un-closeable by any further tap. The container is
// re-resolved by id for the same reason — a render one level up (renderProperties() rebuilding
// #propertiesBody) can replace the wrapper element itself, not just its contents.
function findModernRowElement(section, idx, containerId){
  var scope = (containerId && document.getElementById(containerId)) || document;
  return scope.querySelector('.m-row[data-section="' + CSS.escape(section) + '"][data-index="' + CSS.escape(String(idx)) + '"]');
}
// Pure DOM/state cleanup, no history involved — used both as the overlay's close callback (the
// entry's already gone by the time the popstate handler calls this) and internally when
// swapping directly from one open row to another (see openModernRow's switchingRow case), where
// touching history would mean an async round-trip through popstate for what should be an
// instant swap.
// Removes a row created by "+ Add" and then closed untouched (see closeActiveModernRowUI) —
// the same splice-and-refresh every Delete button already does, minus the undo toast, since
// from the user's own side nothing was ever really added.
//
// Guarded by identity, not just bounds: if the row was instead removed by an explicit tap on its
// own Delete button (which doesn't itself close the modal — see the [data-del]/[data-asset-del]
// handlers), `activeModernRow.freshItem` is a detached object no longer in `arr` at all, and a
// later Escape/backdrop-close reaching this function must not splice out whatever now happens to
// sit at the old index.
function discardUneditedRow(section, idx, freshItem){
  // A section whose rows the generic edit code leaves alone (an asset, a loan, a transaction) still says where
  // its rows are for this (discardRows), and redraws itself (discard) instead of the shared refresh.
  var sec = sectionOf(section);
  var arr = sec && sec.def.discardRows ? sec.def.discardRows(sec.arg) : getArrayForSection(section);
  if(!arr || idx < 0 || idx >= arr.length || arr[idx] !== freshItem) return;
  arr.splice(idx, 1);
  if(sec && sec.def.discard){ sec.def.discard(sec.arg); return; }
  refreshAfterLedgerChange(section);
}
var activeRowModal = null, lastRowOpener = null;
function rememberRowOpener(target){
  var id = target.id, parent = target.closest("[id]"), parentId = parent && parent.id;
  var attrs = Array.from(target.attributes).filter(function(a){ return a.name.indexOf("data-") === 0; }).map(function(a){ return [a.name, a.value]; });
  return function(){
    if(target.isConnected) return target;
    if(id) return document.getElementById(id);
    var scope = parentId && document.getElementById(parentId) || document;
    return attrs.length ? Array.from(scope.querySelectorAll(target.tagName.toLowerCase())).find(function(el){
      return el.getClientRects().length && attrs.every(function(a){ return el.getAttribute(a[0]) === a[1]; });
    }) : null;
  };
}
function closeActiveModernRowUI(){
  flushLedgerEdits();
  if(!activeModernRow) return;
  var modal = activeRowModal; activeRowModal = null;
  if(modal) modal.release();
  var row = findModernRowElement(activeModernRow.section, activeModernRow.idx, activeModernRow.containerId);
  if(row){
    row.classList.remove("open");
    // A kind the generic edit code leaves alone (an asset) still says where its rows are, through discardRows.
    var closingSec = sectionOf(activeModernRow.section);
    var rowsOf = getArrayForSection(activeModernRow.section) || (closingSec && closingSec.def.discardRows ? closingSec.def.discardRows(closingSec.arg) : null);
    restoreInvalidFields(row, rowsOf && rowsOf[activeModernRow.idx]);
  }
  activeModernRow.openState[activeModernRow.key] = false;
  var wasBudgetRow = isBudgetListSection(activeModernRow.section);
  // A row opened straight from "+ Add" (see openNewRowModal) carries the item it just created
  // and a snapshot taken the instant it was pushed. Closing it — Done, tapping away, Escape, the
  // backdrop, the back button, or switching straight to another row — without a single field
  // having changed means the tap was accidental or abandoned, so it's discarded here rather than
  // left behind as a "New item"/$0 record nobody asked for. Comparing against the *current*
  // object (not a "was anything ever typed" flag) also means typing something and then
  // undoing it back to the same defaults still discards — which is correct, since nothing about
  // the row actually differs from one nobody touched.
  var discardSection = null, discardIdx = -1, discardItem = null;
  if(activeModernRow.freshItem && JSON.stringify(activeModernRow.freshItem) === activeModernRow.freshSnapshot){
    discardSection = activeModernRow.section;
    discardIdx = Number(activeModernRow.idx);
    discardItem = activeModernRow.freshItem;
  }
  activeModernRow = null;
  if(discardSection){ discardUneditedRow(discardSection, discardIdx, discardItem); if(modal) modal.restoreFocus(); return; }
  // Recategorising is the one edit whose effect can't be patched in place: grouped by category
  // it moves the row into a different card, which means rebuilding the list — and doing that
  // while the modal is open would tear the row out from under the person editing it. So it's
  // deferred to here, the moment the modal closes.
  if(wasBudgetRow && budgetRegroupPending){ budgetRegroupPending = false; renderSharedGroups(); }
  if(modal) modal.restoreFocus();
}
// The row controls and native dialog share the editor's history close path.
function closeActiveModernRow(){
  if(!activeModernRow) return;
  requestCloseActiveOverlay();
}
// Exported to module scope (not just wireModernRowToggle's closure) so every "+Add" handler
// below can open the row it just created as a modal immediately — matching a native app's
// "tap + → the new entry's fields are already in front of you" flow, instead of silently
// appending a collapsed row somewhere in the list that has to be found and tapped first.
//
// autoFocus is only ever true for that "+Add" flow (see openNewRowModal below) — focusing a
// text input on a phone immediately raises the on-screen keyboard, which is exactly what you
// want the instant a blank "New item" field appears in front of you, but is an unwanted
// surprise every time you tap an *existing* row just to glance at or adjust one of its fields.
// Plain taps route through wireModernRowToggle's click handler below, which never passes it.
//
// freshItem is likewise only ever passed by the "+Add" flow — the object just pushed into its
// array, so closeActiveModernRowUI can tell an abandoned add from an ordinary look-and-close on
// a row that already had real data in it (see discardUneditedRow).
function openModernRow(row, openState, key, autoFocus, freshItem){
  var opener = document.activeElement;
  // Swapping directly from one open row to another re-uses the same history entry (replaceState)
  // rather than stacking a second one — the back button should undo "a row was open" once, not
  // once per row visited on the way to this one.
  // Compared on container as well as key: the two copies of a housing row share a section, an
  // index and therefore a key, but are separate rows on separate pages with separate open-state
  // maps — treating a tap on one as "the same row" as the other would leave the first open.
  var containerId = containerIdForRow(row);
  var switchingRow = !!activeModernRow && (activeModernRow.key !== key || activeModernRow.containerId !== containerId);
  if(switchingRow) closeActiveModernRowUI();
  materializeRowEdit(row);
  row.classList.add("open");
  // .is-entering is what actually carries the slide-in/fade-in animation (see ledger.css) — a
  // transient marker so a container re-render that recreates an already-open row doesn't replay
  // the entrance and read as a whole new page opening. The timeout is a fallback for the case
  // where no animation runs at all (reduced motion, or the row being detached mid-animation),
  // since animationend would then never fire and the class would stick around for the next open.
  row.classList.add("is-entering");
  var clearEntering = function(){ row.classList.remove("is-entering"); };
  row.addEventListener("animationend", clearEntering, { once: true });
  setTimeout(clearEntering, 400);
  openState[key] = true;
  activeModernRow = {
    section: row.getAttribute("data-section"), idx: row.getAttribute("data-index"), openState: openState, key: key, containerId: containerId,
    freshItem: freshItem || null,
    // Taken here, not at push time — a fresh row can pick up a computed default (a vehicle's
    // recalcComputedItems() stamps computed:false onto it) between being pushed and being opened,
    // and the snapshot has to reflect the state the row is actually shown in, not the bare literal
    // it was created with, or that stamp alone would read as "touched" on every unedited close.
    freshSnapshot: freshItem ? JSON.stringify(freshItem) : null
  };
  pushActiveOverlay(closeActiveModernRowUI, switchingRow);
  var opened = activeModernRow, restoreOpener = lastRowOpener;
  var lineId = row.getAttribute("data-line-id");
  function recordAtIndex(){
    var sec = sectionOf(opened.section);
    var arr = sec && (sec.def.rows ? sec.def.rows(sec.arg) : sec.def.discardRows ? sec.def.discardRows(sec.arg) : null);
    return arr && arr[opened.idx];
  }
  var record = recordAtIndex();
  activeRowModal = rowModal(function(){
    var current = findModernRowElement(opened.section, opened.idx, opened.containerId);
    if(lineId) return current && current.getAttribute("data-line-id") === lineId ? current : null;
    // Some older/property rows are positional. Do not turn the next record into
    // the editor after deletion. Stable record ids still survive a tab adoption.
    var now = recordAtIndex();
    return current && (!record || now === record || record.id && now && now.id === record.id) ? current : null;
  }, function(){
    if(autoFocus && restoreOpener){ var remembered = restoreOpener(); if(remembered) return remembered; }
    if(autoFocus && opener && opener !== document.body && opener.isConnected && !row.contains(opener)) return opener;
    if(autoFocus){
      var add = Array.from(document.querySelectorAll("[data-add]")).find(function(el){ return el.getAttribute("data-add") === opened.section && el.getClientRects().length; });
      if(add) return add;
    }
    var container = document.getElementById(opened.containerId);
    var current = container && lineId ? container.querySelector('[data-line-id="' + CSS.escape(lineId) + '"]') : findModernRowElement(opened.section, opened.idx, opened.containerId);
    if(opener?.matches("[data-tx-actions]") && current) return current.querySelector("[data-tx-actions]");
    return current && current.querySelector("[data-row-toggle]") || container && container.querySelector("[data-add], [data-row-toggle]");
  }, closeActiveModernRow);
  if(!autoFocus) return;
  var firstField = row.querySelector(".m-row-edit input, .m-row-edit select");
  if(firstField){
    // Desktop can type over the default name immediately. The row dialog already owns focus on touch.
    focusOnOpen(firstField, null, { select:firstField.tagName === "INPUT" && /^New /.test(firstField.value) });
  }
}
function wireModernRowToggle(containerId, openState){
  var container = document.getElementById(containerId);
  if(!container) return;
  container.addEventListener("click", function(e){
    var toggle = e.target.closest("[data-row-toggle]");
    // A summary with separate Details and Edit controls still opens the editor from its background.
    var summary = e.target.closest(".share-row-summary");
    if(!toggle && summary && !e.target.closest("button")) toggle = summary.querySelector("[data-row-toggle]");
    if(!toggle) return;
    var row = toggle.closest(".m-row");
    if(!row) return;
    // Keyed by section+index, not index alone — a bare index would collide once the same
    // container can hold rows from more than one entity (e.g. Properties, where each
    // property's income/expenses are separately-indexed arrays sharing one open-state map).
    var key = row.getAttribute("data-section") + ":" + row.getAttribute("data-index");
    if(!row.classList.contains("open")){ openModernRow(row, openState, key); return; }
    // Safety net, not the fix for anything in particular: a row that renders "open" while
    // activeModernRow is null has no close path at all — closeActiveModernRow() early-returns
    // and the modal is stuck with no way out but a reload, which on a phone reads as the app
    // having crashed. If tracking and the DOM ever disagree again, believe the DOM.
    if(!activeModernRow){
      row.classList.remove("open");
      openState[key] = false;
      return;
    }
    closeActiveModernRow();
  });
  container.addEventListener("keydown", function(e){
    if(e.key !== "Enter" && e.key !== " ") return;
    var toggle = e.target.closest("[data-row-toggle]");
    if(!toggle || toggle.tagName === "BUTTON") return;
    e.preventDefault();
    toggle.click();
  });
}
// Finds the row a just-pushed item rendered as and opens it as a modal immediately — matching
// a native app's "tap + → the new entry's fields are already in front of you" flow, instead of
// silently appending a collapsed row somewhere in the list that has to be found and tapped first.
//
// item is that same just-pushed object, threaded through to openModernRow so an accidental or
// abandoned "+Add" tap doesn't leave a "New item"/$0 row behind — see discardUneditedRow.
function openNewRowModal(containerId, section, idx, openState, item){
  var container = document.getElementById(containerId);
  var row = container && container.querySelector('[data-section="' + CSS.escape(section) + '"][data-index="' + idx + '"]');
  if(row) openModernRow(row, openState, section + ":" + idx, true, item);
}

export function wireLedgerEdits(){
  onPendingWork(() => !!pendingLedgerEdit);
  onStateReplaced(() => { pendingLedgerEdit = null; clearTimeout(ledgerTimer); });
  document.addEventListener("focusout", e => {
    if(pendingLedgerEdit?.e.target === e.target) flushLedgerEdits();
  }, true);
  document.addEventListener("keydown", e => {
    if(e.key === "Enter" && !e.isComposing && pendingLedgerEdit?.e.target === e.target) flushLedgerEdits();
  }, true);
  document.addEventListener("visibilitychange", () => {
    if(document.visibilityState === "hidden") flushLedgerEdits();
  });
  window.addEventListener("beforeunload", e => {
    if(flushLedgerEdits(false) && (storageWriteProblem || hasTabSaveConflict())){
      e.preventDefault();
      e.returnValue = "";
    }
  });
  window.addEventListener("pagehide", () => flushLedgerEdits(false));
  document.addEventListener("input", function(e){
    if(e.target.tagName !== "SELECT" && (e.target.closest("table.ledger-table") || e.target.closest(".m-rows"))) onLedgerInput(e);
  });
  // #263: a comma typed in a number field is dropped by the browser ("1,5" reads as 15). It can't be read as a
  // decimal here — "1,250" is a thousands separator — so say so while the field has focus, and let the person see
  // the figure it became.
  document.addEventListener("keydown", function(e){
    var t = e.target;
    // November 2026: a money field (lib/field.js) keeps a comma — as a thousands separator, so "1,5" is 15 there too.
    if(e.key !== "," || !t.matches || !t.matches('input[type="number"], input[data-money]') || !(t.closest("table.ledger-table") || t.closest(".m-rows"))) return;
    var box = t.closest(".m-edit-field") || t.parentElement;
    if(!box || box.querySelector("[data-comma-note]")) return;
    var note = document.createElement("p");
    note.className = "field-help";
    note.setAttribute("data-comma-note", "");
    note.setAttribute("aria-live", "polite");
    note.textContent = t.hasAttribute("data-money") ? "A comma separates thousands (1,250) — for cents, use a full stop (1.50)." : "Commas are left out — for a decimal, use a full stop (1.5).";
    box.appendChild(note);
    t.addEventListener("blur", function(){ note.remove(); }, { once: true });
  });
  document.addEventListener("change", function(e){
    if((e.target.closest("table.ledger-table") || e.target.closest(".m-rows")) && (e.target.tagName === "SELECT")) onLedgerInput(e);
  });
  document.addEventListener("click", onLedgerClick);
}

export function wireRowEditors(){
  // An untouched Add is provisional: adoption would replace the object identity
  // needed to discard it. Once edited/saved it follows the ordinary idle-row rule.
  onPendingWork(function(){ return !!(activeModernRow && activeModernRow.freshItem && JSON.stringify(activeModernRow.freshItem) === activeModernRow.freshSnapshot); });
  // Capture before an Add handler redraws/removes its own button. Questions above
  // the editor must not replace that return address with their transient buttons.
  document.addEventListener("click", function(e){
    if(document.querySelector("dialog[open]")) return;
    var target = e.target.closest("button,[role=button],a[href]");
    if(target && !target.closest(".m-row.open")) lastRowOpener = rememberRowOpener(target);
  }, true);
  wireModernRowToggle("incomeGroups", modernIncomeRowOpen);
  wireModernRowToggle("sharedGroups", modernSharedRowOpen);
}

export function wireMoreRowEditors(){
  wireModernRowToggle("propertiesBody", modernPropRowOpen);
  wireModernRowToggle("homeBody", modernHomeRowOpen);
  ["Cash", "Shares", "Super", "Vehicle", "Other"].forEach(function(cat){
    wireModernRowToggle("assetsSub-" + cat, modernAssetRowOpen);
  });
}

export function wireAddButtons(){
  document.addEventListener("click", function(e){
    var addBtn = e.target.closest("[data-add]");
    if(!addBtn) return;
    // A scenario or a property after the colon is part of the section (qualified); anything else is a group to
    // file the new row under — a classification, a person, a category (lib/sections.js, parseAdd).
    var parsed = parseAdd(addBtn.getAttribute("data-add"));
    var sec = sectionOf(parsed.section);
    if(sec && sec.def.add && sec.def.add(parsed.group)) return;
    // November 2026: a budget line asks one question at a time — what it's for, how much and how often, the account.
    if(parsed.section === "shared"){ addExpenseByFlow(parsed.section, parsed.group, ""); return; }
    // December 2026: an income line asks one question at a time too — whose, pay or something else, what it's
    // called, how much and how often, super and sacrifice on pay. The person after the colon is whose it is
    // ("" on the household's own button); the flow can change it.
    if(parsed.section === "income"){ addIncomeByFlow(parsed.section, parsed.group); return; }
    // December 2026: a property cost asks one question at a time too — what it's for, how much and how often,
    // the account. The property after the colon is whose cost it is.
    if(parsed.section.indexOf("propexp:") === 0){ addPropertyCostByFlow(parsed.section); return; }
    addRow(parsed.section, parsed.group, "");
  });
  document.getElementById("incomeExportCsvBtn").addEventListener("click", exportIncomeCsv);
  document.getElementById("expenseExportCsvBtn").addEventListener("click", exportExpensesCsv);
  document.getElementById("assetsExportCsvBtn").addEventListener("click", exportAssetsCsv);
  document.getElementById("propertyLoansExportCsvBtn").addEventListener("click", exportPropertyLoansCsv);
}

// "+ Add" on a list: a new row with the generic defaults and the section's own, opened in its editor.
// `fields` (November 2026): what the add flow asked (addflowwiring.js) — the row is made with them and shown, not opened
// blank in its editor.
function addRow(section, groupValue, addCategory, fields){
  var arr = getArrayForSection(section);
  if(!arr) return;
  var sec = sectionOf(section);
  var newItem = { what:"New item", classification: sec.def.noClassification ? "" : (groupValue != null ? groupValue : "Needs"), category: addCategory || "", account:"", amount:0, freq:"Monthly" };
  if(sec.def.newRow) sec.def.newRow(newItem, groupValue);
  if(fields) Object.assign(newItem, fields);
  arr.push(newItem);
  var newIdx = arr.length - 1;
  rerenderTableFor(section);
  if(sec.def.editor && !fields) openNewRowModal(sec.def.editor.container, section, newIdx, sec.def.editor.openState, newItem);
  if(sec.def.afterAdd) sec.def.afterAdd(sec.arg);
  if(sec.def.homeTotals) renderHomeBodyTotalsOnly();
  renderCards(); renderDetail(); renderTotals();
  renderTaxSuper();
  renderProjectionOutputs();
  persist();
}

export function addExpenseByFlow(section, group, category){
  openAddFlow("expense", { category: category, onAdd: function(fields){ addRow(section, group, category, fields); } });
}

export function addIncomeByFlow(section, group){
  openAddFlow("income", { person: group || "", onAdd: function(fields){ addRow(section, group, "", fields); } });
}

export function addPropertyCostByFlow(section){
  var sec = sectionOf(section);
  var p = sec ? findProperty(sec.arg) : null;
  openAddFlow("cost", { propertyId: sec ? sec.arg : "", propertyName: p ? p.what : "Property", propertyKind: p ? p.kind : "",
    onAdd: function(fields){ addRow(section, null, "", fields); } });
}
export { addRow, closeActiveModernRow, findProperty, openNewRowModal, refreshAfterLedgerChange, rerenderTableFor, wireModernRowToggle };
