import { wireOffsetPlanner } from "./offsetplanner.js";
// ---------------- Investments, wired (v3.206.1, item 237) ----------------
//
// Investments' rows (assets, shares, super), debts, the Offsets tab, "Showing <person>", lots, payouts,
// statements and sales, share prices from a sheet or the price file, a broker's trades, the exchange rate and
// how the holdings compare with the market.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { applyTrades, parseTradeSheets } from "../calc/brokertrades.js";
import { recalcComputedItems, totalDebtsValue } from "../calc/engine.js";
import { parseCsvGrid } from "../calc/pricesheet.js";
import { decodeImportBytes, detectCsvDelimiter } from "../calc/importparse.js";
import { saleCapitalGain, lotsUnitsAvailable } from "../calc/tax.js";
import { exportSharesPriceTemplateCsv, copySharesPriceTemplateToClipboard, copyPriceSheetTemplate } from "../lib/backup.js";
import { fmtCurrency0, localDateStr } from "../lib/format.js";
import { readNumberField, markField, readInput as readIn } from "../lib/validate.js";
import { formatMoney } from "../lib/field.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { readXlsx } from "../lib/xlsx.js";
import { parseComposition } from "../calc/investments.js";
import { state, saveBatch, persist, commit, genId, normalizeShareAsset } from "../state.js";
import { purchaseDisplay, patchHoldingRow, patchVehicleRow, patchAssetCategoryTotals, renderNetWorthPanel, renderAssets, renderBenchmark, logAssetSnapshot, logDebtSnapshot, setUsdAudRate, patchSharesGlance, setAssetPersonFilter, renderAssetPersonFilter, renderAssetPersonSheet, assetPersonSheetOpen, setAssetPersonSheetOpen, setSharesGainFilter, setSharesSortMode, setSharesChangeWindow, setAllocationRange, setPortfolioRange, dividendNoteText, recordAssetSale, deleteAssetSale, renderAssetsSummary, assetPersonScopeNote, patchOffsetsRow, addAssetLot, syncAvgCostFromLots, lotsSectionHtml, lotsNoteText, addAssetStatement, statementsSectionHtml, payoutsSectionHtml, payoutsNoteText, addAssetPayout } from "./assets.js";
import { refreshAutoPrices, autoPricesResultText } from "./autoprices.js";
import { tradesUi, readTradesText, useParsedTrades, currentTradePlan, beginTradesRead, cancelTradesRead, failTradesRead, reparseTradesWithDateOrder, tradeHoldingKey, tradeReviewSignature } from "./brokertrades.js";
import { renderCards, renderDashboardStats, renderDetail, setProjectionReference, logNetWorthSnapshot } from "./dashboard.js";
import { patchIncomeGroupTotals, patchSyntheticIncomeRows, renderTaxSuper } from "./income.js";
import { bench, benchmarkCardHtml, targetMixCardHtml } from "./investreturn.js";
import { showPage } from "./nav.js";
import { wirePricePaste } from "./pricepaste.js";
import { refreshPriceSheet, priceSheetResultText, defaultBackfillFrom, priceSheetUi } from "./pricesheet.js";
import { renderProjectionOutputs } from "./projections.js";
import { patchPropertyCardComputed } from "./properties.js";
import { renderTotals, withUndo, renderAll, updatePersonSuggestions } from "./redraw.js";
import { findProperty, defineSavedValue } from "./rows.js";
import { recordLoanSnapshot } from "./taxwiring.js";
import { defineSection } from "../lib/sections.js";
import { openNewRowModal } from "./rows.js";
import { openAddFlow } from "./addflowwiring.js";
import { modernAssetRowOpen } from "./assets.js";
import { assetListUi, clearAssetListFilters } from "./assets.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";


// ---------------- Investments' lists, registered (v3.206.2, item 237b) ----------------
// "+ Add" on Investments makes its own rows (an asset, a holding, a vehicle), edited by their own handlers here;
// the generic row code only discards an untouched new one ("assets").
function addAssetRow(item, containerId){
  state.assets.push(item);
  renderAssets();
  openNewRowModal(containerId, "assets", state.assets.length - 1, modernAssetRowOpen, item);
  persist();
  return true;
}
defineSection("assets", {
  add: function(group){ var cat = group != null ? group : "Cash"; return addAssetRow({ what:"New asset", category: cat, amount:0 }, "assetsSub-" + cat); },
  discardRows: function(){ return state.assets; },
  discard: function(){ renderAssets(); renderProjectionOutputs(); persist(); }
});
// November 2026: a holding asks one question at a time — its code, units, the average paid (addflowwiring.js).
defineSection("holding", {
  add: function(person){
    openAddFlow("holding", { person: person != null ? person : "", onAdd: function(){ commit(["assets"]); } });
    return true;
  }
});
defineSection("vehicle", {
  add: function(){
    var newVehicle = { what:"New vehicle", category:"Vehicle", purchasePrice:0, purchaseDate:"", depreciationRate:15, amount:0 };
    state.assets.push(newVehicle);
    recalcComputedItems();
    renderAssets();
    openNewRowModal("assetsSub-Vehicle", "assets", state.assets.length - 1, modernAssetRowOpen, newVehicle);
    persist();
    return true;
  }
});

