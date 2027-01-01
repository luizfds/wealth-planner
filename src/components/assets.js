import { keepUi } from "../lib/keepui.js";
import { fieldHtml, formatMoney } from "../lib/field.js";
import { drawFor } from "../calc/cashdraw.js";
import { state, persist, genId } from "../state.js";
import { listToolbarHtml, listActionsHtml } from "../lib/listtoolbar.js";
import { ASSET_CATEGORIES, SHARE_MARKETS, MARKET_CURRENCY } from "../constants.js";
import { propertiesOffsetTotal, propertiesIlliquidEquityToday, recalcPurchase, loanBalance } from "../calc/property.js";
import { totalNetWorthValue, totalDebtsValue, toAudAmount } from "../calc/engine.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, fmtCurrency0For, fmtCurrency2For, localDateStr, fmtDate, fmtQtyDisplay } from "../lib/format.js";
import { escapeAttr, segLabel, figureAttrs } from "../lib/html.js";
import { detailLinkHtml } from "./detail.js";
// v3.128.0: a holding's name opens its own page.
import { historyTrendHtml, ledgerFields, ledgerFieldId, rowEditSlot } from "../lib/ledger-table.js";
import { superEstimate } from "../calc/estimates.js";
import { renderLineChart, renderStackedAreaChart, dateAxisFormat, sparklineHtml, sparklinePlaceholderHtml } from "../lib/charts.js";
import { showToast } from "../lib/toast.js";
import { appendHistorySnapshot, daysUntil, householdYearWindow, householdYearBasis } from "../calc/ledger.js";
import { TIME_RANGES, rangeLabel, rangeByKey, rangeStartDate, bestFitRange, timeRangeControlHtml } from "../lib/timerange.js";
import { observationDates, categorySeries, trimUntracked, allocationSeries, coverageStart } from "../calc/history.js";
import { computePersonTax, holdingDividend, saleCapitalGain, fifoParcels, lotsUnitsAvailable, lotsAverageCost, amitCostBaseAdjustmentPerUnit, getTaxPeople, currentTaxFy } from "../calc/tax.js";
import { distributionEstimate, portfolioPerformance, distributionHistory, superContributions } from "../calc/investments.js";
import { portfolioWeights, commonExposures } from "../calc/investments.js";
import { moneyWeighted, classOf, MIX_CLASSES } from "../calc/investreturn.js";
import { bench, loadBenchmarks, benchmarkCardHtml, benchmarkChartSeries, targetMixCardHtml, distributionsAheadCardHtml } from "./investreturn.js";
import { siteJson } from "./autoprices.js";
import { performanceCardHtml, distributionsCardHtml, superContributionsCardHtml } from "./investments.js";
import { financialYearOf, fyLabel } from "../calc/property.js";
import { renderProjectionOutputs } from "./projections.js";
import { renderDashboardStats } from "./dashboard.js";
import { parseCsv } from "../lib/backup.js";
import { parseAmount, csvUnclosedQuote, detectCsvDelimiter } from "../calc/importparse.js";
import { priceSheetCardHtml, priceSheetUi } from "./pricesheet.js";
import { pricePastePanelHtml, pricePasteText, pricePasteOpen } from "./pricepaste.js";
import { autoPricesCardHtml } from "./autoprices.js";
import { tradesCardHtml } from "./brokertrades.js";
import { isSoldOut } from "../calc/networthlist.js";
import { emptyStateHtml } from "../lib/empty.js";

// Every other figure in this app is implicitly AUD; a Shares holding's price/value is only
// sometimes that (ASX), and otherwise USD (US, Crypto) — see MARKET_CURRENCY. Used to pick the
// right Intl-formatted currency symbol ("US$..." vs a bare "$...") for that holding's own
// figures, rather than silently formatting a USD number as if it were AUD.
function holdingCurrency(item){
  return MARKET_CURRENCY[item.market] || "AUD";
}
// "Gain/Loss" ($) and "Change" (%) are the same underlying comparison — this holding's price now
// vs. its price at the start of the selected Change window (sharesChangeWindow, defined below) —
// so both are computed together here instead of duplicating the window/history lookup. Used by
// gainLossHtml()/priceChangeHtml() (display), the winners/losers filter, and the gain-based sort
// further down. Previously Gain/Loss compared against Avg cost (a fixed since-purchase basis,
// independent of the window picker) — changed to match Change's own window so picking "1W" moves
// every gain/loss figure on the page together, not just the % badge. null (not a $0 struct)
// specifically means "no price logged from at least that far back", so a filter or sort can tell
// that apart from a holding that's genuinely flat.
function holdingWindowChange(item){
  var win = SHARES_CHANGE_WINDOWS.find(function(w){ return w.key === sharesChangeWindow; });
  var price = Number(item.price) || 0;
  var qty = Number(item.quantity) || 0;
  if(!win || !price || !Array.isArray(item.history) || !item.history.length) return null;
  var priced = item.history.filter(function(h){ return h.price != null; });
  if(!priced.length) return null;
  // history is kept date-sorted by appendHistorySnapshot, and filter() preserves that order.
  var from = null;
  if(win.all){
    // A single priced entry is necessarily today's own price — comparing it to itself would
    // read as a flat "0%"/$0 that looks like real data instead of "nothing to compare against yet".
    if(priced.length >= 2) from = priced[0];
  } else {
    var targetStr;
    if(win.ytd){
      // The day *before* the year opened: the loop below takes the last priced entry on or before
      // the target, and a price logged exactly on 1 July is this year's opening price, not the
      // baseline the year's gain should be measured from.
      var yearStart = new Date(householdYearWindow().start + "T00:00:00");
      yearStart.setDate(yearStart.getDate() - 1);
      targetStr = localDateStr(yearStart);
    } else {
      var target = new Date();
      target.setDate(target.getDate() - win.days);
      targetStr = localDateStr(target);
    }
    // the last priced entry on or before the target date is the closest known price at (or just
    // before) that point in time.
    for(var i = 0; i < priced.length; i++){
      if(priced[i].date <= targetStr) from = priced[i]; else break;
    }
  }
  if(!from || !from.price) return null;
  return { fromDate: from.date, pct: (price - from.price) / from.price, gainDollar: (price - from.price) * qty };
}
function windowFallbackHtml(){
  var win = SHARES_CHANGE_WINDOWS.find(function(w){ return w.key === sharesChangeWindow; });
  var label = win ? sharesWindowLabel(win) : "";
  return '<span class="calc-note" title="No price logged from at least ' + escapeAttr(label) + ' ago — paste updated prices or use Log to start tracking this.">— ' + escapeAttr(label) + '</span>';
}
// The assessment (November 2026): a change that rounds to 0.0% isn't a rise or a fall — shown flat, in plain ink.
var FLAT_PCT = 0.0005;
function changeDir(pct){ return Math.abs(Number(pct) || 0) < FLAT_PCT ? 0 : pct > 0 ? 1 : -1; }
function gainLossHtml(item){
  var g = holdingWindowChange(item);
  if(!g) return windowFallbackHtml();
  var dir = changeDir(g.pct);
  var cls = dir > 0 ? "up" : (dir < 0 ? "down" : "");
  var arrow = dir > 0 ? "▲" : (dir < 0 ? "▼" : "–");
  return '<span class="asset-trend gain-cell ' + cls + '">' + arrow + ' ' + fmtCurrency0For(holdingCurrency(item)).format(Math.abs(g.gainDollar)) +
    ' (' + fmtPercent1.format(Math.abs(g.pct)) + ')</span>';
}

// Sales already recorded against this holding. Each states whether the discount applied and how
// long it was held, because that's the one thing about a CGT event people misjudge — and once it's
// recorded it's too late to act on, so the number has to be visible rather than inferred.
function salesListHtml(item, idx){
  var sales = Array.isArray(item.sales) ? item.sales : [];
  if(!sales.length) return "";
  return '<div class="sale-list">' + sales.map(function(sale, si){
    var g = saleCapitalGain(sale);
    var cls = g.isLoss ? "down" : "up";
    return '<div class="sale-row">' +
      '<span class="sale-date">' + escapeAttr(fmtDate(sale.date)) + '</span>' +
      '<span class="sale-detail">' + fmtQtyDisplay.format(Number(sale.units) || 0) + ' units · ' +
        fmtCurrency0.format(Number(sale.proceeds) || 0) + ' less ' + fmtCurrency0.format(Number(sale.costBase) || 0) + ' cost base' +
        (g.parts.length > 1 ? ' · ' + g.parts.length + ' parcels (' + g.parts.map(function(pt){
          return fmtQtyDisplay.format(pt.units) + ' from ' + (pt.acquired ? fmtDate(pt.acquired) : "?") + (pt.raw > 0 ? (pt.discountApplied ? ", discounted" : ", not discounted") : ", loss");
        }).join("; ") + ')' : '') + '</span>' +
      '<span class="asset-trend ' + cls + '">' + (g.isLoss ? "" : "+") + fmtCurrency0.format(g.raw) + '</span>' +
      '<span class="sale-discount' + (g.discountApplied ? " on" : "") + '" title="' +
        escapeAttr(g.heldDays + " days held. The 50% discount needs more than 12 months (366 days).") + '">' +
        (g.isLoss ? "loss" : (g.discountApplied ? "−50% discount → " + fmtCurrency0.format(g.assessable) : "no discount")) + '</span>' +
      '<button type="button" class="icon-btn btn-danger" data-asset-sale-del="' + idx + ':' + si + '" aria-label="Delete this sale">✕</button>' +
    '</div>';
  }).join("") + '</div>';
}

// A shared field whose help the handlers keep current: that help paragraph also carries their class.
function withNoteClass(html, cls){ return html.replace('<p class="field-help"', '<p class="field-help computed-note ' + cls + '"'); }
// Purchase lots (v3.21.0) — see calc/tax.js. One row per buy, as it appears on the broker's
// statement: date, units, price per unit, brokerage. A lot that sales have used shows how much of
// it is gone, and its units can't be set below that. Kept in a collapsed section because most
// holdings never need it: it matters on the day you sell part of something bought in several goes.
export function lotsSectionHtml(item, idx){
  var lots = Array.isArray(item.lots) ? item.lots : [];
  var rows = lots.map(function(lot, li){
    var sold = Number(lot.soldUnits) || 0;
    // #261: a compact grid (docs/design/fields.md) — named by the column it's under and its lot, as several lots read
    // alike; the help that was a title tooltip is the visible line under the grid (lotsHelp), and describes them.
    var n = " (lot " + (li + 1) + ")", soldId = "lot-" + idx + "-" + li + "-sold";
    return '<div class="lot-row" data-lot-index="' + li + '">' +
      '<input type="date" class="lot-date field-control field-compact" data-lot-index="' + li + '" value="' + escapeAttr(lot.date || "") + '" aria-label="Bought on' + n + '">' +
      '<input type="number" step="any" min="' + sold + '" class="lot-units field-control field-compact" data-lot-index="' + li + '" value="' + (Number(lot.units) || 0) + '" aria-label="Units bought' + n + '"' + (sold ? ' aria-describedby="' + soldId + '"' : '') + '>' +
      '<input type="number" step="any" min="0" class="lot-price field-control field-compact" data-lot-index="' + li + '" value="' + (Number(lot.price) || 0) + '" aria-label="Price per unit' + n + '">' +
      '<input type="number" step="0.01" min="0" class="lot-brokerage field-control field-compact" data-lot-index="' + li + '" value="' + (Number(lot.brokerage) || 0) + '" aria-label="Brokerage' + n + '" aria-describedby="lots-help-' + idx + '">' +
      '<button type="button" class="icon-btn btn-danger" data-lot-del="' + idx + ':' + li + '" aria-label="Delete lot ' + (li + 1) + '"' + (sold ? ' disabled' : '') + '>✕</button>' +
      (sold ? '<span class="lot-sold" id="' + soldId + '">' + fmtQtyDisplay.format(sold) + ' of ' + fmtQtyDisplay.format(Number(lot.units) || 0) + ' sold — sales use this lot, so delete those first to remove it</span>' : '') +
    '</div>';
  }).join("");
  var note = lotsNoteText(item);
  return '<details class="row-more-options lots-section"><summary>Purchase lots' + (lots.length ? " (" + lots.length + ")" : "") + '</summary><div style="margin-top:8px">' +
    (lots.length ? '<div class="lot-head" aria-hidden="true"><span>Bought on</span><span>Units</span><span>Price</span><span>Brokerage</span><span></span></div>' + rows : "") +
    (lots.length ? '<p class="field-help" id="lots-help-' + idx + '">Brokerage and fees on each purchase are part of its cost base.</p>' : '') +
    '<p class="ledger-note lots-note" style="margin-left:0">' + note + '</p>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-lot-add="' + idx + '">+ Add lot</button>' +
  '</div></details>';
}
// Distributions received (v3.38.0) — each payment as it landed: the cash and the franking credit
// from the payment advice. In a named tax year they replace the per-unit estimate; the Benchmarks
// tab counts them in a with-income return. See calc/tax.js personDividends().
export function payoutsSectionHtml(item, idx){
  var pays = Array.isArray(item.payouts) ? item.payouts : [];
  var rows = pays.map(function(p, pi){
    return '<div class="lot-row payout-row" data-payout-index="' + pi + '">' +
      // #261: as the lots — numbered in their names, the franking help visible under the grid.
      '<input type="date" class="po-date field-control field-compact" data-payout-index="' + pi + '" value="' + escapeAttr(p.date || "") + '" aria-label="Paid on (payment ' + (pi + 1) + ')">' +
      '<input type="number" step="0.01" min="0" class="po-cash field-control field-compact" data-payout-index="' + pi + '" value="' + (Number(p.cash) || 0) + '" aria-label="Cash received (payment ' + (pi + 1) + ')">' +
      '<input type="number" step="0.01" min="0" class="po-credit field-control field-compact" data-payout-index="' + pi + '" value="' + (Number(p.credit) || 0) + '" aria-label="Franking credit (payment ' + (pi + 1) + ')" aria-describedby="payouts-help-' + idx + '">' +
      '<button type="button" class="icon-btn btn-danger" data-payout-del="' + idx + ':' + pi + '" aria-label="Delete payment ' + (pi + 1) + '">✕</button>' +
    '</div>';
  }).join("");
  return '<details class="row-more-options payouts-section"><summary>Distributions received' + (pays.length ? " (" + pays.length + ")" : "") + '</summary><div style="margin-top:8px">' +
    (pays.length ? '<div class="lot-head payout-row" aria-hidden="true"><span>Paid on</span><span>Cash</span><span>Franking credit</span><span></span></div>' + rows : "") +
    (pays.length ? '<p class="field-help" id="payouts-help-' + idx + '">The franking credit is on the payment advice — 0 for unfranked or foreign income.</p>' : '') +
    '<p class="ledger-note payouts-note" style="margin-left:0">' + payoutsNoteText(item) + '</p>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-payout-add="' + idx + '">+ Add payment</button>' +
  '</div></details>';
}
export function payoutsNoteText(item){
  var pays = Array.isArray(item.payouts) ? item.payouts : [];
  if(!pays.length) return "Log each dividend or distribution from its payment advice. In a tax year with payments logged, they replace the per-unit estimate above — unless that year has an annual tax statement, which wins.";
  var cash = pays.reduce(function(s, p){ return s + (Number(p.cash) || 0); }, 0);
  var credit = pays.reduce(function(s, p){ return s + (Number(p.credit) || 0); }, 0);
  return pays.length + " payment" + (pays.length === 1 ? "" : "s") + ": " + fmtCurrency2.format(cash) + " cash" + (credit ? " + " + fmtCurrency2.format(credit) + " franking credits" : "") + ".";
}
export function addAssetPayout(idx){
  var item = state.assets[idx];
  if(!item) return;
  if(!Array.isArray(item.payouts)) item.payouts = [];
  item.payouts.push({ id: genId("po"), date: localDateStr(), cash: 0, credit: 0 });
}

