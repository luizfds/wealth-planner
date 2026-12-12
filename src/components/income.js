import { state } from "../state.js";
import { FREQS, INCOME_TYPES, SUPER_MODES, SACRIFICE_MODES, MONTH_NAMES, sacrificeModeToLabel, sacrificeLabelToMode, deductionName } from "../constants.js";
import { formatMoney } from "../lib/field.js";
import { periodsOf, sumField, nextPayDate, payScheduleKindFor, daysUntil, WEEKDAY_NAMES, householdYearWindow, isActiveOn } from "../calc/ledger.js";
import { ipNetResultAnnual, ipDepreciationAnnual, ipOwnershipMismatches, propertyOwnershipTotal, fyLabel } from "../calc/property.js";
import { getTaxPeople, incomeRowSuperNote, personTaxSettings, computePersonTax, personSuperRows, phiRebateAdjustment, taxTablesFor, currentTaxFy, phiPremiumsAnnual, phiLine, personRowsAfterTax, personTakeHomeParts, statutorySuperGuaranteeRate, maximumSuperBase, unattributedShareHoldings } from "../calc/tax.js";
import { claimItems } from "../calc/claims.js";
import { projectWithholding } from "../calc/withholding.js";
import { renderJuneMoves } from "./junemoves.js";
import { superTopUp } from "../calc/supertopup.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, localDateStr, fmtDate } from "../lib/format.js";
import { payFrequency, payslipYtdReview } from "../calc/payslip.js";
import { payslipCheck } from "../calc/payslipcheck.js";
import { figureAttrs, escapeAttr } from "../lib/html.js";
import { historyTrendHtml, ledgerFields, timingFieldsHtml, endDateNoteHtml, hasEnded, rowEditSlot } from "../lib/ledger-table.js";
import { parseCsv } from "../lib/backup.js";
import { parseAmount, csvUnclosedQuote, detectCsvDelimiter } from "../calc/importparse.js";
import { renderTaxYear } from "./taxyear.js";
import { SHOW_AS, showAsOption, fromMonthly, DEFAULT_HOURS_PER_WEEK } from "../calc/showas.js";
import { emptyStateHtml } from "../lib/empty.js";
import { glanceFoldHtml } from "./glancefold.js";

// ---- Show as (v3.138.0): the Income tab read per year, month, fortnight, week or hour ----
// A way of reading, not data: kept per device, like the ⓘ preference. calc/showas.js converts.
var SHOW_AS_KEY = "wealthPlanner.incomeShowAs";
export function incomeShowAs(){ try { return showAsOption(localStorage.getItem(SHOW_AS_KEY)).key; } catch(e){ return "month"; } }
export function setIncomeShowAs(key){ try { localStorage.setItem(SHOW_AS_KEY, showAsOption(key).key); } catch(e){} }
// A person's hours a week (Tax → People; 38 until set). The household group has none of its own.
export function hoursPerWeekOf(groupKey){
  if(!groupKey || groupKey === "__household") return null;
  var st = state.tax.settings && state.tax.settings[groupKey];
  var h = st && st.hoursPerWeek;
  return h != null && h !== "" && Number(h) >= 0 ? Number(h) : DEFAULT_HOURS_PER_WEEK;
}
function everyonesHours(groups){
  return groups.reduce(function(s, g){ return s + (hoursPerWeekOf(g.key) || 0); }, 0);
}
// A monthly figure as shown: "$1,234<span>/wk</span>"-style pieces, or a dash where per hour has
// nobody's hours to go by.
function shownAmount(monthly, hours, fmt){
  var key = incomeShowAs(), v = fromMonthly(monthly, key, hours);
  return v == null ? null : (fmt || fmtCurrency0).format(v);
}
// The Income header's figure: the monthly total it has always shown (the caller's), in the chosen period.
export function incomeHeaderTotal(total){
  var groups = computeIncomeGroups(), key = incomeShowAs();
  var v = fromMonthly(total, key, everyonesHours(groups));
  return { label: showAsOption(key).long + " total", value: v == null ? "—" : fmtCurrency0.format(v) };
}
function showAsControlHtml(){
  var cur = incomeShowAs();
  return '<div class="income-showas"><span class="cf-filter-l">Show as</span><div class="seg-control" role="group" aria-label="Show income per">' + SHOW_AS.map(function(o){
    var on = o.key === cur;
    return '<button type="button" class="seg-option' + (on ? " active" : "") + '" aria-pressed="' + on + '" data-showas="' + o.key + '">' + o.label + '</button>';
  }).join("") + '</div>' + (cur === "hour" ? '<small>Each person\'s hours a week are under Tax → People (38 until set).</small>' : '') + '</div>';
}

function breakdownCents(amount){ return Math.sign(amount) * Math.round(Math.abs(amount) * 100); }
function breakdownMoney(cents){ return fmtCurrency2.format(cents / 100); }
function breakdownAdjustment(cents){ return (cents < 0 ? "−" : "+") + breakdownMoney(Math.abs(cents)); }

export function personBreakdownHtml(person){
  var r = computePersonTax(person);
  const pay = personTakeHomeParts(person, undefined, r);
  const annualDifference = r.netTakeHome - pay.regularMonthly * 12;
  var row = function(label, value, cls){
    return '<div class="rb-row' + (cls ? " " + cls : "") + '"><span class="rb-label">' + escapeAttr(label) + '</span><span class="rb-value">' + value + '</span></div>';
  };
  const contributingRows = personSuperRows(person).rows;
  const packageCents = breakdownCents(r.packageTotal);
  var html = "";
  if(contributingRows.length){
    const rowsSummary = contributingRows.map(({row: income, annual}) => {
      const prorated = Math.abs(annual - periodsOf(income.amount, income.freq).yearly) >= 0.005;
      return escapeAttr(income.what || "Income") + (prorated ? " (prorated)" : "") + " " + breakdownMoney(breakdownCents(annual));
    }).join(" + ");
    const rounding = packageCents - contributingRows.reduce((sum, income) => sum + breakdownCents(income.annual), 0);
    html += '<p class="calc-note rb-adds-up"><b>Gross pay counted this tax year</b><br>' + rowsSummary +
      (rounding ? " " + breakdownAdjustment(rounding) + " rounding" : "") + ' = <b>' + breakdownMoney(packageCents) + '</b></p>';
  }
  const taxableRows = [
    ["Super sacrifice", -r.sacrifice], ["IP share", r.ipShare],
    ["Personal deductions", -(r.deductions - (r.standardDeduction || 0))],
    ["Dividends incl. franking credits", r.dividendGrossedUp], ["Managed fund income", r.fundIncome],
    ["Net capital gains", r.capitalGains], ["Interest", r.interestIncome],
    ["Excess concessional super contributions", r.capExceeded]
  ];
  // The standard deduction is part of the deductions total above, but it isn't a claim the
  // person made — showing it on its own line says where the extra $1,000 came from.
  if(r.standardDeduction > 0) taxableRows.push(["Standard deduction (work-related)", -r.standardDeduction]);
  const beforeFloor = taxableRows.reduce((sum, entry) => sum + entry[1], r.gross);
  if(beforeFloor < 0) taxableRows.push(["Adjustment to $0 minimum", -beforeFloor]);
  const grossCents = breakdownCents(r.gross);
  const taxableCents = breakdownCents(r.taxable);
  const adjustments = taxableRows.map(([label, amount]) => [label, breakdownCents(amount)]);
  const rounding = taxableCents - adjustments.reduce((sum, entry) => sum + entry[1], grossCents);
  if(rounding) adjustments.push(["Rounding", rounding]);
  html += '<div class="row-breakdown-panel">';
  html += row("Gross income (excl. super)", breakdownMoney(grossCents) + "/yr");
  adjustments.forEach(([label, amount]) => {
    if(amount) html += row(label, breakdownAdjustment(amount) + "/yr", amount < 0 ? "neg" : "");
  });
  html += row("Taxable income", breakdownMoney(taxableCents) + "/yr");
  // Take-home starts from gross pay, not taxable income — so this section bridges the two: the
  // tax bill first, then everything taxable income counts that pay doesn't (an IP result, the
  // deductions, gains and interest, the grossed-up part of dividends and fund income) and the
  // dividend and fund cash that pay does include. Every component of netTakeHome appears, so
  // the rows sum to the headline — the old version showed only income tax and the Medicare
  // levy, and the rows fell $3,458 short of the take-home on the demo household. Values are
  // exact to the cent, like the taxable-income section above; a rounding row absorbs the
  // cents the underlying figures carry past two decimals.
  var fundCash = (r.funds && r.funds.cash) || 0;
  var takeHomeRows = [
    ["Income tax", -r.incomeTax],
    ["Low income tax offset", r.litoApplied],
    ["Excess super contributions offset", r.excessSuperOffset],
    ["Medicare levy", -r.medicare],
    ["Medicare levy surcharge", -r.medicareSurcharge],
    ["HELP/HECS repayment", -r.helpRepayment],
    ["Franking credits", r.frankingCredit + r.fundFrankingCredit],
    ["Foreign income tax offset", r.fito],
    ["Private health rebate adjustment", -r.phiAdjustment],
    ["IP share (not in pay)", -r.ipShare],
    ["Personal deductions added back", r.deductions],
    ["Capital gains, interest & excess super (not in pay)", -(r.capitalGains + r.interestIncome + r.capExceeded)],
    ["Dividends & fund income above the cash received", -(r.dividendGrossedUp + r.fundIncome - r.dividendCash - fundCash)]
  ];
  var takeHomeCents = takeHomeRows.map(function(entry){ return [entry[0], breakdownCents(entry[1])]; })
    .filter(function(entry){ return entry[1] !== 0; });
  var netCents = breakdownCents(r.netTakeHome);
  var takeHomeRounding = netCents - (taxableCents + takeHomeCents.reduce(function(sum, entry){ return sum + entry[1]; }, 0));
  if(takeHomeRounding) takeHomeCents.push(["Rounding", takeHomeRounding]);
  takeHomeCents.forEach(function(entry){
    html += row(entry[0], breakdownAdjustment(entry[1]) + "/yr", entry[1] < 0 ? "neg" : "");
  });
  html += row("Net take-home", breakdownMoney(netCents) + "/yr", "rb-total");
  if(Math.abs(annualDifference) > 0.5) html += row("Payslip take-home", fmtCurrency2.format(pay.regularMonthly) + "/mo", "rb-secondary");
  html += '</div>';
  if(packageCents !== grossCents){
    html += '<p class="calc-note">The pay package includes ' + breakdownMoney(packageCents - grossCents) +
      ' in employer super. The breakdown starts from ' + breakdownMoney(grossCents) + ' in gross pay excluding super.</p>';
  }
  if(Math.abs(annualDifference) > 0.5){
    html += '<p class="calc-note rb-ip-note">' +
      "The annual take-home estimate is " + fmtCurrency2.format(Math.abs(annualDifference)) +
      (annualDifference > 0 ? " higher" : " lower") + " than twelve months at the current payslip rate. It includes one-off income, pay changes and the year’s tax adjustments." +
      (pay.refund?.rental > 0 ? " Record any rental PAYG withholding variation in Tax → People." : "") +
      "</p>";
  }
  return html;
}

function incomeGroupKey(item){
  if(item.syntheticNetFor) return item.syntheticNetFor;
  if(item.person) return item.person;
  return "__household";
}

function incomeGroupOrder(){
  var order = getTaxPeople().slice();
  state.income.forEach(function(item){
    var key = incomeGroupKey(item);
    if(key !== "__household" && order.indexOf(key) === -1) order.push(key);
  });
  if(state.income.some(function(item){ return incomeGroupKey(item) === "__household"; })) order.push("__household");
  return order;
}

function computeIncomeGroups(){
  return incomeGroupOrder().map(function(key){
    var indices = [];
    var items = [];
    state.income.forEach(function(item, idx){
      if(incomeGroupKey(item) === key){ indices.push(idx); items.push(item); }
    });
    return { key: key, indices: indices, items: items, monthly: sumField(items.filter(function(i){ return i.incomeType !== "Gross"; }), "monthly") };
  });
}

export function patchOpenRowBreakdowns(){
  document.querySelectorAll(".row-breakdown-row").forEach(function(rowEl){
    var person = rowEl.getAttribute("data-breakdown-person");
    var cell = rowEl.querySelector("td");
    if(cell && person) cell.innerHTML = personBreakdownHtml(person);
  });
}