// Navigating to another page while an overlay is open (open a row, tap another tab) used to
// leave it open and, worse, strand its history entry under the page entry syncUrl() then
// pushes — after which the overlay's own close path went back a *page* instead of closing it.
// nav.js calls this from showPage before it writes that entry; no history here, since it's
// about to be rewritten anyway.
// A sale changes units held (so the portfolio and net worth), and an assessable gain changes
// taxable income (so the tax card and every net figure). Both halves, in one place, because
// forgetting either leaves the app visibly disagreeing with itself.
// Adding or removing a lot rebuilds the holding's editor; the "Purchase lots" section is reopened
// afterwards so the row you just added is in front of you rather than behind a closed summary.
// Swaps just that section's markup rather than calling renderAssets(), which would close the
// holding's editor out from under the user mid-entry.
function afterLotListChange(idx){
  var item = state.assets[idx];
  var row = document.querySelector('.m-asset-rows [data-index="' + idx + '"]');
  var lotsDetails = row && row.querySelector("details.lots-section");
  if(item && lotsDetails){
    var holder = document.createElement("div");
    holder.innerHTML = lotsSectionHtml(item, idx);
    var fresh = holder.firstElementChild;
    fresh.open = true;
    lotsDetails.replaceWith(fresh);
    var avgInput = row.querySelector(".h-avgcost");
    if(avgInput) avgInput.value = item.avgCost != null ? item.avgCost : "";
    var hasLots = lotsUnitsAvailable(item) > 0;
    var cbInput = row.querySelector(".h-sale-costbase");
    if(cbInput) cbInput.placeholder = hasLots ? "from purchase lots" : (item.avgCost != null ? "avg cost x units" : "0");
    var acqInput = row.querySelector(".h-sale-acquired");
    if(acqInput){ if(hasLots) acqInput.placeholder = "from purchase lots"; else acqInput.removeAttribute("placeholder"); }
    patchHoldingRow(row, item);
    patchSharesGlance();
  } else {
    renderAssets();
  }
  persist();
}
// v3.38.0: the same in-place swap for distributions, then the tax chain.
function afterPayoutListChange(idx){
  var item = state.assets[idx];
  var row = document.querySelector('.m-asset-rows [data-index="' + idx + '"]');
  var sec = row && row.querySelector("details.payouts-section");
  if(item && sec){
    var holder = document.createElement("div");
    holder.innerHTML = payoutsSectionHtml(item, idx);
    var fresh = holder.firstElementChild;
    fresh.open = true;
    sec.replaceWith(fresh);
  } else {
    renderAssets();
  }
  afterPayoutChange();
}
function afterPayoutChange(){
  recalcComputedItems();
  renderTaxSuper();
  patchSyntheticIncomeRows();
  patchIncomeGroupTotals();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionOutputs();
  persist();
}
// Same in-place swap as afterLotListChange, then the tax chain — a statement is taxable income.
function afterStatementListChange(idx){
  var item = state.assets[idx];
  var row = document.querySelector('.m-asset-rows [data-index="' + idx + '"]');
  var sec = row && row.querySelector("details.stmts-section");
  if(item && sec){
    var holder = document.createElement("div");
    holder.innerHTML = statementsSectionHtml(item, idx);
    var fresh = holder.firstElementChild;
    fresh.open = true;
    sec.replaceWith(fresh);
  } else {
    renderAssets();
  }
  recalcComputedItems();
  renderTaxSuper();
  patchSyntheticIncomeRows();
  patchIncomeGroupTotals();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionOutputs();
  persist();
}
function afterAssetSaleChange(){
  recalcComputedItems();
  renderAssets();
  renderTaxSuper();
  patchSyntheticIncomeRows();
  patchIncomeGroupTotals();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionOutputs();
  persist();
}
// ---------------- Assets: "Showing <person>" sheet ----------------
var assetPersonOpener = null;
function closeAssetPersonSheetUi(){
  setAssetPersonSheetOpen(false);
  renderAssetPersonSheet();
  if(assetPersonOpener && assetPersonOpener.isConnected) assetPersonOpener.focus({ preventScroll: true });
  assetPersonOpener = null;
}
function openAssetPersonSheet(){
  assetPersonOpener = document.activeElement;
  setAssetPersonSheetOpen(true);
  renderAssetPersonSheet();
  if(document.querySelector("[data-asset-person-backdrop]")) pushActiveOverlay(closeAssetPersonSheetUi, false, document.getElementById("assetPersonSheetRoot"));
}
// ---------------- Share prices from a Google Sheet (v3.75.0) ----------------
// Read once a day on open when a link is set; "Read now" reads on demand. Either way the result
// line on Investments → Shares says what happened, and a failure never touches a price.
function readPriceSheetNow(manual){
  var btn = document.querySelector("[data-ps-read]");
  if(btn){ btn.setAttribute("data-label", btn.textContent); btn.disabled = true; btn.textContent = "Reading…"; }
  return refreshPriceSheet().then(function(r){
    if(r.skipped) return skippedRead(btn, manual, r.reason);
    recalcComputedItems();
    renderAll();
    if(manual || !r.ok || r.updated || r.backfilled) showToast(r.ok ? "Prices: " + priceSheetResultText(r) : r.reason);
    return r;
  });
}
// #269/#276: a read that didn't apply while this tab is mid-edit redraws nothing — that would wipe the
// work in progress — and only says so when someone asked for it.
function skippedRead(btn, manual, text){
  if(btn && btn.isConnected){ btn.disabled = false; btn.textContent = btn.getAttribute("data-label") || "Read now"; }
  if(manual) showToast(text);
  return { ok: false, skipped: true };
}
// v3.132.0: automatic prices first, then the person's own Sheet (which wins where both price a holding).
function readAutoPricesNow(manual){
  var btn = document.querySelector("[data-ap-read]");
  if(btn){ btn.setAttribute("data-label", btn.textContent); btn.disabled = true; btn.textContent = "Updating…"; }
  return refreshAutoPrices().then(function(r){
    if(r.skipped) return skippedRead(btn, manual, "Prices: " + autoPricesResultText(r));
    recalcComputedItems();
    renderAll();
    if(manual || !r.ok) showToast("Prices: " + autoPricesResultText(r));
    return r;
  });
}
// ---------------- Against the market, a target mix (v3.178.0, item 203) ----------------
function redrawCard(id, html){ var el = document.getElementById(id); if(el) el.outerHTML = html; }
// ---------------- Investments → Shares → Import trades (v3.91.0) ----------------
function focusTrades(selector){
  var target = selector ? document.querySelector(selector) : document.querySelector("[data-tr-review]") || document.querySelector("[data-tr-status]");
  if(target && target.getClientRects().length){ target.scrollIntoView({block:"center"}); target.focus({preventScroll:true}); }
}
function afterTradesRead(parsed){
  if(!parsed) return;
  tradesUi.open = true;
  renderAssets();
  focusTrades();
  if(!parsed.trades.length) showToast("No trades found in that file");
}