// Annual tax statements (v3.22.0) — see calc/tax.js personFundStatements(). One card per year,
// fields labelled with the myTax label they come from so they can be copied straight off the
// statement's "Part A" summary. Statement years replace the dividend-per-unit estimate.
var STATEMENT_FIELDS = [
  ["u13", "13U Non-primary production income"], ["c13", "13C Franked distributions"],
  ["q13", "13Q Franking credits"], ["h18", "18H Total current year capital gains"],
  ["discount18", "Capital gains – discount method"], ["other18", "Capital gains – other method"],
  ["e20", "20E Assessable foreign income"], ["m20", "20M Other net foreign income"],
  ["o20", "20O Foreign income tax offset"], ["cash", "Net cash distribution"],
  ["cbIncrease", "AMIT cost base increase (shortfall)"], ["cbDecrease", "AMIT cost base decrease (excess)"]
];
export function statementsSectionHtml(item, idx){
  var sts = Array.isArray(item.taxStatements) ? item.taxStatements : [];
  var thisFy = financialYearOf(localDateStr());
  var cards = sts.map(function(st, si){
    var years = [];
    for(var y = thisFy - 6; y <= thisFy; y++) years.push(y);
    if(years.indexOf(Number(st.fy)) === -1) years.unshift(Number(st.fy));
    var key = encodeURIComponent('holding-statement:' + (item.id == null ? idx : item.id) + ':' + si);
    function amountField(name, label, options){
      return '<div class="m-edit-field' + (name === 'units' ? ' span2' : '') + '">' + fieldHtml(Object.assign({
        id:'statement-' + key + '-' + name, label:label, type:'number', value:Number(st[name]) || 0,
        className:'stmt-field', attrs:{step:'0.01','data-stmt-index':si,'data-stmt-key':name}
      }, options || {})) + '</div>';
    }
    return '<div class="stmt-card" data-stmt-index="' + si + '">' +
      '<div class="stmt-head">' + fieldHtml({id:'statement-' + key + '-fy', label:'Financial year', type:'select', value:Number(st.fy), className:'stmt-fy',
        attrs:{'data-stmt-index':si}, options:years.map(function(y){ return {value:y,label:fyLabel(y)}; })}) +
      '<button type="button" class="icon-btn btn-danger" data-stmt-del="' + idx + ':' + si + '" aria-label="Delete the ' + fyLabel(Number(st.fy)) + ' statement">✕</button></div>' +
      '<div class="m-edit-grid">' + STATEMENT_FIELDS.map(function(f){ return amountField(f[0],f[1]); }).join('') +
        amountField('units','Units held at 30 June',{attrs:{step:'any',min:0,'data-stmt-index':si,'data-stmt-key':'units'},
          help:'Spreads the AMIT adjustment across the units, so a later sale adds the right amount per unit sold.'}) +
      '</div>' +
    '</div>';
  }).join("");
  return '<details class="row-more-options stmts-section"><summary>Annual tax statements' + (sts.length ? " (" + sts.length + ")" : "") + '</summary><div style="margin-top:8px">' +
    '<p class="ledger-note" style="margin-left:0">For an ETF or managed fund: copy Part A of the fund\'s annual tax statement. A year with a statement replaces the dividend estimate above for that year, and its capital gains, foreign income and offsets go on the tax card.</p>' +
    // Same rule as an unattributed deduction: with two people and no owner set, nobody claims it —
    // which would otherwise look like the statement silently did nothing.
    (!item.person && getTaxPeople().length > 1 && sts.length ? '<p class="ledger-note warn" style="margin-left:0">Set this holding\'s Person — with two of you and none set, these statements aren\'t on either tax return.</p>' : '') +
    cards +
    '<button type="button" class="btn btn-sm btn-ghost" data-stmt-add="' + idx + '">+ Add statement</button>' +
  '</div></details>';
}
export function addAssetStatement(idx){
  var item = state.assets[idx];
  if(!item) return;
  if(!Array.isArray(item.taxStatements)) item.taxStatements = [];
  // The last complete financial year — the one whose statement arrives each July-September.
  var fy = financialYearOf(localDateStr()) - 1;
  var used = item.taxStatements.map(function(s){ return Number(s.fy); });
  while(used.indexOf(fy) !== -1) fy--;
  var st = { fy: fy, units: Number(item.quantity) || 0 };
  STATEMENT_FIELDS.forEach(function(f){ st[f[0]] = 0; });
  item.taxStatements.push(st);
  item.taxStatements.sort(function(a, b){ return Number(b.fy) - Number(a.fy); });
}

// Says whether the lots and the holding agree — they can drift (units bought before lots were
// kept, a transfer in), and a sale beyond what the lots hold needs its cost base typed by hand.
export function lotsNoteText(item){
  var lots = Array.isArray(item.lots) ? item.lots : [];
  if(!lots.length) return "Bought in more than one go? Add each purchase from your broker's statements, and sales will use the oldest first, discounting each parcel on its own date.";
  var avail = lotsUnitsAvailable(item);
  var held = Number(item.quantity) || 0;
  return fmtQtyDisplay.format(avail) + " unsold units across " + lots.length + " lot" + (lots.length === 1 ? "" : "s") +
    (Math.abs(avail - held) > 1e-6 ? " — the holding shows " + fmtQtyDisplay.format(held) + ", so a sale beyond the lots needs its cost base typed." : ". Sales use the oldest first.");
}
export function addAssetLot(idx){
  var item = state.assets[idx];
  if(!item) return;
  if(!Array.isArray(item.lots)) item.lots = [];
  item.lots.push({ id: genId("lot"), date: localDateStr(), units: 0, price: Number(item.price) || 0, brokerage: 0, soldUnits: 0 });
}
// Keeps Avg cost in step with the lots, so the holding's gain figure and the lots never disagree.
export function syncAvgCostFromLots(item){
  var avg = lotsAverageCost(item);
  if(avg != null) item.avgCost = avg;
}

// The franking credit and grossed-up figure for one holding, shown under the Franked % field —
// because "$700 cash" and "$1,000 of taxable income with a $300 credit" are very different
// statements and only the second one is what goes on a return.
// Records a sale against a holding and reduces the units held — a sale that didn't change the
// holding would leave the portfolio claiming units that are gone, which is worse than not
// recording it at all.
//
// The cost base defaults to the purchase lots (FIFO) when they're kept, else to avgCost x
// units when left blank — and a sale is refused when neither exists, rather than recorded at
// a $0 cost base (IN-1). Typing a cost base is an explicit override; typing only an acquired
// date is not one, since the lots already carry each parcel's own date for the discount.
export function recordAssetSale(idx, input){
  var item = state.assets[idx];
  if(!item) return null;
  var units = Math.max(0, Number(input.units) || 0);
  var proceeds = Math.max(0, Number(input.proceeds) || 0);
  if(!units || !proceeds) return { error: "Enter both the units sold and what you sold them for." };
  var held = Math.max(0, Number(item.quantity) || 0);
  if(units > held) return { error: "You only hold " + fmtQtyDisplay.format(held) + " units." };
  var manualCost = input.costBase !== "" && input.costBase != null;
  var sale = { date: input.date || localDateStr(), acquired: input.acquired || "", units: units, proceeds: proceeds, costBase: 0 };
  // With purchase lots kept and no cost base typed, the parcels decide the cost base — first-in,
  // first-out — and each parcel is discounted on its own date (calc/tax.js fifoParcels). Typing a
  // cost base is an explicit override and skips the lots, which is why it stays optional. Typing
  // only an acquired date does NOT skip them: the lots are the record of what was paid, and the
  // old code fell back to avgCost x units here, which is $0 when avgCost is null (IN-1 — the
  // demo VAS holding has lots but no avg cost, so a date-only sale overstated the gain ~5.7x).
  // When the lots don't cover the sale, an avg cost that exists still answers it; with neither,
  // the sale is refused rather than recorded at a $0 cost base.
  var fifoDone = false;
  if(!manualCost && lotsUnitsAvailable(item) > 0){
    var fifo = fifoParcels(item, units);
    if(!fifo.error){
      sale.parcels = fifo.parcels;
      sale.costBase = Math.round(fifo.parcels.reduce(function(s, p){ return s + p.costBase; }, 0) * 100) / 100;
      sale.acquired = fifo.parcels.length ? fifo.parcels[0].acquired : "";
      fifo.parcels.forEach(function(p){
        var lot = item.lots.find(function(l){ return l.id === p.lotId; });
        if(lot) lot.soldUnits = Math.round(((Number(lot.soldUnits) || 0) + p.units) * 1e8) / 1e8;
      });
      item.avgCost = lotsAverageCost(item);
      fifoDone = true;
    } else if(item.avgCost == null){
      return { error: fifo.error };
    }
  }
  if(!fifoDone){
    if(!manualCost && item.avgCost == null){
      return { error: "Set the average cost above, or add purchase lots, before recording a sale — without a cost base the whole sale price would count as gain." };
    }
    sale.costBase = manualCost
      ? Math.max(0, Number(input.costBase) || 0)
      : Math.round((item.avgCost != null ? item.avgCost : 0) * units * 100) / 100;
  }
  // AMIT cost base adjustments from the fund's annual statements before the sale: a shortfall
  // raises the cost base of every unit, an excess lowers it. Spread across the parcels by units so
  // each parcel's gain (and discount) stays right. A typed cost base is taken as already final.
  var amitPerUnit = manualCost ? 0 : amitCostBaseAdjustmentPerUnit(item, sale.date);
  if(amitPerUnit){
    sale.amitAdjustment = Math.round(amitPerUnit * units * 100) / 100;
    (sale.parcels || []).forEach(function(p){ p.costBase = Math.max(0, Math.round((p.costBase + amitPerUnit * p.units) * 100) / 100); });
    sale.costBase = Math.max(0, Math.round((sale.costBase + sale.amitAdjustment) * 100) / 100);
  }
  if(!Array.isArray(item.sales)) item.sales = [];
  item.sales.push(sale);
  item.sales.sort(function(a, b){ return (b.date || "").localeCompare(a.date || ""); });
  item.quantity = Math.round((held - units) * 1e8) / 1e8;
  item.amount = Math.round(item.quantity * (Number(item.price) || 0) * 100) / 100;
  return { sale: sale, item: item };
}
export function deleteAssetSale(idx, saleIdx){
  var item = state.assets[idx];
  if(!item || !Array.isArray(item.sales)) return null;
  var removed = item.sales.splice(saleIdx, 1)[0];
  if(!removed) return null;
  // Put the units back: deleting a sale has to undo what recording it did, or a mistyped sale
  // permanently loses units from the portfolio.
  // ...and give the parcels it used back to their lots, or the next sale would skip them.
  (removed.parcels || []).forEach(function(p){
    var lot = (item.lots || []).find(function(l){ return l.id === p.lotId; });
    if(lot) lot.soldUnits = Math.max(0, Math.round(((Number(lot.soldUnits) || 0) - p.units) * 1e8) / 1e8);
  });
  if(removed.parcels && removed.parcels.length) item.avgCost = lotsAverageCost(item);
  item.quantity = Math.round(((Number(item.quantity) || 0) + (Number(removed.units) || 0)) * 1e8) / 1e8;
  item.amount = Math.round(item.quantity * (Number(item.price) || 0) * 100) / 100;
  return removed;
}

export function dividendNoteText(item){
  var d = holdingDividend(item);
  if(!d.cash) return "";
  return fmtCurrency0.format(d.cash) + "/yr cash" +
    (d.credit ? " + " + fmtCurrency0.format(d.credit) + " franking credit = " + fmtCurrency0.format(d.grossedUp) + " declared" : " (unfranked)");
}

// "as of 2026-08-31 · USD" (or just "USD" with no date yet) — always shown, not only once a
// price has been pasted/logged, so the currency is visible from the moment a holding is added.
function priceNoteText(item){
  var currency = holdingCurrency(item);
  return item.priceUpdated ? ("as of " + fmtDate(item.priceUpdated) + " · " + currency) : currency;
}

// A week is generous for a share/crypto price (these move daily) but short enough that it only
// flags a holding genuinely left untouched, not one from yesterday. priceUpdated is set by
// editing the Price field or by the Paste-prices feature — never by Log, which snapshots a
// point-in-time *value* into history, a different concern from "is the live price current".
// Empty priceUpdated (a holding whose price has never been edited/pasted since it was added, mock
// data included) counts as stale too, same as priceNoteText()'s own "no date yet" fallback above.
var STALE_PRICE_DAYS = 7;
function isPriceStale(item){
  return !item.priceUpdated || daysUntil(item.priceUpdated) <= -STALE_PRICE_DAYS;
}
// Small dot + tooltip, not a text badge — the collapsed row has no room to spare (see the
// max-width comment on .m-row-share-value in assets.css) for a second warning label competing
// with the name, price, and gain/loss already fighting for space there.
function stalePriceDotHtml(item){
  if(!isPriceStale(item)) return "";
  var days = item.priceUpdated ? daysUntil(item.priceUpdated) * -1 : null;
  var title = days == null ? "Price never updated — paste or edit it to refresh" : "Price last updated " + days + " day" + (days === 1 ? "" : "s") + " ago";
  return '<span class="h-stale-dot" title="' + escapeAttr(title) + '" aria-label="' + escapeAttr(title) + '"></span>';
}

// Session-only (not persisted, mirrors sharesGainFilter's own convention) — which lookback
// window the "change" badge on every holding uses. Only Log and the price-paste feature ever
// write a .price onto a history entry (see logAssetSnapshot/applyPrices), so a holding with
// no price history at all — or none old enough to reach the selected window — simply has
// nothing to show; there's no synthetic/interpolated fallback here, unlike valueAtDate's
// portfolio-chart use of history, since a made-up price would be actively misleading.
export var sharesChangeWindow = "1d";
export function setSharesChangeWindow(value){
  sharesChangeWindow = value;
  renderSharesSubpage();
}
// The eight windows now live in lib/timerange.js: a transaction list needs exactly the same set,
// and two copies is how "6M" ends up quietly meaning two different things in one app.
var SHARES_CHANGE_WINDOWS = TIME_RANGES;
function priceChangeHtml(item){
  var c = holdingWindowChange(item);
  var win = SHARES_CHANGE_WINDOWS.find(function(w){ return w.key === sharesChangeWindow; });
  var label = win ? sharesWindowLabel(win) : "";
  if(!c) return windowFallbackHtml();
  var dir = changeDir(c.pct);
  var cls = dir > 0 ? "up" : (dir < 0 ? "down" : "");
  var arrow = dir > 0 ? "▲" : (dir < 0 ? "▼" : "–");
  return '<span class="asset-trend ' + cls + '" title="Since ' + escapeAttr(fmtDate(c.fromDate, { year: true })) + '">' + arrow + ' ' + fmtPercent1.format(Math.abs(c.pct)) + ' ' + escapeAttr(label) + '</span>';
}
// "YTD" on the calendar basis, "FYTD" on the financial one — see SHARES_CHANGE_WINDOWS.
function sharesWindowLabel(w){
  return rangeLabel(w, householdYearBasis());
}
function sharesChangeWindowHtml(){
  return timeRangeControlHtml(sharesChangeWindow, "shares-change-window", {
    id: "sharesChangeWindow", ariaLabel: "Price change window",
    yearBasis: householdYearBasis(), titlePrefix: "Price change over the last", picker: false
  });
}
export function patchHoldingRow(tr, item){
  var qty = Number(item.quantity) || 0;
  var price = Number(item.price) || 0;
  var currency = holdingCurrency(item);
  var valueCell = tr.querySelector(".h-value-cell");
  if(valueCell) valueCell.textContent = fmtCurrency0For(currency).format(qty * price);
  var gainCell = tr.querySelector(".h-gain-cell");
  if(gainCell) gainCell.innerHTML = gainLossHtml(item);
  var changeCell = tr.querySelector(".h-change-cell");
  if(changeCell) changeCell.innerHTML = priceChangeHtml(item);
  var priceNote = tr.querySelector(".h-price-note");
  if(priceNote) priceNote.textContent = priceNoteText(item);
  var staleCell = tr.querySelector(".h-stale-cell");
  if(staleCell) staleCell.innerHTML = stalePriceDotHtml(item);
  var subCell = tr.querySelector(".h-sub-cell");
  if(subCell) subCell.textContent = fmtQtyDisplay.format(qty) + " · " + fmtCurrency2For(currency).format(price);
}

// Keeps the Shares page's aggregate gain/loss figure in step with a live qty/avg-cost/price
// edit — patchHoldingRow() above only touches that one row's own gain/loss, not the portfolio
// total, so without this the header figure would go stale until the next full re-render.
export function patchSharesGlance(){
  var el = document.getElementById("sharesGlance");
  if(!el) return;
  el.innerHTML = sharesCompactGlanceHtml(assetCategoryItems("Shares").items);
}