export function patchIncomeGroupTotals(){
  var groups = computeIncomeGroups();
  var summaryEl = document.getElementById("incomeSummaryLine");
  if(summaryEl){
    if(groups.length > 1){
      var total = groups.reduce(function(s, g){ return s + g.monthly; }, 0);
      var opt = showAsOption(incomeShowAs());
      if(opt.key === "hour"){
        // Per hour doesn't add up person by person (each divides by their own hours), so the line
        // says what the household's figure is made of instead.
        var t = shownAmount(total, everyonesHours(groups));
        summaryEl.innerHTML = "Together: <b>" + (t || "—") + " " + opt.suffix + "</b> — the household's income over everyone's " + everyonesHours(groups) + " hours a week";
      } else {
        // MO-30: each part rounded on its own can sum $1 more (or less) than the rounded total
        // (7,818.81 + 5,945.94 + 2,556.67 = 16,321.42, but 7,819 + 5,946 + 2,557 = 16,322).
        // Largest-remainder rounding: round each part, then move the stray dollar(s) to the
        // parts whose fractions lost (or gained) the most, so the parts add up to the total.
        var vals = groups.map(function(g){ return fromMonthly(g.monthly, opt.key); });
        var shown = vals.map(function(v){ return Math.round(v); });
        var diff = Math.round(vals.reduce(function(s, v){ return s + v; }, 0)) - shown.reduce(function(s, v){ return s + v; }, 0);
        var order = vals.map(function(v, i){ return { i: i, frac: v - Math.floor(v) }; })
          .sort(function(a, b){ return diff > 0 ? b.frac - a.frac : a.frac - b.frac; });
        for(var k = 0; k < Math.abs(diff); k++) shown[order[k % order.length].i] += diff > 0 ? 1 : -1;
        var parts = groups.map(function(g, i){ return (g.key === "__household" ? "Household" : g.key) + " " + fmtCurrency0.format(shown[i]); }).join(" + ");
        summaryEl.innerHTML = "Adds up: " + parts + " = <b>" + shownAmount(total) + " " + opt.suffix + "</b> total household income";
      }
      summaryEl.style.display = "";
    } else {
      summaryEl.style.display = "none";
    }
  }
  document.querySelectorAll("#incomeGroups .m-card").forEach(function(card, gi){
    var totalEl = card.querySelector(".m-card-total");
    if(totalEl && groups[gi]) totalEl.innerHTML = groupTotalHtml(groups[gi], groups);
    var barWrap = card.querySelector("[data-comp-bar]");
    if(barWrap && groups[gi]){
      var freshBar = modernIncomeCompBarHtml(incomeGroupRowMeta(groups[gi]));
      if(freshBar) barWrap.outerHTML = freshBar;
    }
  });
}


// ---------------- Import income from a spreadsheet ----------------
// Same shape as expenses.js's CSV import (see that file's own comment for the full rationale) —
// mirrors exportIncomeCsv()'s own headers rather than trying to auto-map an arbitrary layout.
var INCOME_IMPORT_HEADERS = ["what", "person", "type", "amount", "frequency", "super", "sacrifice mode", "sacrifice value", "account"];
function matchIncomeImportHeader(headerRow){
  var colOf = {};
  headerRow.forEach(function(h, i){
    var key = (h || "").trim().toLowerCase();
    if(INCOME_IMPORT_HEADERS.indexOf(key) !== -1 && colOf[key] === undefined) colOf[key] = i;
  });
  return colOf;
}
// Pure parse+validate — see expenses.js's parseExpensesImportCsv for the same shape/rationale.
// Type/Super/Sacrifice mode all fall back to the same defaults a fresh "+Add income" row gets
// ("Net"/"On top"/"Cash out") rather than rejecting the row over an unrecognized value.
export function parseIncomeImportCsv(text){
  var delimiter = detectCsvDelimiter(text);
  var rows = parseCsv(text, delimiter);
  // An unclosed quote swallows the rest of the file into one field: the last row is
  // the incomplete fragment, not a data row, so it is dropped rather than read as one.
  var unclosedQuote = csvUnclosedQuote(text);
  if(unclosedQuote && rows.length > 1) rows = rows.slice(0, -1);
  if(!rows.length) return { valid: [], errors: [], headerOk: false };
  var colOf = matchIncomeImportHeader(rows[0]);
  if(colOf.what === undefined || colOf.amount === undefined) return { valid: [], errors: [], headerOk: false };
  var valid = [], errors = [];
  rows.slice(1).forEach(function(cells, i){
    var rowNum = i + 2;
    var what = (cells[colOf.what] || "").trim();
    var amountRaw = (cells[colOf.amount] || "").trim();
    if(!what && cells.every(function(c){ return !c || !c.trim(); })) return; // fully blank row
    if(!what){ errors.push({ row: rowNum, reason: 'Missing "What"' }); return; }
    // Amounts are read by the shared parser (roadmap item 268): a decimal comma is a
    // decimal point ("12,50" is 12.50, not 1,250), an accounting negative in parentheses
    // is negative, and a number the parser cannot read cleanly ("12.3.4") is flagged
    // here instead of saving a wrong number — the row is left out, with the reason.
    var parsedAmount = parseAmount(amountRaw);
    if(parsedAmount && parsedAmount.error){ errors.push({ row: rowNum, reason: parsedAmount.error }); return; }
    if(!amountRaw || parsedAmount == null){ errors.push({ row: rowNum, reason: 'Amount "' + amountRaw + '" isn\'t a number' }); return; }
    var amount = parsedAmount.value;
    var typeRaw = colOf.type !== undefined ? (cells[colOf.type] || "").trim() : "";
    var typeMatch = INCOME_TYPES.find(function(t){ return t.toLowerCase() === typeRaw.toLowerCase(); });
    // MO-1: Gross pay with no person is counted nowhere (the tax chain only ever taxes a
    // person's pay), so the row would show its amount while every total counts $0. The add
    // flow already blocks exactly this state ("Pay belongs to a person") — the import must
    // too, instead of silently filing a row the page then disagrees with itself about.
    var personEarly = colOf.person !== undefined ? (cells[colOf.person] || "").trim() : "";
    if((typeMatch || "Net") === "Gross" && !personEarly){ errors.push({ row: rowNum, reason: 'Gross income needs a person — pay belongs to a person' }); return; }
    var freqRaw = colOf.frequency !== undefined ? (cells[colOf.frequency] || "").trim() : "";
    var freqMatch = FREQS.find(function(f){ return f.toLowerCase() === freqRaw.toLowerCase(); });
    var superRaw = colOf["super"] !== undefined ? (cells[colOf["super"]] || "").trim() : "";
    var superMatch = SUPER_MODES.find(function(s){ return s.toLowerCase() === superRaw.toLowerCase(); });
    var sacrificeRaw = colOf["sacrifice mode"] !== undefined ? (cells[colOf["sacrifice mode"]] || "").trim() : "";
    var sacrificeLabelMatch = SACRIFICE_MODES.find(function(s){ return s.toLowerCase() === sacrificeRaw.toLowerCase(); });
    var sacrificeValueRaw = colOf["sacrifice value"] !== undefined ? (cells[colOf["sacrifice value"]] || "").trim() : "";
    // An optional field: read by the shared parser so "(45.20)" and "12,50" land the
    // same way as the amount, and a blank or unreadable value stays 0, as before.
    var sacrificeParsed = parseAmount(sacrificeValueRaw);
    var sacrificeValue = sacrificeParsed && !sacrificeParsed.error ? sacrificeParsed.value : NaN;
    var person = colOf.person !== undefined ? (cells[colOf.person] || "").trim() : "";
    var account = colOf.account !== undefined ? (cells[colOf.account] || "").trim() : "";
    valid.push({
      what: what, person: person, incomeType: typeMatch || "Net", amount: amount, freq: freqMatch || "Monthly",
      superMode: superMatch || "On top", sacrificeMode: sacrificeLabelToMode(sacrificeLabelMatch || ""),
      sacrificeValue: isNaN(sacrificeValue) ? 0 : sacrificeValue, account: account
    });
  });
  // An unclosed quote swallows the rest of the file, so the rows after it never arrive:
  // say so, rather than letting the import look complete with rows missing. The fragment
  // was the row after the last one read, so that is the row the error points at.
  if(unclosedQuote) errors.push({ row: rows.length + 1, reason: "The file ends inside a quoted cell — a missing closing quote swallowed the rest of the file" });
  return { valid: valid, errors: errors, headerOk: true, delimiter: delimiter };
}
// People the household knows: Tax → People settings plus anyone named on an income row.
// getTaxPeople() only knows persons from Gross rows, so the editor's Person select needs
// this wider list — otherwise a Net row's person (or a second earner with no Gross row yet)
// would be missing from the options.
function incomePeople(){
  var seen = {}, out = [];
  Object.keys((state.tax && state.tax.settings) || {}).forEach(function(p){ if(!seen[p]){ seen[p] = true; out.push(p); } });
  (state.income || []).forEach(function(i){ if(i.person && !seen[i.person]){ seen[i.person] = true; out.push(i.person); } });
  return out;
}
// Session-only UI state (not persisted app data) — which modern income rows are expanded,
// keyed by their state.income index. A structural edit (Type, sacrifice mode, Person) forces a
// full re-render of #incomeGroups, and without this the row the user is mid-edit on would
// snap shut the moment they touched the field driving the change.
export var modernIncomeRowOpen = {};

// Assigns each non-computed row in a group a stable color index (cycling the same 8-color
// series used everywhere else) — shared by the row's identity dot and the card's composition
// bar so the two visuals stay in sync, and reused by the patch path so a live edit doesn't
// have to guess the same assignment a second way.
function incomeGroupRowMeta(g){
  var contribIdx = 0;
  // v3.151.2: pay that stops is said on the row that stops (endingNoteHtml), not as a negative row
  // of income that "starts" the day after — that one is only for the forecast.
  // v3.152.0: and a person's take-home and bonus-after-tax rows — their figures sit on the rows that
  // earn them now (afterTaxHtml), with the take-home under the list (takeHomeLineHtml).
  return g.items.map(function(item, i){ return { item: item, i: i }; }).filter(function(x){ return !x.item.syntheticEndingFor && !x.item.syntheticNetFor && !x.item.syntheticOneOffFor; }).map(function(x){
    var item = x.item, i = x.i;
    var colorIdx = null;
    if(!item.computed){ colorIdx = contribIdx % 8; contribIdx++; }
    return { item: item, idx: g.indices[i], colorIdx: colorIdx };
  });
}

// November 2026 (one take-home, the owner's choice): a person leads with what a payslip pays — the figure Tax → This
// year leads with too — and their total with the bonus, the refund and pay that isn't taxed is said under it.
function regularTakeHome(person){
  try { return personTakeHomeParts(person).regularMonthly; } catch(e){ return null; }
}
// MO-31: one rule for "per hour" — the Household group's income is divided by everyone's
// hours together, the same rule the header and the summary line already use for the household
// total. Before, the card asked for the Household group's own hours (it has none) and showed
// "—" while the header beside it said $49.56/hr.
function groupTotalHtml(g, allGroups){
  var hours = g.key === "__household" ? everyonesHours(allGroups || computeIncomeGroups()) : hoursPerWeekOf(g.key);
  var suffix = showAsOption(incomeShowAs()).suffix;
  var reg = g.key === "__household" ? null : regularTakeHome(g.key);
  var lead = reg == null ? g.monthly : reg;
  var v = shownAmount(lead, hours);
  if(v == null) return '<span role="img" aria-label="Hourly income unavailable" aria-describedby="incomeHourlyHelp">—</span>';
  var all = reg != null && Math.abs(g.monthly - reg) >= 1 ? shownAmount(g.monthly, hours) : null;
  return v + '<span>' + suffix + '</span>' + (all ? '<small class="m-card-total-all">' + all + suffix + ' all in</small>' : '');
}
function rowAmountText(item, monthly){
  var v = shownAmount(monthly, hoursPerWeekOf(incomeGroupKey(item)), fmtCurrency2);
  return v == null ? "—" : v + showAsOption(incomeShowAs()).suffix;
}
function modernIncomeCompBarHtml(rowMeta){
  var segs = rowMeta.filter(function(m){ return m.colorIdx != null; }).map(function(m){
    return { item: m.item, colorIdx: m.colorIdx, monthly: Math.max(0, periodsOf(m.item.amount, m.item.freq).monthly) };
  }).filter(function(x){ return x.monthly > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.monthly; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.monthly / total : 0;
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.monthly + ' 1 0%"' + figureAttrs((x.item.what == null ? '' : x.item.what) + ': ' + fmtCurrency0.format(x.monthly) + '/mo (' + fmtPercent1.format(pct) + ')') + '></div>';
  }).join("") + '</div>';
}

export function renderIncomeGroups(){
  var container = document.getElementById("incomeGroups");
  if(!container) return;
  var groups = computeIncomeGroups();
  resetAfterTaxCache();
  patchIncomeGroupTotals();
  var order = incomeGroupOrder();
  container.innerHTML = showAsControlHtml() + '<div class="m-people">' + groups.map(function(g){
    var label = g.key === "__household" ? "Household / Shared" : g.key;
    var addValue = g.key === "__household" ? "" : g.key;
    var avatarClass = g.key === "__household" ? "m-avatar-neutral" : "series-color-" + (order.indexOf(g.key) % 8);
    var initial = escapeAttr(label.charAt(0).toUpperCase());
    var rowMeta = incomeGroupRowMeta(g);
    var rows = rowMeta.map(function(m){ return modernIncomeRowHtml(m.item, m.idx, m.colorIdx); }).join("") +
      (g.key === "__household" ? "" : takeHomeLineHtml(g.key));
    return '<div class="m-card">' +
      '<div class="m-card-head"><span class="m-avatar ' + avatarClass + '">' + initial + '</span>' +
      '<div class="m-card-name">' + escapeAttr(label) + '</div>' +
      '<div class="m-card-total">' + groupTotalHtml(g, groups) + '</div></div>' +
      modernIncomeCompBarHtml(rowMeta) +
      '<div class="m-rows">' + rows + '</div>' +
      '<button type="button" class="m-add-row" data-add="income:' + escapeAttr(addValue) + '">+ Add income for ' + (g.key === "__household" ? "the household" : escapeAttr(label)) + '</button>' +
    '</div>';
  }).join("") + '</div>';
  // Same post-render DOM patch the Expenses budget list uses, for the same reason: the "⇄ Vary"
  // button belongs to rows that can carry a per-scenario override, not to the generic row
  // renderers, which are shared with several sections that can't.
  // v3.172.0 (item 207): a row's amount in a scenario is set in that scenario, on Plan → Scenarios.
}