// ---------------- Reading Investments' number fields (#263) ----------------
// Each field is saved only when it reads as a value its rule allows (lib/validate.js, docs/design/validation.md): a
// cleared field isn't saved as 0, and franking or a target share outside 0–100 is said, not clamped into range.
var NOT_NEGATIVE = { min: 0 };
var FIELD_RULES = {
  "a-amount": Object.assign({ empty: "Enter the value — 0 if there's none.", range: "A value can't be negative — money owed lives under Debts." }, NOT_NEGATIVE),
  "a-rate": { min: 0, max: 25, range: "Enter a rate from 0 to 25% a year, or leave it blank." },
  "h-qty": Object.assign({ empty: "Enter how many units — 0 if none are held.", range: "Units can't be negative." }, NOT_NEGATIVE),
  "h-price": Object.assign({ empty: "Enter the price per unit.", range: "A price can't be negative." }, NOT_NEGATIVE),
  "h-avgcost": Object.assign({ range: "An average cost can't be negative." }, NOT_NEGATIVE),
  "h-dividend": Object.assign({ empty: "Enter the dividend per unit — 0 if it pays none.", range: "A dividend can't be negative." }, NOT_NEGATIVE),
  "h-franked": { empty: "Enter the franked share, from 0 to 100%.", min: 0, max: 100, range: "Enter the franked share, from 0 to 100%." },
  "po-cash": Object.assign({ empty: "Enter the cash received — 0 if none.", range: "Cash received can't be negative." }, NOT_NEGATIVE),
  "po-credit": Object.assign({ empty: "Enter the franking credit — 0 if none.", range: "A franking credit can't be negative." }, NOT_NEGATIVE),
  "lot-price": Object.assign({ empty: "Enter the price paid per unit.", range: "A price can't be negative." }, NOT_NEGATIVE),
  "lot-brokerage": Object.assign({ empty: "Enter the brokerage — 0 if none.", range: "Brokerage can't be negative." }, NOT_NEGATIVE),
  "stmt-field": { empty: "Enter the figure — 0 if it isn't on the statement." },
  "v-purchaseprice": Object.assign({ empty: "Enter the purchase price.", range: "A purchase price can't be negative." }, NOT_NEGATIVE),
  "v-deprate": { min: 0, max: 100, range: "Enter a rate from 0 to 100% a year, or leave it blank." }
};
function readAs(input, cls){ return readIn(input, FIELD_RULES[cls]); }
// A lot can't hold fewer units than have been sold from it.
function lotUnitsRule(lot){
  var sold = Number(lot.soldUnits) || 0;
  return { empty: "Enter the units bought.", min: sold, range: sold > 0 ? sold + " units of this lot are sold — it can't hold fewer." : "Units can't be negative." };
}
function listEntry(list, input, attr){ return (list || [])[Number(input.getAttribute(attr))] || {}; }
// Closing a row cancels a draft: each field shows its saved value again (rows.js restoreInvalidFields).
defineSavedValue("a-amount", function(it){ return it.amount; });
defineSavedValue("a-rate", function(it){ return it.interestRate == null ? "" : it.interestRate; });
defineSavedValue("h-qty", function(it){ return it.quantity; });
defineSavedValue("h-price", function(it){ return it.price; });
defineSavedValue("h-avgcost", function(it){ return it.avgCost; });
defineSavedValue("h-dividend", function(it){ return Number(it.dividendPerUnit) || 0; });
defineSavedValue("h-franked", function(it){ return it.frankedPct == null ? 100 : it.frankedPct; });
defineSavedValue("po-cash", function(it, el){ return listEntry(it.payouts, el, "data-payout-index").cash; });
defineSavedValue("po-credit", function(it, el){ return listEntry(it.payouts, el, "data-payout-index").credit; });
defineSavedValue("lot-units", function(it, el){ return listEntry(it.lots, el, "data-lot-index").units || 0; });
defineSavedValue("lot-price", function(it, el){ return listEntry(it.lots, el, "data-lot-index").price; });
defineSavedValue("lot-brokerage", function(it, el){ return listEntry(it.lots, el, "data-lot-index").brokerage; });
defineSavedValue("stmt-field", function(it, el){ return listEntry(it.taxStatements, el, "data-stmt-index")[el.getAttribute("data-stmt-key")] || 0; });
defineSavedValue("v-purchaseprice", function(it){ return it.purchasePrice; });
defineSavedValue("v-deprate", function(it){ return it.depreciationRate; });