// Session-only (not persisted) — which person's assets every category subpage is filtered to.
// "" = everyone (no filter), "__household" = only items with no person set. Deliberately only
// filters each category's own list/total, not the Summary subpage's headline stats (total net
// worth, liquid/illiquid) or engine.js's totals — those are whole-household figures regardless
// of who's asking to see just their own slice, and property equity/debts have no person field
// to split by anyway.
export var assetPersonFilter = "";
export function setAssetPersonFilter(value){
  assetPersonFilter = value;
  renderAssets();
}
function distinctAssetPersons(){
  var names = {};
  state.assets.forEach(function(a){ if(a.person) names[a.person] = true; });
  return Object.keys(names).sort();
}
function assetPersonMatches(item){
  if(!assetPersonFilter) return true;
  if(assetPersonFilter === "__household") return !item.person;
  return item.person === assetPersonFilter;
}
// Everyone / Household / each tagged person, in the order the sheet lists them.
function assetPersonOptions(){
  return [{ key: "", label: "Everyone" }, { key: "__household", label: "Household" }]
    .concat(distinctAssetPersons().map(function(p){ return { key: p, label: p }; }));
}
function assetPersonLabel(){
  var match = assetPersonOptions().find(function(o){ return o.key === assetPersonFilter; });
  return match ? match.label : "Everyone";
}
export var assetListUi = { filters: "", tool: "" };
export function clearAssetListFilters(cat){
  assetPersonFilter = "";
  if(cat === "Shares"){ sharesGainFilter = ""; sharesSortMode = ""; }
  renderAssets();
}
export function assetPersonSelectHtml(){
  return distinctAssetPersons().length ? '<label class="cf-filter"><span>Person</span><select class="field-control" data-asset-list-person aria-label="Filter assets by person">' +
    assetPersonOptions().map(function(o){ return '<option value="' + escapeAttr(o.key) + '"' + (assetPersonFilter === o.key ? ' selected' : '') + '>' + escapeAttr(o.label) + '</option>'; }).join("") + '</select></label>' : '';
}
function assetListControlsHtml(cat, count, itemsHtml){
  return '<button type="button" class="btn btn-sm btn-ghost" data-asset-list-filters="' + escapeAttr(cat) + '" aria-expanded="' + (assetListUi.filters === cat) + '" aria-controls="assetListFilters-' + escapeAttr(cat) + '">Filters' + (count ? ' (' + count + ')' : '') + '</button>' +
    listActionsHtml(cat + ' tools', itemsHtml);
}
function assetAppliedHtml(cat){
  var labels = assetPersonFilter ? [assetPersonLabel()] : [];
  if(cat === "Shares"){
    if(sharesGainFilter) labels.push(SHARES_GAIN_FILTERS.find(function(f){ return f.key === sharesGainFilter; }).label);
    if(sharesSortMode) labels.push(SHARES_SORT_OPTIONS.find(function(s){ return s.key === sharesSortMode; }).label);
  }
  return labels.length ? '<div class="record-applied"><span>' + labels.map(escapeAttr).join(' · ') + '</span><button type="button" class="btn btn-sm btn-ghost" data-asset-list-clear="' + escapeAttr(cat) + '">Clear</button></div>' : '';
}
// One chip, not a rail. This used to be a second row of .subnav pills sitting directly under the
// real subnav, distinguishable from it only by a border — so the page had two strips competing to
// be "the tabs". Phrased as a sentence ("Showing Everyone") so it reads as state rather than
// navigation, and the options live in a sheet, which is where a control you change occasionally
// belongs.
export function renderAssetPersonFilter(){
  var el = document.getElementById("assetsPersonFilter");
  if(!el) return;
  // Nobody's tagged a person yet — nothing to filter by, so stay out of the way entirely rather
  // than offering a chip whose sheet has only "Everyone" and "Household" in it.
  if(!distinctAssetPersons().length){ el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = '<button type="button" class="filter-chip" data-asset-person-open ' +
      'aria-haspopup="dialog" title="Choose whose assets to show">Showing <b>' + escapeAttr(assetPersonLabel()) + '</b>' +
      '<span class="filter-chip-caret" aria-hidden="true">▾</span></button>';
}
// Session-only, like every other overlay's state here: null when the sheet is closed.
export var assetPersonSheetOpen = false;
export function setAssetPersonSheetOpen(open){ assetPersonSheetOpen = open; }
// Reuses the .review-backdrop/.review-panel shell every other sheet in this app uses, so it
// inherits the bottom-anchored-on-mobile treatment and the shared backdrop behaviour for free.
export function renderAssetPersonSheet(){
  var root = document.getElementById("assetPersonSheetRoot");
  if(!root) return;
  if(!assetPersonSheetOpen){ root.innerHTML = ""; return; }
  var rows = assetPersonOptions().map(function(o){
    var selected = assetPersonFilter === o.key;
    return '<button type="button" class="qfab-action' + (selected ? " is-selected" : "") + '" data-asset-person-filter="' + escapeAttr(o.key) + '"' +
      ' aria-pressed="' + (selected ? "true" : "false") + '">' +
      '<span class="qfab-action-label">' + escapeAttr(o.label) + '</span>' +
      '<span class="qfab-action-hint">' + escapeAttr(assetPersonHint(o.key)) + '</span>' +
    '</button>';
  }).join("");
  root.innerHTML = '<div class="review-backdrop" data-asset-person-backdrop>' +
    '<div class="review-panel qfab-panel" role="dialog" aria-modal="true" aria-label="Show assets for">' +
      '<div class="review-head"><h4>Show assets for</h4><button type="button" class="icon-btn" data-asset-person-close aria-label="Close">✕</button></div>' +
      '<div class="qfab-actions">' + rows + '</div>' +
    '</div></div>';
}
function assetPersonHint(key){
  if(key === "") return "Every asset, however it's tagged";
  if(key === "__household") return "Only assets with no person on them";
  return "Only assets tagged " + key;
}

function assetCategoryItems(cat){
  var items = [], indices = [];
  state.assets.forEach(function(a, idx){ if((a.category || "Other") === cat && assetPersonMatches(a)){ items.push(a); indices.push(idx); } });
  return { items: items, indices: indices };
}

// Session-only keys follow the shared row controller: "assets:<index>" in every category.
export var modernAssetRowOpen = {};

// Every item in a category gets a color, cycling the same 8-color series used everywhere else —
// shared by each row's identity dot and the category's composition bar so the two stay in sync.
function assetRowMeta(data){
  return data.items.map(function(item, i){ return { item: item, idx: data.indices[i], colorIdx: i % 8 }; });
}
function modernAssetCompBarHtml(rowMeta){
  var segs = rowMeta.map(function(m){ return { item: m.item, colorIdx: m.colorIdx, amount: Math.max(0, Number(m.item.amount) || 0) }; })
    .filter(function(x){ return x.amount > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.amount; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.amount / total : 0;
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.amount + ' 1 0%"' + figureAttrs((x.item.what == null ? '' : x.item.what) + ': ' + fmtCurrency0.format(x.amount) + ' (' + fmtPercent1.format(pct) + ')') + '></div>';
  }).join("") + '</div>';
}
// v3.114.0: super between statements — roughly where it stands today, marked as an estimate.
var SUPER_ESTIMATE_HELP = "From the last statement, plus employer super since (after the 15% contributions tax) and growth at the projection's return. Replace it with the real figure when the next statement comes.";
export function superEstimateSubHtml(item, today){
  if(item.category !== "Super") return "";
  var est = superEstimate(item, today || localDateStr());
  if(!est || est.days < 30) return "";
  return '<div class="m-row-sub est-note">≈ ' +
    fmtCurrency0.format(est.value) + ' today, estimated from ' + fmtCurrency0.format(est.from.value) + ' on ' + escapeAttr(fmtDate(est.from.date)) + '</div>';
}
export function modernAssetRowHtml(item, idx, colorIdx){
  var estimateNote = superEstimateSubHtml(item);
  var isOpen = !!modernAssetRowOpen["assets:" + idx];
  var dot = colorIdx != null ? '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>' : "";
  var summary = '<div class="m-row-summary" role="button" tabindex="0" data-row-toggle' + (estimateNote ? ' aria-describedby="superEstimateHelp"' : '') + '>' +
    dot +
    '<div style="flex:1 1 auto; min-width:0"><div class="m-row-name">' + escapeAttr(item.what || "Asset") + '</div>' + estimateNote + '</div>' +
    '<span class="m-row-amt" data-computed="amt">' + fmtCurrency0.format(Number(item.amount) || 0) + '</span>' +
    '<span class="m-row-chev" aria-hidden="true">✕</span>' +
  '</div>';
  var field = ledgerFields(item, "assets", idx, "asset");
  var valueHelp = item.category === "Super"
    ? "Enter a confirmed balance. Any estimate shown uses the last snapshot, projected growth and employer super after contributions tax. Record value saves a dated snapshot."
    : "Enter the value to track. Record value saves a dated snapshot for the history chart.";
  var edit = '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad">' +
    '<div class="m-edit-grid">' +
      field("a-what", "Asset name", {value:item.what || ""}, {className:"span3"}) +
      field("a-category", "Category", {type:"select",value:item.category,options:ASSET_CATEGORIES.map(function(c){return {value:c,label:c};}),help:"Choose where this asset is grouped."}) +
      field("a-amount", "Value", {type:"number",value:item.amount,attrs:{step:100,min:0},help:valueHelp}, {className:"span2"}) +
      field("a-person", "Person", {value:item.person || "",attrs:{list:"personSuggestions"},placeholder:"Household",help:item.category === "Super" ? "Use the matching person's name to include their employer contributions in the super estimate. Leave blank for the household." : "Leave blank for a household asset."}, {className:"span3"}) +
      // #398: what a cash account pays — Year in review compares it with an offset. Entered, never fetched.
      (item.category === "Cash" ? field("a-rate", "Interest rate", {type:"number",value:item.interestRate == null ? "" : item.interestRate,unit:"% a year",attrs:{step:"0.01",min:"0",max:"25",inputmode:"decimal"},help:"What this account pays a year, before tax. Year in review compares it with an offset. Leave blank if you don't know it."}, {className:"span2"}) : "") +
    '</div>' +
    '<div class="m-edit-actions">' + (item.id ? detailLinkHtml("asset", item.id, "View details", "btn btn-ghost btn-sm") : "") + '<button type="button" class="btn btn-ghost btn-sm" data-asset-log="' + idx + '" aria-describedby="' + escapeAttr(ledgerFieldId(item, "assets", idx, "asset", "a-amount") + "-help") + '">Record value</button><button type="button" class="btn btn-danger btn-sm row-del" data-asset-del="' + idx + '" aria-label="Delete asset">Delete</button></div>' +
  '</div></div></div>';
  return '<div class="m-row' + (isOpen ? " open" : "") + '" data-section="assets" data-index="' + idx + '">' + summary + rowEditSlot(isOpen, edit) + '</div>';
}

// #255: an add button names the thing it adds, lower case — "+ Add cash account", not "+ Add Cash".
var ADD_NOUN = { Cash: "cash account", Super: "super fund", Other: "other asset" };
export function renderAssetCategoryPage(cat){
  var container = document.getElementById("assetsSub-" + cat);
  if(!container) return;
  var oldHelp = container.querySelector("#superEstimateHelp");
  var helpOpen = !!(oldHelp && oldHelp.classList.contains("help-open"));
  var data = assetCategoryItems(cat);
  var total = data.items.reduce(function(s, a){ return s + (Number(a.amount) || 0); }, 0);
  var footerBtn = '<button type="button" class="btn btn-sm' + (data.items.length ? " btn-ghost" : "") + '" data-add="assets:' + escapeAttr(cat) + '">+ Add ' + escapeAttr(ADD_NOUN[cat] || String(cat).toLowerCase()) + '</button>';
  var body;
  if(!data.items.length){
    // #255 step 3: no results offers to clear the filter; empty, the add button that follows.
    body = (assetPersonFilter ? emptyStateHtml("No assets match this person.", { attrs: { "data-asset-person-filter": "" }, label: "Show everyone" })
      : emptyStateHtml("No " + cat + " tracked yet.", { beside: true })) + footerBtn;
  } else {
    var rowMeta = assetRowMeta(data);
    body = '<div class="m-card" id="assetsComp-' + cat + '">' + modernAssetCompBarHtml(rowMeta) + '<div class="m-rows m-asset-rows">' + rowMeta.map(function(m){ return modernAssetRowHtml(m.item, m.idx, m.colorIdx); }).join("") + '</div></div><div class="ledger-footer">' + footerBtn + '</div>';
  }
  // Every category gets the value-over-time chart Shares has had to itself. A test household's data
  // makes the case: super carried 13 months of logged history and showed it as a 56px sparkline,
  // while Shares — nine days of history — had a full chart.
  var historyCard = data.items.length
    ? '<details class="ledger" open><summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg>' +
        '<h2 class="section-title">' + escapeAttr(cat) + ' over time</h2></div></summary>' +
        '<div class="ledger-body"><div id="assetHistoryPanel-' + escapeAttr(cat) + '"></div></div></details>'
    : "";
  // Contributions remain available below the funds; the list leads with records.
  var superCard = cat === "Super" ? superContributionsCardHtml(superContributions(currentTaxFy()), fyLabel(currentTaxFy())) : "";
  if(cat === "Super"){
    var controls = assetListControlsHtml(cat, assetPersonFilter ? 1 : 0, '<button type="button" class="btn btn-sm btn-ghost" data-asset-list-jump="superContributions">Contributions</button>');
    container.innerHTML = '<p class="page-intro help' + (helpOpen ? ' help-open' : '') + '" id="superEstimateHelp">' + escapeAttr(SUPER_ESTIMATE_HELP) + '</p><div class="ledgers"><section class="ledger record-list">' + listToolbarHtml(cat, fmtCurrency0.format(total), controls) +
      '<div class="ledger-body"><div id="assetListFilters-Super" class="record-filter-panel"' + (assetListUi.filters === cat ? '' : ' hidden') + '><div class="record-filter-heading"><b>Filters</b><button type="button" class="btn btn-sm" data-asset-list-filters="Super">Done</button></div>' + (assetPersonSelectHtml() || '<p class="record-summary">Tag funds with a person to filter them.</p>') + '</div>' + assetAppliedHtml(cat) + body + '</div></section>' +
      '<div id="superContributions">' + superCard + '</div>' + historyCard + '</div>';
  } else container.innerHTML = '<div class="ledgers"><details class="ledger" open>' +
    '<summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg><h2 class="section-title">' + escapeAttr(cat) + '</h2></div>' +
    '<div class="ledger-total">Total <b>' + fmtCurrency0.format(total) + '</b></div></summary>' +
    '<div class="ledger-body">' + body + '</div></details>' + historyCard + '</div>';
  if(data.items.length) renderAssetCategoryHistoryChart(cat);
}

// One category's logged value over time. Shares keeps its own chart (it also plots per-holding
// prices); this is the same question for every other category, which until now had no answer
// beyond a row sparkline.
export function renderAssetCategoryHistoryChart(cat){
  var container = document.getElementById("assetHistoryPanel-" + cat);
  if(!container) return;
  var data = assetCategoryItems(cat);
  var today = localDateStr();
  var records = data.items.map(function(a){ return { history: a.history, current: a.amount }; });
  var dates = observationDates(records.map(function(r){ return r.history; }), [today]);
  // Two real observations, not two dates: appending today always gives at least one, so counting
  // dates alone would draw a "trend" through a single logged point and a value typed in a box.
  var logged = observationDates(records.map(function(r){ return r.history; }), []);
  if(logged.length < 2){
    container.innerHTML = '<p style="color:var(--ink-soft);font-size:var(--fs-sm);margin:0">Press <b>Record value</b> on a ' +
      escapeAttr(cat) + ' row at least twice — a month apart, say — and its value over time appears here. ' +
      (logged.length === 1 ? "One snapshot so far." : "None logged yet.") + '</p>';
    return;
  }
  var points = trimUntracked(categorySeries(records, dates, { today: today }));
  container.innerHTML = "";
  var chartDiv = document.createElement("div");
  container.appendChild(chartDiv);
  renderLineChart(chartDiv, [{ label: cat, colorClass: "series-color-0", points: points }], {
    height: 200,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: dateAxisFormat(points),
    xTickCount: Math.min(6, Math.max(2, points.length)),
    ariaLabel: cat + " value over time",
    baseline: "auto",
    // Logged snapshots hold until the next reading; see the stepped note in charts.js.
    stepped: true,
    alwaysLegend: false
  });
  var first = points[0], last = points[points.length - 1];
  var delta = last.y - first.y;
  var note = document.createElement("p");
  note.className = "ledger-note";
  note.style.margin = "8px 0 0";
  note.innerHTML = (delta >= 0 ? "Up " : "Down ") + "<b>" + fmtCurrency0.format(Math.abs(delta)) + "</b> since " +
    escapeAttr(fmtDate(first.dateLabel)) + " — from your logged snapshots, not a projection.";
  container.appendChild(note);
}

export function patchVehicleRow(tr, item){
  var valueCell = tr.querySelector(".v-value-cell");
  if(valueCell) valueCell.innerHTML = "Current value <b>" + fmtCurrency0.format(Number(item.amount) || 0) + "</b>" + (item.computed ? '<span class="computed-note">auto</span>' : '<span class="computed-note">set price + date to auto-depreciate</span>');
}

export function modernVehicleRowHtml(item, idx, colorIdx){
  var isOpen = !!modernAssetRowOpen["assets:" + idx];
  var dot = colorIdx != null ? '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>' : "";
  var summary = '<div class="m-row-summary" role="button" tabindex="0" data-row-toggle>' +
    dot +
    '<div style="flex:1 1 auto; min-width:0"><div class="m-row-name">' + escapeAttr(item.what || "Vehicle") + '</div></div>' +
    '<span class="m-row-amt" data-computed="amt">' + fmtCurrency0.format(Number(item.amount) || 0) + '</span>' +
    '<span class="m-row-chev" aria-hidden="true">✕</span>' +
  '</div>';
  var field = ledgerFields(item, "assets", idx, "vehicle");
  var edit = '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad">' +
    '<div class="m-edit-grid">' +
      field("v-what", "Vehicle name", {value:item.what || ""}, {className:"span3"}) +
      field("v-purchaseprice", "Purchase price", {type:"number",value:Number(item.purchasePrice) || 0,attrs:{step:500,min:0},help:"A positive price and purchase date enable the declining-balance estimate. Blank or 0 keeps the current stored value instead."}, {className:"span2"}) +
      field("v-deprate", "Depreciation per year", {type:"number",value:item.depreciationRate == null ? "" : item.depreciationRate,attrs:{step:"0.5",min:0,max:100},unit:"%",help:"The yearly percentage removed from the remaining value. Blank or 0 applies no depreciation."}) +
      field("v-purchasedate", "Purchase date", {type:"date",value:item.purchaseDate || "",help:"The estimate runs from this date. Leave blank to keep the current stored value."}, {className:"span3"}) +
      field("v-person", "Person", {value:item.person || "",attrs:{list:"personSuggestions"},placeholder:"Household",help:"Leave blank for a household vehicle."}, {className:"span3"}) +
    '</div>' +
    '<p class="ledger-note v-value-cell" style="margin:8px 0 0">Current value <b>' + fmtCurrency0.format(Number(item.amount) || 0) + '</b>' + (item.computed ? '<span class="computed-note">auto</span>' : '<span class="computed-note">set price + date to auto-depreciate</span>') + '</p>' +
    '<p class="field-help" id="' + escapeAttr(ledgerFieldId(item, "assets", idx, "vehicle", "record-help")) + '">Record value saves today’s current value as a dated snapshot for the history chart.</p>' +
    '<div class="m-edit-actions">' + (item.id ? detailLinkHtml("asset", item.id, "View details", "btn btn-ghost btn-sm") : "") + '<button type="button" class="btn btn-ghost btn-sm" data-asset-log="' + idx + '" aria-describedby="' + escapeAttr(ledgerFieldId(item, "assets", idx, "vehicle", "record-help")) + '">Record value</button><button type="button" class="btn btn-danger btn-sm row-del" data-asset-del="' + idx + '" aria-label="Delete vehicle">Delete</button></div>' +
  '</div></div></div>';
  return '<div class="m-row' + (isOpen ? " open" : "") + '" data-section="assets" data-index="' + idx + '">' + summary + rowEditSlot(isOpen, edit) + '</div>';
}

export function renderVehiclesSubpage(){
  var container = document.getElementById("assetsSub-Vehicle");
  if(!container) return;
  var data = assetCategoryItems("Vehicle");
  var total = data.items.reduce(function(s, a){ return s + (Number(a.amount) || 0); }, 0);
  var footerBtn = '<button type="button" class="btn btn-sm' + (data.items.length ? " btn-ghost" : "") + '" data-add="vehicle" aria-describedby="vehicleMethodHelp">+ Add vehicle</button>';
  var body;
  if(!data.items.length){
    body = emptyStateHtml("No vehicles tracked yet.", { beside: true }) + footerBtn;
  } else {
    var rowMeta = assetRowMeta(data);
    body = '<div class="m-card" id="assetsComp-Vehicle">' + modernAssetCompBarHtml(rowMeta) + '<div class="m-rows m-asset-rows">' + rowMeta.map(function(m){ return modernVehicleRowHtml(m.item, m.idx, m.colorIdx); }).join("") + '</div></div><div class="ledger-footer">' + footerBtn + '</div>';
  }
  container.innerHTML = '<div class="ledgers"><details class="ledger" open>' +
    '<summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg><h2 class="section-title">Vehicle</h2></div>' +
    '<div class="ledger-total">Total <b>' + fmtCurrency0.format(total) + '</b></div></summary>' +
    '<div class="ledger-body"><p class="ledger-note help" id="vehicleMethodHelp" style="margin-left:0">Track a car or other depreciating vehicle — enter purchase price, date, and an annual depreciation rate and its current value is estimated for you. Declining-balance depreciation is an estimate, not a market valuation. A positive purchase price and purchase date recalculate the value; missing either keeps the stored value. Blank or 0 depreciation applies no decline.</p>' + body + '</div></details>' +
    // Vehicles get the same over-time chart as every other category. Theirs is the one most likely
    // to be empty — a depreciating car is exactly the thing nobody logs — so the panel's job here
    // is mostly to say that out loud rather than to draw anything.
    (data.items.length
      ? '<details class="ledger" open><summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg>' +
        '<h2 class="section-title">Vehicle over time</h2></div></summary>' +
        '<div class="ledger-body"><div id="assetHistoryPanel-Vehicle"></div></div></details>'
      : "") +
    '</div>';
  if(data.items.length) renderAssetCategoryHistoryChart("Vehicle");
}

function modernShareRowHtml(item, idx, colorIdx){
  var qty = Number(item.quantity) || 0;
  var price = Number(item.price) || 0;
  var currency = holdingCurrency(item);
  var isOpen = !!modernAssetRowOpen["assets:" + idx];
  var initials = (item.symbol || item.what || "?").slice(0, 2).toUpperCase();
  var avatar = '<span class="m-avatar' + (colorIdx != null ? " series-color-" + colorIdx : " m-avatar-neutral") + '" aria-hidden="true">' + escapeAttr(initials) + '</span>';
  var spark = sparklineHtml(item.history) || sparklinePlaceholderHtml();
  // Qty · current price, not qty · avg cost — the collapsed row's one line of secondary detail
  // should explain the Value figure shown to its right (qty * price), and price is what's
  // actually live/changing day to day. Avg cost is a cost-basis input you set once and rarely
  // revisit; it's still right there under "More options" (below), just not fighting price for
  // the one line of room here.
  // Symbol leads (bold, never truncates), the full name follows as a secondary, truncatable
  // label — a ticker is short by nature ("BBD" vs. "Banco Bradesco S.A."), so leading with it is
  // what actually leaves enough room for the sparkline to stay visible at every width instead of
  // needing to hide below 640px (the previous fix). Falls back to the name alone, in the primary
  // weight, for a holding with no symbol set.
  var symbolText = (item.symbol || "").trim();
  var name = symbolText || item.what || "Holding";
  var titleHtml = '<span class="m-row-name">' + (item.id ? detailLinkHtml("asset", item.id, name, "", name + " details") : escapeAttr(name)) + '</span>' +
    (symbolText ? '<span class="m-row-name-secondary">' + escapeAttr(item.what) + '</span>' : '');
  var summary = '<div class="m-row-summary share-row-summary">' +
    avatar +
    '<div class="m-row-share-name">' +
      // A sibling to .m-row-name, not nested inside it — .m-row-name-secondary truncates with an
      // ellipsis when the name is long, and a dot nested inside that same overflow:hidden box
      // would get clipped away right when a long name needs it most. m-row-name-line's own flex
      // row keeps the dot as a flex:none item that always renders at fixed size (see assets.css).
      '<div class="m-row-name-line">' + titleHtml + '<span class="h-stale-cell">' + stalePriceDotHtml(item) + '</span></div>' +
      '<div class="m-row-sub h-sub-cell">' + fmtQtyDisplay.format(qty) + ' · ' + fmtCurrency2For(currency).format(price) + '</div>' +
    '</div>' +
    spark +
    '<button type="button" class="share-row-toggle" data-row-toggle aria-haspopup="dialog">' +
      '<span class="visually-hidden">Edit ' + escapeAttr(name) + ' </span>' +
      '<span class="m-row-share-value">' +
        '<span class="m-row-amt h-value-cell" data-computed="amt">' + fmtCurrency0For(currency).format(qty * price) + '</span> ' +
        '<span class="h-gain-cell">' + gainLossHtml(item) + '</span> ' +
        '<span class="h-change-cell">' + priceChangeHtml(item) + '</span>' +
      '</span><span class="m-row-chev" aria-hidden="true">✕</span>' +
    '</button>' +
  '</div>';
  var field = ledgerFields(item, "assets", idx, "holding");
  var edit = '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad">' +
    '<div class="m-edit-grid">' +
      // #261: on the shared field adapter (lib/ledger-table.js) — labels tied to their fields, names that start with what's
      // on screen ("Qty" was named "Quantity"), and help that was a title tooltip shows under its field. The two notes the
      // handlers keep current (.h-price-note, .h-div-note) are those fields' help, so they're described too.
      field("h-what", "Holding name", { value: item.what || "" }, { className: "span3" }) +
      field("h-symbol", "Symbol", { value: item.symbol || "", placeholder: "e.g. CBA", help: "Its ticker — what prices are matched on." }) +
      field("h-qty", "Quantity", { type: "number", value: qty, attrs: { step: "any", min: "0" } }) +
      withNoteClass(field("h-price", "Price per " + (item.market === "Crypto" ? "coin" : "share") + " (" + currency + ")", { type: "number", value: price, attrs: { step: "0.01", min: "0" }, help: priceNoteText(item) }), "h-price-note") +
      field("h-market", "Market", { type: "select", value: item.market || "ASX", options: SHARE_MARKETS.map(function(m){ return { value: m, label: m }; }) }) +
      // v3.178.0 (item 203): its kind for the target mix — from the market unless set (an ASX-listed fund of US shares is international).
      field("h-class", "Kind", { type: "select", value: item.assetClass || "", options: [{ value: "", label: "Automatic (" + (classOf(Object.assign({}, item, { assetClass: "" })) || "") + ")" }]
        .concat(MIX_CLASSES.filter(function(c){ return c !== "Cash"; }).map(function(c){ return { value: c, label: c }; })), help: "Its kind in the target mix." }) +
      field("h-avgcost", "Average cost per " + (item.market === "Crypto" ? "coin" : "share"), { type: "number", value: item.avgCost != null ? item.avgCost : "", placeholder: "—", attrs: { step: "0.01", min: "0" } }) +
      field("h-person", "Person", { value: item.person || "", placeholder: "Household", attrs: { list: "personSuggestions" } }) +
      // Per-unit, not a yearly total: a total would silently become wrong the moment units are
      // bought or sold, which is exactly when nobody thinks to revisit it.
      field("h-dividend", "Dividend per unit, yearly", { type: "number", value: Number(item.dividendPerUnit) || 0, placeholder: "0", attrs: { step: "0.01", min: "0" },
        help: "Yearly distribution per share or unit. Multiplied by the quantity, so it follows the holding when you buy or sell." }) +
      withNoteClass(field("h-franked", "Franked %", { type: "number", value: item.frankedPct == null ? 100 : item.frankedPct, attrs: { step: "5", min: "0", max: "100" },
        help: "How much of the dividend carries a franking credit for company tax already paid — fully franked is 100; LICs, REITs and foreign income are often less. " + dividendNoteText(item) }), "h-div-note") +
    '</div>' +
    lotsSectionHtml(item, idx) +
    payoutsSectionHtml(item, idx) +
    statementsSectionHtml(item, idx) +
    '<details class="row-more-options"><summary>Record a sale (capital gains)</summary><div style="margin-top:8px">' +
      '<div class="m-edit-grid">' +
        field("h-sale-units", "Units sold", { type: "number", placeholder: "0", attrs: { step: "any", min: "0" } }) +
        field("h-sale-proceeds", "Sold for (total)", { type: "number", placeholder: "0", attrs: { step: "0.01", min: "0" }, help: "Total proceeds, after brokerage." }) +
        field("h-sale-date", "Sold on", { type: "date", value: localDateStr() }) +
        field("h-sale-acquired", "Acquired on", { type: "date", placeholder: lotsUnitsAvailable(item) > 0 ? "from purchase lots" : "",
          help: "When you bought these units. Held more than 12 months, an individual's gain is halved — and \u201cmore than\u201d is exact: 12 months to the day doesn't qualify." }) +
        field("h-sale-costbase", "Cost base", { type: "number", placeholder: lotsUnitsAvailable(item) > 0 ? "from purchase lots" : (item.avgCost != null ? "avg cost x units" : "set avg cost above"), attrs: { step: "0.01", min: "0" },
          help: lotsUnitsAvailable(item) > 0 || item.avgCost != null
            ? "What the units cost you, including brokerage. Left blank, it's worked out from " + (lotsUnitsAvailable(item) > 0 ? "the purchase lots." : "the average cost above.")
            : "What the units cost you, including brokerage. No purchase lots and no average cost on this holding — set the average cost above (or add purchase lots) before recording a sale.", }, { className: "span2" }) +
      '</div>' +
      '<div class="m-edit-actions"><button type="button" class="btn btn-sm btn-primary" data-asset-sale="' + idx + '">Record sale</button></div>' +
      salesListHtml(item, idx) +
    '</div></details>' +
    '<div class="m-edit-actions"><button type="button" class="btn btn-ghost btn-sm asset-log-btn" data-asset-log="' + idx + '" title="Record the value above as of today, so it shows up in the portfolio-over-time chart below">Record value</button><button type="button" class="btn btn-danger btn-sm row-del" data-asset-del="' + idx + '" aria-label="Delete holding">Delete</button></div>' +
  '</div></div></div>';
  return '<div class="m-row' + (isOpen ? " open" : "") + '" data-section="assets" data-index="' + idx + '">' + summary + rowEditSlot(isOpen, edit) + '</div>';
}

// Aggregates gain/loss over the selected Change window across a set of holdings (whatever's
// currently visible — already person-filtered by the caller via assetCategoryItems). Only counts
// holdings with price history reaching that far back, same requirement gainLossHtml() uses
// per-row, so a portfolio where nothing's been logged/pasted yet correctly reports "nothing to
// show" rather than a misleading $0. Each holding's own dollar figures get converted to AUD (a
// no-op for anything already AUD) before summing, so a USD holding doesn't get added to an AUD
// one at face value — see toAudAmount() in calc/engine.js.
function sharesGainLossSummary(items){
  var gainDollar = 0, startValue = 0, upCount = 0, downCount = 0, flatCount = 0;
  items.forEach(function(item){
    var g = holdingWindowChange(item);
    if(!g) return;
    var qty = Number(item.quantity) || 0, price = Number(item.price) || 0;
    var gainAud = toAudAmount(item, g.gainDollar);
    gainDollar += gainAud;
    startValue += toAudAmount(item, qty * price) - gainAud;
    if(gainAud > 0.5) upCount++;
    else if(gainAud < -0.5) downCount++;
    else flatCount++;
  });
  var trackedCount = upCount + downCount + flatCount;
  return {
    trackedCount: trackedCount, gainDollar: gainDollar,
    pct: startValue ? gainDollar / startValue : 0,
    upCount: upCount, downCount: downCount, flatCount: flatCount
  };
}
function sharesGlanceBarSegHtml(count, colorStyle, label){
  if(!count) return "";
  return '<div class="tax-waterfall-seg" style="flex:' + count + ' 1 0%;' + colorStyle + '" title="' + count + ' ' + label + '"></div>';
}
function sharesGlanceLegendItemHtml(count, colorStyle, label){
  if(!count) return "";
  return '<div class="tax-waterfall-item"><span class="proj-swatch" style="' + colorStyle + '"></span>' + count + ' ' + label + '</div>';
}
function sharesGainLossGlanceHtml(items){
  var s = sharesGainLossSummary(items);
  if(!s.trackedCount) return "";
  var win = SHARES_CHANGE_WINDOWS.find(function(w){ return w.key === sharesChangeWindow; });
  var label = win ? sharesWindowLabel(win) : "";
  var cls = s.gainDollar > 0.5 ? "up" : (s.gainDollar < -0.5 ? "down" : "");
  var arrow = s.gainDollar > 0.5 ? "▲" : (s.gainDollar < -0.5 ? "▼" : "–");
  return '<div class="shares-glance">' +
    '<div class="shares-glance-figure asset-trend ' + cls + '">' + arrow + ' ' + fmtCurrency0.format(Math.abs(s.gainDollar)) + ' (' + fmtPercent1.format(Math.abs(s.pct)) + ')</div>' +
    '<div class="shares-glance-sub">' + escapeAttr(label) + ' gain/loss, across ' + s.trackedCount + ' holding' + (s.trackedCount === 1 ? "" : "s") + ' with price history</div>' +
    '<div class="tax-waterfall-bar shares-glance-bar">' +
      sharesGlanceBarSegHtml(s.upCount, "background:var(--good)", "up") +
      sharesGlanceBarSegHtml(s.flatCount, "background:var(--ink-soft)", "flat") +
      sharesGlanceBarSegHtml(s.downCount, "background:var(--bad)", "down") +
    '</div>' +
    '<div class="tax-waterfall-legend">' +
      sharesGlanceLegendItemHtml(s.upCount, "background:var(--good)", "up") +
      sharesGlanceLegendItemHtml(s.flatCount, "background:var(--ink-soft)", "flat") +
      sharesGlanceLegendItemHtml(s.downCount, "background:var(--bad)", "down") +
    '</div>' +
  '</div>';
}
function sharesCompactGlanceHtml(items){
  var s = sharesGainLossSummary(items);
  if(!s.trackedCount) return "";
  return '<p class="record-summary"><span class="visually-hidden">Gain/loss </span><b class="asset-trend ' + (s.gainDollar >= 0 ? 'up' : 'down') + '">' +
    (s.gainDollar >= 0 ? '+' : '−') + fmtCurrency0.format(Math.abs(s.gainDollar)) + ' (' + fmtPercent1.format(Math.abs(s.pct)) + ')</b></p>';
}

// Session-only (not persisted, mirrors assetPersonFilter's own convention) — narrows the row
// list/table to holdings whose unrealized gain is positive/negative/not trackable yet.
// Deliberately does NOT affect sharesGainLossGlanceHtml() above: that panel summarizes the whole
// (person-filtered) portfolio, and narrowing the row list below it shouldn't silently change
// what the summary above it means.
export var sharesGainFilter = "";
export function setSharesGainFilter(value){
  sharesGainFilter = value;
  renderSharesSubpage();
}
function sharesGainMatches(item){
  var g = holdingWindowChange(item);
  if(sharesGainFilter === "winners") return !!g && g.gainDollar > 0;
  if(sharesGainFilter === "losers") return !!g && g.gainDollar < 0;
  if(sharesGainFilter === "unset") return !g;
  return true;
}
var SHARES_GAIN_FILTERS = [
  { key: "", label: "All" },
  { key: "winners", label: "▲ Winners" },
  { key: "losers", label: "▼ Losers" },
  // Was "No cost set" back when gain/loss compared against Avg cost — now it's about price
  // history for the selected window instead (see holdingWindowChange), so a holding lands here
  // whenever there's no price logged from at least that far back, cost basis aside.
  { key: "unset", label: "No history" }
];

// Also session-only. "" (Default) keeps whatever order state.assets itself stores them in — the
// same order every other asset category renders in — rather than silently imposing a sort nobody
// asked for the moment this feature shipped.
export var sharesSortMode = "";
export function setSharesSortMode(value){
  sharesSortMode = value;
  renderSharesSubpage();
}
var SHARES_SORT_OPTIONS = [
  { key: "", label: "Sort: Default" },
  { key: "name", label: "Sort: Name (A–Z)" },
  { key: "value-desc", label: "Sort: Value (high–low)" },
  { key: "value-asc", label: "Sort: Value (low–high)" },
  { key: "gain-desc", label: "Sort: Gain/loss $ (high–low)" },
  { key: "gain-asc", label: "Sort: Gain/loss $ (low–high)" },
  { key: "pct-desc", label: "Sort: Gain/loss % (high–low)" },
  { key: "pct-asc", label: "Sort: Gain/loss % (low–high)" }
];
// Sorts items/indices together (indices have to keep pointing at each item's real position in
// state.assets, same convention as every other filtered-then-rendered list in this app) — a
// holding with no price history for the selected window sorts after any gain/loss-figure sort so
// "can't compare" doesn't read as "compares as zero".
function sortShareData(data){
  if(!sharesSortMode) return data;
  var paired = data.items.map(function(item, i){ return { item: item, idx: data.indices[i] }; });
  function value(item){ return (Number(item.quantity) || 0) * (Number(item.price) || 0); }
  paired.sort(function(a, b){
    var ga = holdingWindowChange(a.item), gb = holdingWindowChange(b.item);
    switch(sharesSortMode){
      case "name": return a.item.what.localeCompare(b.item.what);
      case "value-desc": return value(b.item) - value(a.item);
      case "value-asc": return value(a.item) - value(b.item);
      case "gain-desc": return (gb ? gb.gainDollar : -Infinity) - (ga ? ga.gainDollar : -Infinity);
      case "gain-asc": return (ga ? ga.gainDollar : Infinity) - (gb ? gb.gainDollar : Infinity);
      case "pct-desc": return (gb ? gb.pct : -Infinity) - (ga ? ga.pct : -Infinity);
      case "pct-asc": return (ga ? ga.pct : Infinity) - (gb ? gb.pct : Infinity);
      default: return 0;
    }
  });
  return { items: paired.map(function(p){ return p.item; }), indices: paired.map(function(p){ return p.idx; }) };
}
function sharesFilterSortHtml(){
  var filterHtml = '<div class="chip-row" id="sharesGainFilter" role="group" aria-label="Filter holdings">' + SHARES_GAIN_FILTERS.map(function(o){
    return '<button type="button" class="chip' + (sharesGainFilter === o.key ? " active" : "") + '" aria-pressed="' + (sharesGainFilter === o.key) + '" data-shares-gain-filter="' + escapeAttr(o.key) + '">' + escapeAttr(o.label) + '</button>';
  }).join("") + '</div>';
  var sortHtml = '<select class="field-control" id="sharesSortSelect" aria-label="Sort holdings">' + SHARES_SORT_OPTIONS.map(function(o){
    return '<option value="' + o.key + '"' + (sharesSortMode === o.key ? " selected" : "") + '>' + escapeAttr(o.label) + '</option>';
  }).join("") + '</select>';
  return '<div class="shares-toolbar">' + filterHtml + sortHtml + '</div>';
}

export function renderSharesSubpage(){ return keepUi(function(){
  drawSharesSubpage();
  // Keep the selected range visible after a tap redraw, without moving the page vertically.
  var strip = document.getElementById("sharesChangeWindow");
  var active = strip && strip.querySelector('[aria-pressed="true"]');
  if(active && strip.getClientRects().length){
    var box = strip.getBoundingClientRect(), choice = active.getBoundingClientRect();
    if(choice.left < box.left) strip.scrollLeft += choice.left - box.left;
    else if(choice.right > box.right) strip.scrollLeft += choice.right - box.right;
  }
}); }
function drawSharesSubpage(){
  var container = document.getElementById("assetsSub-Shares");
  if(!container) return;
  var allData = assetCategoryItems("Shares");
  var total = allData.items.reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0);
  var filteredPairs = allData.items.map(function(item, i){ return { item: item, idx: allData.indices[i] }; }).filter(function(p){ return sharesGainMatches(p.item); });
  // v3.139.0 (item 174): holdings sold down to nothing go to a Sold list under the rest — kept for
  // their history and capital gains, out of the way of what's held.
  var soldPairs = filteredPairs.filter(function(p){ return isSoldOut(p.item); });
  filteredPairs = filteredPairs.filter(function(p){ return !isSoldOut(p.item); });
  var data = sortShareData({ items: filteredPairs.map(function(p){ return p.item; }), indices: filteredPairs.map(function(p){ return p.idx; }) });
  var soldData = { items: soldPairs.map(function(p){ return p.item; }), indices: soldPairs.map(function(p){ return p.idx; }) };
  var footerBtn = '<button type="button" class="btn btn-sm' + (allData.items.length ? " btn-ghost" : "") + '" data-add="holding" title="Track an individual holding — symbol, quantity, cost, and value. Set Market to Crypto to track a coin the same way.">+ Add holding</button>';
  var toolbar = sharesFilterSortHtml();
  var body;
  if(!allData.items.length){
    body = emptyStateHtml('No share holdings yet — set Market to "Crypto" on a holding to track a coin the same way (quantity, avg cost, gain/loss, sparkline).', { beside: true }) + footerBtn;
  } else if(!data.items.length && !soldData.items.length){
    body = '<p class="ledger-note" style="margin:0 0 12px">No holdings match this filter.</p>';
  } else if(!data.items.length){
    body = '<p class="ledger-note" style="margin:0 0 12px">Nothing held that matches this filter.</p><div class="ledger-footer">' + footerBtn + '</div>';
  } else {
    var rowMeta = assetRowMeta(data);
    body = '<div class="m-card" id="assetsComp-Shares">' + modernAssetCompBarHtml(rowMeta) + '<div class="m-rows m-asset-rows">' + rowMeta.map(function(m){ return modernShareRowHtml(m.item, m.idx, m.colorIdx); }).join("") + '</div></div><div class="ledger-footer">' + footerBtn + '</div>';
  }
  if(soldData.items.length){
    var soldMeta = assetRowMeta(soldData);
    body += '<details class="sold-list"><summary>Sold <span>' + soldData.items.length + ' holding' + (soldData.items.length === 1 ? '' : 's') + ' with nothing left — kept for their history and capital gains</span></summary>' +
      '<div class="m-card"><div class="m-rows m-asset-rows">' + soldMeta.map(function(m){ return modernShareRowHtml(m.item, m.idx, m.colorIdx); }).join("") + '</div></div></details>';
  }
  // Only worth mentioning once there's an actual USD-denominated holding for a rate to convert —
  // same gate sharesPriceTemplateTable() (lib/backup.js) uses to decide whether the template
  // even includes the USDAUD row. Two states: a rate is set (show it, and how stale), or one
  // isn't (flag that Net worth/Dashboard/allocation are currently adding USD holdings' raw
  // numbers in as if they were already AUD — see toAudAmount() in calc/engine.js).
  var hasUsdHoldings = allData.items.some(function(a){ return (MARKET_CURRENCY[a.market] || "AUD") !== "AUD"; });
  var fxNote = !hasUsdHoldings ? "" : (state.fx && state.fx.usdAud
    ? '<p class="ledger-note" style="margin:8px 0"><b>USD → AUD:</b> 1 USD = ' + Number(state.fx.usdAud).toFixed(4) + ' AUD (as of ' + escapeAttr(fmtDate(state.fx.usdAudUpdated)) + ') — used to convert your USD holdings into Net worth, Home, and allocation totals. Re-paste the template below (it includes a conversion row) any time to refresh it.</p>'
    : '');
  // v3.32.1: the no-rate warning used to live inside the collapsed paste tool, so the Shares total
  // and net worth silently added US$ as A$. It now sits above the list, with a field to type the
  // rate straight in rather than only through a pasted price sheet.
  var fxWarn = hasUsdHoldings && !(state.fx && state.fx.usdAud)
    ? '<div class="fx-warn" role="note"><p><b>US$ holdings are being counted as A$.</b> No exchange rate is set, so the total above, net worth and every allocation add US dollars as if they were Australian.</p>' +
      '<label class="fx-warn-field">1 USD = <input class="field-control" type="number" inputmode="decimal" step="0.0001" min="0" placeholder="1.52" data-fx-usdaud aria-label="Australian dollars per US dollar"> AUD</label></div>'
    : '';
  // v3.75.0: prices from a shared Google Sheet, read on open; the paste box stays as the manual way.
  // v3.132.0: automatic prices come first; the Sheet is for whatever they don't cover.
  var ap = state.autoPrices || {}, apr = ap.lastResult;
  // v3.139.0 (item 177): settled — and folded to one line, so the holdings come first — when the
  // automatic read worked and anything it doesn't cover is covered by a Google Sheet that read fine.
  var ps = state.priceSheet || {}, psOk = !!(ps.url && ps.lastResult && ps.lastResult.ok);
  var apSettled = ap.on !== false && apr && apr.ok && (!(apr.missing && apr.missing.length) || psOk);
  var psLine = apr && apr.at ? (apr.ok ? "updated " : "tried ") + new Date(apr.at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) +
    (apr.missing && apr.missing.length ? (psOk ? " · your sheet covers " + apr.missing.length : " · " + apr.missing.length + " not covered") : "") : "";
  var pasteTool = allData.items.length
    ? '<details class="tax-advanced" style="margin:0 0 14px"' + (apSettled && !priceSheetUi.open && !pricePasteOpen() ? '' : ' open') + ' data-ps-panel><summary>Prices' + (psLine ? ' <span class="ps-summary-line">' + escapeAttr(psLine) + '</span>' : '') + '</summary>' +
        autoPricesCardHtml() + fxNote +
        '<details class="ps-manual"' + (state.priceSheet && state.priceSheet.url ? ' open' : '') + '><summary>Your own Google Sheet — for anything the above doesn\'t cover</summary>' + priceSheetCardHtml() + '</details>' +
        '<details class="ps-manual"' + (pricePasteOpen() ? ' open' : '') + '><summary>Or paste prices by hand</summary>' +
        '<p class="ledger-note" id="sharesPasteHelp" style="margin:8px 0">Copy the Symbol and Price columns from any sheet and paste the two-column range below. Matches holdings by ticker (add ASX: or NASDAQ: when you hold one ticker on two markets); a USDAUD row updates the exchange rate. You see every change before anything is updated.</p>' +
        '<div style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="sharesCopyPriceTemplateBtn" title="Just the Symbol and Price list, with a GOOGLEFINANCE formula for each holding">⧉ Copy price list</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="sharesExportPriceTemplateBtn">⇩ Download price list</button>' +
        '</div>' +
        // #261: a label the box keeps once something's pasted — it had a placeholder only.
        '<label class="field-label" for="sharesPasteArea">Prices to paste (Symbol and Price)</label>' +
        '<textarea class="field-control" id="sharesPasteArea" aria-describedby="sharesPasteHelp" rows="4" placeholder="CBA&#9;105.32&#10;BHP&#9;43.10" style="width:100%;box-sizing:border-box;font-family:var(--font-num);font-size:var(--fs-sm);padding:8px;background:var(--paper-sunken);border:1px solid var(--border);border-radius:8px;color:var(--ink);resize:vertical">' + escapeAttr(pricePasteText()) + '</textarea>' +
        // #265: read into a review first; nothing is written until Update in that review.
        '<div style="margin-top:8px"><button type="button" class="btn btn-sm" id="sharesPasteApply">Review prices</button></div>' +
        '<div id="sharesPasteReview" class="price-review"' + (pricePasteOpen() ? '' : ' hidden') + '>' + pricePastePanelHtml() + '</div>' +
        '</details>' +
      '</details>'
    : "";
  var historyPanel = allData.items.length
    ? '<details class="ledger" open><summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg><h2 class="section-title">Shares value over time</h2></div></summary>' +
      '<div class="ledger-body"><div id="sharesHistoryPanel"></div></div></details>'
    : "";
  const performance=portfolioPerformance(allData.items,householdYearWindow());
  const weights=portfolioWeights(performance);
  const incomplete=performance.rows.some(r=>r.value>0 && !r.hasCost);
  const overlaps=commonExposures(performance,allData.items);
  const composition='<details class="work-fold"><summary>Fund overlap · '+overlaps.length+' shared holdings</summary>'+
    '<p class="work-note">Calculated only from entered percentages. Unlisted holdings and direct shares are excluded. Use the same exchange and symbol in each fund.</p>'+
    overlaps.map(group=>'<div class="work-row"><span>'+escapeAttr(group.name)+'<small>'+escapeAttr([...group.sources].join(", "))+'</small></span><b>'+fmtCurrency0.format(group.value)+'</b></div>').join("")+
    performance.rows.filter(row=>row.value>0 && allData.items[row.index].id).map(row=>{
      const asset=allData.items[row.index];
      return '<form class="planning-fields" data-composition="'+escapeAttr(asset.id)+'"><label>'+escapeAttr(row.name)+
        ' · holdings (%)<textarea class="field-control" maxlength="30000" rows="2" placeholder="ASX:BHP 8, ASX:CBA 10">'+escapeAttr(asset.composition || "")+'</textarea></label>'+
        '<button type="submit" class="btn btn-sm">Save holdings</button></form>';
    }).join("")+'</details>';
  const income=distributionEstimate(allData.items,localDateStr(),getTaxPeople(),name=>computePersonTax(name).marginalRate+.02);
  const returns='<p class="work-note">Return excludes contributions. Value changes from buying more units do not count as gains.</p>'+
    '<div class="work-metrics">'+[["Unrealised gain",incomplete?null:performance.gain],["Realised gain",performance.realised],
      ["Gross distributions",performance.incomeAll],["After-tax distributions",income?.net??null]].map(([label,value])=>
      '<span>'+label+'<b>'+(value==null?"—":fmtCurrency2.format(value))+'</b></span>').join("")+'</div>'+
    (income?.incomplete?'<p class="work-note">Check ownership, foreign distributions and fund tax statements in Tax before estimating net income.</p>':
      income?'<p class="work-note">Recorded dividends through today · '+fmtCurrency2.format(income.cash)+' cash plus '+fmtCurrency2.format(income.credits)+
        ' credits. Estimate uses current owner rates plus 2% Medicare levy for all payments. Excludes capital gains tax and other offsets.</p>':"");
  const portfolio=weights.length?'<details class="work-fold"><summary>Portfolio mix · '+escapeAttr(weights[0].name)+' '+fmtPercent1.format(weights[0].share)+'</summary>'+
    '<p class="work-note">'+(incomplete?"Some cost bases are missing. Gains and total returns are incomplete.":"Total return · "+fmtCurrency0.format(performance.totalReturn)+" including distributions and recorded sales.")+'</p>'+
    returns+weights.map(row=>'<div class="work-row"><span>'+escapeAttr(row.name)+'</span><b>'+fmtPercent1.format(row.share)+'</b></div>').join("")+
    '<p class="work-note">By recorded holding value.</p>'+composition+'</details>':"";
  var activeCount = (assetPersonFilter ? 1 : 0) + (sharesGainFilter ? 1 : 0) + (sharesSortMode ? 1 : 0);
  var controls = assetListControlsHtml('Shares', activeCount,
    '<button type="button" class="btn btn-sm btn-ghost" data-asset-list-tool="prices">Prices</button><button type="button" class="btn btn-sm btn-ghost" data-asset-list-tool="trades">Import trades</button>');
  container.innerHTML = '<div class="ledgers"><section class="ledger record-list shares-list">' + listToolbarHtml('Shares', fmtCurrency0.format(total), controls, '', {compactTotal:true,
    extraTotalHtml:'<div id="sharesGlance">' + sharesCompactGlanceHtml(allData.items.filter(function(a){ return !isSoldOut(a); })) + '</div>'}) +
    '<div class="ledger-body"><div id="assetListFilters-Shares" class="record-filter-panel"' + (assetListUi.filters === 'Shares' ? '' : ' hidden') + '><div class="record-filter-heading"><b>Filters</b><button type="button" class="btn btn-sm" data-asset-list-filters="Shares">Done</button></div>' + assetPersonSelectHtml() + toolbar + '</div>' + assetAppliedHtml('Shares') +
    '<div class="shares-change-summary">' + sharesChangeWindowHtml() + '</div>' + fxWarn +
    '<div class="record-tool-panel" data-asset-tool-panel="prices"' + (assetListUi.tool === 'prices' ? '' : ' hidden') + '><button type="button" class="btn btn-sm" data-asset-list-tool="">Done</button>' + (pasteTool || '<p class="record-summary">Add a holding to set its prices.</p>') + '</div>' +
    '<div class="record-tool-panel" data-asset-tool-panel="trades"' + (assetListUi.tool === 'trades' ? '' : ' hidden') + '><button type="button" class="btn btn-sm" data-asset-list-tool="">Done</button>' + tradesCardHtml() + '</div>' + body + '</div></section>' +
    (allData.items.length ? '<details class="ledger"><summary><h2 class="section-title">Gain/loss breakdown</h2></summary><div class="ledger-body">' + sharesGainLossGlanceHtml(allData.items.filter(function(a){ return !isSoldOut(a); })) + '</div></details>' : '') +
    portfolio +
    // v3.61.0: the portfolio's performance and its distributions by year, over the same holdings.
    (allData.items.length ? performanceCardHtml(performance, householdYearWindow().label, moneyWeighted(allData.items, localDateStr(), toAudAmount)) +
      // v3.178.0 (item 203): against an index, a target mix, and what's likely to be paid in the year ahead.
      benchmarkCardHtml(undefined, assetPersonScopeNote()) + targetMixCardHtml(assetPersonScopeNote()) + distributionsAheadCardHtml(undefined, assetPersonScopeNote()) + distributionsCardHtml(distributionHistory(allData.items)) : "") +
    historyPanel + '</div>';
  if(allData.items.length){ renderSharesHistoryChart(); renderBenchmark(); }
}