// Exactly one of these is shown per row, chosen by the frequency — see nextPayDate's own note on
// why the three families need different information. Rendering all three and hiding two would be
// simpler, but "Paid on" meaning three different things depending on a select two fields up is the
// kind of ambiguity that makes people fill it in wrong.
function payScheduleFieldHtml(item, field){
  var kind = payScheduleKindFor(item.freq);
  if(kind === "weekday"){
    return field("f-payweekday", "Pay weekday", {
      type:"select", value:item.payWeekday == null ? "" : item.payWeekday,
      options:[{value:"",label:"—"}].concat(WEEKDAY_NAMES.map(function(name,i){return {value:i,label:name};})),
      help:"Day of the week this income is paid. Leave unset if unknown."
    });
  }
  if(kind === "anchor"){
    return field("f-payanchor", "A recent pay date", {
      type:"date", value:item.payAnchor || "",
      help:"Any date you were actually paid. The fortnightly cycle is counted from here."
    }, {className:"span3"});
  }
  var days = [{value:"",label:"—"}];
  for(var d = 1; d <= 31; d++) days.push({value:d,label:d});
  days.push({value:"last",label:"Last day"});
  return field("f-payday", "Pay day of month", {
    type:"select", value:item.payDay == null ? "" : item.payDay, options:days,
    help:"A day the month does not have uses its last day: the 31st in a 30-day month means the 30th."
  });
}
// A short, human "next pay" line for the row summary. Empty when the row hasn't been told enough
// to know — a blank is honest, an invented date isn't.
function nextPayNoteHtml(item){
  var next = nextPayDate(item, state.transactions);
  if(!next) return "";
  var d = new Date(next + "T00:00:00");
  var days = daysUntil(next);
  var when = days === 0 ? "today" : (days === 1 ? "tomorrow" : "in " + days + " days");
  var label = WEEKDAY_NAMES[d.getDay()].slice(0, 3) + " " + d.getDate() + " " + MONTH_NAMES[d.getMonth()];
  return '<span class="next-pay">Next pay ' + escapeAttr(label) + ' · ' + escapeAttr(when) + '</span>';
}
// What the old "Log" button should always have been on this page. It used to snapshot whatever was
// already in the Amount field, which meant a pay rise took two steps in the right order (edit the
// amount, then log) and silently recorded the wrong figure in the wrong order. This asks for the
// new amount directly and applies it: the row's amount becomes this, and the change is dated.
function payChangeControlsHtml(idx, item, field){
  return '<fieldset class="pay-change"><legend class="field-label">Record a pay change</legend><div class="pay-change-fields">' +
    field("pay-change-amount", "New amount", {
      type:"number", value:Number(item.amount) || 0, attrs:{step:"0.01",min:0},
      help:"Uses this row's Frequency. This draft saves only when you choose Record change."
    }) +
    field("pay-change-date", "Effective from", {
      type:"date", value:localDateStr(),
      help:"Sets the amount from this date; blank uses today. The amount changes when you record it, so a future date can't be recorded in advance. Recorded amounts stay in the history below."
    }) +
    '<button type="button" class="btn btn-sm" data-pay-change="' + idx + '">Record change</button>' +
  '</div></fieldset>';
}
// Past amounts, newest first — the point of recording a change is being able to see the series
// afterwards. Without this the feature wrote to a store nothing ever displayed beyond a one-line
// "since" delta.
function payHistoryHtml(item){
  var hist = item.history;
  if(!hist || !hist.length) return '<p class="ledger-note" style="margin:6px 0 0">No changes recorded yet.</p>';
  var rows = hist.slice().reverse().slice(0, 8).map(function(entry, i, arr){
    var prev = arr[i + 1];
    var delta = prev ? entry.value - prev.value : null;
    var deltaHtml = delta == null ? "" :
      '<span class="pay-hist-delta ' + (delta > 0 ? "up" : (delta < 0 ? "down" : "")) + '">' +
        (delta > 0 ? "▲" : (delta < 0 ? "▼" : "–")) + " " + fmtCurrency0.format(Math.abs(delta)) +
      '</span>';
    return '<div class="pay-hist-row"><span class="pay-hist-date">' + escapeAttr(fmtDate(entry.date)) + '</span>' +
      '<span class="pay-hist-value">' + fmtCurrency2.format(entry.value) + '</span>' + deltaHtml + '</div>';
  }).join("");
  var more = hist.length > 8 ? '<p class="ledger-note" style="margin:6px 0 0">and ' + (hist.length - 8) + ' earlier</p>' : "";
  return '<div class="pay-hist">' + rows + '</div>' + more;
}
// v3.146.1: under a person's own card a row needn't name them again — "Alex — Net income (after
// tax & super)" reads as "Net income (after tax & super)" there. Elsewhere (Home, reports, search)
// the full name stays, since nothing around it says whose it is.
export function incomeRowLabel(item){
  var what = String(item.what || ""), key = incomeGroupKey(item);
  if(!key || key === "__household") return what;
  var prefix = key + " — ";
  if(what.indexOf(prefix) !== 0 || what.length <= prefix.length) return what;
  var rest = what.slice(prefix.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
// v3.151.3: a payslip's "net pay" counts after-tax payments made with the salary (a phone
// reimbursement) that the plan keeps as rows of their own. On the take-home row, the two together —
// the figure to hold a payslip against — without adding them into it, which would count them twice.
// After-tax rows: the person's own typed Net rows paid into the account their salary goes to.
export function payslipNetLine(item){
  if(!item || !item.syntheticNetFor) return "";
  var person = item.syntheticNetFor, salary = salaryRowFor(person);
  var acct = salary && salary.account;
  if(!acct) return "";
  var extra = (state.income || []).filter(function(i){ return i.person === person && i.incomeType === "Net" && !i.computed && i.account === acct && isActiveOn(i, localDateStr()); });
  if(!extra.length) return "";
  var add = extra.reduce(function(t, i){ return t + periodsOf(Number(i.amount) || 0, i.freq).monthly; }, 0);
  if(!(Math.abs(add) >= 0.5)) return "";
  // v3.152.1: in the period Income is shown in, like every other figure on the card.
  var v = shownAmount((Number(item.amount) || 0) + add, hoursPerWeekOf(person), fmtCurrency0);
  if(v == null) return "";
  return "Net pay on the payslip: " + v + showAsOption(incomeShowAs()).suffix + ", with " + extra.map(function(i){ return i.what || "an after-tax payment"; }).join(" and ");
}
// v3.151.2: what take-home drops by once this row stops (its after-tax "ends" row, engine.js).
export function endingNoteHtml(item){
  if(!item || !item.id || !item.endDate) return "";
  var e = (state.income || []).find(function(i){ return i.syntheticEndingFor === item.id; });
  if(!e || !(Math.abs(Number(e.amount) || 0) >= 0.5)) return "";
  var v = shownAmount(Math.abs(Number(e.amount)), hoursPerWeekOf(item.person), fmtCurrency0);
  return v == null ? "" : 'Take-home −' + v + showAsOption(incomeShowAs()).suffix + ' after tax from then';
}
// v3.152.0: what a Gross row comes to after tax (calc/tax.js personRowsAfterTax), under its gross
// figure in the same column, in the period Income is shown in. Worked out once a person per render.
var afterTaxCache = {};
export function resetAfterTaxCache(){ afterTaxCache = {}; }
var MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function afterTaxHtml(item){
  if(!item || !item.person || !item.id) return "";
  if(!afterTaxCache[item.person]){ try { afterTaxCache[item.person] = personRowsAfterTax(item.person); } catch(e){ afterTaxCache[item.person] = {}; } }
  var a = afterTaxCache[item.person][item.id];
  if(!a) return "";
  var v = shownAmount(a.monthly, hoursPerWeekOf(item.person), fmtCurrency0);
  if(v == null) return "";
  return '<small class="m-row-after">' + v + showAsOption(incomeShowAs()).suffix + ' after tax' +
    (a.oneOff ? '<br>(' + fmtCurrency0.format(a.yearly) + (a.dueMonth ? ' in ' + MONTH_SHORT[a.dueMonth - 1] : ' once a year') + ')' : '') + '</small>';
}
// Under a person's rows: their take-home, and the payslip's net pay when after-tax payments come with it.
export function takeHomeLineHtml(person){
  var net = (state.income || []).find(function(i){ return i.syntheticNetFor === person; });
  if(!net) return "";
  var v = shownAmount(periodsOf(Number(net.amount) || 0, net.freq).monthly, hoursPerWeekOf(person), fmtCurrency2);
  var slip = payslipNetLine(net);
  return '<div class="m-takehome" data-takehome="' + escapeAttr(person) + '"><span>Take-home pay<small>after tax & super, as a payslip pays it</small></span><b>' + (v == null ? "—" : v + showAsOption(incomeShowAs()).suffix) + '</b>' +
    (slip ? '<small class="m-takehome-slip">' + escapeAttr(slip) + '</small>' : '') + '</div>';
}
export function modernIncomeRowHtml(item, idx, colorIdx){
  var isComputed = !!item.computed;
  var isGrossRef = item.incomeType === "Gross" && !isComputed;
  var monthly = periodsOf(item.amount, item.freq).monthly;
  var note = isGrossRef ? incomeRowSuperNote(item) : "";
  var dot = colorIdx != null ? '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>' : "";
  var trendHtml = isComputed ? "" : historyTrendHtml(item);
  var after = isGrossRef ? afterTaxHtml(item) : "";
  // MO-1: a Gross row with no person is counted in no total, while the row still shows its
  // amount — the same page disagreeing with itself by the row's amount. Say so on the row
  // until it has a person, rather than letting it look like ordinary income.
  var noPersonWarn = isGrossRef && !item.person ? '<div class="m-row-sub">⚠ Not counted in any total — Gross pay needs a person. Pick one in the editor below.</div>' : "";
  var summary = '<div class="m-row-summary"' + (isComputed ? ' style="cursor:default"' : ' role="button" tabindex="0" data-row-toggle') + '>' +
    (isComputed ? "" : dot) +
    '<div style="flex:1 1 auto; min-width:0">' +
      '<div class="m-row-name">' + escapeAttr(incomeRowLabel(item)) + '</div>' +
      (note ? '<div class="m-row-sub super-note">' + escapeAttr(note) + '</div>' : "") +
      noPersonWarn +
      (trendHtml ? '<div class="m-row-sub">' + trendHtml + '</div>' : "") +
      (isComputed ? "" : (function(){ var n = nextPayNoteHtml(item); return n ? '<div class="m-row-sub">' + n + '</div>' : ""; })()) +
      (function(){ var e = endDateNoteHtml(item); return e ? '<div class="m-row-sub">' + e + '</div>' : ""; })() +
      // With its after-tax figure beside it (v3.152.0), "Ends 31 Dec" already says what goes.
      (after ? "" : (function(){ var t = endingNoteHtml(item); return t ? '<div class="m-row-sub">' + escapeAttr(t) + '</div>' : ""; })()) +
    '</div>' +
    (isGrossRef && !after ? '<span class="m-row-tag gross">Gross</span>' : "") +
    '<span class="m-row-amt' + (after ? " has-after" : "") + (hasEnded(item) ? " row-amt-ended" : "") + '" data-computed="amt">' + rowAmountText(item, monthly) + (after || "") + '</span>' +
    (isComputed ? "" : '<span class="m-row-chev" aria-hidden="true">✕</span>') +
  '</div>';
  if(isComputed){
    return '<div class="m-row computed" data-section="income" data-index="' + idx + '">' + summary + '</div>';
  }
  var isOpen = !!modernIncomeRowOpen["income:" + idx];
  var field = ledgerFields(item, "income", idx, "income");
  var percent = item.sacrificeMode === "percent";
  var sacrificeAttrs = {min:0,step:percent ? "1" : "50"};
  if(percent) sacrificeAttrs.max = 100;
  var sacrificeValueField = item.sacrificeMode && item.sacrificeMode !== "none"
    ? field("f-sacrificevalue", percent ? "Sacrifice percentage" : "Sacrifice amount", {
      type:"number", value:item.sacrificeValue || 0, attrs:sacrificeAttrs, unit:percent ? "%" : "$",
      help:percent ? "Share of cash salary, excluding employer super." : "Amount each period, using this row's Frequency."
    }) : "";
  var options = function(values){ return values.map(function(value){return {value:value,label:value};}); };
  var edit = '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad">' +
    '<div class="m-edit-grid">' +
      field("f-what", "Item name", {value:item.what || ""}, {className:"span3"}) +
      field("f-incometype", "Income type", {type:"select",value:item.incomeType || "Net",options:options(INCOME_TYPES)}) +
      // MO-1: the editor had no Person field, so flipping a row to Gross left it person-less —
      // counted in no total while the row still showed its amount. The save is wired by
      // rows.js's f-person branch; a blank person stays the household's, as before.
      field("f-person", "Person", {type:"select",value:item.person || "",options:[{value:"",label:"Household (no person)"}].concat(options(incomePeople())),
        help:"Gross pay belongs to a person — without one it isn't counted in any total."}) +
      field("f-amount", "Amount", {type:"number",value:item.amount,attrs:{step:"0.01"},
        help:isGrossRef ? "A negative amount adjusts this person’s combined gross pay. Tax and super are recalculated; no payment is recorded." : "A negative amount reduces planned take-home income. It does not record a payment."}) +
      field("f-freq", "Frequency", {type:"select",value:item.freq,options:options(FREQS)}) +
      field("f-superincluded", "Super treatment", {
        type:"select",value:item.superMode || "On top",options:options(SUPER_MODES),
        help:"Whether employer super is included in Amount, added on top, or not applicable."
      }) +
      field("f-sacrificemode", "Salary sacrifice", {
        type:"select",value:sacrificeModeToLabel(item.sacrificeMode),options:options(SACRIFICE_MODES),
        help:"Choose no sacrifice, a percentage of cash salary, or an amount per period."
      }) + sacrificeValueField +
      field("f-account", "Account", {value:item.account || "",attrs:{list:"acctSuggestions"}}, {className:"span3"}) +
      payScheduleFieldHtml(item, field) +
      '<div class="m-edit-field span3">' + payChangeControlsHtml(idx, item, field) + payHistoryHtml(item) + '</div>' +
    '</div>' +
    '<details class="tax-advanced m-more-options"><summary>More options</summary>' +
      '<div class="m-edit-grid" style="margin-top:8px">' +
        timingFieldsHtml(item, "income", idx, "income") +
      '</div>' +
    '</details>' +
    '<div class="m-edit-actions">' +
      '<button type="button" class="btn btn-danger btn-sm row-del" data-del="income:' + idx + '">Delete</button>' +
    '</div>' +
  '</div></div></div>';
  return '<div class="m-row' + (isOpen ? " open" : "") + '" data-section="income" data-index="' + idx + '">' + summary + rowEditSlot(isOpen, edit) + '</div>';
}

// v3.152.0: after an edit, every Gross row's figures (gross and after tax) and each person's
// take-home line, without a full render — the row being edited stays open.
export function patchIncomeAfterTax(){
  var table = document.getElementById("incomeGroups");
  if(!table) return;
  resetAfterTaxCache();
  state.income.forEach(function(item, idx){
    if(item.incomeType !== "Gross" || item.computed) return;
    var tr = table.querySelector('[data-index="' + idx + '"]');
    var amt = tr && tr.querySelector('[data-computed="amt"]');
    if(!amt) return;
    var after = afterTaxHtml(item);
    amt.innerHTML = rowAmountText(item, periodsOf(Number(item.amount) || 0, item.freq).monthly) + after;
    amt.classList.toggle("has-after", !!after);
  });
  table.querySelectorAll("[data-takehome]").forEach(function(el){
    var html = takeHomeLineHtml(el.getAttribute("data-takehome"));
    if(html) el.outerHTML = html;
  });
}
export function patchSyntheticIncomeRows(){
  var table = document.getElementById("incomeGroups");
  if(!table) return;
  state.income.forEach(function(item, idx){
    if(!item.syntheticNetFor && !item.syntheticRentForProperty && !item.syntheticOneOffFor && !item.syntheticRefundFor && !item.syntheticEndingFor) return;
    var tr = table.querySelector('[data-index="' + idx + '"]');
    if(!tr) return;
    var amountInput = tr.querySelector(".f-amount");
    if(amountInput) amountInput.value = item.amount;
    var p = periodsOf(item.amount, item.freq);
    var modernAmt = tr.querySelector('[data-computed="amt"]');
    if(modernAmt) modernAmt.textContent = rowAmountText(item, p.monthly);
  });
}

export function patchIncomeSuperNotes(){
  var table = document.getElementById("incomeGroups");
  if(!table) return;
  table.querySelectorAll(".super-note").forEach(function(el){
    var tr = el.closest("[data-index]");
    if(!tr) return;
    var item = state.income[Number(tr.getAttribute("data-index"))];
    if(item) el.textContent = incomeRowSuperNote(item);
  });
}

// The bar answers one question — everything that came in, and where it went — so the segments have
// to be exhaustive or the answer is a lie. They were not: the Medicare levy surcharge (v2.82.0) and
// the HELP repayment (v2.81.0) both came out of take-home and neither was ever added here, so the
// bar and its legend left $18,350 of a $161,900 salary unaccounted for on a test household's data. The
// most-read figure on the page, quietly wrong for five versions.
//
// taxWaterfallTotal() states what the segments add up to, and a unit test pins the identity. If you
// add another deduction to computePersonTax, it belongs here too. The income-tax segment is net of
// the Low Income Tax Offset: the offset is a reduction of that tax, not a separate destination for
// the money, so showing the gross figure would count the offset twice — once in the tax slice and
// once in the take-home it already raises.
// `label` is the full name, used for the bar's hover tooltip. `short` is what the legend prints:
// at 390px the legend has ~282px to work with, so the two longest names are the difference between
// a two-column legend and a five-row column of one item each. The short forms only ever sit
// directly under the full-length "Medicare levy" line, which is what makes "Surcharge" readable.
//
// No two segments may share a hue. series-color-5 (#008300) was HELP's until it turned out to sit
// next to Medicare levy's series-color-2 (#1baf7a) in the bar — two greens, indistinguishable at a
// glance and worse for anyone with a green deficiency. series-color-6 (purple) is the free slot.
var TAX_WATERFALL_SEGMENTS = [
  { key: "nettakehome", label: "Take-home over the year", short: "Take-home/yr", colorClass: "series-color-0" },
  { key: "incometax", label: "Income tax", short: "Income tax", colorClass: "series-color-1" },
  { key: "medicare", label: "Medicare levy", short: "Medicare levy", colorClass: "series-color-2" },
  { key: "surcharge", label: "Medicare levy surcharge", short: "Surcharge", colorClass: "series-color-4" },
  { key: "help", label: "HELP/HECS repayment", short: "HELP/HECS", colorClass: "series-color-6" },
  { key: "sacrifice", label: "To super (sacrifice)", short: "To super", colorClass: "series-color-3" }
];
export function taxWaterfallValues(r){
  return {
    nettakehome: Math.max(0, r.netTakeHome),
    incometax: Math.max(0, r.incomeTax - (r.litoApplied || 0) - (r.excessSuperOffset || 0)),
    medicare: Math.max(0, r.medicare),
    surcharge: Math.max(0, r.medicareSurcharge || 0),
    help: Math.max(0, r.helpRepayment || 0),
    sacrifice: Math.max(0, r.sacrifice)
  };
}
// What the segments sum to: the salary package plus any dividend money, plus what the funds
// add (their cash, their franking credit and the foreign income tax offset — all three land in
// take-home through the tax bill or as cash), less the private health rebate adjustment when
// one is owed back. Stated rather than implied, because "where did it go" is only meaningful
// against a named total. The fund and PHI pieces live inside the take-home segment — the cash
// arrives and the credits settle through the bill — so they belong in the total, not as
// segments of their own, or the take-home would be counted twice.
export function taxWaterfallTotal(r){
  return Math.max(0, r.gross) + Math.max(0, r.dividendCash || 0) + Math.max(0, r.frankingCredit || 0)
    + Math.max(0, (r.funds && r.funds.cash) || 0) + Math.max(0, r.fundFrankingCredit || 0)
    + Math.max(0, r.fito || 0) - (r.phiAdjustment || 0);
}
function waterfallWhole(values){
  return TAX_WATERFALL_SEGMENTS.reduce(function(sum, seg){ return sum + values[seg.key]; }, 0);
}
function renderTaxWaterfallHtml(r){
  var values = taxWaterfallValues(r);
  var whole = waterfallWhole(values);
  var bar = TAX_WATERFALL_SEGMENTS.filter(function(seg){ return values[seg.key] > 0; }).map(function(seg){
    return '<div class="tax-waterfall-seg ' + seg.colorClass + '" data-seg-bar="' + seg.key + '" style="flex:' + values[seg.key] + ' 1 0%"' + figureAttrs(seg.label + ': ' + fmtCurrency0.format(values[seg.key]) + ' (' + fmtPercent1.format(whole > 0 ? values[seg.key] / whole : 0) + ')') + '></div>';
  }).join("");
  // Zero rows are hidden, not omitted: six segments means most people would otherwise read two or
  // three "$0" lines, but patchAllTaxPersonOutputs writes by data-seg-val and needs the element to
  // still be there when a figure appears. Net take-home always shows, even at $0 — that's the
  // headline, and a missing headline reads as a broken card.
  var legend = TAX_WATERFALL_SEGMENTS.map(function(seg){
    var empty = seg.key !== "nettakehome" && !(values[seg.key] > 0);
    return '<div class="tax-waterfall-item" data-seg-row="' + seg.key + '"' + (empty ? " hidden" : "") + '><span class="proj-swatch ' + seg.colorClass + '"></span><div class="tax-waterfall-item-text"><span class="tax-waterfall-item-label" title="' + escapeAttr(seg.label) + '">' + seg.short + '</span><span class="tax-waterfall-item-value" data-seg-val="' + seg.key + '">' + fmtCurrency0.format(values[seg.key]) + '</span></div></div>';
  }).join("");
  return '<div class="tax-waterfall-bar" data-waterfall-bar>' + bar + '</div><div class="tax-waterfall-legend">' + legend + '</div>';
}
function patchTaxWaterfall(panel, r){
  var values = taxWaterfallValues(r);
  var whole = waterfallWhole(values);
  var barWrap = panel.querySelector("[data-waterfall-bar]");
  if(barWrap) barWrap.innerHTML = TAX_WATERFALL_SEGMENTS.filter(function(seg){ return values[seg.key] > 0; }).map(function(seg){
    return '<div class="tax-waterfall-seg ' + seg.colorClass + '" data-seg-bar="' + seg.key + '" style="flex:' + values[seg.key] + ' 1 0%"' + figureAttrs(seg.label + ': ' + fmtCurrency0.format(values[seg.key]) + ' (' + fmtPercent1.format(whole > 0 ? values[seg.key] / whole : 0) + ')') + '></div>';
  }).join("");
  TAX_WATERFALL_SEGMENTS.forEach(function(seg){
    var el = panel.querySelector('[data-seg-val="' + seg.key + '"]');
    if(el) el.textContent = fmtCurrency0.format(values[seg.key]);
    var row = panel.querySelector('[data-seg-row="' + seg.key + '"]');
    if(row) row.hidden = seg.key !== "nettakehome" && !(values[seg.key] > 0);
  });
}
// The shares on one property adding to 97% or 140% is not a rounding artifact — it means the
// portfolio result reaching these cards is under- or over-claimed by that much, which is precisely
// the failure the old single global percentage could never even surface (two people could each
// enter 100% and the same loss was deducted twice, in silence). Nothing rescales: the fix belongs
// on the property, and this says which one.
function ipOwnershipWarningHtml(){
  var bad = ipOwnershipMismatches();
  if(!bad.length) return "";
  return '<p class="tax-cap-note warn" style="margin:0 0 12px">Ownership doesn\'t add up to 100% on ' +
    bad.map(function(p){
      return '<b>' + escapeAttr(p.what || "an unnamed property") + '</b> (' + Math.round(propertyOwnershipTotal(p)) + '%)';
    }).join(", ") +
    ' — so the result below is ' + (propertyOwnershipTotal(bad[0]) > 100 ? "over" : "under") +
    '-claimed against it. Fix it in that card\'s Ownership section in Accounts → Property.</p>';
}

// V4 improvements: franking credits beside the refund verdict — the same computePersonTax
// object each person's Detail renders (0011), summed over the household, with the holdings
// behind it where the object names them (fund statements) and the holdings no return claims
// (unattributedShareHoldings, the TX-6 object Tax already renders in Returns). Pure apart
// from its inputs, so the test reads it without a DOM. Nothing when there's no franking to
// talk about — no shares, no line.
export function taxVerdictFrankingHtml(frank){
  var total = frank.total || 0;
  var unatt = (frank.unattributed || []).filter(function(h){ return h; });
  var unattCredit = unatt.reduce(function(s, h){ return s + (h.credit || 0); }, 0);
  if(!(total > 0) && !(unattCredit > 0)) return "";
  var out = "Franking credits " + fmtCurrency2.format(total) + " — not cash: grossed up into income, then off the bill.";
  var funds = (frank.fundNames || []).filter(Boolean);
  if(funds.length && total > 0) out += " From " + funds.join(", ") + ".";
  if(unattCredit > 0){
    var names = unatt.map(function(h){ return h.name; }).join(" + ");
    out += " " + names + (unatt.length === 1 ? " has" : " have") + " no Person set, so " +
      (unatt.length === 1 ? "its" : "their") + " last twelve months' " + fmtCurrency2.format(unattCredit) +
      " in franking credits isn't on either return.";
  }
  return out;
}

// Ownership/sacrifice sits tucked behind a disclosure instead of always-open, so the net
// take-home number stays the headline — reuses computePersonTax, renderTaxWaterfallHtml, and
// the existing taxSuperBody click/input handlers below verbatim; patchAllTaxPersonOutputs
// doesn't care which function produced the DOM it's patching.
export function renderTaxSuper(){
  // Names the year it's estimating. A tax estimate that doesn't say which twelve months it covers
  // is the one figure on this page you can't check, and the answer differs by household
  // (Accounts → Preferences) now that the year is a preference rather than an assumption.
  var periodEl = document.getElementById("taxSuperPeriod");
  if(periodEl) periodEl.textContent = householdYearWindow().label + " · per person";
  var container = document.getElementById("taxSuperBody");
  if(!container) return;
  var people = getTaxPeople();
  if(!people.length){
    container.innerHTML = emptyStateHtml('Mark an Income row\'s Type as "Gross" and give it a Person to see their estimated tax, Medicare levy, and super here.', { go: "expenses/income", label: "Go to Income →", className: "tax-empty" });
    return;
  }
  var ipResult = ipNetResultAnnual();
  // Household-level, not per person: a hospital policy covers a household, and once you have a
  // spouse the surcharge is assessed on family income against family thresholds.
  // v3.154.0: the household's settings fold away below the people — set once a year, read past every day.
  var fy = currentTaxFy();
  var sgDefault = statutorySuperGuaranteeRate(fy);
  var settingsHtml = '<details class="tax-advanced tax-household"' + (taxUi.householdOpen ? ' open' : '') + ' data-tax-household><summary>Household settings <span class="ps-summary-line">SG, hospital cover' + (ipResult ? ', the rental' : '') + '</span></summary>' +
    '<div class="tax-global">' +
    '<div class="proj-field"><label for="taxSgRate">Super guarantee % p.a.</label><input type="number" min="0" max="30" step="0.1" class="field-control" id="taxSgRate" aria-describedby="taxSgRateHelp" placeholder="' + sgDefault + '" value="' + escapeAttr(state.tax.sgRate ?? "") + '"><p class="field-help" id="taxSgRateHelp">Leave blank to use the ' + fyLabel(fy) + ' rate of ' + sgDefault + '%.</p></div>' +
    '<div class="proj-field"><label class="m-checkbox-field"><input type="checkbox" aria-describedby="taxPrivateCoverHelp" id="taxPrivateCover"' + (state.tax.privateHospitalCover ? " checked" : "") + '> Private hospital cover</label><p class="field-help help" id="taxPrivateCoverHelp">Private hospital cover (not extras-only) exempts you from the Medicare levy surcharge at any income.</p></div>' +
    phiPremiumFieldsHtml() +
    '<div class="proj-field"><label for="taxPhiTier">Rebate tier with insurer</label><select class="field-control" id="taxPhiTier" aria-describedby="taxPhiTierHelp">' +
      [["0", "Base tier"], ["1", "Tier 1"], ["2", "Tier 2"], ["3", "Tier 3"], ["-1", "No rebate taken"]].map(function(o){ return '<option value="' + o[0] + '"' + (String(state.tax.phiTierClaimed == null ? 0 : state.tax.phiTierClaimed) === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") +
    '</select><p class="field-help help" id="taxPhiTierHelp">The income tier you told your insurer — it sets the rebate taken off your premiums. Your return works out the right tier and adjusts the difference.</p></div>' +
    '<div class="proj-field"><label class="m-checkbox-field"><input type="checkbox" aria-describedby="taxFamilyThresholdsHelp" id="taxFamilyThresholds"' + (state.tax.familyThresholds ? " checked" : "") + '> Family thresholds</label><p class="field-help help" id="taxFamilyThresholdsHelp">Use family thresholds for a couple or an eligible single parent. The levy estimate uses up to two tax profiles.</p></div>' +
    '<div class="proj-field"><label for="taxMedicareDependentChildren">Eligible dependent children</label><input type="number" min="0" step="1" class="field-control" id="taxMedicareDependentChildren" value="' + (Number(state.tax.medicareDependentChildren) || 0) + '" aria-describedby="taxMedicareDependentChildrenHelp"><p class="field-help" id="taxMedicareDependentChildrenHelp">Each eligible child increases the family Medicare levy threshold, and each child after the first lifts the family surcharge and rebate thresholds by $1,500.' +
      (taxTablesFor(fy).medicare.assumed ? ' The estimate uses the latest published levy thresholds.' : '') + '</p></div>' +
    '</div>' +
    '<p class="ledger-note tax-phi-note" style="margin:0 0 8px">' + phiNoteText() + '</p>';
  var html = (taxTablesFor().assumed ? '<p class="ledger-note warn" style="margin:0 0 8px">' + householdYearWindow().label + ' rates aren\'t all published yet — this uses the latest year the app has (' + "FY" + String(taxTablesFor().borrowedFrom % 100).padStart(2, "0") + "/" + String((taxTablesFor().borrowedFrom + 1) % 100).padStart(2, "0") + ').</p>' : '');
  // Depreciation is named separately because it's the part of the result that isn't cash — leaving
  // it folded into one figure is how people conclude a property "costs" more or less than it does.
  var ipDepreciation = ipDepreciationAnnual();
  settingsHtml += '<p class="ledger-note tax-ip-note" style="margin:0">Investment property result this year: <b style="font-family:var(--font-num)">' + fmtCurrency0.format(ipResult) + '</b> (' + (ipResult < 0 ? "a loss — negatively geared, reduces taxable income" : "net rental profit — adds to taxable income") + '), shared out as each person\'s IP share above — by ownership, set per property, on each card\'s <b>Ownership</b> section in Accounts → Property.' +
    (ipDepreciation > 0
      ? ' Includes <b>' + fmtCurrency0.format(ipDepreciation) + '</b> of depreciation — a deduction that never leaves your bank account, so the cash result is that much better than the taxable one.'
      : '') + '</p></details>';
  html += ipOwnershipWarningHtml();

  // V4 declutter: the lodgement verdict first — refund or tax to pay, per
  // person — from the same take-home parts each card's hero states (0011).
  var lodgement = people.map(function(person){
    var parts = null;
    try { parts = personTakeHomeParts(person); } catch(e){ parts = null; }
    return { person: person, amount: parts && parts.refund ? parts.refund.amount : null };
  }).filter(function(x){ return x.amount != null && Math.abs(x.amount) >= 1; });
  if(lodgement.length){
    var total = lodgement.reduce(function(t, x){ return t + x.amount; }, 0);
    var frankTotal = 0, frankFunds = [];
    people.forEach(function(person){
      var fr = computePersonTax(person);
      frankTotal += (fr.frankingCredit || 0) + (fr.fundFrankingCredit || 0);
      ((fr.funds && fr.funds.funds) || []).forEach(function(n){ if(frankFunds.indexOf(n) === -1) frankFunds.push(n); });
    });
    var frankUnatt = unattributedShareHoldings().map(function(h){
      var asset = (state.assets || []).find(function(a){ return a.what === h.what; });
      return { name: (asset && asset.symbol) || h.what, credit: h.credit || 0 };
    });
    var frankText = taxVerdictFrankingHtml({ total: Math.round(frankTotal * 100) / 100, fundNames: frankFunds, unattributed: frankUnatt });
    html += '<section class="tax-verdict" aria-label="At lodgement"><span class="tax-verdict-k">At lodgement</span>' +
      '<b>' + fmtCurrency0.format(Math.abs(total)) + (total >= 0 ? " refund" : " tax to pay") + '</b>' +
      '<span class="tax-verdict-people">' + lodgement.map(function(x){
        return escapeAttr(x.person) + " " + fmtCurrency0.format(Math.abs(x.amount)) + (x.amount >= 0 ? " back" : " to pay");
      }).join(" · ") + '</span>' +
      (frankText ? '<span class="tax-verdict-franking">' + escapeAttr(frankText) + '</span>' : '') + '</section>';
  }
  html += people.map(function(person, pi){
    var r = computePersonTax(person);
    var pid = escapeAttr(person);
    return '<div class="tax-person" data-tax-person="' + pid + '">' +
      taxPersonHeadHtml(person, r, pi) +
      '<div class="m-taxp-flipface" data-flipface>' + (taxCardFlipped[person] ? personBreakdownHtml(person) : taxPersonFrontBodyHtml(person, r)) + '</div>' +
    '</div>';
  }).join("") + settingsHtml;
  container.innerHTML = html;
  renderJuneMoves();
  refreshOpenTaxYear();
}
// The worksheet reads the same figures, so when it's open it follows every recalculation.
function refreshOpenTaxYear(){
  var page = document.getElementById("page-tax");
  if(page && !page.hidden) renderTaxYear();
}

function taxPersonHeadHtml(person, r, pi){
  var pid = escapeAttr(person);
  return '<div class="tax-person-head">' +
      '<h3><span class="m-avatar series-color-' + (pi % 8) + '" style="width:24px;height:24px;font-size:var(--fs-xs);margin-right:8px">' + escapeAttr(person.charAt(0).toUpperCase()) + '</span>' + escapeAttr(person) + '</h3>' +
      '<span class="tax-marginal">Marginal rate ' + fmtPercent1.format(r.marginalRate) + ' · effective ' + fmtPercent1.format(r.effectiveRate) + '</span>' +
      '<button type="button" class="m-flip-btn" data-tax-flip="' + pid + '" aria-label="Flip ' + pid + '\'s card to see the calculation breakdown" title="Flip to see how this is calculated"><span aria-hidden="true">⇋</span> Breakdown</button>' +
    '</div>';
}

// Mid-year withholding check (v3.50.0) — calc/withholding.js. Three figures off the latest
// payslip; the answer is refund-or-bill for the year being earned now.
// v3.116.0: a payslip read into the check (calc/payslip.js). Session-only: the last one read, per person.
export var payslipRead = {};
// The person's main salary row: their Gross income row with the largest amount.
export function salaryRowFor(person){
  return (state.income || []).filter(function(i){ return i.person === person && i.incomeType === "Gross" && !i.computed && !i.irregular; })
    .sort(function(a, b){ return periodsOf(Number(b.amount) || 0, b.freq).yearly - periodsOf(Number(a.amount) || 0, a.freq).yearly; })[0] || null;
}
// #261: an id per person for this year's tax fields — names can hold spaces, so a safe form plus a checksum.
function personIdKey(person){
  var sum = 0; String(person).split("").forEach(function(c, i){ sum = (sum * 31 + c.charCodeAt(0) + i) % 100000; });
  return String(person).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 24) + "-" + sum;
}
function payslipReadHtml(person){
  var pid = escapeAttr(person), k = personIdKey(person);
  var p = payslipRead[person];
  var out = '<div class="slip-read"><button type="button" class="btn btn-sm btn-ghost slip-pick" data-slip-pick="' + pid + '">Choose payslip PDF</button><input type="file" accept=".pdf,application/pdf" data-slip-file="' + pid + '" hidden>' +
    // #261: a label the box keeps once something's typed — it had a placeholder only.
    '<details class="slip-paste"' + (p && p.pasted ? ' open' : '') + '><summary>or paste its text</summary><label class="field-label" for="slip-text-' + k + '">Payslip text<span class="visually-hidden"> for ' + pid + '</span></label>' +
      '<textarea rows="5" class="field-control" id="slip-text-' + k + '" data-slip-text="' + pid + '" placeholder="Copy everything on the payslip and paste it here">' + escapeAttr(p && p.sourceText || "") + '</textarea>' +
    '<button type="button" class="btn btn-sm" data-slip-read="' + pid + '">Read it</button></details>';
  if(!p) return out + '</div>';
  var dismiss = '<button type="button" class="btn btn-sm btn-ghost" data-slip-cancel="' + pid + '">Dismiss review</button>';
  if(p.loading) return out + '<p class="slip-out" role="status" data-slip-result tabindex="-1">Reading the payslip. Nothing has been saved.</p>' + dismiss + '</div>';
  if(p.error) return out + '<p class="slip-out warn" role="status" data-slip-result tabindex="-1">' + escapeAttr(p.error) + '</p>' + dismiss + '</div>';
  var money = function(v){ return v == null ? "—" : fmtCurrency2.format(v); };
  var freq = payFrequency(p);
  out += '<div class="slip-out"><b>Read from the payslip' + (p.periodEnd ? ' for the period to ' + escapeAttr(fmtDate(p.periodEnd, { year: true })) : '') + ':</b>' +
    '<span>Gross ' + money(p.gross) + (p.ytd.gross != null ? ' (' + money(p.ytd.gross) + ' this year)' : '') + '</span>' +
    '<span>Tax ' + money(p.tax) + (p.ytd.tax != null ? ' (' + money(p.ytd.tax) + ')' : '') + '</span>' +
    (p.super != null ? '<span>Super ' + money(p.super) + '</span>' : '') +
    (p.sacrifice != null ? '<span>Salary sacrifice ' + money(p.sacrifice) + '</span>' : '') +
    (p.net != null ? '<span>Net ' + money(p.net) + '</span>' : '') + '</div>';
  var actions = [];
  var savedYtd = (state.tax.settings[person] || {}).ytd || null;
  var review = payslipYtdReview(p, savedYtd);
  out += '<p class="slip-review" data-slip-review tabindex="-1">Review for <b>' + pid + '</b>. Choose which figures to save; each action saves separately.</p>';
  if(savedYtd) out += '<p class="slip-out">Saved year to date: ' + escapeAttr(fmtDate(savedYtd.asOf, { year: true })) + ' · Gross ' + money(savedYtd.gross) + ' · Tax ' + money(savedYtd.withheld) + '.</p>';
  if(review.status === "same") out += '<p class="slip-out" data-slip-result tabindex="-1" role="status">These year-to-date figures are already saved.</p>';
  else if(review.status === "missing") out += '<p class="slip-out">No complete year-to-date gross, tax and period date found. Check the source, retry, or type the figures above.</p>';
  else if(review.status === "invalid") out += '<p class="slip-out warn">The year-to-date date or figures are invalid. Check the source and retry; nothing has been saved.</p>';
  else {
    if(review.status === "older") out += '<p class="slip-out warn">This payslip is older than the saved year-to-date figures. Replacing them will move the check back to ' + escapeAttr(fmtDate(p.periodEnd, { year: true })) + '.</p>';
    actions.push('<button type="button" class="btn btn-sm" data-slip-use="' + pid + '" data-slip-before="' + escapeAttr(JSON.stringify(savedYtd)) + '">' + (review.status === "older" ? 'Replace newer year-to-date figures' : 'Save year-to-date figures') + '</button>');
  }
  var row = salaryRowFor(person);
  if(row && freq && p.gross > 0){
    var planned = periodsOf(Number(row.amount) || 0, row.freq).yearly, read = periodsOf(p.gross, freq).yearly;
    if(Math.abs(read - planned) > Math.max(100, planned * 0.02)) actions.push('<button type="button" class="btn btn-sm" data-slip-salary="' + pid + '">Set “' + escapeAttr(row.what || "salary") + '” to ' + fmtCurrency2.format(p.gross) + ' ' + freq.toLowerCase() + '</button>');
  }
  // v3.148.0: the payslip against the plan, line by line (calc/payslipcheck.js), and logging the pay.
  var chk = payslipCheck(person, p);
  if(chk){
    out += '<ul class="slip-check">' + chk.lines.map(function(l){ return '<li class="' + l.tone + '">' + escapeAttr(l.text) + '</li>'; }).join("") + '</ul>';
    if(chk.loggable) actions.unshift('<button type="button" class="btn btn-sm" data-slip-log="' + pid + '">Log ' + fmtCurrency2.format(chk.loggable.amount) + ' as received ' + escapeAttr(fmtDate(chk.loggable.date)) + '</button>');
  }
  actions.push('<button type="button" class="btn btn-sm btn-ghost" data-slip-cancel="' + pid + '">Dismiss review</button>');
  if(p.fromInbox) actions.push('<button type="button" class="btn btn-sm btn-ghost" data-slip-done="' + pid + '">Finish review</button>');
  return out + (actions.length ? '<div class="slip-actions">' + actions.join("") + '</div>' : '') + '</div>';
}
export function withholdingCheckHtml(person){
  var st = personTaxSettings(person);
  var y = st.ytd || {};
  var pid = escapeAttr(person), k = personIdKey(person);
  var who = '<span class="visually-hidden"> for ' + pid + '</span>';
  // #261: labels tied to their fields (the accessible name starts with what's on screen — "Payslip date for Alex", not a
  // different "Payslip period end"), and help that was a title tooltip shows, described.
  return '<details class="tax-ytd"' + (y.asOf ? " open" : "") + '><summary>Check a payslip</summary>' +
    '<p class="field-help" style="margin:6px 0 0">Refund or bill? Check the year so far against your latest payslip.</p>' +
    '<div class="tax-inputs" style="margin-top:8px">' +
      '<div class="proj-field"><label for="ytd-asof-' + k + '">Payslip date' + who + '</label><input type="date" class="tax-ytd-asof field-control" id="ytd-asof-' + k + '" value="' + escapeAttr(y.asOf || "") + '"></div>' +
      '<div class="proj-field"><label for="ytd-gross-' + k + '">Gross so far $' + who + '</label><input type="number" min="0" step="100" class="tax-ytd-gross field-control" id="ytd-gross-' + k + '" aria-describedby="ytd-gross-' + k + '-help" value="' + (y.gross || "") + '">' +
        '<p class="field-help" id="ytd-gross-' + k + '-help">Year to date on the payslip, before tax — not counting super.</p></div>' +
      '<div class="proj-field"><label for="ytd-withheld-' + k + '">Tax withheld so far $' + who + '</label><input type="number" min="0" step="100" class="tax-ytd-withheld field-control" id="ytd-withheld-' + k + '" value="' + (y.withheld || "") + '"></div>' +
    '</div><p class="tax-ytd-out">' + withholdingCheckText(person) + '</p>' + payslipReadHtml(person) + '</details>';
}
export function withholdingCheckText(person){
  var fy = currentTaxFy();
  var p = projectWithholding(personTaxSettings(person).ytd, computePersonTax(person, { fy: fy }), fy);
  if(!p) return "Type the year-to-date figures from the latest payslip (every employer's, added together).";
  if(p.stale) return "That payslip is from outside " + fyLabel(fy) + " — use one from this financial year.";
  var big = Math.abs(p.outcome) >= 50;
  return "At " + fmtPercent1.format(p.rate) + " withheld so far, the year comes to about <b>" + fmtCurrency0.format(p.projectedWithheld) + "</b> withheld against <b>" +
    fmtCurrency0.format(p.tax) + "</b> of tax" + (personTaxSettings(person).helpBalance > 0 ? " and HELP" : "") + " — " +
    (!big ? "<b>about even</b>." : p.outcome > 0 ? "heading for a <b class=\"up\">" + fmtCurrency0.format(p.outcome) + " refund</b>." : "heading for a <b class=\"down\">" + fmtCurrency0.format(-p.outcome) + " bill</b>" +
      " — setting aside about " + fmtCurrency0.format(-p.outcome / Math.max(1, Math.round((1 - p.elapsed) * 12))) + " a month until 30 June covers it.") +
    (p.aheadOfPlan ? ' <span class="warn">The payslip is already past the plan\'s gross for the year — update the income rows.</span>' : "") +
    " Assumes the rest of the year is withheld at the same average rate; a bonus taxed at a flat rate moves it.";
}

// Super top-up before 30 June (v3.42.0) — calc/supertopup.js. Shown while there's cap room left (or
// an amount has been typed): what a personal deductible contribution would get back at tax time,
// what lands in the fund, and what it really costs.
export function topUpHtml(person, r){
  var settings = personTaxSettings(person);
  var amount = Number(settings.topUpAmount) || 0;
  var room = Math.max(0, (r.capAvailable || 0) - (r.totalConcessional || 0));
  if(room < 1 && !amount) return '<div class="tax-topup" hidden></div>';
  var t = superTopUp(r, amount || room, r.fy != null ? r.fy : currentTaxFy());
  // v3.158.0 (item 188): the figures in one line; how it works sits behind the section's ⓘ.
  var out = t.amount > 0
    ? '<b>' + fmtCurrency0.format(t.taxSaved) + '</b> back at tax time · ' + fmtCurrency0.format(t.superAdded) + ' into super · costs you ' +
      fmtCurrency0.format(t.outOfPocket) + ' · <b>' + fmtCurrency0.format(t.netGain) + '</b> better off than as pay.' +
      (t.overRoom ? ' <span class="warn">' + fmtCurrency0.format(t.overRoom) + ' is over the cap and left out.</span>' : '')
    : 'No concessional cap room left this year.';
  // November 2026: a money field, as every other form has — "59,582", not "59582".
  return '<div class="tax-topup"><label class="tax-topup-field">Top up super before 30 June <span>$</span><input type="text" inputmode="decimal" autocomplete="off" data-money class="tax-topup-amt field-control" aria-label="Personal super contribution for ' + escapeAttr(person) + '" value="' + escapeAttr(amount ? formatMoney(amount) : "") + '" placeholder="' + escapeAttr(formatMoney(Math.round(room))) + '"></label>' +
    '<p class="tax-topup-out">' + out + '</p>' +
    '<p class="tax-topup-how help">A personal contribution you claim as a deduction is taxed 15% in the fund (more under Division 293), and saves tax at your marginal rate. The fund must have it by 30 June, and you send it a notice of intent to claim before you lodge. It stays in super until preservation age.</p></div>';
}

// Session only: whose manual sacrifice fold is open, so a redraw after an edit doesn't shut it under the cursor.
export var taxSacOpen = {};
// The year's take-home and what it adds to the payslip's: "$147,075 over the year, with a $11,684 bonus after tax and
// a $4,208 refund at lodgement".
function takeHomeYearText(person, r){
  var parts = null;
  try { parts = personTakeHomeParts(person, undefined, r); } catch(e){ parts = null; }
  var adds = [];
  if(parts){
    var bonus = (parts.oneOffs || []).reduce(function(t, o){ return t + (Number(o.net) || 0); }, 0);
    if(bonus >= 1) adds.push("a " + fmtCurrency0.format(bonus) + " bonus after tax");
    if(parts.refund && Math.abs(parts.refund.amount) >= 1) adds.push(parts.refund.amount > 0 ? "a " + fmtCurrency0.format(parts.refund.amount) + " refund at lodgement" : fmtCurrency0.format(-parts.refund.amount) + " of tax to pay at lodgement");
  }
  return fmtCurrency0.format(r.netTakeHome) + " over the year" + (adds.length ? ", with " + adds.join(" and ") : "") + ".";
}
var TAX_NOTE_HELP = {
  "div293": "Simplified: income for surcharge purposes is approximated as taxable income + your within-cap concessional contributions, adding back net investment losses, and ignoring reportable fringe benefits. Check with your accountant.",
  "mscb": "Employer super guarantee isn't compulsory on ordinary-time earnings above this threshold — indexed each financial year.",
  "cgt": "Recorded under 'Record a sale' on a Shares holding. Held more than 12 months, an individual's gain is halved before tax.",
  "fund": "From annual tax statements entered on Shares holdings (Investments). The income labels go into taxable income as they are; capital gains go through the capital gains figure above.",
  "div": "Taken from Shares holdings with a dividend per unit set on Investments. Australian franking credits are refundable, so a low-income holder can receive more than the company distributed.",
  "deduct": "Flag a budget line as deductible under More options on Money. Work-related deductions reduce taxable income and can lower income tax, the Medicare levy and compulsory HELP repayments.",
  "mls": "Income for surcharge purposes is approximated as taxable income + your reportable super contributions, ignoring reportable fringe benefits and net investment losses.",
  "help": "HELP repayment income starts with taxable income, including investment income and capital gains. The estimate adds back net rental losses and reportable super contributions. Returns also uses reportable fringe benefits from recorded income statements."
};

// A note keeps its warning/figure on screen; its explanation follows behind the section’s ⓘ.
// The wrapper carries hidden separately so opening help cannot reveal an inapplicable note.
export function taxNoteHelpHtml(key, shown){
  return '<div data-tax-note-help="' + escapeAttr(key) + '"' + (shown ? '' : ' hidden') + '><p class="ledger-note help">' + escapeAttr(TAX_NOTE_HELP[key]) + '</p></div>';
}
function maxCapHelpText(r){
  return "Fills your remaining concessional cap headroom this year with manual sacrifice (SG and any auto/bonus sacrifice already counted): sets manual sacrifice to " + fmtCurrency0.format(Math.max(0, r.capAvailable - r.sg - r.autoSacrifice));
}

function taxPersonFrontBodyHtml(person, r){
  var settings = personTaxSettings(person);
  var pid = escapeAttr(person);
  var capPct = r.capAvailable > 0 ? Math.min(100, (r.totalConcessional / r.capAvailable) * 100) : 0;
  var baseLabel = Math.abs(r.packageTotal - r.gross) > 1 ? "Base salary (excl. super) /yr" : "Gross /yr";
  // "Adds up: …" and the super-inside-the-row note are *derivations* — they explain how a figure
  // was arrived at, which is exactly what the Breakdown flip already exists for. Together they were
  // 167px of the 841px this card takes on a 390px screen, sitting above the headline they explain.
  // Moved, not deleted: nothing about the numbers is now unexplained, it's one tap away instead of
  // permanently in the way.
  // November 2026 (one take-home, the owner's choice): what a payslip pays, a month — the figure Money → Income leads
  // with — then the year's take-home with what it adds to pay (the bonus after tax, the refund at lodgement).
  var hero = '<div class="tax-hero"><span class="tax-hero-label">Take-home pay</span><div class="tax-hero-value"><span data-out="takehomemo">' + fmtCurrency0.format(regularTakeHome(person) || 0) + '</span><small> /mo, as a payslip pays it</small></div>' +
    '<p class="tax-hero-year" data-out="takehomeyear">' + escapeAttr(takeHomeYearText(person, r)) + '</p></div>';
  // V4 declutter: the waterfall, cap, notes and inputs fold under the hero.
  var detail = '<div class="tax-waterfall">' + renderTaxWaterfallHtml(r) + '</div>' +
    '<p class="tax-secondary-line">' + baseLabel.replace(" /yr", "") + ' <b data-out="gross">' + fmtCurrency0.format(r.gross) + '</b> · IP share <b data-out="ipshare" class="' + (r.ipShare < 0 ? "neg" : "") + '">' + (r.ipShare >= 0 ? "+" : "") + fmtCurrency0.format(r.ipShare) + '</b> · Taxable <b data-out="taxable">' + fmtCurrency0.format(r.taxable) + '</b></p>' +
    '<div class="tax-inputs-label">Super cap</div><p class="ledger-note help">Estimated from your inputs below — not something you set directly.</p>' +
    '<div class="cap-bar-track"><div class="cap-bar-fill' + (r.capExceeded > 0 ? " over" : "") + '" style="width:' + Math.min(100, capPct) + '%"></div></div>' +
    '<div class="tax-cap-note tax-cap-main' + (r.capExceeded > 0 ? " warn" : "") + '">' +
      (r.capExceeded > 0
        ? ('Over cap by ' + fmtCurrency0.format(r.capExceeded) + '. The estimate adds this to taxable income and applies the 15% tax offset where available.')
        // v3.158.0 (item 188): shorter; what makes up the total is said only when there's sacrifice in it.
        : (fmtCurrency0.format(r.totalConcessional) + ' of ' + fmtCurrency0.format(r.capAvailable) + ' used' + (r.autoSacrifice > 0 || r.manualSacrifice > 0 ? ' (SG ' + fmtCurrency0.format(r.sg) + (r.autoSacrifice > 0 ? ' + bonus/income sacrifice ' + fmtCurrency0.format(r.autoSacrifice) : '') + (r.manualSacrifice > 0 ? ' + manual sacrifice ' + fmtCurrency0.format(r.manualSacrifice) : '') + ')' : '') + ' · ' + fmtCurrency0.format(r.superNet) + ' into super after 15% tax')
      ) +
    '</div>' +
    '<div class="tax-cap-note tax-div293-note warn"' + (r.div293Tax > 0.5 ? '' : ' hidden') + '>Division 293: your income is over the $250,000 threshold, so an extra 15% applies to ' + fmtCurrency0.format(Math.min(r.totalConcessional, r.capAvailable)) + ' of low-tax super contributions — ' + fmtCurrency0.format(r.div293Tax) + '/yr, assessed separately by the ATO (not included in the take-home estimate above).</div>' + taxNoteHelpHtml("div293", r.div293Tax > 0.5) +
    '<div class="tax-cap-note tax-mscb-note"' + (r.superOverCap ? '' : ' hidden') + '>Your ordinary earnings are over the ' + fmtCurrency0.format(maximumSuperBase(r.fy)) + '/yr Maximum Super Contribution Base, so employer super isn\'t compulsory on the excess — SG above is capped accordingly.</div>' + taxNoteHelpHtml("mscb", r.superOverCap) +
    // HELP is its own note rather than a line in the cap note above, because it isn't a super
    // figure and it isn't a tax — it's a debt repayment coming out of the same pay. The "next
    // threshold" line is the point: the rate applies to the whole income, so crossing one costs
    // real money in a way a marginal system never does.
    // Always shown, in both directions: without cover it names the cost, with cover it names what
    // the cover is saving — which is the only way the panel can answer "is a policy worth it",
    // the question this app has every other input for.
    '<div class="tax-cap-note tax-cgt-note"' + (hasCapitalGainsActivity(r) ? '' : ' hidden') + '>' + capitalGainsNoteText(r) + '</div>' + taxNoteHelpHtml("cgt", hasCapitalGainsActivity(r)) +
    '<div class="tax-cap-note tax-fund-note"' + (r.funds && r.funds.funds.length ? '' : ' hidden') + '>' + fundsNoteText(r) + '</div>' + taxNoteHelpHtml("fund", r.funds && r.funds.funds.length) +
    '<div class="tax-cap-note tax-div-note"' + (r.dividendGrossedUp > 0 ? '' : ' hidden') + '>' + dividendNoteText(r) + '</div>' + taxNoteHelpHtml("div", r.dividendGrossedUp > 0) +
    // A share holding with no Person set belongs to nobody when there are two tax people
    // (TX-6) — the same note the Investments editor shows for a holding with a statement,
    // here on the card that loses the money, with the amounts at stake.
    unattributedHoldingsNoteHtml() +
    '<div class="tax-cap-note tax-deduct-note"' + (r.deductions > 0 ? '' : ' hidden') + '>' + deductionsNoteText(r) + '</div>' + taxNoteHelpHtml("deduct", r.deductions > 0) +
    '<div class="tax-cap-note tax-mls-note' + (r.medicareSurcharge > 0 ? " warn" : "") + '"' + (r.mlsIfUncovered > 0 ? '' : ' hidden') + '>' + mlsNoteText(r) + '</div>' + taxNoteHelpHtml("mls", r.mlsIfUncovered > 0) +
    '<div class="tax-cap-note tax-help-note"' + (r.helpBalance > 0 ? '' : ' hidden') + '>' + helpNoteText(r) + '</div>' + taxNoteHelpHtml("help", r.helpBalance > 0) +
    // v3.154.0: what can be done (top up, check a payslip) after what the figures say, not between the notes.
    topUpHtml(person, r) +
    withholdingCheckHtml(person) +
    // v3.44.0: the person's own details (date of birth, HELP, caps, carry-forward, losses, home
    // hours) moved to Accounts → People. What stays is this year's choice: how much to sacrifice.
    '<div class="tax-inputs pp-on-tax">' +
      // November 2026 (the Property, Tax and Settings review): Max out cap in view; the field it sets, rarely typed in
      // (most sacrifice is set on the pay itself), folded — open when it holds an amount.
      '<button type="button" class="calc-hint-link" data-tax-maxcap="' + pid + '" aria-describedby="tax-max-' + personIdKey(person) + '-help">Max out cap</button><p class="field-help help" data-tax-maxcap-help id="tax-max-' + personIdKey(person) + '-help">' + escapeAttr(maxCapHelpText(r)) + '</p>' +
      '<details class="tax-sac-fold" data-tax-sac-fold="' + pid + '"' + (Number(settings.superSacrificeAnnual) > 0 || taxSacOpen[person] ? ' open' : '') + '><summary>Manual sacrifice $/yr</summary>' +
      '<div class="proj-field"><label for="tax-sac-' + personIdKey(person) + '">Manual sacrifice $/yr<span class="visually-hidden"> for ' + pid + '</span></label><input type="text" inputmode="decimal" autocomplete="off" data-money class="tax-sacrifice field-control" id="tax-sac-' + personIdKey(person) + '" aria-describedby="tax-sac-' + personIdKey(person) + '-help" value="' + escapeAttr(formatMoney(settings.superSacrificeAnnual || 0)) + '"><p class="field-help" id="tax-sac-' + personIdKey(person) + '-help">Sacrifice not tied to one pay row — most is set on the pay itself, in Money → Income.</p></div></details>' +
    '</div>' +
    '<p class="ledger-note pp-link-note" style="margin:8px 0 0">' + escapeAttr(person) + '\'s details: <button type="button" class="link-btn" data-goto-people="' + pid + '">Tax → People</button> <span class="help">Date of birth, HELP, super caps, capital losses and home hours</span></p>';
  return hero + glanceFoldHtml({ id: "taxDetailFold-" + personIdKey(person), title: "Detail",
    summary: "tax, super cap, payslip check", level: 3, className: "is-inner", body: detail });
}

// Capital gains for the household's year, netted as a return nets them: losses (this year's, then
// carried-forward) off non-discounted gains first, then discounted ones, then the 50% discount.
// Once a sale is recorded it's too late to act on the holding period, so every step is stated.
function capitalGainsNoteText(r){
  var parts = [];
  var sources = [];
  if(r.capitalGainSales.length) sources.push(r.capitalGainSales.length + " sale" + (r.capitalGainSales.length === 1 ? "" : "s"));
  if(r.funds && r.funds.capitalGainGross > 0) sources.push("fund statements");
  parts.push(fmtCurrency0.format(r.capitalGainsTotal) + " of gains" + (sources.length ? " from " + sources.join(" and ") : ""));
  if(r.capitalLossesApplied > 0){
    parts.push("less " + fmtCurrency0.format(r.capitalLossesApplied) + " of losses" +
      (r.priorCapitalLossesApplied > 0 ? " (" + fmtCurrency0.format(r.priorCapitalLossesApplied) + " brought forward from earlier years)" : ""));
  }
  if(r.capitalGainsDiscount > 0) parts.push("less the 50% discount of " + fmtCurrency0.format(r.capitalGainsDiscount));
  var text = "Capital gains (" + r.capitalGainsYear + "): " + parts.join(", ") + " = " + fmtCurrency0.format(r.capitalGains) + " added to taxable income.";
  if(r.capitalLossCarriedForward > 0){
    text += " " + fmtCurrency0.format(r.capitalLossCarriedForward) + " of capital losses carries forward to next year — capital losses only ever offset capital gains, never other income.";
  }
  return text;
}
function hasCapitalGainsActivity(r){
  return r.capitalGainSales.length > 0 || (r.funds && r.funds.capitalGainGross > 0) || r.capitalLossCarriedForward > 0 || r.capitalLossesApplied > 0;
}

// Dividends, stated the way a return states them: grossed up, with the credit as an offset and
// the after-tax result spelled out. Above a 30% marginal rate a fully franked dividend still costs
// a top-up; below it the credit is refundable. Neither is obvious from the cash figure.
// One sentence per person for what their fund statements add — income, credits, gains, offset.
function fundsNoteText(r){
  var f = r.funds;
  if(!f || !f.funds.length) return "";
  return "Fund statements (" + f.funds.join(", ") + "): " + fmtCurrency0.format(f.income - f.credit) + " income + " +
    fmtCurrency0.format(f.credit) + " franking credits declared" +
    (f.capitalGainGross > 0 ? ", " + fmtCurrency0.format(f.capitalGainGross) + " capital gains (" + fmtCurrency0.format(f.capitalGainNet) + " after the fund's discount)" : "") +
    (r.fito > 0 ? ", and a " + fmtCurrency0.format(r.fito) + " foreign income tax offset" : "") + ".";
}
function dividendNoteText(r){
  var sign = r.dividendNet >= 0 ? "" : "-";
  return "Dividends: " + fmtCurrency0.format(r.dividendCash) + " cash + " +
    fmtCurrency0.format(r.frankingCredit) + " franking credit = " + fmtCurrency0.format(r.dividendGrossedUp) +
    " declared as income. The credit comes off the tax bill, so after tax at your " +
    fmtPercent1.format(r.marginalRate) + " marginal rate they're worth about " + sign +
    fmtCurrency0.format(Math.abs(r.dividendNet)) + "." +
    (r.marginalRate > 0.30 ? " Above the 30% company rate, so a fully franked dividend still costs a top-up." :
     r.marginalRate < 0.30 ? " Below the 30% company rate, so the credit is refunded to you." : "");
}

// Holdings with no Person set that no return claims (TX-6): names them with what the last
// twelve months paid, so the gap is a figure, not a suspicion. Empty string when there is
// nothing unattributed — the caller renders nothing then.
export function unattributedHoldingsNoteHtml(){
  var list = unattributedShareHoldings();
  if(!list.length) return "";
  var cash = list.reduce(function(s, h){ return s + (h.cash || 0); }, 0);
  var credit = list.reduce(function(s, h){ return s + (h.credit || 0); }, 0);
  var names = list.map(function(h){ return h.what; }).join(", ");
  var extra = [];
  if(list.some(function(h){ return h.statements; })) extra.push("annual tax statements");
  if(list.some(function(h){ return h.sales > 0; })) extra.push("recorded sales");
  return '<div class="tax-cap-note warn">Set a Person on ' + escapeAttr(names) +
    ' (Investments → Shares) — with two of you and none set, ' +
    (list.length === 1 ? "its" : "their") + ' last twelve months\u2019 ' + fmtCurrency2.format(cash) + ' cash' +
    (credit > 0 ? ' + ' + fmtCurrency2.format(credit) + ' franking credits' : '') +
    (extra.length ? ' (and ' + extra.join(" and ") + ')' : '') +
    ' aren\u2019t on either tax return.</div>';
}

// What the deductions are worth, not what they cost. "I claimed $2,000" and "I got $2,000 back"
// is the most common confusion about deductions, so the note leads with the refund figure.
function deductionsNoteText(r){
  var labels = Object.keys(r.deductionsByLabel || {}).filter(function(k){ return r.deductionsByLabel[k] > 0; })
    .sort(function(a, b){ return Number(a.slice(1)) - Number(b.slice(1)); });
  return "Deductions: " + fmtCurrency0.format(r.deductions) + " claimed" +
    (labels.length ? " (" + labels.map(function(k){ return deductionName(k) + " " + fmtCurrency0.format(r.deductionsByLabel[k]); }).join(", ") + ")" : "") +
    ", worth about " + fmtCurrency0.format(r.deductionsWorth) + " back at your " + fmtPercent1.format(r.marginalRate) +
    " marginal rate." +
    (r.standardDeduction > 0 ? " Includes the $1,000 standard deduction for work-related expenses (from 2026–27): your itemised work claims of " + fmtCurrency0.format(r.workRelatedItemised || 0) + " are below it, so it tops them up by " + fmtCurrency0.format(r.standardDeduction) + " — work claims under $1,000 add nothing on top of it." : "") +
    (r.wfh && r.wfh.amount > 0 ? " Includes working from home: " + Math.round(r.wfh.hours).toLocaleString("en-AU") + " hours x the fixed rate = " + fmtCurrency0.format(r.wfh.amount) + (r.wfh.assumed ? " (rate not yet published for this year — last year's used)" : "") + "." : "") +
    (r.wfhOverlap && r.wfhOverlap.length ? " Check: " + r.wfhOverlap.join(", ") + (r.wfhOverlap.length === 1 ? " is" : " are") + " also flagged, but the fixed rate already covers energy, internet, phone and stationery." : "") +
    "";
}
// Both directions of the surcharge in one sentence — see the note's own comment for why holding
// cover still prints a figure.
function mlsNoteText(r){
  if(r.hasPrivateCover){
    return "No Medicare levy surcharge — you hold private hospital cover. Without it: " +
      fmtCurrency0.format(r.mlsIfUncovered) + "/yr (" + r.mlsTier.label + "), what a policy has to beat on tax alone.";
  }
  // v3.158.0: shorter — the rate and income it's worked on are in the line, the rest is one clause.
  return "Medicare levy surcharge " + fmtCurrency0.format(r.medicareSurcharge) + "/yr (" + fmtPercent1.format(r.mlsTier.rate) + " of " +
    fmtCurrency0.format(r.surchargeIncome) + ", " + r.mlsTier.label + ") — no private hospital cover. A cheaper policy saves money." +
    (r.mlsNext ? " Next tier " + fmtCurrency0.format(r.mlsNext.away) + " away: +" + fmtCurrency0.format(r.mlsNext.stepCost) + "." : "");
}

// One builder for the HELP note, shared by the render above and patchAllTaxPersonOutputs below —
// the two used to be written out twice for the cap and Division 293 notes, and keeping a third
// pair in step by hand is how they drift.
function helpNoteText(r){
  var marginal = r.helpNext ? r.helpNext.marginal : (r.repaymentIncome > 0 && r.fy >= 2025);
  var head = marginal
    ? "HELP/HECS: " + fmtCurrency0.format(r.helpRepayment) + "/yr on " + fmtCurrency0.format(r.repaymentIncome) +
      " repayment income — marginal since FY25/26, " + fmtPercent1.format(r.helpRate) + " on your next dollar"
    : "HELP/HECS: " + fmtPercent1.format(r.helpRate) + " of " + fmtCurrency0.format(r.repaymentIncome) +
      " repayment income = " + fmtCurrency0.format(r.helpRepayment) + "/yr";
  return head + ", included in the take-home estimate above. " +
    fmtCurrency0.format(r.helpBalance) + " owing" +
    (r.helpRepayment > 0 ? ", " + fmtCurrency0.format(r.helpBalanceAfter) + " after this year" : "") + "." +
    (r.helpNext
      ? (r.helpNext.marginal
        ? " Next band starts at " + fmtCurrency0.format(r.helpNext.at) + " (" + fmtCurrency0.format(r.helpNext.away) + " away), where the rate on further income becomes " + fmtPercent1.format(r.helpNext.rate) + (r.helpNext.rate === 0.10 ? " of the whole amount" : "") + "."
        : " Next threshold is " + fmtCurrency0.format(r.helpNext.at) + " (" + fmtCurrency0.format(r.helpNext.away) +
          " away) — crossing it takes the rate to " + fmtPercent1.format(r.helpNext.rate) +
          " of the whole amount, about " + fmtCurrency0.format(r.helpNext.stepCost) + " more a year.")
      : "");
}

// The household's private health rebate position for the year: which tier the combined income
// lands in, which tier the insurer is applying, and what that difference does at tax time.
// Premiums typed, or read from the budget line that pays the policy (v3.47.0) — see
// calc/tax.js phiPremiumsAnnual(). Lines that look like health cover are offered first.
function phiPremiumFieldsHtml(){
  var lines = claimItems().filter(function(i){ return i.id && !i.computed; });
  var healthy = lines.filter(function(i){ return /health/i.test(i.category || "") || /health|hospital|extras|medical/i.test(i.what || ""); });
  var others = lines.filter(function(i){ return healthy.indexOf(i) === -1; });
  var cur = state.tax.phiLineId || "";
  var line = phiLine();
  var opt = function(i){ return '<option value="' + escapeAttr(i.id) + '"' + (i.id === cur ? " selected" : "") + '>' + escapeAttr(i.what || "Line") + '</option>'; };
  return '<div class="proj-field"><label for="taxPhiLine">Premiums from</label><select class="field-control" id="taxPhiLine" aria-describedby="taxPhiLineHelp">' +
      '<option value="">Typed in</option>' +
      (healthy.length ? '<optgroup label="Looks like health cover">' + healthy.map(opt).join("") + '</optgroup>' : '') +
      (others.length ? '<optgroup label="Other budget lines">' + others.map(opt).join("") + '</optgroup>' : '') +
      (cur && !line ? '<option value="' + escapeAttr(cur) + '" selected>(deleted line)</option>' : '') +
    '</select><p class="field-help help" id="taxPhiLineHelp">The budget line you pay the policy from. Its amount is after the rebate your insurer applies, so the premium is worked back up from it at the tier below.</p></div>' +
    '<div class="proj-field"><label for="taxPhiPremiums">Premiums $/yr</label><input type="number" min="0" step="50" class="field-control" id="taxPhiPremiums" aria-describedby="taxPhiPremiumsHelp" value="' + (line ? phiPremiumsAnnual() : (Number(state.tax.phiPremiums) || 0)) + '"' + (line ? ' disabled' : '') + '><p class="field-help help" id="taxPhiPremiumsHelp">What your hospital and extras policies cost a year before the government rebate. The rebate is income-tested on the same tiers as the surcharge.' + (line ? ' Worked out from ' + escapeAttr(line.what || "the line") + '.' : '') + '</p></div>';
}
function phiNoteText(){
  var a = phiRebateAdjustment();
  if(!a) return "Enter what your hospital and extras cover costs a year (before the rebate) to see whether your insurer is applying the right rebate tier.";
  var names = ["the base tier", "Tier 1", "Tier 2", "Tier 3"];
  var claimed = a.claimedTier < 0 ? "no rebate up front" : names[a.claimedTier];
  var ageNote = a.ageKnown
    ? (a.ageBand === "u65" ? "" : " Rates for the oldest person being " + (a.ageBand === "a70" ? "70 or over" : "65-69") + ".")
    : " Assumes everyone on the policy is under 65 — add dates of birth (Tax → People) if not.";
  if(!a.family && getTaxPeople().length > 1){
    // No family thresholds: each person is tested on their own income, so there is no one
    // household tier to report — say what each person's own tier does at tax time.
    return "Private health rebate, tested per person (no family thresholds): " + getTaxPeople().map(function(person){
      var one = phiRebateAdjustment({ person: person });
      if(!one) return "";
      if(Math.abs(one.adjustment) < 1) return escapeAttr(person) + " — income " + fmtCurrency0.format(one.income) + " is " + names[one.actualTier] + ", the tier the insurer applies, nothing to adjust";
      return escapeAttr(person) + " — income " + fmtCurrency0.format(one.income) + " is " + names[one.actualTier] +
        (one.adjustment > 0
          ? ", about " + fmtCurrency0.format(one.adjustment) + " comes back off the refund at tax time"
          : ", about " + fmtCurrency0.format(-one.adjustment) + " more comes back at tax time");
    }).filter(Boolean).join("; ") + "." + ageNote;
  }
  return phiNoteCore(a, names, claimed) + ageNote;
}
function phiNoteCore(a, names, claimed){
  if(Math.abs(a.adjustment) < 1) return "Private health rebate: your " + (a.family ? "combined " : "") + "income of " + fmtCurrency0.format(a.income) + " is " + names[a.actualTier] + ", which is what your insurer applies — nothing to adjust at tax time.";
  return "Private health rebate: your " + (a.family ? "combined " : "") + "income of " + fmtCurrency0.format(a.income) + " is " + names[a.actualTier] +
    " (" + fmtCurrency0.format(a.entitled) + " rebate) but your insurer applies " + claimed + " (" + fmtCurrency0.format(a.received) + "). " +
    (a.adjustment > 0
      ? "About " + fmtCurrency0.format(a.adjustment) + " comes back off your refund at tax time — ask your insurer to change tier and it stops."
      : "About " + fmtCurrency0.format(-a.adjustment) + " more comes back to you at tax time.");
}

// Session-only (not persisted) — which Tax & Super cards are showing the calculation
// breakdown instead of the normal front. Keyed by person so it survives a full re-render
// (e.g. from an income edit elsewhere) without snapping back to the front on its own.
var taxCardFlipped = {};
// Whether Household settings is open — session only, kept across re-renders.
export var taxUi = { householdOpen: false };

export function flipTaxCard(panel, person){
  var face = panel.querySelector("[data-flipface]");
  if(!face || face.classList.contains("is-flipping")) return;
  var willShowBack = !taxCardFlipped[person];
  taxCardFlipped[person] = willShowBack;
  var buildFace = function(){ return willShowBack ? personBreakdownHtml(person) : taxPersonFrontBodyHtml(person, computePersonTax(person)); };
  if(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    face.innerHTML = buildFace();
    return;
  }
  face.classList.add("is-flipping");
  face.style.transform = "rotateY(90deg)";
  setTimeout(function(){
    face.innerHTML = buildFace();
    face.style.transition = "none";
    face.style.transform = "rotateY(-90deg)";
    void face.offsetWidth;
    face.style.transition = "";
    face.style.transform = "rotateY(0deg)";
    setTimeout(function(){ face.classList.remove("is-flipping"); }, 180);
  }, 160);
}

export function patchPhiNote(){
  var el = document.querySelector(".tax-phi-note");
  if(el) el.textContent = phiNoteText();
}
export function patchAllTaxPersonOutputs(){
  document.querySelectorAll("[data-tax-person]").forEach(function(panel){
    var person = panel.getAttribute("data-tax-person");
    var r = computePersonTax(person);
    var set = function(key, text, isNeg){
      var el = panel.querySelector('[data-out="' + key + '"]');
      if(!el) return;
      el.textContent = text;
      if(isNeg !== undefined) el.classList.toggle("neg", isNeg);
    };
    set("gross", fmtCurrency0.format(r.gross));
    set("ipshare", (r.ipShare >= 0 ? "+" : "") + fmtCurrency0.format(r.ipShare), r.ipShare < 0);
    set("taxable", fmtCurrency0.format(r.taxable));
    set("takehomemo", fmtCurrency0.format(regularTakeHome(person) || 0));
    set("takehomeyear", takeHomeYearText(person, r));
    patchTaxWaterfall(panel, r);
    var marginalEl = panel.querySelector(".tax-marginal");
    if(marginalEl) marginalEl.textContent = "Marginal rate " + fmtPercent1.format(r.marginalRate) + " · effective " + fmtPercent1.format(r.effectiveRate);
    var capPct = r.capAvailable > 0 ? Math.min(100, (r.totalConcessional / r.capAvailable) * 100) : 0;
    var fill = panel.querySelector(".cap-bar-fill");
    if(fill){ fill.style.width = Math.min(100, capPct) + "%"; fill.classList.toggle("over", r.capExceeded > 0); }
    // Every note on this card is a .tax-cap-note; this one is the concessional-cap note
    // specifically. Excluding each sibling by class was already fragile with two of them — a third
    // (HELP) would have silently patched the wrong element, since querySelector takes the first
    // match and the notes are siblings.
    var note = panel.querySelector(".tax-cap-note.tax-cap-main");
    if(note){
      note.classList.toggle("warn", r.capExceeded > 0);
      note.textContent = r.capExceeded > 0
        ? ("Over cap by " + fmtCurrency0.format(r.capExceeded) + ". The estimate adds this to taxable income and applies the 15% tax offset where available.")
        : (fmtCurrency0.format(r.totalConcessional) + " of " + fmtCurrency0.format(r.capAvailable) + " used" + (r.autoSacrifice > 0 || r.manualSacrifice > 0 ? " (SG " + fmtCurrency0.format(r.sg) + (r.autoSacrifice > 0 ? " + bonus/income sacrifice " + fmtCurrency0.format(r.autoSacrifice) : "") + (r.manualSacrifice > 0 ? " + manual sacrifice " + fmtCurrency0.format(r.manualSacrifice) : "") + ")" : "") + " · " + fmtCurrency0.format(r.superNet) + " into super after 15% tax");
    }
    var topUp = panel.querySelector(".tax-topup");
    if(topUp){
      var fresh = document.createElement("div");
      fresh.innerHTML = topUpHtml(panel.getAttribute("data-tax-person"), r);
      var out = topUp.querySelector(".tax-topup-out"), freshOut = fresh.querySelector(".tax-topup-out");
      if(out && freshOut) out.innerHTML = freshOut.innerHTML;
      var amt = topUp.querySelector(".tax-topup-amt"), freshAmt = fresh.querySelector(".tax-topup-amt");
      if(amt && freshAmt) amt.placeholder = freshAmt.placeholder;
    }
    var div293Note = panel.querySelector(".tax-div293-note");
    if(div293Note){
      div293Note.hidden = !(r.div293Tax > 0.5);
      div293Note.textContent = "Division 293: your income is over the $250,000 threshold, so an extra 15% applies to " + fmtCurrency0.format(Math.min(r.totalConcessional, r.capAvailable)) + " of low-tax super contributions — " + fmtCurrency0.format(r.div293Tax) + "/yr, assessed separately by the ATO (not included in the take-home estimate above).";
    }
    var mscbNote = panel.querySelector(".tax-mscb-note");
    if(mscbNote) mscbNote.hidden = !r.superOverCap;
    var fundNote = panel.querySelector(".tax-fund-note");
    if(fundNote){
      fundNote.hidden = !(r.funds && r.funds.funds.length);
      fundNote.textContent = fundsNoteText(r);
    }
    var cgtNote = panel.querySelector(".tax-cgt-note");
    if(cgtNote){
      cgtNote.hidden = !hasCapitalGainsActivity(r);
      cgtNote.textContent = capitalGainsNoteText(r);
    }
    var divNote = panel.querySelector(".tax-div-note");
    if(divNote){
      divNote.hidden = !(r.dividendGrossedUp > 0);
      divNote.textContent = dividendNoteText(r);
    }
    var deductNote = panel.querySelector(".tax-deduct-note");
    if(deductNote){
      deductNote.hidden = !(r.deductions > 0);
      deductNote.textContent = deductionsNoteText(r);
    }
    var mlsNote = panel.querySelector(".tax-mls-note");
    if(mlsNote){
      mlsNote.hidden = !(r.mlsIfUncovered > 0);
      mlsNote.classList.toggle("warn", r.medicareSurcharge > 0);
      mlsNote.textContent = mlsNoteText(r);
    }
    var helpNote = panel.querySelector(".tax-help-note");
    if(helpNote){
      helpNote.hidden = !(r.helpBalance > 0);
      helpNote.textContent = helpNoteText(r);
    }
    panel.querySelectorAll("[data-tax-note-help]").forEach(function(help){
      var note = panel.querySelector(".tax-" + help.getAttribute("data-tax-note-help") + "-note");
      help.hidden = !note || note.hidden;
    });
    var maxHelp = panel.querySelector("[data-tax-maxcap-help]");
    if(maxHelp) maxHelp.textContent = maxCapHelpText(r);
    // No packagenote patch here any more: that note moved to the Breakdown side, which is rebuilt
    // wholesale by personBreakdownHtml() every time the card is flipped rather than patched in place.
  });
  var ipNote = document.querySelector("#taxSuperBody .tax-ip-note b");
  if(ipNote) ipNote.textContent = fmtCurrency0.format(ipNetResultAnnual());
  refreshOpenTaxYear();
}