export function wireAssets(){
  document.addEventListener("input",e=>{
    if(e.target.matches("[data-composition] textarea")) e.target.setCustomValidity("");
  });
  document.addEventListener("submit",e=>{
    if(!e.target.matches("[data-composition]")) return;
    e.preventDefault();
    const asset=state.assets.find(a=>a.id===e.target.dataset.composition && a.category==="Shares");
    const field=e.target.querySelector("textarea");
    if(!asset) return;
    if(!parseComposition(field.value)){
      field.setCustomValidity("Enter each symbol once with its percentage, up to 100% in total. Separate entries with commas.");
      field.reportValidity();
      return;
    }
    saveBatch(["assets"],"Fund holdings updated",()=>{asset.composition=field.value.trim();});
  });
  wireOffsetPlanner();
  document.getElementById('netWorthPanel').addEventListener('change', function(e){
    if(e.target.matches('[data-funding-scenario]')){
      purchaseDisplay.scenario = e.target.value;
      this.querySelectorAll('[data-funding-summary]').forEach(function(panel){ panel.hidden = panel.getAttribute('data-funding-summary') !== purchaseDisplay.scenario; });
    }
    if(e.target.matches('[data-funding-full-toggle]')){
      purchaseDisplay.fullTable = e.target.checked;
      this.querySelector('.funding-reading').setAttribute('data-funding-full', String(e.target.checked));
    }
  });
  document.addEventListener("click", function(e){
    var filters = e.target.closest('[data-asset-list-filters]');
    if(filters){
      var cat = filters.getAttribute('data-asset-list-filters');
      assetListUi.filters = assetListUi.filters === cat ? '' : cat;
      renderAssets();
      var target = assetListUi.filters ? document.querySelector('#assetListFilters-' + cat + ' select, #assetListFilters-' + cat + ' button') : document.querySelector('[data-asset-list-filters="' + cat + '"]');
      if(target) target.focus();
      return;
    }
    var clear = e.target.closest('[data-asset-list-clear]');
    if(clear){ var category = clear.getAttribute('data-asset-list-clear'); clearAssetListFilters(category); document.querySelector('[data-asset-list-filters="' + category + '"]').focus(); return; }
    var tool = e.target.closest('[data-asset-list-tool]');
    if(tool){
      assetListUi.tool = tool.getAttribute('data-asset-list-tool');
      if(assetListUi.tool === 'prices') priceSheetUi.open = true;
      if(assetListUi.tool === 'trades') tradesUi.open = true;
      renderAssets();
      var panel = assetListUi.tool && document.querySelector('[data-asset-tool-panel="' + assetListUi.tool + '"]');
      var focus = panel ? panel.querySelector('button') : document.querySelector('#assetsSub-Shares [data-overflow-toggle]');
      if(focus){ focus.focus(); focus.scrollIntoView({ block: 'nearest' }); }
      return;
    }
    var jump = e.target.closest('[data-asset-list-jump]');
    if(jump){ var dest = document.getElementById(jump.getAttribute('data-asset-list-jump')); if(dest){ dest.tabIndex = -1; dest.focus(); dest.scrollIntoView({ block: 'start' }); } }
  });
  document.addEventListener('change', function(e){ if(e.target.matches('[data-asset-list-person]')) setAssetPersonFilter(e.target.value); });
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && e.target.closest('.record-tool-panel')){ assetListUi.tool = ''; renderAssets(); document.querySelector('#assetsSub-Shares [data-overflow-toggle]').focus(); return; }
    if(e.key !== 'Escape' || !e.target.closest('.record-filter-panel') || !assetListUi.filters) return;
    var cat = assetListUi.filters; assetListUi.filters = ''; renderAssets();
    document.querySelector('[data-asset-list-filters="' + cat + '"]').focus();
  });
  document.addEventListener("input", function(e){
    if(e.target.closest(".m-asset-rows")){
      var tr = e.target.closest("[data-index]");
      if(!tr) return;
      var idx = Number(tr.getAttribute("data-index"));
      var item = state.assets[idx];
      if(!item) return;
      if(e.target.classList.contains("a-what")) item.what = e.target.value;
      else if(e.target.classList.contains("a-amount")){
        var amt = readAs(e.target, "a-amount");
        if(!amt) return;
        item.amount = amt.value;
      }
      else if(e.target.classList.contains("a-person")) item.person = e.target.value;
      else if(e.target.classList.contains("a-rate")){
        var ir = readAs(e.target, "a-rate");
        if(!ir) return;
        if(ir.value == null) delete item.interestRate; else item.interestRate = ir.value;
      }
      else if(e.target.classList.contains("h-what")) item.what = e.target.value;
      else if(e.target.classList.contains("h-symbol")) item.symbol = e.target.value;
      else if(e.target.classList.contains("h-qty")){
        var qty = readAs(e.target, "h-qty");
        if(!qty) return;
        item.quantity = qty.value;
        item.amount = Math.round(item.quantity * (Number(item.price) || 0) * 100) / 100;
        patchHoldingRow(tr, item);
        patchSharesGlance();
      }
      // A dividend change moves that person's taxable income, so it has to re-run the tax chain —
      // unlike price/qty, which only move the holding's value.
      else if(e.target.classList.contains("h-dividend") || e.target.classList.contains("h-franked")){
        var isDiv = e.target.classList.contains("h-dividend"), div = readAs(e.target, isDiv ? "h-dividend" : "h-franked");
        if(!div) return;
        if(isDiv) item.dividendPerUnit = div.value;
        else item.frankedPct = div.value;
        var divNote = tr.querySelector(".h-div-note");
        if(divNote) divNote.textContent = dividendNoteText(item);
        recalcComputedItems();
        renderTaxSuper();
        patchSyntheticIncomeRows();
        patchIncomeGroupTotals();
        renderCards(); renderDetail(); renderTotals();
        renderProjectionOutputs();
      }
      // v3.38.0: distributions received — edit in place, then the tax chain (they're income).
      else if(e.target.hasAttribute("data-payout-index")){
        var po = (item.payouts || [])[Number(e.target.getAttribute("data-payout-index"))];
        if(!po) return;
        if(e.target.classList.contains("po-date")) po.date = e.target.value;
        else{
          var poKey = e.target.classList.contains("po-cash") ? "cash" : e.target.classList.contains("po-credit") ? "credit" : null;
          if(!poKey) return;
          var poRead = readAs(e.target, "po-" + poKey);
          if(!poRead) return;
          po[poKey] = poRead.value;
        }
        var poNote = tr.querySelector(".payouts-note");
        if(poNote) poNote.textContent = payoutsNoteText(item);
        afterPayoutChange();
      }
      // Purchase lots: edit in place. Avg cost follows the lots so the holding's gain figure agrees
      // with them; the cost-base change doesn't move tax (only a recorded sale does), so no tax re-run.
      else if(e.target.hasAttribute("data-lot-index")){
        var lot = (item.lots || [])[Number(e.target.getAttribute("data-lot-index"))];
        if(!lot) return;
        if(e.target.classList.contains("lot-date")) lot.date = e.target.value;
        else{
          var lotKey = ["units", "price", "brokerage"].find(function(k){ return e.target.classList.contains("lot-" + k); });
          if(!lotKey) return;
          var lotRead = readIn(e.target, lotKey === "units" ? lotUnitsRule(lot) : FIELD_RULES["lot-" + lotKey]);
          if(!lotRead) return;
          lot[lotKey] = lotRead.value;
        }
        syncAvgCostFromLots(item);
        var lotsNote = tr.querySelector(".lots-note");
        if(lotsNote) lotsNote.textContent = lotsNoteText(item);
        var avgInput = tr.querySelector(".h-avgcost");
        if(avgInput && document.activeElement !== avgInput) avgInput.value = item.avgCost != null ? item.avgCost : "";
        patchHoldingRow(tr, item);
        patchSharesGlance();
      }
      // A statement figure moves taxable income, so it re-runs the tax chain like a dividend edit.
      else if(e.target.classList.contains("stmt-field") || e.target.classList.contains("stmt-fy")){
        var st = (item.taxStatements || [])[Number(e.target.getAttribute("data-stmt-index"))];
        if(!st) return;
        if(e.target.classList.contains("stmt-fy")) st.fy = Number(e.target.value);
        else{
          var stRead = readAs(e.target, "stmt-field");
          if(!stRead) return;
          st[e.target.getAttribute("data-stmt-key")] = stRead.value;
        }
        recalcComputedItems();
        renderTaxSuper();
        patchSyntheticIncomeRows();
        patchIncomeGroupTotals();
        renderCards(); renderDetail(); renderTotals();
        renderProjectionOutputs();
      }
      else if(e.target.classList.contains("h-avgcost")){
        var avg = readAs(e.target, "h-avgcost");
        if(!avg) return;
        item.avgCost = avg.value;
        patchHoldingRow(tr, item);
        patchSharesGlance();
      }
      else if(e.target.classList.contains("h-price")){
        var price = readAs(e.target, "h-price");
        if(!price) return;
        item.price = price.value;
        item.priceUpdated = localDateStr();
        item.amount = Math.round((Number(item.quantity) || 0) * item.price * 100) / 100;
        patchHoldingRow(tr, item);
        patchSharesGlance();
      }
      else if(e.target.classList.contains("h-person")) item.person = e.target.value;
      else if(e.target.classList.contains("v-what")) item.what = e.target.value;
      else if(e.target.classList.contains("v-purchaseprice")){
        var paid = readAs(e.target, "v-purchaseprice");
        if(!paid) return;
        item.purchasePrice = paid.value;
        recalcComputedItems();
        patchVehicleRow(tr, item);
      }
      else if(e.target.classList.contains("v-purchasedate")){
        item.purchaseDate = e.target.value;
        recalcComputedItems();
        patchVehicleRow(tr, item);
      }
      else if(e.target.classList.contains("v-deprate")){
        var rate = readAs(e.target, "v-deprate");
        if(!rate) return;
        item.depreciationRate = rate.value;
        recalcComputedItems();
        patchVehicleRow(tr, item);
      }
      else if(e.target.classList.contains("v-person")) item.person = e.target.value;
      else return;
      if(e.target.classList.contains("a-what") || e.target.classList.contains("h-what") || e.target.classList.contains("v-what")){
        var nameEl = tr.querySelector(".m-row-name");
        if(nameEl) nameEl.textContent = item.what;
      }
      var modernAmt = tr.querySelector('[data-computed="amt"]');
      if(modernAmt) modernAmt.textContent = fmtCurrency0.format(Number(item.amount) || 0);
      patchAssetCategoryTotals();
      renderNetWorthPanel();
      persist();
    }
  });
  document.addEventListener("change", function(e){
    if(e.target.id === "sharesSortSelect"){ setSharesSortMode(e.target.value); return; }
    if(e.target.closest(".m-asset-rows") && e.target.classList.contains("a-category")){
      var tr = e.target.closest("[data-index]");
      if(!tr) return;
      var idx = Number(tr.getAttribute("data-index"));
      if(state.assets[idx]){
        var category = e.target.value, asset = state.assets[idx];
        if(asset.category === category) return;
        asset.category = category;
        // Keep the existing conversion when moving a plain-value asset into Shares.
        if(category === "Shares") normalizeShareAsset(asset);
        // Close while its original DOM still exists. Otherwise the shared open key
        // would recreate an open editor inside the destination's hidden subpage.
        requestCloseActiveOverlay().then(function(){
          if(state.assets.indexOf(asset) === -1 || asset.category !== category) return;
          renderAssets();
          var saved = persist();
          // Focus goes to the page's heading: the row it was on has moved to another kind's page.
          var target = document.getElementById("pageTitle");
          if(target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          if(target && document.body.getAttribute("data-current-page") === "assets" && !document.querySelector("dialog[open]")) target.focus();
          if(saved) showToast("Moved to " + category);
        });
      }
    }
    if(e.target.closest(".m-asset-rows") && e.target.classList.contains("h-market")){
      var htr = e.target.closest("[data-index]");
      if(!htr) return;
      var hidx = Number(htr.getAttribute("data-index"));
      if(state.assets[hidx]){
        state.assets[hidx].market = e.target.value;
        // Market decides currency (see MARKET_CURRENCY) — patch immediately so the price/value
        // figures relabel without waiting on some other edit to trigger a re-render.
        patchHoldingRow(htr, state.assets[hidx]);
        persist();
      }
    }
    if(e.target.closest(".m-asset-rows") &&
       (e.target.classList.contains("h-person") || e.target.classList.contains("a-person") || e.target.classList.contains("v-person"))){
      updatePersonSuggestions();
      // Patches just the filter chip row (not a full renderAssets()), so typing a new person's
      // name into a still-focused field doesn't blow away that same field's own focus mid-edit.
      renderAssetPersonFilter();
    }
  });
  document.addEventListener("click", function(e){
    var delBtn = e.target.closest("[data-asset-del]");
    if(delBtn){
      var idx = Number(delBtn.getAttribute("data-asset-del"));
      var removedAsset = state.assets[idx];
      var removedWhat = removedAsset && removedAsset.what ? removedAsset.what : "Asset";
      state.assets.splice(idx, 1);
      renderAssets();
      renderProjectionOutputs();
      persist();
      showUndoToast('Deleted "' + removedWhat + '"', function(){
        state.assets.splice(Math.min(idx, state.assets.length), 0, removedAsset);
        renderAssets();
        renderProjectionOutputs();
        persist();
      });
      return;
    }
    var stmtAddBtn = e.target.closest("[data-stmt-add]");
    if(stmtAddBtn){
      var stmtIdx = Number(stmtAddBtn.getAttribute("data-stmt-add"));
      addAssetStatement(stmtIdx);
      afterStatementListChange(stmtIdx);
      return;
    }
    var stmtDelBtn = e.target.closest("[data-stmt-del]");
    if(stmtDelBtn){
      var stParts = stmtDelBtn.getAttribute("data-stmt-del").split(":");
      var stItem = state.assets[Number(stParts[0])];
      if(!stItem || !stItem.taxStatements) return;
      var removedSt = stItem.taxStatements.splice(Number(stParts[1]), 1)[0];
      afterStatementListChange(Number(stParts[0]));
      showUndoToast("Statement deleted", function(){
        stItem.taxStatements.splice(Math.min(Number(stParts[1]), stItem.taxStatements.length), 0, removedSt);
        afterStatementListChange(Number(stParts[0]));
      });
      return;
    }
    var poAddBtn = e.target.closest("[data-payout-add]");
    if(poAddBtn){
      var poIdx = Number(poAddBtn.getAttribute("data-payout-add"));
      addAssetPayout(poIdx);
      afterPayoutListChange(poIdx);
      return;
    }
    var poDelBtn = e.target.closest("[data-payout-del]");
    if(poDelBtn){
      var poParts = poDelBtn.getAttribute("data-payout-del").split(":");
      var poItem = state.assets[Number(poParts[0])];
      if(!poItem || !poItem.payouts) return;
      var removedPo = poItem.payouts.splice(Number(poParts[1]), 1)[0];
      afterPayoutListChange(Number(poParts[0]));
      showUndoToast("Payment deleted", function(){
        poItem.payouts.splice(Math.min(Number(poParts[1]), poItem.payouts.length), 0, removedPo);
        afterPayoutListChange(Number(poParts[0]));
      });
      return;
    }
    var lotAddBtn = e.target.closest("[data-lot-add]");
    if(lotAddBtn){
      var lotIdx = Number(lotAddBtn.getAttribute("data-lot-add"));
      addAssetLot(lotIdx);
      afterLotListChange(lotIdx);
      return;
    }
    var lotDelBtn = e.target.closest("[data-lot-del]");
    if(lotDelBtn){
      var lotParts = lotDelBtn.getAttribute("data-lot-del").split(":");
      var lotItem = state.assets[Number(lotParts[0])];
      if(!lotItem || !lotItem.lots) return;
      var removedLot = lotItem.lots.splice(Number(lotParts[1]), 1)[0];
      syncAvgCostFromLots(lotItem);
      afterLotListChange(Number(lotParts[0]));
      showUndoToast("Lot deleted", function(){
        lotItem.lots.splice(Math.min(Number(lotParts[1]), lotItem.lots.length), 0, removedLot);
        syncAvgCostFromLots(lotItem);
        afterLotListChange(Number(lotParts[0]));
      });
      return;
    }
    var saleBtn = e.target.closest("[data-asset-sale]");
    if(saleBtn){
      var sIdx = Number(saleBtn.getAttribute("data-asset-sale"));
      var sRow = saleBtn.closest('[data-section="assets"]');
      var out = recordAssetSale(sIdx, {
        units: sRow.querySelector(".h-sale-units").value,
        proceeds: sRow.querySelector(".h-sale-proceeds").value,
        date: sRow.querySelector(".h-sale-date").value,
        acquired: sRow.querySelector(".h-sale-acquired").value,
        costBase: sRow.querySelector(".h-sale-costbase").value
      });
      if(!out) return;
      if(out.error){ showToast(out.error); return; }
      var gain = saleCapitalGain(out.sale);
      showToast(gain.isLoss
        ? "Sale recorded — a " + fmtCurrency0.format(Math.abs(gain.raw)) + " capital loss"
        : "Sale recorded — " + fmtCurrency0.format(gain.raw) + " gain" + (gain.discountApplied ? ", halved by the 12-month discount" : ", no discount (held " + gain.heldDays + " days)"));
      afterAssetSaleChange();
      return;
    }
    var saleDelBtn = e.target.closest("[data-asset-sale-del]");
    if(saleDelBtn){
      var parts = saleDelBtn.getAttribute("data-asset-sale-del").split(":");
      withUndo("Sale removed — the units are back in the holding", function(){
        if(!deleteAssetSale(Number(parts[0]), Number(parts[1]))) return false;
        afterAssetSaleChange();
      });
      return;
    }
    var logBtn = e.target.closest("[data-asset-log]");
    if(logBtn){ logAssetSnapshot(Number(logBtn.getAttribute("data-asset-log"))); return; }
    // v3.75.0: prices from a Google Sheet.
    if(e.target.closest("[data-ps-copy]")){
      var fromEl = document.querySelector("[data-ps-from]");
      copyPriceSheetTemplate((fromEl && fromEl.value) || state.priceSheet.backfillFrom || defaultBackfillFrom());
      return;
    }
    if(e.target.closest("[data-ps-read]")){
      var urlEl = document.querySelector("[data-ps-url]");
      var url = urlEl ? urlEl.value.trim() : "";
      if(!url){ showToast("Paste the sheet's link first"); return; }
      state.priceSheet.url = url;
      readPriceSheetNow(true);
      return;
    }
    if(e.target.closest("[data-ps-forget]")){
      state.priceSheet.url = ""; state.priceSheet.lastRead = ""; state.priceSheet.lastResult = null;
      persist(); renderAssets(); showToast("Link forgotten — prices won't be read any more");
      return;
    }
    if(e.target.id === "sharesExportPriceTemplateBtn") exportSharesPriceTemplateCsv();
    if(e.target.id === "sharesCopyPriceTemplateBtn") copySharesPriceTemplateToClipboard();
    if(e.target.closest("[data-asset-person-open]")){ openAssetPersonSheet(); return; }
    var personFilterBtn = e.target.closest("[data-asset-person-filter]");
    if(personFilterBtn){
      setAssetPersonFilter(personFilterBtn.getAttribute("data-asset-person-filter"));
      // renderAssets() has already redrawn the chip with the new name; this closes the sheet the
      // choice was made in, through the overlay stack so the back button stays in step.
      if(assetPersonSheetOpen) requestCloseActiveOverlay();
      return;
    }
    var gainFilterBtn = e.target.closest("[data-shares-gain-filter]");
    if(gainFilterBtn){ setSharesGainFilter(gainFilterBtn.getAttribute("data-shares-gain-filter")); return; }
    var changeWindowBtn = e.target.closest("[data-shares-change-window]");
    if(changeWindowBtn){ setSharesChangeWindow(changeWindowBtn.getAttribute("data-shares-change-window")); return; }
    var allocRangeBtn = e.target.closest("[data-allocation-range]");
    if(allocRangeBtn){ setAllocationRange(allocRangeBtn.getAttribute("data-allocation-range")); return; }
    var portfolioRangeBtn = e.target.closest("[data-portfolio-range]");
    if(portfolioRangeBtn){ setPortfolioRange(portfolioRangeBtn.getAttribute("data-portfolio-range")); return; }
    if(e.target.closest("[data-set-projection-reference]")){ setProjectionReference(); return; }
    if(e.target.closest("[data-log-networth]")){ logNetWorthSnapshot(); return; }
    var debtLogBtn = e.target.closest("[data-debt-log]");
    if(debtLogBtn){ logDebtSnapshot(Number(debtLogBtn.getAttribute("data-debt-log"))); return; }
    var debtDelBtn = e.target.closest("[data-debt-del]");
    if(debtDelBtn){
      var didx = Number(debtDelBtn.getAttribute("data-debt-del"));
      var removedDebt = state.debts[didx];
      var removedDebtWhat = removedDebt && removedDebt.what ? removedDebt.what : "Debt";
      state.debts.splice(didx, 1);
      renderAssets();
      renderDashboardStats();
      renderProjectionOutputs();
      persist();
      showUndoToast('Deleted "' + removedDebtWhat + '"', function(){
        state.debts.splice(Math.min(didx, state.debts.length), 0, removedDebt);
        renderAssets();
        renderDashboardStats();
        renderProjectionOutputs();
        persist();
      });
      return;
    }
  });
  document.getElementById("addDebtBtn").addEventListener("click", function(){
    state.debts.push({ what: "New debt", balance: 0 });
    renderAssets();
    renderDashboardStats();
    renderProjectionOutputs();
    persist();
  });  // Per-keystroke: patches the total + downstream figures in place rather than a full
  // renderAssets(), which would blow away focus mid-keystroke on whichever field the user is
  // actually typing in (the same class of bug fixed earlier for the scenario-override panel).
  document.addEventListener("input", function(e){
    if(!e.target.classList.contains("debt-what") && !e.target.classList.contains("debt-balance")) return;
    var idx = Number(e.target.getAttribute("data-debt-index"));
    var debt = state.debts[idx];
    if(!debt) return;
    if(e.target.classList.contains("debt-what")) debt.what = e.target.value;
    else {
      // #263: saved only when it reads — cleared to retype, it was saved as $0 and the debt dropped out of the totals.
      // A negative (a credit) is allowed, as before.
      var read = readNumberField(e.target.value, { badInput: !!(e.target.validity && e.target.validity.badInput), empty: "Enter the balance — 0 if it's paid off." });
      if(!markField(e.target, read)) return;
      debt.balance = read.value;
    }
    var totalEl = document.getElementById("totalDebtsAmount");
    if(totalEl) totalEl.textContent = fmtCurrency0.format(totalDebtsValue());
    renderDashboardStats();
    renderProjectionOutputs();
    persist();
  });
  // Assets → Offsets tab: the other half of the two-way sync with Properties' own .loan-offset
  // field below — see patchOffsetsRow's comment and offsetRowHtml's in assets.js for why this
  // writes straight back to the same property.loans[i].offsetBalance rather than a copy.
  document.addEventListener("input", function(e){
    if(!e.target.classList.contains("offset-balance-input")) return;
    var property = findProperty(e.target.getAttribute("data-offset-property"));
    var loanIdx = Number(e.target.getAttribute("data-offset-loan"));
    var loan = property && property.loans[loanIdx];
    if(!loan) return;
    var bal = readIn(e.target, { empty: "Enter the offset balance — 0 if it's empty.", min: 0, range: "An offset balance can't be negative." });
    if(!bal) return;
    loan.offsetBalance = bal.value;
    recordLoanSnapshot(loan, "offsetHistory", loan.offsetBalance);
    patchOffsetsRow(property.id, loanIdx, loan.offsetBalance);
    patchPropertyCardComputed(property);
    // patchPropertyCardComputed only patches derived/computed figures, not the raw .loan-offset
    // input itself — that field is normally the source of truth on the Properties page, so nothing
    // else there ever needs to overwrite it. Editing from here is the one case that does, guarded
    // by activeElement the same way patchOffsetsRow guards its own input (so this can never fight
    // someone actively typing into the *other* copy of the same field at the same time).
    var propCard = document.querySelector('.property-card[data-property-id="' + CSS.escape(property.id) + '"]');
    var loanOffsetInput = propCard && propCard.querySelector('[data-loan-index="' + loanIdx + '"] .loan-offset');
    if(loanOffsetInput && document.activeElement !== loanOffsetInput) loanOffsetInput.value = formatMoney(loan.offsetBalance);
    renderAssetsSummary();
    renderProjectionOutputs();
    persist();
  });  // Jump straight to the loan's own property card — Assets → Offsets doesn't duplicate the loan's
  // other fields (balance, rate, term), so "I need to change more than the offset" has to be one
  // tap from here rather than a dead end.
  document.getElementById("assetsSub-Offsets").addEventListener("click", function(e){
    var jumpBtn = e.target.closest("[data-jump-property]");
    if(!jumpBtn) return;
    var propId = jumpBtn.getAttribute("data-jump-property");
    showPage("properties", { replace: true });
    setTimeout(function(){
      var target = document.getElementById("property-card-" + propId);
      if(target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 200);
  });
}

export function wireAssetPersonSheet(){  document.getElementById("assetPersonSheetRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-asset-person-close]") || e.target === e.target.closest("[data-asset-person-backdrop]")){
      requestCloseActiveOverlay();
    }
    // Picking a person is handled by the page-level [data-asset-person-filter] handler above —
    // this root sits outside .app-page, so the click never reaches it otherwise.
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    if(document.querySelector("[data-asset-person-backdrop]")) requestCloseActiveOverlay();
  });
}