// v3.178.0 (item 203): the comparison reads the price file's weekly series once, then draws.
export function renderBenchmark(){
  var host = document.getElementById("benchCard");
  if(!host) return;
  if(bench.status === "idle"){
    loadBenchmarks(siteJson).then(function(){ var c = document.getElementById("benchCard"); if(c){ c.outerHTML = benchmarkCardHtml(undefined, assetPersonScopeNote()); renderBenchmark(); } });
    return;
  }
  var chart = document.getElementById("benchChart"), data = chart && benchmarkChartSeries();
  if(!data) return;
  renderLineChart(chart, data.series, { height: 220, yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: function(v){ return new Date(data.t0 + v * 86400000).toLocaleDateString("en-AU", { month: "short", year: "2-digit" }); },
    ariaLabel: "Your holdings against the same money in an index", alwaysLegend: true });
}

// Scoped to just this (person-filtered) Shares portfolio — deliberately reads allData, not the
// winners/losers-filtered `data` above, since this describes the whole holding set the same way
// the at-a-glance panel and Total do, not whatever the row filter currently narrows the list to.
export function renderSharesHistoryChart(){
  var container = document.getElementById("sharesHistoryPanel");
  if(!container) return;
  var data = assetCategoryItems("Shares");
  var dateSet = {};
  data.items.forEach(function(a){
    (a.history || []).forEach(function(h){ dateSet[h.date] = true; });
  });
  var dates = Object.keys(dateSet).sort();
  var today = localDateStr();
  if(dates.indexOf(today) === -1) dates.push(today);

  if(!data.items.length || dates.length < 2){
    container.innerHTML = '<p style="color:var(--ink-soft);font-size:var(--fs-sm);margin:0">Log a value for at least one holding (or paste updated prices) to start tracking your Shares value over time.</p>';
    return;
  }

  function valueAtDate(history, currentAmount, d){
    if(!history || !history.length) return d === today ? (Number(currentAmount) || 0) : 0;
    var atOrBefore = history.filter(function(h){ return h.date <= d; });
    if(!atOrBefore.length) return 0;
    return atOrBefore[atOrBefore.length - 1].value;
  }
  var points = dates.map(function(d){
    var total = data.items.reduce(function(sum, a){ return sum + toAudAmount(a, valueAtDate(a.history, a.amount, d)); }, 0);
    return { x: new Date(d + "T00:00:00").getTime(), y: total, dateLabel: d };
  });

  container.innerHTML = "";
  var chartDiv = document.createElement("div");
  container.appendChild(chartDiv);

  renderLineChart(chartDiv, [{ label: "Shares value", colorClass: "series-color-2", points: points }], {
    height: 220,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: dateAxisFormat(points),
    xTickCount: Math.min(7, Math.max(2, dates.length)),
    ariaLabel: "Shares value over time",
    baseline: "auto",
    stepped: true,
    alwaysLegend: false
  });
}

// What the net worth line adds up, as {history, label} for coverageStart(): every asset, property
// and debt that's actually held — a blank row added and never filled in doesn't hold the chart back.
function netWorthRecords(){
  var recs = [];
  state.assets.forEach(function(a){
    if(!(Number(a.amount) || 0) && !(a.history || []).length) return;
    recs.push({ history: a.history, label: assetLabel(a) });
  });
  state.properties.forEach(function(p){ recs.push({ history: p.history, label: p.what || "a property" }); });
  (state.debts || []).forEach(function(d){
    if(!(Number(d.balance) || 0) && !(d.history || []).length) return;
    recs.push({ history: d.history, label: d.what || "a debt", debt: true });
  });
  return recs;
}
// "Superannuation (Logan)" when more than one person could own it — the same name on two rows is
// otherwise two indistinguishable entries in any list that names assets.
export function assetLabel(a){
  var name = a.what || a.symbol || a.category || "an asset";
  return a.person ? name + " (" + a.person + ")" : name;
}
export function listSome(labels, max){
  max = max || 3;
  if(labels.length <= max) return labels.length === 1 ? labels[0] : labels.slice(0, -1).join(", ") + " and " + labels[labels.length - 1];
  return labels.slice(0, max).join(", ") + " and " + (labels.length - max) + " more";
}
function coverageWaitText(late){
  return "This line starts on the first day everything you hold today had a value — before that, a total leaves some of it out " +
    "and the day it was first logged reads as growth. Still to log: " + listSome(late, 4) + ". Use Log on each, and the line starts from there.";
}
function fmtShortDate(d){
  return new Date(d + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

var ASSET_ALLOC_SEGMENTS = [
  { key: "Cash", colorClass: "series-color-0", liquid: true },
  { key: "Shares", colorClass: "series-color-2", liquid: true },
  { key: "Offset", colorClass: "series-color-4", liquid: true },
  { key: "Super", colorClass: "series-color-6", liquid: false },
  { key: "Vehicle", colorClass: "series-color-5", liquid: false },
  { key: "Other", colorClass: "series-color-3", liquid: false },
  { key: "Property", colorClass: "series-color-1", liquid: false },
  // November 2026: a home being bought's deposit, held until settlement — its own segment, beside Property, not "Other".
  { key: "Deposit held", colorClass: "series-color-1 alloc-deposit", liquid: false }
];
function isDepositHeld(a){ return !!(a && a.depositFor); }
// The person filter narrows a category's own list and total — not this allocation, and not
// the mix below it. Property and offsets have no person to split by, so a filtered allocation
// would mix one person's cash/shares/super with the whole household's property and still call
// itself one person's — the two allocation views on Accounts used to disagree exactly that
// way (AC-1). Whole household here; the filter's scope is said on the page when one is on.
export function assetPersonScopeNote(context){
  if(!assetPersonFilter) return "";
  if(context === "accounts") return "Showing " + assetPersonLabel() + " on Investments — this allocation is the whole household.";
  return "Showing " + assetPersonLabel() + " on the list above — this card is the whole household.";
}
export function assetAllocationValues(){
  var values = {};
  ASSET_CATEGORIES.forEach(function(cat){ values[cat] = (state.assets || []).filter(function(a){ return (a.category || "Other") === cat && !isDepositHeld(a); }).reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0); });
  values["Deposit held"] = (state.assets || []).filter(isDepositHeld).reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0);
  values.Property = propertiesIlliquidEquityToday();
  values.Offset = propertiesOffsetTotal();
  return values;
}
function allocBarHtml(segments, values){
  var whole = segments.reduce(function(s, seg){ return s + Math.max(0, values[seg.key]); }, 0);
  var visible = segments.filter(function(seg){ return values[seg.key] > 0; });
  if(!visible.length) return '<p class="ledger-note" style="margin:0">Nothing here yet.</p>';
  var bar = visible.map(function(seg){
    return '<div class="tax-waterfall-seg ' + seg.colorClass + '" style="flex:' + values[seg.key] + ' 1 0%"' + figureAttrs(seg.key + ': ' + fmtCurrency0.format(values[seg.key]) + ' (' + fmtPercent1.format(whole > 0 ? values[seg.key] / whole : 0) + ')') + '></div>';
  }).join("");
  var legend = visible.map(function(seg){
    return '<div class="tax-waterfall-item"><span class="proj-swatch ' + seg.colorClass + '"></span><div class="tax-waterfall-item-text"><span class="tax-waterfall-item-label">' + seg.key + '</span><span class="tax-waterfall-item-value">' + fmtCurrency0.format(values[seg.key]) + '</span></div></div>';
  }).join("");
  return '<div class="tax-waterfall-bar">' + bar + '</div><div class="tax-waterfall-legend">' + legend + '</div>';
}
function renderAssetAllocationHtml(){
  var values = assetAllocationValues();
  var liquidSegs = ASSET_ALLOC_SEGMENTS.filter(function(seg){ return seg.liquid; });
  var illiquidSegs = ASSET_ALLOC_SEGMENTS.filter(function(seg){ return !seg.liquid; });
  var liquidTotal = liquidSegs.reduce(function(s, seg){ return s + Math.max(0, values[seg.key]); }, 0);
  var illiquidTotal = illiquidSegs.reduce(function(s, seg){ return s + Math.max(0, values[seg.key]); }, 0);
  if(liquidTotal + illiquidTotal <= 0) return '<p class="ledger-note section-empty" style="margin:0">Add some assets or properties to see your allocation.</p>';
  var scopeNote = assetPersonScopeNote("accounts");
  var equityNote = '<p class="ledger-note" style="margin:0 0 8px">Property here is equity — value minus loans, with offsets counted separately as liquid — while the list above shows the full value.</p>';
  return (scopeNote ? '<p class="ledger-note" style="margin:0 0 8px">' + escapeAttr(scopeNote) + '</p>' : '') + equityNote +
    '<div class="tax-inputs-label">Liquid — ' + fmtCurrency0.format(liquidTotal) + '</div>' + allocBarHtml(liquidSegs, values) +
    '<div class="tax-inputs-label" style="margin-top:16px">Illiquid — ' + fmtCurrency0.format(illiquidTotal) + '</div>' + allocBarHtml(illiquidSegs, values);
}