export function wireFxRate(){  // v3.32.1: the exchange rate typed into the Shares warning.
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-fx-usdaud]")) return;
    if(setUsdAudRate(e.target.value)) showToast("Exchange rate set — US$ holdings now count at A$" + Number(e.target.value).toFixed(4));
  });
}

export function wirePrices(){  wirePricePaste(); // #265: the paste box's review (pricepaste.js)
  document.addEventListener("toggle", function(e){
    if(e.target.matches && e.target.matches("[data-ps-panel]")) priceSheetUi.open = e.target.open;
  }, true);
  document.addEventListener("change", function(e){
    if(e.target.matches && e.target.matches("[data-ps-from]")){ state.priceSheet.backfillFrom = e.target.value || ""; persist(); }
  });
  document.addEventListener("change", function(e){
    var k = e.target.getAttribute && e.target.getAttribute("data-ap");
    if(!k) return;
    state.autoPrices[k] = !!e.target.checked;
    if(k === "on" && e.target.checked) state.autoPrices.lastRead = "";
    persist(); renderAll();
  });
  document.addEventListener("click", function(e){ if(e.target.closest && e.target.closest("[data-ap-read]")) readAutoPricesNow(true); });
}

export function wireMarket(){  document.addEventListener("click", function(e){
    var b = e.target.closest && e.target.closest("[data-bench]");
    if(!b) return;
    bench.pick = b.getAttribute("data-bench");
    redrawCard("benchCard", benchmarkCardHtml(undefined, assetPersonScopeNote()));
    renderBenchmark();
  });
  document.addEventListener("change", function(e){
    if(!e.target.matches) return;
    if(e.target.matches("[data-mix-target]")){
      // Blank means no target for that class; anything else must read as a share from 0 to 100.
      var c = e.target.getAttribute("data-mix-target");
      var share = readIn(e.target, { min: 0, max: 100, range: "Enter a share from 0 to 100%, or leave it blank for none." });
      if(!share) return;
      if(!state.targetMix || typeof state.targetMix !== "object") state.targetMix = {};
      if(share.value == null) delete state.targetMix[c]; else state.targetMix[c] = share.value;
      persist();
      redrawCard("mixCard", targetMixCardHtml(assetPersonScopeNote()));
      var again = document.querySelector('[data-mix-target="' + c + '"]');
      if(again) again.focus();
    } else if(e.target.matches("[data-mix-next]")){
      bench.nextAmount = Math.max(0, Number(e.target.value) || 0);
      redrawCard("mixCard", targetMixCardHtml(assetPersonScopeNote()));
    } else if(e.target.matches(".m-asset-rows .h-class")){
      var row = e.target.closest("[data-index]"), a = row && state.assets[Number(row.getAttribute("data-index"))];
      if(!a) return;
      if(e.target.value) a.assetClass = e.target.value; else delete a.assetClass;
      persist();
      redrawCard("mixCard", targetMixCardHtml(assetPersonScopeNote()));
    }
  });
}