// #413: Investments → Summary went. Its four figures repeated Net worth's own; the allocation it drew is under Net
// worth's list now (#assetsAllocation, drawn by the netWorthMore view).
export function renderAssetsSummary(){
  var allocEl = document.getElementById("assetsAllocation");
  if(allocEl) allocEl.innerHTML = renderAssetAllocationHtml();
}

export function patchAssetCategoryTotals(){
  ASSET_CATEGORIES.forEach(function(cat){
    var data = assetCategoryItems(cat);
    var total = data.items.reduce(function(s, a){ return s + toAudAmount(a, a.amount); }, 0);
    var container = document.getElementById("assetsSub-" + cat);
    var totalEl = container && container.querySelector(".ledger-total b");
    if(totalEl) totalEl.textContent = fmtCurrency0.format(total);
    var barWrap = container && container.querySelector("#assetsComp-" + cat + " [data-comp-bar]");
    if(barWrap) barWrap.outerHTML = modernAssetCompBarHtml(assetRowMeta(data));
  });
  renderAssetsSummary();
}

export var purchaseDisplay = { scenario: "", fullTable: false };
export function netWorthPurchaseHtml(){
  var total = totalNetWorthValue();
  var liquid = drawFor(0).available;
  var purchaseScenarios = state.scenarios.filter(function(s){ return state.purchase[s] && state.purchase[s].enabled; });
  // This table's columns (LVR/stamp duty/LMI/upfront cash) are all purchase-specific and don't
  // apply to a scenario using the invest leg instead — rather than force it into a row shape
  // that doesn't fit, just point at where its own numbers live (Scenarios tab).
  var investScenarios = state.scenarios.filter(function(s){ return state.invest[s] && state.invest[s].enabled; });
  var investNote = investScenarios.length
    ? '<p class="calc-note" style="margin-top:10px">' + (investScenarios.length === 1 ? escapeAttr(investScenarios[0]) + ' is' : investScenarios.map(escapeAttr).join(", ") + ' are') +
      ' using "invest instead of buying" — see the Scenarios tab for that leg\'s own numbers.</p>'
    : '';
  if(!purchaseScenarios.length){
    return '<p style="color:var(--ink-soft);font-size:var(--fs-sm);margin-top:14px">Turn on the purchase calculator for a scenario (under &quot;Your home&quot;) to see how buying would affect your net worth.</p>' + investNote;
  }
  var columns = [
    {label:'Upfront cash needed',help:'Deposit + stamp duty + LMI + other acquisition costs needed at settlement.'},
    {label:'Cash and offsets available',help:'Available without selling investments; the same sources used by Can we buy and Plan.'},
    {label:'Surplus / shortfall',help:'Available cash and offsets minus upfront cash needed. A shortfall is a funding gap.'},
    {label:'Net worth after costs (if funded)',help:'Current net worth minus stamp duty, LMI and other acquisition costs.'}
  ];
  var data = purchaseScenarios.map(function(s){
    var out = recalcPurchase(s);
    var costs = out.stampDutyForTotal + out.lmi + out.otherTotal;
    var netAfter = total - costs;
    var shortfall = out.upfrontCash - liquid;
    return {name:s, values:[fmtCurrency0.format(out.upfrontCash),fmtCurrency0.format(liquid),(shortfall > 0 ? 'shortfall ' : 'surplus ') + fmtCurrency0.format(Math.abs(shortfall)),fmtCurrency0.format(netAfter)], fundingClass:shortfall > 0 ? 'short' : 'ok'};
  });
  var rows = data.map(function(r){ return '<tr data-funding-table-scenario="' + escapeAttr(r.name) + '"><td>' + escapeAttr(r.name) + '</td>' + r.values.map(function(value,i){ return '<td class="num' + (i === 2 ? ' ' + r.fundingClass : '') + '">' + value + '</td>'; }).join('') + '</tr>'; }).join('');
  var selected = data.find(function(r){ return r.name === purchaseDisplay.scenario; }) || data[0];
  function fields(r, indices){
    return '<dl class="funding-fields">' + indices.map(function(i){ return '<div data-funding-field="' + i + '"><dt>' + escapeAttr(columns[i].label) + '<small>' + escapeAttr(columns[i].help) + '</small></dt><dd' + (i === 2 ? ' class="' + r.fundingClass + '"' : '') + '>' + r.values[i] + '</dd></div>'; }).join('') + '</dl>';
  }
  var summary = '<div class="funding-mobile"><label class="rp-entity"><span>Scenario</span><select class="field-control" data-funding-scenario>' + data.map(function(r){ return '<option value="' + escapeAttr(r.name) + '"' + (r === selected ? ' selected' : '') + '>' + escapeAttr(r.name) + '</option>'; }).join('') + '</select></label>' + data.map(function(r){
    return '<section class="funding-scenario" data-funding-summary="' + escapeAttr(r.name) + '"' + (r === selected ? '' : ' hidden') + '><h3>' + escapeAttr(r.name) + '</h3>' + fields(r,[0,1,2]) + '<details class="funding-details"><summary>Details</summary>' + fields(r,[3]) + '</details></section>';
  }).join('') + '</div>';
  return '<div class="funding-reading" data-funding-full="' + purchaseDisplay.fullTable + '"><label class="funding-control"><input type="checkbox" data-funding-full-toggle' + (purchaseDisplay.fullTable ? ' checked' : '') + '> Full table <span class="funding-instruction">— scroll horizontally to compare scenarios</span></label>' + summary + '<div class="funding-full-table">' +
    '<div class="table-scroll" role="region" aria-label="Purchase funding comparison" tabindex="0"><table class="worth-table">' +
      '<thead><tr><th scope="col">Scenario</th>' +
        '<th scope="col" class="num" aria-describedby="fundingUpfrontHelp">Upfront cash needed</th>' +
        '<th scope="col" class="num" aria-describedby="fundingCashHelp">Cash and offsets available</th>' +
        '<th scope="col" class="num" aria-describedby="fundingGapHelp">Surplus / shortfall</th>' +
        '<th scope="col" class="num" aria-describedby="fundingAfterHelp">Net worth after costs (if funded)</th>' +
      '</tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
    '</table></div></div></div>' +
    '<p class="calc-note" style="margin-top:10px">This illustration assumes any funding gap is filled. Selling investments is not assumed. Net worth after purchase = current net worth minus stamp duty, LMI and other acquisition costs. The deposit itself just moves from cash into home equity, so it doesn\'t change net worth on its own.</p>' +
    investNote;
}

export function renderNetWorthPanel(){
  var panel = document.getElementById("netWorthPanel");
  if(panel) keepUi(function(){
    panel.innerHTML = netWorthPurchaseHtml();
    var picker = panel.querySelector('[data-funding-scenario]');
    purchaseDisplay.scenario = picker ? picker.value : '';
  });
}

// Where the money actually is, over time. A single net-worth line cannot answer "am I getting more
// property-heavy" — the number can double while the mix quietly concentrates into one asset.
//
// Colour is keyed to the bucket, never to its position in the list: a bucket that empties out must
// not hand its colour to the next one along, or the chart repaints itself whenever the data
// changes shape. These four hues were checked as a set with the dataviz validator under --pairs
// all (worst CVD ΔE 9.2 deutan, worst normal-vision ΔE 16.3) before being assigned here.
var ALLOCATION_BUCKETS = [
  // v3.33.0: the same colour per asset class as the Allocation bars above (ASSET_ALLOC_SEGMENTS) —
  // Super was purple there and blue here, Property orange there and purple here.
  { key: "Super", colorClass: "series-color-6" },
  { key: "Shares", colorClass: "series-color-2" },
  { key: "Cash", colorClass: "series-color-0" },
  { key: "Property", colorClass: "series-color-1" },
  { key: "Other", colorClass: "series-color-3" }
];
// Session-only, like every other range control in the app: which window the "how it shifted"
// stack is showing. Not persisted — a filter is about the look you're having now, not a setting.
// null until either the user picks one or the first render works one out from the data — see
// bestFitRange(). Resolving it lazily rather than at load is what lets a chosen range stick: once
// it holds a key, nothing recomputes it.
var allocationRange = null;
export function setAllocationRange(value){
  allocationRange = rangeByKey(value) ? value : "all";
  renderAllocationChart();
}

// The buckets as they stand today, as {key, colorClass, records}. Shared by both halves of the
// panel so the bar and the stack can never disagree about what counts as what.
export function allocationBuckets(){
  // Property equity, not property value: the mortgage is not part of what you own, and a chart that
  // counts the whole house makes a heavily-geared portfolio look far more diversified than it is.
  var propertyRecords = state.properties.map(function(p){
    var loanNet = (p.loans || []).reduce(function(sum, l){
      return sum + Math.max(0, loanBalance(l) - (Number(l.offsetBalance) || 0));
    }, 0);
    return {
      history: (p.history || []).map(function(h){ return { date: h.date, value: Math.max(0, (Number(h.value) || 0) - loanNet) }; }),
      current: Math.max(0, (Number(p.value) || 0) - loanNet)
    };
  });
  // A deposit held for a home being bought is the start of that property: counted with Property, not Other.
  var depositRecords = (state.assets || []).filter(isDepositHeld).map(function(a){
    return { history: (a.history || []).map(function(h){ return { date: h.date, value: toAudAmount(a, h.value) }; }), current: toAudAmount(a, a.amount) };
  });
  return ALLOCATION_BUCKETS.map(function(b){
    if(b.key === "Property") return Object.assign({}, b, { records: propertyRecords.concat(depositRecords) });
    var cats = b.key === "Other" ? ["Vehicle", "Other"] : [b.key];
    return Object.assign({}, b, {
      // Converted to AUD, snapshots included: a US holding logs its value in USD, and a chart that
      // mixes converted current amounts with unconverted history steps on the day the log ends.
      records: state.assets.filter(function(a){ return cats.indexOf(a.category) !== -1 && !isDepositHeld(a); })
        .map(function(a){
          return {
            history: (a.history || []).map(function(h){ return { date: h.date, value: toAudAmount(a, h.value) }; }),
            current: toAudAmount(a, a.amount)
          };
        })
    });
  }).filter(function(b){ return b.records.length; });
}

// Today's mix as a single composition bar. This is the question the section title actually asks,
// and it needs no time axis to answer — which matters, because the stack below it is at the mercy
// of how evenly the user has logged. On a test household's data the whole composition exists inside the
// last fortnight of a thirteen-month axis, so the stack was one flat slab and a 20px sliver; this
// bar reads the same at any logging cadence, including none at all.
export function todaysMixHtml(buckets, today){
  var rows = buckets.map(function(b){
    var y = categorySeries(b.records, [today], { today: today })[0].y;
    return { key: b.key, colorClass: b.colorClass, y: Math.max(0, y) };
  }).filter(function(r){ return r.y > 0; });
  var whole = rows.reduce(function(sum, r){ return sum + r.y; }, 0);
  if(whole <= 0 || !rows.length) return "";
  // Largest first: the bar is read left to right, and "what dominates" is the point of it.
  rows.sort(function(a, b){ return b.y - a.y; });
  var segs = rows.map(function(r){
    var share = r.y / whole;
    return '<div class="rule-seg ' + r.colorClass + '" style="width:' + (share * 100) + '%"' +
      figureAttrs(r.key + ' ' + fmtCurrency0.format(r.y) + ' — ' + fmtPercent1.format(share) + ' of what you own') + '>' +
      // Only label a slice wide enough to hold the text; the legend below carries the rest.
      (share >= 0.14 ? segLabel(fmtPercent1.format(share)) : "") + '</div>';
  }).join("");
  var legend = rows.map(function(r){
    return '<div class="rule-legend-item"><span class="rule-swatch ' + r.colorClass + '"></span>' +
      escapeAttr(r.key) + ' <b>' + fmtCurrency0.format(r.y) + '</b></div>';
  }).join("");
  return '<div class="alloc-today">' +
    '<div class="cat-chart-title">What you own today, after loans — ' + fmtCurrency0.format(whole) + '</div>' +
    '<div class="rule-bar">' + segs + '</div>' +
    '<div class="rule-legend">' + legend + '</div>' +
  '</div>';
}

export function renderAllocationChart(){
  var container = document.getElementById("allocationHistoryPanel");
  if(!container) return;
  var today = localDateStr();
  var buckets = allocationBuckets();
  container.innerHTML = "";
  var scopeNote = assetPersonScopeNote("accounts");
  if(scopeNote){
    var scope = document.createElement("p");
    scope.className = "ledger-note";
    scope.style.margin = "0 0 8px";
    scope.textContent = scopeNote;
    container.appendChild(scope);
  }
  if(!buckets.length){
    container.innerHTML = '<p class="section-empty" style="color:var(--ink-soft);font-size:var(--fs-sm);margin:0">Add an asset or a property and the shape of your wealth — how much is super, shares, cash or property — appears here.</p>';
    return;
  }

  // Half one: today, always. It does not depend on having logged anything.
  var mix = document.createElement("div");
  mix.innerHTML = todaysMixHtml(buckets, today);
  if(mix.firstChild) container.appendChild(mix.firstChild);

  // Half two: how that mix got here. This one does need history.
  var assetHistories = state.assets.map(function(a){ return a.history; });
  var propHistories = state.properties.map(function(p){ return p.history; });
  var logged = observationDates(assetHistories.concat(propHistories), []);
  if(logged.length < 2){
    var hint = document.createElement("p");
    hint.className = "ledger-note";
    hint.style.margin = "14px 0 0";
    hint.textContent = "Log a value on at least two dates and the mix above gets a history — how it shifted, not just where it landed.";
    container.appendChild(hint);
    return;
  }

  if(allocationRange === null){
    allocationRange = bestFitRange(logged, { today: today, yearStart: householdYearWindow().start });
  }
  var shift = document.createElement("div");
  shift.className = "alloc-shift";
  shift.innerHTML = '<div class="alloc-shift-head">' +
    '<div class="cat-chart-title" style="margin:0">How the mix has shifted</div>' +
    timeRangeControlHtml(allocationRange, "allocation-range", {
      yearBasis: householdYearBasis(), ariaLabel: "Time range for the allocation history",
      titlePrefix: "Show the last"
    }) + '</div>';
  container.appendChild(shift);

  // Filter the observation dates to the chosen window rather than the records: valueOn() still
  // reads the full history, so the first point in a short window carries forward what was true
  // before it instead of starting the chart at zero.
  var range = rangeByKey(allocationRange) || rangeByKey("all");
  var from = rangeStartDate(range, { today: today, yearStart: householdYearWindow().start });
  // v3.32.1: same start as the net worth line — a mix that only holds part of the household
  // shifts the day the rest is first logged, and that shift is bookkeeping, not your money moving.
  var cov = coverageStart(netWorthRecords().filter(function(r){ return !r.debt; }), today);
  var dates = observationDates(assetHistories.concat(propHistories), [today])
    .filter(function(d){ return d === today || (d >= cov.from && (from === null || d >= from)); });
  if(dates.length < 2){
    var tooShort = document.createElement("p");
    tooShort.className = "ledger-note";
    tooShort.style.margin = "10px 0 0";
    tooShort.textContent = cov.from === today && cov.missing.length ? coverageWaitText(cov.missing) :
      "Nothing was logged in this window — only " + rangeLabel(range, householdYearBasis()) +
      " of it, and one point is not a shift. Try a longer range.";
    shift.appendChild(tooShort);
    return;
  }

  var series = allocationSeries(buckets, dates, { today: today });
  var chartDiv = document.createElement("div");
  shift.appendChild(chartDiv);
  // "Aug 2026 / Sep 2026" says almost nothing across a four-week window — inside a quarter the
  // useful unit is the day, and across years it is the month. The axis follows the window it is
  // actually drawing rather than one fixed format for all eight of them.
  renderStackedAreaChart(chartDiv, series, {
    height: 200,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: dateAxisFormat(series[0].points),
    xTickCount: 4,
    // No legend on the stack: the composition bar directly above it is keyed by the same colours
    // for the same buckets, so a second legend is the same key printed twice.
    legend: false,
    ariaLabel: "How your mix of assets has shifted over time"
  });
  var note = document.createElement("p");
  note.className = "ledger-note help";
  note.style.margin = "8px 0 0";
  note.innerHTML = "Property counts as equity — value minus what's still owed — not the whole house. " +
    "Debts you owe elsewhere aren't in this chart: it's what you own, not your net worth.";
  shift.appendChild(note);
}

// Session-only, resolved from the data on first render — same contract as allocationRange.
var portfolioRange = null;
export function setPortfolioRange(value){
  portfolioRange = rangeByKey(value) ? value : "all";
  renderPortfolioHistoryChart();
}
export function renderPortfolioHistoryChart(){
  var container = document.getElementById("portfolioHistoryPanel");
  if(!container) return;
  var dateSet = {};
  state.assets.forEach(function(a){
    (a.history || []).forEach(function(h){ dateSet[h.date] = true; });
  });
  state.properties.forEach(function(p){
    (p.history || []).forEach(function(h){ dateSet[h.date] = true; });
  });
  (state.debts || []).forEach(function(d){
    (d.history || []).forEach(function(h){ dateSet[h.date] = true; });
  });
  var dates = Object.keys(dateSet).sort();
  var today = localDateStr();
  if(dates.indexOf(today) === -1) dates.push(today);

  if(dates.length < 2){
    container.innerHTML = '<p class="section-empty" style="color:var(--ink-soft);font-size:var(--fs-sm);margin:0">Log a value for at least one asset (click "Log" in the table above) to start tracking your net worth over time.</p>';
    return;
  }

  function valueAtDate(history, currentAmount, d){
    if(!history || !history.length) return d === today ? (Number(currentAmount) || 0) : 0;
    var atOrBefore = history.filter(function(h){ return h.date <= d; });
    if(!atOrBefore.length) return 0;
    return atOrBefore[atOrBefore.length - 1].value;
  }
  function hasValueAtDate(history, d){
    if(!history || !history.length) return d === today;
    return history.some(function(h){ return h.date <= d; });
  }
  // Net out each property's loans (at today's balance/offset — we don't log loan balance
  // history) against its historical valuation, so this tracks net worth like every other
  // total in the app, not gross asset value inflated by debt that's never subtracted. Only
  // applied on dates where we actually have a logged valuation for that property, so a
  // property with just one recent snapshot doesn't drag earlier points deep into negative
  // territory for a loan it didn't have tracked at that point.
  var points = dates.map(function(d){
    var total = state.assets.reduce(function(sum, a){ return sum + toAudAmount(a, valueAtDate(a.history, a.amount, d)); }, 0);
    total += state.properties.reduce(function(sum, p){
      if(!hasValueAtDate(p.history, d)) return sum;
      var loanNet = (p.loans || []).reduce(function(s, l){
        return s + Math.max(0, loanBalance(l) - (Number(l.offsetBalance) || 0));
      }, 0);
      return sum + valueAtDate(p.history, p.value, d) - loanNet;
    }, 0);
    // Debts too, or this chart is not net worth. It was $12,500 above the net-worth figure in the
    // page header on a test household's data — a credit-card limit the app knows about, tracks in
    // totalNetWorthValue(), and this chart quietly left out while labelling itself "Net worth".
    // Same rule as the properties above: only subtracted on dates the debt was actually tracked,
    // so a debt logged once recently doesn't retroactively push a year of history downward.
    total -= (state.debts || []).reduce(function(sum, dbt){
      if(!hasValueAtDate(dbt.history, d)) return sum;
      return sum + valueAtDate(dbt.history, dbt.balance, d);
    }, 0);
    return { x: new Date(d + "T00:00:00").getTime(), y: total, dateLabel: d };
  });

  container.innerHTML = "";
  // The same control the allocation chart gets, for the same reason: observations cluster, and a
  // full-history axis spends most of its width on the stretch before anything was tracked.
  if(portfolioRange === null){
    portfolioRange = bestFitRange(dates.filter(function(d){ return d !== today; }),
      { today: today, yearStart: householdYearWindow().start });
  }
  var range = rangeByKey(portfolioRange) || rangeByKey("all");
  var from = rangeStartDate(range, { today: today, yearStart: householdYearWindow().start });
  // v3.32.1: nothing before the first date everything held today had a value. Earlier points sum
  // only part of the household, so the step up on the day the rest was first logged read as growth.
  var cov = coverageStart(netWorthRecords(), today);
  // Filtered after the points are built, not before: each point's value already carries forward
  // everything logged before it, so a short window still opens at the right level rather than at
  // zero. Today always survives, so the line always reaches the present.
  var shown = points.filter(function(pt){
    if(pt.dateLabel === today) return true;
    return pt.dateLabel >= cov.from && (from === null || pt.dateLabel >= from);
  });

  // No heading of its own — the section's <summary> already says "Net worth over time", and a
  // second copy of it inside the panel is just noise.
  var head = document.createElement("div");
  head.className = "alloc-shift-head chart-head-bare";
  head.innerHTML = timeRangeControlHtml(portfolioRange, "portfolio-range", {
      yearBasis: householdYearBasis(), ariaLabel: "Time range for the net worth history",
      titlePrefix: "Show the last"
    });
  container.appendChild(head);

  if(shown.length < 2){
    var tooShort = document.createElement("p");
    tooShort.className = "ledger-note";
    tooShort.style.margin = "10px 0 0";
    tooShort.textContent = cov.from === today && cov.missing.length && dates.length > 1
      ? coverageWaitText(cov.missing)
      : "Nothing was logged in this window — and one point is not a trend. Try a longer range.";
    container.appendChild(tooShort);
    return;
  }

  var chartDiv = document.createElement("div");
  container.appendChild(chartDiv);

  renderLineChart(chartDiv, [{ label: "Net worth", colorClass: "series-color-0", points: shown }], {
    height: 220,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: dateAxisFormat(shown),
    xTickCount: Math.min(7, Math.max(2, shown.length)),
    ariaLabel: "Net worth over time",
    baseline: "auto",
    stepped: true,
    alwaysLegend: false
  });
  if(cov.late.length){
    var startNote = document.createElement("p");
    startNote.className = "ledger-note help";
    startNote.style.margin = "8px 0 0";
    startNote.textContent = "Starts " + fmtShortDate(cov.from) + ", the first day everything you hold today had a value. " +
      "Before that, " + listSome(cov.late) + " hadn't been logged, so earlier totals would leave them out.";
    container.appendChild(startNote);
  }
}