export function wireTrades(){
  document.addEventListener("input", function(e){
    if(!e.target.matches || !e.target.matches("[data-tr-text]")) return;
    tradesUi.sourceText = e.target.value;
    if(tradesUi.parsed){
      tradesUi.dirty = true;
      var button = document.querySelector("[data-tr-apply]"), status = document.querySelector("[data-tr-status]");
      if(button) button.disabled = true;
      if(status) status.textContent = "Text changed. Read trades again before importing.";
    }
  });
  document.addEventListener("change", function(e){
    if(!e.target.matches) return;
    if(e.target.matches("[data-tr-file]")){
      // v3.96.0: CSV or Excel, and several at once (a broker report per financial year).
      var files = Array.prototype.slice.call(e.target.files || []);
      e.target.value = "";
      if(!files.length) return;
      var request = beginTradesRead(""); renderAssets(); focusTrades("[data-tr-status]");
      // A CSV file's bytes are decoded here, not read as text: a BOM says the encoding
      // outright, and a Latin-1 export falls back to Windows-1252 instead of reading
      // its accented words as mojibake; a European export separates with ";", and the
      // comma stays its decimal point (roadmap item 269). The file facts ride with
      // the parsed result so the review can say them plainly.
      var fileFacts = { delimiter: ",", encoding: "UTF-8", encodingGuessed: false };
      Promise.all(files.map(function(f){
        return /\.xlsx$/i.test(f.name)
          ? f.arrayBuffer().then(readXlsx).then(function(sheets){ return sheets.map(function(x){ return x.grid; }); })
          : f.arrayBuffer().then(function(buf){
              var decoded = decodeImportBytes(new Uint8Array(buf));
              fileFacts.delimiter = detectCsvDelimiter(decoded.text);
              fileFacts.encoding = decoded.encoding;
              fileFacts.encodingGuessed = decoded.guessed;
              return [parseCsvGrid(decoded.text, fileFacts.delimiter)];
            });
      })).then(function(lists){
        // The grids are kept so the date-order flip can re-read the same file the other
        // way without asking for it again.
        var grids = [].concat.apply([], lists);
        tradesUi.sourceGrids = grids;
        var parsed = parseTradeSheets(grids);
        parsed.delimiter = fileFacts.delimiter;
        parsed.encoding = fileFacts.encoding;
        parsed.encodingGuessed = fileFacts.encodingGuessed;
        afterTradesRead(useParsedTrades(parsed, request));
      }).catch(function(){ if(failTradesRead(request)){ renderAssets(); focusTrades("[data-tr-status]"); } });
      return;
    }
    if(e.target.matches("[data-tr-pick]")){
      var code = e.target.getAttribute("data-tr-pick"); tradesUi.choice[code] = e.target.value; renderAssets();
      var pick = Array.from(document.querySelectorAll("[data-tr-pick]")).find(function(el){return el.getAttribute("data-tr-pick")===code;});
      if(pick) pick.focus(); return;
    }

  });
  document.addEventListener("toggle", function(e){
    if(e.target.matches && e.target.matches("[data-tr-panel]")) tradesUi.open = e.target.open;
  }, true);
  document.addEventListener("click", function(e){
    if(!e.target.closest) return;
    var pickFile = e.target.closest("[data-tr-pick-file]");
    if(pickFile){ pickFile.parentElement.querySelector("[data-tr-file]").click(); return; }
    if(e.target.closest("[data-tr-cancel]")){ cancelTradesRead(); renderAssets(); focusTrades("[data-tr-pick-file]"); return; }
    if(e.target.closest("[data-tr-read]")){
      var ta = document.querySelector("[data-tr-text]");
      if(!ta || !ta.value.trim()){ showToast("Choose a CSV or paste one first"); return; }
      afterTradesRead(readTradesText(ta.value));
      return;
    }
    // The date-order flip: re-reads the same file with the other order, keeping the
    // destinations already chosen. The preview's date range shows the new reading.
    var dateOrderBtn = e.target.closest("[data-tr-date-order]");
    if(dateOrderBtn){
      var order = dateOrderBtn.getAttribute("data-tr-date-order");
      if(order === "DMY" || order === "MDY"){ reparseTradesWithDateOrder(order); renderAssets(); focusTrades("[data-tr-status]"); }
      return;
    }
    if(e.target.closest("[data-tr-apply]")){
      var plan = currentTradePlan();
      if(!tradesUi.parsed || tradesUi.dirty) return;
      if(!tradesUi.review || tradesUi.review.signature !== tradeReviewSignature(plan)){
        tradesUi.notice = "Holdings changed. Check the refreshed destinations and counts before adding trades."; renderAssets(); focusTrades("[data-tr-status]"); return;
      }
      if(plan.some(function(p){ return p.needsChoice || p.currencyProblem; }) || !plan.some(function(p){ return p.target != null && p.newBuys.length + p.newSales.length > 0; })) return;
      var snapshots = plan.filter(function(p){ return p.target != null; }).map(function(p){ var a=state.assets[p.target];return {key:tradeHoldingKey(a),before:JSON.stringify(a)}; });
      var res = applyTrades(state.assets, plan, function(){ return genId("lot"); });
      snapshots.forEach(function(s){ s.after=JSON.stringify(state.assets.find(function(a){return tradeHoldingKey(a)===s.key;})); });
      cancelTradesRead();
      var message = "Added " + res.lots + " purchase lot" + (res.lots === 1 ? "" : "s") + " and " + res.sales + " sale" + (res.sales === 1 ? "" : "s") + (res.linked ? "; " + res.linked + " recorded sales linked" : "");
      tradesUi.result = message;
      commit(["assets"]);
      focusTrades("[data-tr-status]");
      showUndoToast(message, function(){
        var targets = snapshots.map(function(s){return state.assets.find(function(a){return tradeHoldingKey(a)===s.key;});});
        if(targets.some(function(a,i){return !a || JSON.stringify(a)!==snapshots[i].after;})){showToast("An imported holding changed again. Undo kept the newer edits.");return;}
        targets.forEach(function(a,i){Object.keys(a).forEach(function(k){delete a[k];});Object.assign(a,JSON.parse(snapshots[i].before));});
        tradesUi.result = "Import undone.";
        commit(["assets"]);
        focusTrades("[data-tr-status]");
      });
    }
  });
}

export { readAutoPricesNow, readPriceSheetNow };