// ---------------- Import assets from a spreadsheet ----------------
// Same shape as expenses.js/income.js's CSV import — mirrors exportAssetsCsv()'s own headers. The
// meaningful fields differ by Category though (a Cash row only needs Amount; a Shares row needs
// Symbol/Market/Quantity/Price; a Vehicle row needs Purchase price/date/Depreciation) — so unlike
// Expenses/Income, an unrecognized Category is a hard error per row rather than defaulted, since
// silently treating a Shares row as Cash would just drop its symbol/quantity/price on the floor.
var ASSETS_IMPORT_HEADERS = ["what", "category", "amount", "symbol", "market", "quantity", "avg cost", "price", "person", "purchase price", "purchase date", "depreciation %/yr"];
function matchAssetsImportHeader(headerRow){
  var colOf = {};
  headerRow.forEach(function(h, i){
    var key = (h || "").trim().toLowerCase();
    if(ASSETS_IMPORT_HEADERS.indexOf(key) !== -1 && colOf[key] === undefined) colOf[key] = i;
  });
  return colOf;
}
function assetsImportCell(cells, colOf, key){
  return colOf[key] !== undefined ? (cells[colOf[key]] || "").trim() : "";
}
export function parseAssetsImportCsv(text){
  var delimiter = detectCsvDelimiter(text);
  var rows = parseCsv(text, delimiter);
  // An unclosed quote swallows the rest of the file into one field: the last row is
  // the incomplete fragment, not a data row, so it is dropped rather than read as one.
  var unclosedQuote = csvUnclosedQuote(text);
  if(unclosedQuote && rows.length > 1) rows = rows.slice(0, -1);
  if(!rows.length) return { valid: [], errors: [], warnings: [], headerOk: false };
  var colOf = matchAssetsImportHeader(rows[0]);
  if(colOf.what === undefined || colOf.category === undefined) return { valid: [], errors: [], warnings: [], headerOk: false };
  var valid = [], errors = [], warnings = [];
  rows.slice(1).forEach(function(cells, i){
    var rowNum = i + 2;
    var what = assetsImportCell(cells, colOf, "what");
    var categoryRaw = assetsImportCell(cells, colOf, "category");
    if(!what && cells.every(function(c){ return !c || !c.trim(); })) return; // fully blank row
    if(!what){ errors.push({ row: rowNum, reason: 'Missing "What"' }); return; }
    var category = ASSET_CATEGORIES.find(function(c){ return c.toLowerCase() === categoryRaw.toLowerCase(); });
    if(!category){ errors.push({ row: rowNum, reason: 'Category "' + categoryRaw + '" isn\'t one of ' + ASSET_CATEGORIES.join("/") }); return; }
    var item = { what: what, category: category, person: assetsImportCell(cells, colOf, "person") };
    if(category === "Shares"){
      var symbol = assetsImportCell(cells, colOf, "symbol");
      if(!symbol){ errors.push({ row: rowNum, reason: "Shares row needs a Symbol" }); return; }
      var quantityRaw = assetsImportCell(cells, colOf, "quantity");
      // Quantities are read by the shared parser (roadmap item 268), so "12,50" is
      // 12.50 and a number the parser cannot read cleanly is flagged, not truncated.
      var parsedQuantity = parseAmount(quantityRaw);
      if(parsedQuantity && parsedQuantity.error){ errors.push({ row: rowNum, reason: parsedQuantity.error }); return; }
      if(!quantityRaw || parsedQuantity == null){ errors.push({ row: rowNum, reason: 'Quantity "' + quantityRaw + '" isn\'t a number' }); return; }
      var quantity = parsedQuantity.value;
      if(quantity < 0){ errors.push({ row: rowNum, reason: 'Quantity "' + quantityRaw + '" can\'t be negative' }); return; }
      var marketRaw = assetsImportCell(cells, colOf, "market");
      var marketMatch = SHARE_MARKETS.find(function(m){ return m.toLowerCase() === marketRaw.toLowerCase(); });
      // IN-7: an unrecognised market used to fall through to ASX — "NASDAQ" typed by a
      // US-holder became ASX, changing its currency and its target-mix class. Like an
      // unrecognised Category, it's an error now; a blank market still means ASX.
      if(marketRaw && !marketMatch){ errors.push({ row: rowNum, reason: 'Market "' + marketRaw + '" isn\'t one of ' + SHARE_MARKETS.join("/") }); return; }
      var avgCostRaw = assetsImportCell(cells, colOf, "avg cost");
      var avgCostParsed = avgCostRaw === "" ? null : parseAmount(avgCostRaw);
      if(avgCostParsed && avgCostParsed.error){ errors.push({ row: rowNum, reason: avgCostParsed.error }); return; }
      var avgCostNum = avgCostParsed == null ? NaN : avgCostParsed.value;
      if(!isNaN(avgCostNum) && avgCostNum < 0){ errors.push({ row: rowNum, reason: 'Avg cost "' + avgCostRaw + '" can\'t be negative' }); return; }
      var priceRaw = assetsImportCell(cells, colOf, "price");
      var priceParsed = priceRaw === "" ? null : parseAmount(priceRaw);
      if(priceParsed && priceParsed.error){ errors.push({ row: rowNum, reason: priceParsed.error }); return; }
      var price = priceParsed == null ? 0 : (priceParsed.value || 0);
      if(price < 0){ errors.push({ row: rowNum, reason: 'Price "' + priceRaw + '" can\'t be negative' }); return; }
      // A blank price still means $0 — but said in the review, not silently (IN-7).
      if(priceRaw === "") warnings.push({ row: rowNum, reason: "Price left blank — using $0" });
      item.symbol = symbol.toUpperCase();
      item.market = marketMatch || "ASX";
      item.quantity = quantity;
      item.avgCost = isNaN(avgCostNum) ? null : avgCostNum;
      item.price = price;
      item.amount = Math.round(quantity * price * 100) / 100;
    } else if(category === "Vehicle"){
      var purchasePriceRaw = assetsImportCell(cells, colOf, "purchase price");
      var depRaw = assetsImportCell(cells, colOf, "depreciation %/yr");
      var purchaseParsed = purchasePriceRaw === "" ? null : parseAmount(purchasePriceRaw);
      if(purchaseParsed && purchaseParsed.error){ errors.push({ row: rowNum, reason: purchaseParsed.error }); return; }
      item.purchasePrice = purchaseParsed == null ? 0 : (purchaseParsed.value || 0);
      if(item.purchasePrice < 0){ errors.push({ row: rowNum, reason: 'Purchase price "' + purchasePriceRaw + '" can\'t be negative' }); return; }
      item.purchaseDate = assetsImportCell(cells, colOf, "purchase date");
      var depParsed = depRaw === "" ? null : parseAmount(depRaw);
      if(depParsed && depParsed.error){ errors.push({ row: rowNum, reason: depParsed.error }); return; }
      // IN-7: a blank depreciation rate still defaults to 15%/yr — but said in the review now.
      if(depRaw === ""){ item.depreciationRate = 15; warnings.push({ row: rowNum, reason: "Depreciation left blank — using 15%/yr" }); }
      else {
        item.depreciationRate = depParsed == null ? 0 : (depParsed.value || 0);
        if(item.depreciationRate < 0){ errors.push({ row: rowNum, reason: 'Depreciation "' + depRaw + '" can\'t be negative' }); return; }
      }
      item.amount = 0; // auto-recalculated once purchasePrice+purchaseDate land in state — see recalcComputedItems()
    } else {
      var amountRaw = assetsImportCell(cells, colOf, "amount");
      var parsedAmount = parseAmount(amountRaw);
      if(parsedAmount && parsedAmount.error){ errors.push({ row: rowNum, reason: parsedAmount.error }); return; }
      if(!amountRaw || parsedAmount == null){ errors.push({ row: rowNum, reason: 'Amount "' + amountRaw + '" isn\'t a number' }); return; }
      // IN-4: a negative Cash (or Super/Other) value used to import cleanly. There is no
      // overdraft concept here — money owed lives under Debts.
      if(parsedAmount.value < 0){ errors.push({ row: rowNum, reason: 'Amount "' + amountRaw + '" can\'t be negative — money owed lives under Debts' }); return; }
      item.amount = parsedAmount.value;
    }
    valid.push(item);
  });
  // An unclosed quote swallows the rest of the file, so the rows after it never arrive:
  // say so, rather than letting the import look complete with rows missing. The fragment
  // was the row after the last one read, so that is the row the error points at.
  if(unclosedQuote) errors.push({ row: rows.length + 1, reason: "The file ends inside a quoted cell — a missing closing quote swallowed the rest of the file" });
  return { valid: valid, errors: errors, warnings: warnings, headerOk: true, delimiter: delimiter };
}
export function renderAssets(){ return keepUi(drawAssets); }
function drawAssets(){
  renderAssetPersonFilter();
  renderAssetCategoryPage("Cash");
  renderSharesSubpage();
  renderAssetCategoryPage("Super");
  renderVehiclesSubpage();
  renderAssetCategoryPage("Other");
  // #413: the summary's parts are Net worth's (netWorthMore) and Accounts' (debts) views now.
  renderOffsetsSubpage();
  renderProjectionOutputs();
}

// ---------------- Offsets: a second place to see and edit loan.offsetBalance ----------------
//
// An offset account is real, spendable cash — liquidAssetsValue() already adds it in alongside
// Cash and Shares — but the only place to see or change it lived three levels deep on the
// Properties tab (a property, its Loans section, one specific loan's editor), despite being
// exactly the kind of "what do I actually have" figure this page answers for everything else.
//
// Not a sixth ASSET_CATEGORIES entry: an offset balance isn't a thing you add or delete, it's a
// number that already lives on a loan the Properties tab owns. This tab is a second window onto
// that same field, not a second copy of it — every edit here writes straight back to the same
// property.loans[i].offsetBalance the loan editor reads, and vice versa (see app.js's two
// `.offset-balance-input`/`.loan-offset` handlers, which patch each other's DOM on every edit so
// neither page can go stale behind the other). Which is also why this list has no "+Add": you
// can't create an offset account independent of the loan it's attached to, only set its balance.
function offsetRowHtml(property, loan, li, colorIdx){
  var fieldId = 'offset-' + encodeURIComponent(property.id) + '-' + li;
  var dot = '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>';
  return '<div class="m-row computed offset-row"><div class="m-row-summary" style="cursor:default">' +
    dot +
    '<div class="offset-row-name">' +
      '<div class="m-row-name">' + escapeAttr(loan.what) + '</div>' +
      '<div class="m-row-sub">' + escapeAttr(property.what) + '</div>' +
    '</div>' +
    '<div class="field offset-balance"><label class="field-label" for="' + fieldId + '">Offset</label><input type="text" inputmode="decimal" autocomplete="off" data-money class="offset-balance-input field-control" id="' + fieldId + '" aria-describedby="' + fieldId + '-error" data-offset-property="' + escapeAttr(property.id) + '" data-offset-loan="' + li + '"' +
      ' value="' + escapeAttr(formatMoney(Number(loan.offsetBalance) || 0)) + '" aria-label="Offset balance for ' + escapeAttr(loan.what) + ' on ' + escapeAttr(property.what) + '"' +
      '><p class="field-error" id="' + fieldId + '-error" aria-live="polite"></p></div>' +
    '<button type="button" class="icon-btn" style="flex:none" data-jump-property="' + escapeAttr(property.id) + '" aria-label="View ' + escapeAttr(property.what) + ' on Properties" title="View on Properties">' +
      '<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5h8v8"/><path d="M15 5L5 15"/></svg>' +
    '</button>' +
  '</div></div>';
}
export function renderOffsetsSubpage(){ return keepUi(drawOffsetsSubpage); }
function drawOffsetsSubpage(){
  var container = document.getElementById("offsetBalances");
  if(!container) return;
  var rows = [];
  state.properties.forEach(function(p){
    (p.loans || []).forEach(function(loan, li){ rows.push({ property: p, loan: loan, li: li }); });
  });
  var total = propertiesOffsetTotal();
  var body = !rows.length
    ? emptyStateHtml("No property loans yet — any offset account attached to one shows up here.", { go: "properties", label: "Go to Property →" })
    : '<p class="ledger-note help" style="margin:0 0 12px">Editing here changes the same field the loan\'s own Properties card shows — this is just a second place to see and update it.</p>' +
      '<div class="m-rows">' + rows.map(function(r, i){ return offsetRowHtml(r.property, r.loan, r.li, i % 8); }).join("") + '</div>';
  container.innerHTML = '<div class="ledgers"><details class="ledger" open>' +
    '<summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg><h2 class="section-title">Offsets</h2></div>' +
    '<div class="ledger-total">Total <b id="totalOffsetsAmount">' + fmtCurrency0.format(total) + '</b></div></summary>' +
    '<div class="ledger-body">' + body + '</div></details></div>';
}
// Patches one row's balance in place (called from the Properties-side .loan-offset handler in
// app.js, the mirror of patchPropertyCardComputed patching the other direction) plus the total —
// without this, editing the offset from Properties would leave this tab showing a stale figure
// until the next full renderAssets().
export function patchOffsetsRow(propertyId, loanIdx, offsetBalance){
  var input = document.querySelector('#assetsSub-Offsets [data-offset-property="' + CSS.escape(propertyId) + '"][data-offset-loan="' + loanIdx + '"]');
  if(input && document.activeElement !== input) input.value = formatMoney(Number(offsetBalance) || 0);
  var totalEl = document.getElementById("totalOffsetsAmount");
  if(totalEl) totalEl.textContent = fmtCurrency0.format(propertiesOffsetTotal());
}

// Deliberately not built on the generic ledger-table.js machinery — debts have a different
// shape (just what/balance, no freq/period math) and reusing rowHtml()/modernPlainRowHtml()
// would mean fighting their amount+frequency assumptions rather than a small bespoke renderer.
export function renderDebts(){ return keepUi(drawDebts); }
function drawDebts(){
  var container = document.getElementById("debtsTable");
  var totalEl = document.getElementById("totalDebtsAmount");
  if(!container) return;
  var total = totalDebtsValue();
  if(totalEl) totalEl.textContent = fmtCurrency0.format(total);
  var empty = container.nextElementSibling;
  if(empty && empty.matches(".empty-state")) empty.remove();
  if(!state.debts.length){
    container.innerHTML = "";
    container.insertAdjacentHTML("afterend", emptyStateHtml("No other debts recorded yet.", { beside: true }));
    return;
  }
  container.innerHTML = '<div class="m-rows">' + state.debts.map(function(d, idx){
    return '<div class="m-row computed debt-row" data-debt-index="' + idx + '"><div class="m-row-summary" style="cursor:default">' +
      // #261: the name is an inline-name field (ledger.css) — borderless until hovered, with a visible focus ring; an
      // inline all:unset had removed its focus indicator. The balance and delete are named for their debt through
      // aria-labelledby, which reads the name field's current value, so renaming keeps them right without a redraw.
      '<div style="flex:1 1 auto;min-width:0"><input type="text" class="debt-what inline-name" id="debt-name-' + idx + '" data-debt-index="' + idx + '" value="' + escapeAttr(d.what) + '" aria-label="Debt name">' + historyTrendHtml(d) + '</div>' +
      '<span class="visually-hidden" id="debt-bal-' + idx + '-lbl">Balance of</span><span class="visually-hidden" id="debt-del-' + idx + '-lbl">Delete</span>' +
      '<div class="field debt-bal"><label class="field-label" for="debt-balance-' + idx + '">Balance</label><input type="number" step="100" min="0" class="debt-balance field-control" id="debt-balance-' + idx + '" aria-describedby="debt-balance-' + idx + '-error" data-debt-index="' + idx + '" value="' + d.balance + '" aria-labelledby="debt-bal-' + idx + '-lbl debt-name-' + idx + '"><p class="field-error" id="debt-balance-' + idx + '-error" aria-live="polite"></p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-debt-log="' + idx + '" title="Record the balance above as of today">Update balance</button>' +
      '<button type="button" class="btn btn-danger btn-sm row-del" data-debt-del="' + idx + '" aria-labelledby="debt-del-' + idx + '-lbl debt-name-' + idx + '">✕</button>' +
    '</div></div>';
  }).join("") + '</div>';
}

export function logAssetSnapshot(idx){
  var asset = state.assets[idx];
  if(!asset) return;
  var num = Number(asset.amount) || 0;
  if(!Array.isArray(asset.history)) asset.history = [];
  var dateStr = appendHistorySnapshot(asset.history, num);
  // A Shares holding's history entry also gets tagged with the per-share price at that moment
  // (not just the total value above), so a later "change over the last day/week/month" figure
  // can compare price to price — not total value, which would also move with quantity if shares
  // were bought or sold in between. Every other asset category's history stays value-only.
  if(asset.category === "Shares"){
    var entry = asset.history.find(function(h){ return h.date === dateStr; });
    if(entry) entry.price = Number(asset.price) || 0;
  }
  keepUi(renderAssets);
  renderProjectionOutputs();
  persist();
  showToast("Logged " + fmtCurrency0.format(num) + " for " + asset.what + " (" + dateStr + ")");
}

export function logDebtSnapshot(idx){
  var debt = state.debts[idx];
  if(!debt) return;
  var num = Number(debt.balance) || 0;
  if(!Array.isArray(debt.history)) debt.history = [];
  var dateStr = appendHistorySnapshot(debt.history, num);
  renderDebts();
  renderDashboardStats();
  persist();
  showToast("Logged " + fmtCurrency0.format(num) + " for " + debt.what + " (" + dateStr + ")");
}

// Typed straight into the Shares warning (v3.32.1) — the same two fields the price-sheet paste's
// exchange-rate row sets, so either way ends in one place.
export function setUsdAudRate(value){
  var rate = Number(value);
  if(!(rate > 0)) return false;
  state.fx.usdAud = rate;
  state.fx.usdAudUpdated = localDateStr();
  renderAssets();
  renderNetWorthPanel();
  persist();
  return true;
}
