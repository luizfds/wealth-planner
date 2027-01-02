import { totalAssetsValue } from "../calc/engine.js";
import { draftFieldKey, errorSummaryLiveHtml } from "../lib/error-summary.js";
import { state, persist } from "../state.js";
import {
  loanRateOn, propertyEquityToday, propertyGearingAnnual, propertyLoanRepaymentMonthly, loanRepaymentDisplay,
  propertyDepreciationForWindow, financialYearOf, fyLabel,
  propertyCapitalGain, propertyYieldOnCost, propertyLVR, propertyNetLVR, propertiesTotalValue, propertiesTotalEquityToday, propertiesOffsetTotal,
  propertiesTotalMortgageBalance, propertiesNetCashFlowMonthly, propertiesWeightedGrossYield,
  propertyOwnershipPct, propertyOwnershipTotal, propertyTaxDeductibleResultAnnual, propertyTaxResultBreakdown, loanBalance, loanPaidOut,
  landTaxByState, fyWindow, borrowingCostsSchedule, borrowingCostsDeduction, sortedRateHistory, calcRepaymentMonthly
} from "../calc/property.js";
import { getTaxPeople, computePersonTax } from "../calc/tax.js";
import { saleScenario, holdOneYear } from "../calc/sale.js";
import { propertyClaimLines, rowDeductionAnnual, claimItems } from "../calc/claims.js";
import { loanStrategy, cashStrategies } from "../calc/loanstrategy.js";
import { strategyDefaults } from "../calc/savingsoffset.js";
import { emergencyFund } from "../calc/emergency.js";
import { cashOnHand } from "./buying.js";
import { LAND_TAX_STATES, LAND_TAX_CHECKED_ON, LAND_TAX_RATE_INFO } from "../constants.js";
import { sumField, householdYearWindow } from "../calc/ledger.js";
import { fixedRateView, rentSummary } from "../calc/propertylife.js";
import { statementTotals, statementsForFy, waterRatesLine, latestStatement } from "../calc/agentstatement.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, localDateStr, fmtDate } from "../lib/format.js";
import { escapeAttr, figureAttrs } from "../lib/html.js";
import { labelFields } from "../lib/labelfields.js";
import { keepUi } from "../lib/keepui.js";
import { decorateHelp } from "../lib/help.js";
import { detailLinkHtml } from "./detail.js";
import { optionsHtml, modernPlainRowHtml, historyTrendHtml, rowEditSlot } from "../lib/ledger-table.js";
import { propertyEstimate } from "../calc/estimates.js";
import { showToast } from "../lib/toast.js";
import { appendHistorySnapshot } from "../calc/ledger.js";
import { renderLineChart, dateAxisFormat, sparklineHtml, sparklinePlaceholderHtml } from "../lib/charts.js";
import { renderPropertyExpensesSummary } from "./expenses-bills.js";
import { renderProjectionOutputs } from "./projections.js";
import { propertyYearActual, actualFyFor } from "../calc/propertyactuals.js";
import { loanInterestCharged, loanFeesCharged, bankRepaymentNudge } from "../calc/loancharges.js";
import { propertyActivityHtml } from "./propertyactivity.js";
import { emptyStateHtml } from "../lib/empty.js";
import { propertyMoneyHtml } from "./propertymoney.js";
import { fieldHtml, pillsHtml, switchHtml } from "../lib/field.js";

// Real-world payment cadences (loan repayments, and how a property manager actually disburses
// rent) are only ever weekly, fortnightly, or monthly — unlike income/expense rows elsewhere in
// this app, the less-than-monthly frequencies aren't real options here, so this is its own
// shorter list rather
// than reusing the global FREQS.
var PAYMENT_FREQS = ["Weekly", "Fortnightly", "Monthly"];
// A loan's offset or fixed-rate switch turned on before there's a balance or a date to keep it on (this visit only).
export var loanUi = {};
var PAYMENT_FREQ_SUFFIX = { Weekly: "/wk", Fortnightly: "/fn", Monthly: "/mo" };

// Which of a property's five sections (value/acquisition/loans/income/expenses) collapse-all/
// expand-all should toggle — order here is also the display order, matching propertyCardHtml.
export var PROPERTY_SECTION_KEYS = ["value", "acquisition", "ownership", "depreciation", "loans", "strategy", "income", "expenses", "sale"];
// Wraps one section's already-built head/body HTML with the collapse toggle chrome — shared by
// every .property-section below (Property value, Acquisition costs, Loans, Income, Expenses) so
// they all get identical collapse behavior and a consistent title treatment, rather than five
// slightly different hand-rolled headers. sectionKey only needs to be unique within one property
// (e.g. "value", "acquisition") — the property card itself scopes it, via property.sectionsCollapsed.
// Persisted on the property (state.js migration), not session-only — a structural edit anywhere on
// the page (adding a loan, an acquisition cost, editing Purchase price) rebuilds this whole card's
// innerHTML via renderProperties(), which would silently reset a native <details> back to its
// default open/closed state; reading straight off the property object survives that rebuild same
// as it did when this was a session-only map, but also survives a reload rather than resetting
// every session to all-open.

// Land value and state — the two inputs land tax needs, and nothing else uses. Kept in the Property
// value section because that is where the figure comes from: land value is printed on the same
// council/valuer-general notice as the valuation, and is a genuinely different number from market
// value (it excludes the building), which is the mistake this panel most needs to prevent.
//
// Only investment properties get it. A principal home is exempt in every state this app covers, so
// asking for its land value would imply a bill that will never arrive — the note says so instead,
// because "why is there no land tax on my home?" is a fair question with a real answer.
// ---- Value & purchase, in the floating-label style (November 2026; the owner chose it from three, docs/design/fields.md) ----
// What it cost and what it's worth as a picture first, then the fields in the order things happened: when you bought it,
// what it's worth now, and (an investment's) land tax answered at a glance. Field classes are the ones
// propertieswiring.js reads, so every change is saved the way it was.
function storyNowHtml(p){
  var value = Number(p.value) || 0, paid = p.purchasePrice != null && p.purchasePrice !== "" ? Number(p.purchasePrice) || 0 : null;
  var change = paid != null && paid > 0 ? value - paid : null;
  return '<span>Worth today</span><b>' + fmtCompactMoney(value) + '</b><small>' + (change == null ? "add what you paid" : (change >= 0 ? "▲ " : "▼ ") + fmtCompactMoney(Math.abs(change)) + " · " + (Math.round(change / paid * 1000) / 10) + "%") + '</small>';
}
function fmtCompactMoney(n){ return n >= 1e6 ? "$" + (Math.round(n / 1e4) / 100) + "M" : n >= 1e4 ? "$" + Math.round(n / 1000) + "k" : fmtCurrency0.format(n); }
// An investment's land tax in a word or two, for the chip beside its heading.
function landTaxChip(p){
  if(p.kind !== "IP" || !p.state || LAND_TAX_STATES.indexOf(p.state) === -1 || !(Number(p.landValue) > 0)) return "";
  var group = landTaxByState().find(function(g){ return g.state === p.state; });
  if(!group) return "";
  var mine = group.properties.find(function(x){ return x.id === p.id; });
  return group.tax <= 0 ? '<span class="vp-chip good">Nothing owing</span>' : '<span class="vp-chip warn">' + fmtCurrency0.format(mine ? mine.tax : group.tax) + '/yr</span>';
}
export function valuePurchaseHtml(p){
  var id = function(k){ return "pv-" + p.id + "-" + k; };
  var paid = p.purchasePrice != null && p.purchasePrice !== "" ? Number(p.purchasePrice) || 0 : null;
  var story = '<div class="vp-story"><div class="vp-then"><span>Bought</span><b>' + (paid != null ? fmtCompactMoney(paid) : "—") + '</b><small>' + (p.purchaseDate ? escapeAttr(fmtDate(p.purchaseDate, { year: true })) : "add the date") + '</small></div>' +
    '<span class="vp-arrow" aria-hidden="true">→</span><div class="vp-now" data-vp-now>' + storyNowHtml(p) + '</div></div>';
  var stateOpts = [{ value: "", label: "Not set" }].concat(LAND_TAX_STATES.map(function(c){ return { value: c, label: c }; })).concat([{ value: "Other", label: "Other" }]);
  var landTax = p.kind === "IP"
    ? '<div class="vp-group"><div class="fsec">Land tax ' + landTaxChip(p) + '</div><div class="fgrid">' +
        fieldHtml({ id: id("state"), label: "State", type: "select", box: true, value: p.state || "", options: stateOpts, className: "prop-state" }) +
        fieldHtml({ id: id("land"), label: "Land value", type: "money", value: Number(p.landValue) || 0, className: "prop-land-value" }) +
      '</div><p class="field-help">' + (p.state === "NSW" ? "Use the three-year average land value from your NSW assessment." : "Use the land value on your council rates notice.") + '</p>' +
      '<div class="ledger-note help">' + landTaxNoteHtml(p).replace(/^<p[^>]*>|<\/p>$/g, "") + '</div>' +
      landTaxRateNoteHtml(p.state) + '</div>'
    : '<p class="field-help vp-ppor-note">No land tax on the home you live in.</p>';
  return story +
    '<div class="vp-group"><div class="fsec">When you bought it</div><div class="fgrid">' +
      fieldHtml({ id: id("paid"), label: "Price paid", type: "money", value: paid != null ? paid : "", className: "prop-purchase-price" }) +
      fieldHtml({ id: id("date"), label: "Settled on", type: "date", box: true, value: p.purchaseDate || "", className: "prop-purchase-date" }) +
    '</div><p class="field-help">From your contract of sale — it gives the capital gain and the yield on cost.</p></div>' +
    '<div class="vp-group"><div class="fsec">What it\'s worth now</div>' +
      fieldHtml({ id: id("value"), label: "Current value", type: "money", value: Number(p.value) || 0, className: "prop-value" }) +
      '<p class="field-help">An agent\'s appraisal or a recent sale nearby is enough.</p>' +
      // Its why behind its own ⓘ, as the other property actions (lib/help.js; the accessibility scan opens it).
      '<div data-property-help="record-value"><p class="ledger-note help" id="prop-record-help-' + escapeAttr(p.id) + '">Saving it adds today\'s value to the value-over-time chart.</p>' +
      '<div class="prop-value-log"><button type="button" class="btn btn-sm" data-property-log="' + escapeAttr(p.id) + '" aria-describedby="prop-record-help-' + escapeAttr(p.id) + '">Save today\'s value</button>' + historyTrendHtml(p) + '</div></div></div>' +
    landTax;
}
// What this property's land value actually produces, said in full. The apportionment is the part
// worth spelling out: a share of a joint assessment is not what the property would pay alone, and
// a reader who does not know that will think the figure is wrong.
function landTaxNoteHtml(p){
  if(!p.state) return '<p class="ledger-note" style="margin:6px 0 0">Set a state and land value to work out land tax.</p>';
  if(LAND_TAX_STATES.indexOf(p.state) === -1){
    return '<p class="ledger-note" style="margin:6px 0 0">Land tax isn\'t calculated for "' + escapeAttr(p.state) + '" — only NSW, VIC and QLD have rate tables in this app. Add it as an ordinary expense row below if you know the amount.</p>';
  }
  if(!(Number(p.landValue) || 0)) return '<p class="ledger-note" style="margin:6px 0 0">Enter this property\'s land value to work out ' + escapeAttr(p.state) + ' land tax.</p>';
  var group = landTaxByState().find(function(g){ return g.state === p.state; });
  if(!group) return "";
  var mine = group.properties.find(function(x){ return x.id === p.id; });
  var others = group.properties.length - 1;
  var lines = [];
  if(group.tax <= 0){
    lines.push(escapeAttr(p.state) + " land tax: nothing owing — " + fmtCurrency0.format(group.landValue) + " of land" + (others > 0 ? " across " + group.properties.length + " properties" : "") + " is within the tax-free threshold.");
  } else {
    lines.push(escapeAttr(p.state) + " land tax: " + fmtCurrency0.format(group.tax) + "/yr on " + fmtCurrency0.format(group.landValue) + " of land" + (others > 0 ? " across " + group.properties.length + " properties in " + escapeAttr(p.state) : "") + ".");
    if(others > 0){
      lines.push("This property's share is " + fmtCurrency0.format(mine ? mine.tax : 0) + "/yr (" + Math.round((mine ? mine.share : 0) * 100) + "% of the land value). It is one assessment on the combined total, so a share is not what this property would pay on its own.");
    }
  }
  return '<p class="ledger-note" style="margin:6px 0 0">' + lines.join(" ") + '</p>';
}

function landTaxRateNoteHtml(stateCode){
  if(!LAND_TAX_STATES.includes(stateCode)) return "";
  var rates = LAND_TAX_RATE_INFO[stateCode];
  return '<p class="field-help vp-landtax-note">General individual rates for the ' + rates.assessmentYear +
    " assessment. Checked " + fmtDate(LAND_TAX_CHECKED_ON, { year: true }) + ". " +
    (localDateStr() >= rates.reviewFrom ? "For newer assessments, check the current rates. " : "") +
    '<a href="' + escapeAttr(rates.url) + '" target="_blank" rel="noopener noreferrer">' + escapeAttr(rates.source) + '</a></p>';
}

function propertySectionHtml(property, sectionKey, titleHtml, bodyHtml){
  var isCollapsed = !!(property.sectionsCollapsed && property.sectionsCollapsed[sectionKey]);
  return '<div class="property-section' + (isCollapsed ? " is-collapsed" : "") + '">' +
    '<div class="property-section-head" data-prop-section-toggle="' + escapeAttr(sectionKey) + '" role="button" tabindex="0" aria-expanded="' + (!isCollapsed) + '">' +
      '<span class="icon-btn property-section-toggle" aria-hidden="true"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg></span>' +
      titleHtml +
    '</div>' +
    '<div class="property-section-body">' + bodyHtml + '</div>' +
  '</div>';
}

// Session-only (not persisted) — shares modernPropRowOpen with each property's income/expense
// rows, keyed by "loan:<propertyId>:<loanIndex>" so it never collides with "propinc:<id>"/
// "propexp:<id>" keys, and is already wired up for free via wireModernRowToggle("propertiesBody", ...).
// Every loan gets a color (none are "computed" read-only rows), cycling the same 8-color
// series used everywhere else — shared by each row's identity dot and the card's composition
// bar so the two visuals stay in sync.
function loanRowMeta(p){
  return (p.loans || []).map(function(loan, li){ return { loan: loan, li: li, colorIdx: li % 8 }; });
}
function modernLoanCompBarHtml(rowMeta){
  var segs = rowMeta.map(function(m){ return { loan: m.loan, colorIdx: m.colorIdx, balance: Math.max(0, loanBalance(m.loan)) }; })
    .filter(function(x){ return x.balance > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.balance; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.balance / total : 0;
    var label = (x.loan.what == null ? '' : x.loan.what) + ': ' + fmtCurrency0.format(x.balance) + ' balance (' + fmtPercent1.format(pct) + ')';
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.balance + ' 1 0%"' + figureAttrs(label) + '></div>';
  }).join("") + '</div>';
}
function loanRowModernHtml(loan, li, propId, colorIdx, kind){
  var section = "loan:" + propId;
  var isOpen = !!modernPropRowOpen[section + ":" + li];
  var disp = loanRepaymentDisplay(loan);
  var suffix = PAYMENT_FREQ_SUFFIX[disp.freq] || "/mo";
  var rateDisplay = Math.round((Number(loan.rate) || 0) * 100) / 100;
  var dot = colorIdx != null ? '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>' : "";
  var summary = '<div class="m-row-summary" role="button" tabindex="0" data-row-toggle>' +
    dot +
    '<div style="flex:1 1 auto; min-width:0">' +
      '<div class="m-row-name">' + escapeAttr(loan.what) + '</div>' +
      '<div class="m-row-sub" data-computed="sub">' + (loanPaidOut(loan) ? 'paid out ' + escapeAttr(loan.endedOn) + ' · ' : '') + fmtCurrency0.format(Number(loan.balance) || 0) + ' balance · ' + rateDisplay + '% · ' + loan.repaymentType + " · paid " + disp.freq.toLowerCase() + (loan.repaymentMode === "manual" ? " (manual)" : "") + (loan.fixedUntil && loan.fixedUntil >= localDateStr() ? ' · fixed to ' + escapeAttr(loan.fixedUntil) : '') + bankSubText(loan) + '</div>' +
    '</div>' +
    '<span class="m-row-amt" data-computed="amt">' + fmtCurrency2.format(disp.amount) + suffix + '</span>' +
    '<span class="m-row-chev" aria-hidden="true">✕</span>' +
  '</div>';
  // November 2026, the floating-label style (docs/design/fields.md): the loan itself, then how it's repaid as pills,
  // its extras as switches that open their fields, and what only tax needs folded under For tax. Same classes as before,
  // so propertieswiring.js saves each the way it did; the switches are the three new ones there.
  var fid = function(k){ return "loan-" + propId + "-" + li + "-" + k; };
  var ui = loanUi[propId + ":" + li] || {};
  var hasOffset = (Number(loan.offsetBalance) || 0) > 0 || !!ui.offset;
  var isFixed = !!loan.fixedUntil || !!ui.fixed;
  var manual = loan.repaymentMode === "manual";
  var taxSummary = [loan.settlementDate ? "settled " + fmtDate(loan.settlementDate, { year: true }) : "add when it settled", (Number(loan.borrowingCosts) || 0) > 0 ? "borrowing costs " + fmtCurrency0.format(Number(loan.borrowingCosts)) : null, (loan.investPct != null && loan.investPct !== "" ? loan.investPct : 100) + "% invested"].filter(Boolean).join(" · ");
  var edit = '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad loan-form">' +
    fieldHtml({ id: fid("what"), label: "Name", box: true, value: loan.what || "", className: "loan-what" }) +
    '<div class="fgrid">' +
      fieldHtml({ id: fid("balance"), label: "Balance", type: "money", value: Number(loan.balance) || 0, className: "loan-balance", wide: true }) +
      fieldHtml({ id: fid("rate"), label: "Rate", type: "number", box: true, unit: "%", value: rateDisplay, className: "loan-rate", attrs: { step: "0.01", min: "0", inputmode: "decimal" } }) +
      fieldHtml({ id: fid("term"), label: "Years left", type: "number", box: true, unit: "yrs", value: Number(loan.termYears) || 0, className: "loan-term", attrs: { step: "1", min: "0", inputmode: "numeric" } }) +
    '</div>' +
    rateHistoryHtml(loan) +
    '<div class="fsec">Repayments</div>' +
    pillsHtml({ id: fid("type"), label: "Type", name: fid("type"), value: loan.repaymentType || "PI", className: "loan-type", options: [{ value: "PI", label: "Principal & interest" }, { value: "IO", label: "Interest only" }] }) +
    pillsHtml({ id: fid("freq"), label: "Paid", name: fid("freq"), value: disp.freq, className: "loan-repay-freq", options: PAYMENT_FREQS.map(function(f){ return { value: f, label: f }; }) }) +
    switchHtml({ id: fid("manual"), label: "I pay a set amount", sub: manual ? "Your own amount, paid " + disp.freq.toLowerCase() : "Off: worked out from the balance, rate and years left", checked: manual, className: "loan-repay-mode-switch" }) +
    (manual ? fieldHtml({ id: fid("manual-amount"), label: "Amount each time", type: "money", value: Number(loan.manualRepaymentAmount) || 0, className: "loan-manual-amount" }) : "") +
    (kind === "PPOR" ? switchHtml({ id: fid("budget-repayment"), label: "Include repayment in Budget", checked: loan.budgetRepayment === true,
      sub: "Turn this on when the loan should supply the repayment amount.", className: "loan-budget-repayment" }) : "") +
    (loan.budgetRepayment || kind === "IP" && loan.budgetStartsOn ? fieldHtml({ id: fid("budget-start"), label: "First repayment date",
      type: "date", box:true, value: loan.budgetStartsOn || "", className: "loan-budget-start",
      help: "The budget and monthly forecast count this loan from this month." }) : "") +
    '<div class="fsec">Extras</div>' +
    switchHtml({ id: fid("has-offset"), label: "Offset account", sub: "Counted here — not as cash as well", checked: hasOffset, className: "loan-offset-switch" }) +
    (hasOffset ? fieldHtml({ id: fid("offset"), label: "Offset balance", type: "money", value: Number(loan.offsetBalance) || 0, className: "loan-offset" }) : "") +
    switchHtml({ id: fid("fixed"), label: "Fixed rate", sub: isFixed ? (loan.fixedUntil ? "Until " + fmtDate(loan.fixedUntil, { year: true }) : "Add when it ends") : "Off: variable", checked: isFixed, className: "loan-fixed-switch" }) +
    (isFixed ? '<div class="fgrid">' +
      fieldHtml({ id: fid("fixed-until"), label: "Fixed until", type: "date", box: true, value: loan.fixedUntil || "", className: "loan-fixed-until" }) +
      fieldHtml({ id: fid("revert"), label: "Rate after", type: "number", box: true, unit: "%", value: loan.revertRate != null ? loan.revertRate : "", placeholder: String(rateDisplay), className: "loan-revert-rate", attrs: { step: "0.01", min: "0", inputmode: "decimal" } }) +
    '</div>' : "") +
    '<details class="loan-tax-fold"><summary><span>For tax<small>' + escapeAttr(taxSummary) + '</small></span><span class="loan-tax-edit" aria-hidden="true">Edit</span></summary><div class="fgrid">' +
      fieldHtml({ id: fid("settled"), label: "Settled on", type: "date", box: true, value: loan.settlementDate || "", className: "loan-settled", wide: true, help: "Starts the five years borrowing costs are spread over." }) +
      fieldHtml({ id: fid("borrowing"), label: "Borrowing costs", type: "money", value: Number(loan.borrowingCosts) || 0, className: "loan-borrowing", wide: true, help: "LMI, the lender's fees, mortgage registration — not stamp duty." }) +
      fieldHtml({ id: fid("invest"), label: "Used to invest", type: "number", box: true, unit: "%", value: loan.investPct != null && loan.investPct !== "" ? loan.investPct : "", placeholder: "100", className: "loan-invest-pct", attrs: { step: "1", min: "0", max: "100", inputmode: "numeric" } }) +
      fieldHtml({ id: fid("bterm"), label: "Original term", type: "number", box: true, unit: "yrs", value: Number(loan.borrowingTermYears) || "", placeholder: "30", className: "loan-borrowing-term", attrs: { step: "1", min: "0", inputmode: "numeric" } }) +
      fieldHtml({ id: fid("ended"), label: "Paid out on", type: "date", box: true, value: loan.endedOn || "", className: "loan-ended", wide: true, help: "If it was paid out or refinanced — what's left of its borrowing costs comes off that year." }) +
      '<p class="computed-note span2" data-computed="borrow">' + borrowingNoteText(loan) + '</p>' +
    '</div></details>' +
    loanBankHtml(loan) +
    '<div class="m-edit-actions"><button type="button" class="btn btn-danger btn-sm row-del" data-loan-del="' + li + '">Delete</button></div>' +
  '</div></div></div>';
  return '<div class="m-row' + (isOpen ? " open" : "") + '" data-section="' + escapeAttr(section) + '" data-index="' + li + '" data-loan-index="' + li + '">' + summary + rowEditSlot(isOpen, edit) + '</div>';
}
// Item 243: the loan as the bank charged it — this financial year's interest from its imported statements, and the
// bank's repayment when it differs from the one this loan uses.
function bankSubText(loan){
  var n = bankRepaymentNudge(loan);
  return n ? " · bank takes " + fmtCurrency2.format(n.amount) : "";
}
export function loanBankHtml(loan, today){
  today = today || localDateStr();
  var fy = financialYearOf(today), win = fyWindow(fy), end = today < win.end ? today : win.end;
  var ic = loanInterestCharged(loan, win.start, end), fees = loanFeesCharged(loan, win.start, end), nudge = bankRepaymentNudge(loan);
  var note = ic.count
    ? 'Interest the bank charged ' + fyLabel(fy) + ': <b>' + fmtCurrency2.format(ic.charged) + '</b> (' + ic.count + ' charge' + (ic.count === 1 ? '' : 's') + ', to ' + escapeAttr(fmtDate(ic.to)) + ')' +
      (ic.modelled >= 0.005 ? ', and ' + fmtCurrency0.format(ic.modelled) + ' worked out for the days since' : '') + (fees ? '. Fees ' + fmtCurrency2.format(fees) : '') + '.'
    : 'Interest is worked out from the balance and rate. Import this loan\'s statement into an account of type Loan linked to it, and the bank\'s own charges are used instead.';
  return '<div class="m-edit-field span3 loan-bank" data-computed="bank"><span class="computed-note">' + note + '</span>' +
    (nudge ? '<div class="loan-bank-nudge"><span>The bank takes <b>' + fmtCurrency2.format(nudge.amount) + ' ' + escapeAttr(nudge.freq.toLowerCase()) + '</b>; this loan works out ' + fmtCurrency2.format(nudge.current) + '.</span>' +
      '<button type="button" class="btn btn-sm" data-loan-usebank>Use the bank\'s</button></div>' : '') +
  '</div>';
}
// Rate history (v3.53.0) — calc/property.js. The rate field above is the rate now; recording a
// change keeps when it moved, which a past year's interest and Close the year both read.
// v3.139.0 (item 176): the lender's LVR (full balance ÷ value — what LMI and new borrowing go by)
// and, when an offset holds money, the LVR net of it — the same equity the card's figures count.
export function lvrBadgeParts(p){
  var lvr = propertyLVR(p), net = propertyNetLVR(p), over = lvr > 0.8;
  var withOffset = net != null && lvr - net >= 0.005;
  return {
    cls: over ? "negative" : "neutral",
    text: fmtPercent1.format(lvr) + " LVR" + (withOffset ? " · " + fmtPercent1.format(net) + " net of offset" : ""),
    title: "Loan balance ÷ current value" + (over ? " — above 80% typically triggers Lenders Mortgage Insurance on any new borrowing against this property" : "") +
      (withOffset ? ". Net of offset: the balance less what sits in its offsets — what interest is charged on, and how the equity figures count it." : "")
  };
}
export function rateHistoryHtml(loan, today){
  today = today || localDateStr();
  var hist = sortedRateHistory(loan);
  var list = hist.map(function(h, i){
    return '<span class="rh-item">' + (Math.round(Number(h.rate) * 100) / 100) + '% ' + (h.date ? 'from ' + escapeAttr(fmtDate(h.date, { year: true })) : 'at the start') +
      '<button type="button" class="icon-btn btn-danger" data-rate-del="' + i + '" aria-label="Remove this rate change">✕</button></span>';
  }).join("");
  // #261: a heading over a list and two fields isn't one field's label — it names the group; each field keeps its name.
  var gid = "rh-" + String(loan.id || loan.what || "loan").replace(/[^A-Za-z0-9_-]/g, "_");
  return '<div class="m-edit-field span3 rh-wrap" role="group" aria-labelledby="' + gid + '"><span class="rh-label" id="' + gid + '">Rate changes</span>' +
    (hist.length ? '<div class="rh-list">' + list + '</div>' + (rateChangeNote(loan) ? '<span class="computed-note">' + rateChangeNote(loan) + '</span>' : '') : '<span class="computed-note">No changes recorded. When the lender moves the rate, record it here with the date — past years\' interest then follows it.</span>') +
    '<div class="rh-record"><input type="date" class="loan-rate-date field-control" value="' + today + '" aria-label="Date the new rate applies from"><input type="number" step="0.01" min="0" class="loan-rate-new field-control" placeholder="New rate %" aria-label="New rate percent">' +
    '<button type="button" class="btn btn-sm btn-ghost" data-rate-record>Record change</button></div></div>';
}
// What the latest recorded change did: the repayment and a year's interest, before and after.
export function rateChangeNote(loan){
  var hist = sortedRateHistory(loan);
  if(hist.length < 2) return "";
  var cur = hist[hist.length - 1], prev = hist[hist.length - 2];
  var pi = loan.repaymentType !== "IO";
  var interestBal = Math.max(0, (Number(loan.balance) || 0) - (Number(loan.offsetBalance) || 0));
  var repay = function(rate){ return pi ? calcRepaymentMonthly(loan.balance, rate, loan.termYears, loan.repaymentType) : interestBal * rate / 1200; };
  var dRepay = repay(cur.rate) - repay(prev.rate);
  var dInterest = interestBal * (Number(cur.rate) - Number(prev.rate)) / 100;
  var up = dRepay >= 0;
  return 'Last change' + (cur.date ? ' ' + escapeAttr(fmtDate(cur.date, { year: true })) : '') + ': ' + prev.rate + '% → ' + cur.rate + '% — repayment ' + fmtCurrency0.format(repay(prev.rate)) + ' → ' + fmtCurrency0.format(repay(cur.rate)) +
    ' a month (' + (up ? '+' : '−') + fmtCurrency0.format(Math.abs(dRepay)) + '), about ' + fmtCurrency0.format(Math.abs(dInterest)) + ' ' + (dInterest >= 0 ? 'more' : 'less') + ' interest a year' +
    (loan.repaymentMode === "manual" ? '. Your repayment is typed in — update it if the lender changed it.' : '.');
}
// One line under the borrowing-cost fields: what this year's return gets, out of what total, and
// when the spread ends — the three things you need when the ATO calculator asks the same question.
export function borrowingNoteText(loan){
  var total = Number(loan.borrowingCosts) || 0;
  if(!(total > 0)) return "Deducted over five years from settlement. Your lender's settlement letter or first loan statement lists them.";
  if(!loan.settlementDate) return "Add the settlement date to spread these over five years.";
  var sched = borrowingCostsSchedule(loan);
  var win = householdYearWindow();
  var now = borrowingCostsDeduction(loan, win);
  var last = sched[sched.length - 1];
  if(last && last.writtenOff){
    return "Deductible " + win.label + ": " + fmtCurrency2.format(now) + " of " + fmtCurrency2.format(total) +
      " — paid out " + loan.endedOn + ", so the remaining " + fmtCurrency2.format(last.amount) + " is deducted in " + fyLabel(last.fy) + ".";
  }
  return "Deductible " + win.label + ": " + fmtCurrency2.format(now) + " of " + fmtCurrency2.format(total) +
    (sched.length > 1 ? " — spread to FY" + String(last.fy % 100).padStart(2, "0") + "/" + String((last.fy + 1) % 100).padStart(2, "0") + "." : " — all in the year paid.");
}
function modernLoanListHtml(p){
  var rowMeta = loanRowMeta(p);
  var rows = rowMeta.map(function(m){ return loanRowModernHtml(m.loan, m.li, p.id, m.colorIdx, p.kind); }).join("");
  return modernLoanCompBarHtml(rowMeta) + '<div class="m-rows">' + rows + '</div>';
}

// Reuses the exact cc-what/cc-amount/cc-del/.m-cost-row component scenarios.js's purchase
// calculator already built for its own "Other acquisition costs" list (same real-world concept —
// settlement costs — just attached to a planned future purchase there instead of a real property
// here) — borderless inputs, a fixed-width right-aligned amount column, the same row-dot +
// composition-bar treatment. data-acq-cost-index/data-acq-cost-del stay as extra attributes (not
// extra classes) so app.js's existing event delegation for this section is unaffected by reusing
// the shared classes.
function acquisitionCostRowMeta(p){
  var costs = Array.isArray(p.acquisitionCosts) ? p.acquisitionCosts : [];
  return costs.map(function(c, i){ return { cost: c, i: i, colorIdx: i % 8 }; });
}
function acquisitionCostCompBarHtml(rowMeta){
  var segs = rowMeta.map(function(m){ return { cost: m.cost, colorIdx: m.colorIdx, amount: Math.max(0, Number(m.cost.amount) || 0) }; })
    .filter(function(x){ return x.amount > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.amount; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.amount / total : 0;
    var label = (x.cost.what == null ? '' : x.cost.what) + ': ' + fmtCurrency0.format(x.amount) + ' (' + fmtPercent1.format(pct) + ')';
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.amount + ' 1 0%"' + figureAttrs(label) + '></div>';
  }).join("") + '</div>';
}
// Names that usually mean a cost of the LOAN, not the purchase — from before item 37 gave
// borrowing costs their own field, when Acquisition costs was the only place to put them. Only a
// hint: nothing moves without a click, since moving a cost out of here changes the CGT cost base.
var LOAN_COST_PATTERN = /\blmi\b|mortgage insurance|lenders?'? mortgage|mortgage reg|registration of mortgage|loan (fee|application|establishment)|establishment fee|application fee|settlement fee|valuation|broker/i;
export function looksLikeLoanCost(what){ return LOAN_COST_PATTERN.test(String(what || "")); }
function acquisitionCostRowModernHtml(item, index, colorIdx, p){
  var canMove = p && p.kind === "IP" && (p.loans || []).length > 0;
  var suggested = canMove && looksLikeLoanCost(item.what);
  var moveBtn = canMove
    ? '<button type="button" class="btn btn-ghost btn-sm acq-move' + (suggested ? " suggested" : " icon-only") + '" data-acq-cost-move="' + index + '"' + (suggested ? "" : ' aria-label="Move to the loan\'s borrowing costs"') + ' aria-describedby="prop-move-help-' + escapeAttr(p.id) + '">' + (suggested ? "Looks like a loan cost — move to borrowing costs" : '<span aria-hidden="true">↪</span>') + '</button>'
    : "";
  // November 2026: the floating-label boxes (lib/field.js) — what it is, and its amount in dollars.
  var rid = "acq-" + String(p ? p.id : "").replace(/[^A-Za-z0-9_-]/g, "_") + "-" + index;
  var whatInput = fieldHtml({ id: rid + "-what", label: "What it is", box: true, value: item.what == null ? "" : item.what, placeholder: "e.g. Stamp duty", className: "cc-what", attrs: { "data-acq-cost-index": index } });
  var amountInput = fieldHtml({ id: rid + "-amount", label: "Amount", type: "money", value: Number(item.amount) || 0, className: "cc-amount", attrs: { "data-acq-cost-index": index, "data-error-key": draftFieldKey(item, "amount") } });
  var delBtn = '<button type="button" class="btn btn-danger btn-sm row-del" data-acq-cost-del="' + index + '" aria-label="Delete ' + escapeAttr(item.what || "this cost") + '">✕</button>';
  return '<div class="cc-row acq-row' + (canMove ? " has-move" : "") + (suggested ? " is-loan-cost" : "") + '" data-acq-cost-index="' + index + '">' +
    '<span class="m-row-dot series-color-' + colorIdx + '" aria-hidden="true"></span>' + whatInput + amountInput + delBtn + moveBtn +
  '</div>';
}
// Stamp duty, legal, buyer's agent, inspection, etc. — itemized rather than a single lump sum, so
// it doubles as a real record of what was paid, not just a number. Always rendered (even with an
// empty list) so there's somewhere obvious to add the first one — unlike Loans/Income/Expenses,
// this section has no natural "hide until non-empty" moment since it's core to Capital gain.
// Investment properties only: depreciation is a deduction against rental income, and a home you
// live in doesn't have one. Rendering it on a PPOR would invite somebody to fill it in and then
// wonder why nothing happened.
// The quantity surveyor's year-by-year table. Each row is one financial year as printed in the
// report; a year listed here is used as-is, and the formula fields above only fill the years it
// doesn't list. The FY options run from the purchase year (or ten years back) to forty on, which
// covers any report's horizon without a free-text year to mistype.
// What the capital gain figure is measured against — a sentence, because "cost base" alone means
// nothing to most people and the capital works reduction is the part that surprises them.
export function capitalGainTitle(p, g){
  if(!g) return "";
  var base = "Current value minus your CGT cost base of " + fmtCurrency0.format(g.costBase) + " (what you paid plus acquisition costs";
  if(g.capitalWorksReduction > 0) return base + ", less " + fmtCurrency0.format(g.capitalWorksReduction) + " of capital works claimed since purchase — those deductions come back as gain on sale). Before tax and the 50% discount.";
  if(p.kind === "IP" && !p.purchaseDate) return base + "). Add the purchase date and capital works claimed since will come off it, as they do on sale.";
  return base + "). Before tax and the 50% discount.";
}
function depreciationScheduleHtml(p){
  var rows = Array.isArray(p.depreciationSchedule) ? p.depreciationSchedule : [];
  var thisFy = financialYearOf(localDateStr());
  var firstFy = p.purchaseDate ? financialYearOf(p.purchaseDate) : thisFy - 10;
  var years = [];
  for(var y = firstFy; y <= firstFy + 40; y++) years.push(y);
  rows.forEach(function(r){ if(years.indexOf(Number(r.fy)) === -1) years.push(Number(r.fy)); });
  years.sort(function(a, b){ return a - b; });
  var rowsHtml = rows.map(function(r, i){
    return '<div class="cc-row m-cost-row dep-sched-row" data-dep-sched-index="' + i + '">' +
      '<select class="dep-sched-fy field-control field-compact" data-dep-sched-index="' + i + '" aria-label="Financial year">' +
        years.map(function(y){ return '<option value="' + y + '"' + (Number(r.fy) === y ? " selected" : "") + '>' + fyLabel(y) + '</option>'; }).join("") +
      '</select>' +
      '<input type="number" step="1" min="0" class="dep-sched-cw field-control field-compact" data-error-key="' + draftFieldKey(r, "capitalWorks") + '" data-dep-sched-index="' + i + '" value="' + (Number(r.capitalWorks) || 0) + '" aria-label="Capital works for ' + fyLabel(Number(r.fy)) + '" aria-describedby="dep-cw-help-' + escapeAttr(p.id) + '">' +
      '<input type="number" step="1" min="0" class="dep-sched-plant field-control field-compact" data-error-key="' + draftFieldKey(r, "plant") + '" data-dep-sched-index="' + i + '" value="' + (Number(r.plant) || 0) + '" aria-label="Plant and equipment for ' + fyLabel(Number(r.fy)) + '" aria-describedby="dep-plant-help-' + escapeAttr(p.id) + '">' +
      '<button type="button" class="btn btn-danger btn-sm row-del" data-dep-sched-del="' + i + '" aria-label="Delete ' + fyLabel(Number(r.fy)) + '">✕</button>' +
    '</div>';
  }).join("");
  return '<div data-property-help="depreciation-schedule"><h4 class="calc-costs-title" style="margin-top:14px">Quantity surveyor\'s schedule</h4>' +
    '<p class="ledger-note help" style="margin-left:0"><span id="dep-cw-help-' + escapeAttr(p.id) + '">Capital works (Division 43) for this year, from the report.</span> ' +
    '<span id="dep-plant-help-' + escapeAttr(p.id) + '">Plant &amp; equipment (Division 40) for this year, from the report.</span> ' +
    'Year · capital works · plant, as printed in the report. A year listed here is used as-is; the fields above fill the years it doesn\'t list.</p>' +
    (rows.length ? '<div class="m-card m-cost-rows">' + rowsHtml + '</div>' : "") +
    '<button type="button" class="btn btn-sm btn-ghost" style="margin-top:8px" data-dep-sched-add="' + escapeAttr(p.id) + '">+ Add year</button></div>';
}
function depreciationSectionHtml(p){
  var thisYear = propertyDepreciationForWindow(p);
  var capitalWorks = thisYear.capitalWorks;
  var plant = thisYear.plant;
  var total = capitalWorks + plant;
  return propertySectionHtml(p, "depreciation",
    '<div class="property-section-title">Depreciation</div>' +
      '<div class="property-section-total">' + fmtCurrency0.format(total) + '</div>',
    '<p class="ledger-note help" style="margin-left:0">Usually the largest deduction on an investment property, and the only one that isn\'t money leaving your account — it reduces the taxable result without touching cash flow. A quantity surveyor\'s depreciation schedule is where these figures come from; entering guesses here produces a guess on your tax return.</p>' +
    '<div class="calc-grid">' +
      '<div class="calc-field" title="The original cost to BUILD, not what you paid for the property — land is not depreciable. Claimed at 2.5% a year for 40 years from completion."><label>Construction cost</label><input type="number" step="1000" min="0" class="prop-construction-cost field-control" value="' + (Number(p.constructionCost) || 0) + '" placeholder="0"></div>' +
      '<div class="calc-field" title="When the building was completed. The 2.5% capital works claim runs for 40 years from then; leave blank if unknown and the full year is claimed."><label>Built on</label><input type="date" class="prop-construction-date field-control" aria-label="Built on" value="' + escapeAttr(p.constructionDate || "") + '"></div>' +
      '<div class="calc-field" title="Carpets, blinds, appliances, air conditioning. Since 2017 these are only claimable on items you bought new — not on a second-hand residential property."><label>Plant &amp; equipment</label><input type="number" step="500" min="0" class="prop-plant-value field-control" value="' + (Number(p.plantValue) || 0) + '" placeholder="0"></div>' +
      '<div class="calc-field" style="grid-column:1/-1"><label class="m-checkbox-field"><input type="checkbox" class="prop-plant-secondhand"' + (p.plantSecondHand ? " checked" : "") + '> Plant was already in the property when bought (second-hand)</label>' +
        '<span class="computed-note">Bought under a contract after 9 May 2017? Then existing plant isn\'t claimable — your QS report still values it, for a capital loss when an item is replaced and for CGT on sale.</span></div>' +
      '<div class="calc-field" title="Averaged straight-line over this many years. A real schedule depreciates each item separately at its own rate; this app has no per-item register, so an average across the pool is closer to the truth than pretending to a precision it can\'t support."><label>Effective life (yrs)</label><input type="number" step="1" min="1" max="40" class="prop-plant-life field-control" aria-label="Plant and equipment effective life in years" value="' + (Number(p.plantEffectiveLife) || 10) + '"></div>' +
    '</div>' +
    depreciationScheduleHtml(p) +
    '<p class="ledger-note" style="margin-left:0">' +
      (total > 0
        ? householdYearWindow().label + (thisYear.source === "schedule" ? " (from the schedule)" : "") + ": capital works " + fmtCurrency0.format(capitalWorks) + " + plant " + fmtCurrency0.format(plant) + (p.plantSecondHand && Number(p.plantValue) > 0 ? " (second-hand, not claimable)" : "") +
          " = <b>" + fmtCurrency0.format(total) + "</b> off this property's taxable result. Cash flow is unchanged."
        : "Nothing claimed yet — this property's taxable result is the same as its cash result.") +
    '</p>');
}

// Who owns this property, and therefore who carries its taxable result. This used to be a single
// "IP ownership %" field per person on the Income page, applied to the whole portfolio at once:
// two properties owned differently were unrepresentable, and nothing ever checked the shares added
// to 100 — both spouses at 100% silently deducted the same negative-gearing loss twice. The split
// belongs to the property, so it lives on the property.
//
// One row per person with a Gross income row. No one else can appear here: the share only matters
// because it moves a taxable income, and someone with no taxable income to move has nothing to
// carry. Empty (nobody has set a share) means an even split — the same default as before — and the
// note says so rather than pre-filling numbers the user never chose.
// Loan strategy (v3.41.0) — calc/loanstrategy.js. Inputs on loan.strategy; which loan, when there
// are several, on p.strategyLoan.
export function loanStrategyHtml(p){
  var loans = (p.loans || []).filter(function(l){ return !loanPaidOut(l) && Number(l.balance) > 0; });
  if(!loans.length) return '<p class="ledger-note" style="margin:0">Add a loan with a balance to try extra repayments, offset, a rate change or a refinance.</p>';
  var li = Math.min(Number(p.strategyLoan) || 0, loans.length - 1);
  var loan = loans[li];
  var idx = p.loans.indexOf(loan);
  var st = loan.strategy || {};
  var r = loanStrategy(loan, st);
  var money = function(v){ return fmtCurrency0.format(v); };
  var yrs = function(m){ return m == null ? "never" : (Math.floor(m / 12) ? Math.floor(m / 12) + "y " : "") + (m % 12) + "m"; };
  var input = function(key, label, attrs){
    return '<label>' + label + ' <input type="number" class="field-control" data-strategy-field="' + key + '" data-strategy-loan="' + idx + '" value="' + escapeAttr(st[key] == null ? "" : st[key]) + '"' +
      ' step="' + (attrs.step || "1") + '" min="0" placeholder="' + escapeAttr(attrs.placeholder || "") + '"></label>';
  };
  var card = function(title, inputs, body){ return '<div class="ls-card"><div class="ls-title">' + title + '</div><div class="ls-inputs">' + inputs + '</div><div class="ls-body">' + body + '</div></div>'; };
  var picker = loans.length > 1 ? '<label class="ls-pick">Loan <select class="field-control" data-strategy-pick>' + loans.map(function(l, i){ return '<option value="' + i + '"' + (i === li ? " selected" : "") + '>' + escapeAttr(l.what || ("Loan " + (i + 1))) + '</option>'; }).join("") + '</select></label>' : '';
  var baseLine = r.io ? "Interest only: " + money(r.repayment) + " a month, and the balance doesn't fall."
    : money(r.repayment) + " a month · paid off in " + yrs(r.base.months) + " · " + money(r.base.interest) + " interest to go" + (Number(loan.offsetBalance) ? " (with today's offset)" : "") + ".";
  var extraBody = r.io ? "An interest-only loan doesn't take extra repayments into its schedule — see offset."
    : r.extra ? "Paid off <b>" + yrs(r.extra.monthsSaved) + " sooner</b>, <b>" + money(r.extra.interestSaved) + "</b> less interest." : "How much more a month?";
  var offBody = r.offset ? "<b>" + money(r.offset.yearlySaved) + "</b> a year less interest" + (r.offset.monthsSaved != null ? ", paid off " + yrs(r.offset.monthsSaved) + " sooner if it stays there" : "") + "." : "Money you'd park in offset.";
  var rateBody = r.rate ? "Repayments " + (r.rate.monthlyChange >= 0 ? "up " : "down ") + "<b>" + money(Math.abs(r.rate.monthlyChange)) + "</b> a month (" + money(Math.abs(r.rate.yearlyChange)) + " a year), to " + money(r.rate.repayment) + "." : "Try a rate.";
  return picker + '<p class="ls-base">' + baseLine + '</p><div class="ls-grid">' +
    card("Extra repayments", input("extra", "$ a month", { step: "50", placeholder: "300" }), extraBody) +
    card("More in offset", input("offsetAdd", "$", { step: "1000", placeholder: "20000" }), offBody) +
    card("If the rate moves", input("newRate", "New rate %", { step: "0.05", placeholder: (Number(loan.rate) + 0.5).toFixed(2) }), rateBody) +
    (loan.id && (!loan.settlementDate || loan.settlementDate <= localDateStr()) ? card("Mortgage rate review", "", '<button type="button" class="btn btn-sm btn-ghost" data-go="assets/Offsets" data-go-record="mortgageRateTitle" data-mortgage-loan="' +
      escapeAttr(loan.id) + '">Compare a lender offer</button>') : "") +
  '</div>' + spareCashHtml(p, loan, idx, st) +
  (p.kind === "IP" ? '<p class="ledger-note" style="margin:8px 0 0">On an investment loan, offset and extra repayments save the same interest while the money stays put — but money redrawn from extra repayments for anything private isn\'t deductible, while money taken back out of offset leaves the deductible loan intact. Offset keeps the options.</p>' : '');
}
// #455: spare cash, four ways — kept, saved, in the offset, or paid off the loan — over the same years
// (calc/loanstrategy.js cashStrategies). It starts from the cash held less the emergency reserve, which it keeps aside;
// the savings rate and (on an investment loan) the tax that would have been claimed are shown and can be changed.
var SPARE_KINDS = { keep: "Keep it as cash", savings: "A savings account", offset: "In the offset", extra: "Pay it off the loan" };
function spareCashHtml(p, loan, idx, st){
  var d = strategyDefaults(p), reserve = 0, held = 0;
  try { reserve = Number(emergencyFund().target) || 0; } catch(e){ reserve = 0; }
  try { held = Number(cashOnHand()) || 0; } catch(e){ held = 0; }
  var spare = Math.max(0, Math.floor((held - reserve) / 1000) * 1000);
  var amount = st.spare != null ? Number(st.spare) : spare;
  var savingsRate = st.savingsRate != null ? st.savingsRate : d.savingsRate;
  var dedPct = p.kind === "IP" ? (st.taxPct != null ? Number(st.taxPct) : d.deductiblePct) : 0;
  var horizon = [1, 5, 10].indexOf(Number(st.horizon)) !== -1 ? Number(st.horizon) : 5;
  var redraw = Number(st.redraw) === 1;
  var c = cashStrategies(loan, { amount: amount, savingsRate: savingsRate, savingsTaxPct: d.savingsTaxPct, deductiblePct: dedPct, redraw: redraw, years: [1, 5, 10] });
  var money = function(v){ return fmtCurrency0.format(Math.round(v)); };
  var fa = function(k, extra){ return Object.assign({ "data-strategy-field": k, "data-strategy-loan": idx }, extra || {}); };
  var base = "ls-spare-" + escapeAttr(p.id) + "-" + idx;
  var inputs = '<div class="fgrid">' +
    fieldHtml({ id: base + "-amt", label: "Amount", type: "money", value: amount || "", attrs: fa("spare") }) +
    fieldHtml({ id: base + "-sav", label: "Savings rate", box: true, value: savingsRate == null ? "" : savingsRate, unit: "%", placeholder: "e.g. 4.5", attrs: fa("savingsRate", { inputmode: "decimal" }),
      help: "Less " + d.savingsTaxPct + "% tax on its interest." }) +
    (p.kind === "IP" ? fieldHtml({ id: base + "-tax", label: "Tax it would have claimed", box: true, value: dedPct, unit: "%", attrs: fa("taxPct", { inputmode: "decimal" }), wide: true,
      help: "The owners' rate, as the app works it out — interest saved on an investment loan is a deduction lost. An estimate, not tax advice." }) : '') + '</div>' +
    pillsHtml({ id: base + "-h", label: "After", name: base + "-h", value: String(horizon), attrs: fa("horizon"), options: [{ value: "1", label: "1 year" }, { value: "5", label: "5 years" }, { value: "10", label: "10 years" }] }) +
    (c.io ? '' : pillsHtml({ id: base + "-r", label: "The loan has redraw", name: base + "-r", value: redraw ? "1" : "0", attrs: fa("redraw"), options: [{ value: "0", label: "No" }, { value: "1", label: "Yes" }] }));
  var y = horizon, bestKind = c.best && c.best.kind;
  var rows = c.strategies.map(function(sx){
    var r = sx.years[y];
    if(!r) return "";
    var saved = sx.kind === "keep" || sx.kind === "savings" ? "" : money(r.interestSaved) + " less interest" + (c.deductible ? " (" + money(r.interestSavedAfterTax) + " after tax)" : "");
    var line = [saved, "owes " + money(r.balance), money(r.cash) + " to hand"].filter(Boolean).join(" · ");
    var sooner = sx.monthsSooner > 0 ? "Paid off " + (sx.monthsSooner >= 12 ? Math.floor(sx.monthsSooner / 12) + "y " : "") + (sx.monthsSooner % 12) + "m sooner." : "";
    var room = sx.kind === "extra" ? (redraw ? "Back through redraw if you need it." : "Gone unless the loan has redraw.") : sx.kind === "offset" ? "Still yours to take back." : "";
    return '<li class="ls-sc' + (sx.kind === bestKind && amount > 0 ? " is-best" : "") + '"><div class="ls-sc-top"><b>' + SPARE_KINDS[sx.kind] + '</b><span>' + (r.position >= 0 ? "" : "−") + money(Math.abs(r.position)) + '</span></div>' +
      '<small>' + escapeAttr(line) + (sooner || room ? '<br>' + escapeAttr([sooner, room].filter(Boolean).join(" ")) : '') + '</small></li>';
  }).join("");
  var notes = [];
  if(!(amount > 0)) notes.push("Type an amount to compare.");
  else if(st.spare == null && reserve > 0) notes.push("Starts from your " + money(held) + " in cash and offsets less your " + money(reserve) + " emergency reserve, which stays aside.");
  else if(held - amount < reserve) notes.push("This dips into your emergency reserve of " + money(reserve) + ".");
  c.missing.forEach(function(m){ notes.push("Missing: " + m); });
  return '<div class="ls-card ls-spare"><div class="ls-title">Spare cash, four ways</div>' +
    '<p class="ledger-note" style="margin:0 0 8px">The same amount kept, saved, in the offset or paid off this loan — what each leaves you after ' + y + ' year' + (y === 1 ? '' : 's') + '. The figure on the right is cash to hand less what\'s owed.</p>' +
    inputs + (rows ? '<ul class="ls-sc-list">' + rows + '</ul>' : '') +
    notes.map(function(n){ return '<p class="ledger-note" style="margin:6px 0 0">' + escapeAttr(n) + '</p>'; }).join("") + '</div>';
}
export function setLoanStrategyField(p, loanIdx, field, value){
  var loan = (p.loans || [])[loanIdx];
  if(!loan) return;
  if(!loan.strategy || typeof loan.strategy !== "object") loan.strategy = {};
  // A money field shows "50,000" (lib/field.js): read without its separators.
  if(value === "" || value == null) delete loan.strategy[field]; else loan.strategy[field] = Number(String(value).replace(/[\s,$]/g, ""));
  persist();
}
export function patchLoanStrategy(p){
  var el = document.querySelector('[data-strategy-property="' + p.id + '"]');
  if(!el) return;
  var focused = document.activeElement && el.contains(document.activeElement) ? document.activeElement.getAttribute("data-strategy-field") : null;
  el.innerHTML = loanStrategyHtml(p);
  if(focused){ var f = el.querySelector('[data-strategy-field="' + focused + '"]'); if(f) f.focus(); }
}

// "If you sold" (v3.39.0) — calc/sale.js saleScenario(). Inputs live on p.saleWhatIf so they
// survive a re-render; nothing here changes the property itself.
export function saleWhatIfData(p){
  var w = p.saleWhatIf || {};
  var today = localDateStr();
  var people = getTaxPeople();
  var owners = people.map(function(name){
    return { name: name, pct: propertyOwnershipPct(p, name, people), taxable: computePersonTax(name).taxable };
  }).filter(function(o){ return o.pct > 0; });
  var saleDate = w.date || today;
  return {
    inputs: { date: saleDate, price: w.price || "", agentPct: w.agentPct == null ? 2.5 : w.agentPct, otherCosts: w.otherCosts == null ? 2500 : w.otherCosts },
    result: saleScenario(p, { today: today, saleDate: saleDate < today ? today : saleDate, salePrice: w.price, growthPct: state.projection.propertyAppreciationRate,
      agentPct: w.agentPct == null ? 2.5 : w.agentPct, otherCosts: w.otherCosts == null ? 2500 : w.otherCosts, owners: owners }),
    growthPct: state.projection.propertyAppreciationRate
  };
}
export function saleWhatIfHtml(p, d){
  var r = d.result, i = d.inputs;
  var line = function(label, v, cls){ return '<div class="sale-line' + (cls ? " " + cls : "") + '"><span>' + label + '</span><b>' + v + '</b></div>'; };
  var money = function(v){ return v == null ? "—" : fmtCurrency0.format(v); };
  var owners = r.owners.map(function(o){
    return '<div class="sale-owner"><div class="sale-owner-name">' + escapeAttr(o.name) + ' <small>' + Math.round(o.share * 100) + '%</small></div>' +
      line("Share of the gain", money(o.gain)) +
      (o.loss ? line("Capital loss to carry forward", money(o.loss)) : line(r.discount ? "Taxable, after the 50% discount" : "Taxable (held under 12 months)", money(o.assessable))) +
      line("Extra tax and Medicare", money(o.tax)) +
      line("Cash in hand after tax", money(o.cash), "sale-total") + '</div>';
  }).join("");
  return '<div class="sale-inputs">' +
      '<label>Sell on <input type="date" class="field-control" data-sale-field="date" value="' + escapeAttr(i.date) + '"></label>' +
      '<label>Sale price <input type="number" step="1000" min="0" class="field-control" data-sale-field="price" value="' + escapeAttr(i.price) + '" placeholder="' + r.salePrice + '"></label>' +
      '<label>Agent % <input type="number" step="0.1" min="0" max="10" class="field-control" data-sale-field="agentPct" value="' + i.agentPct + '"></label>' +
      // #261: what counts was a title tooltip; it shows, and describes the field.
      '<label>Other costs $ <input type="number" step="100" min="0" class="field-control" data-sale-field="otherCosts" value="' + i.otherCosts + '" aria-describedby="sale-other-help-' + String(p.id).replace(/[^A-Za-z0-9_-]/g, "_") + '">' +
        '<small class="field-help" id="sale-other-help-' + String(p.id).replace(/[^A-Za-z0-9_-]/g, "_") + '">Conveyancing, marketing, styling, any break costs.</small></label>' +
    '</div>' +
    (i.price ? '' : '<p class="ledger-note" style="margin:0 0 8px">Sale price left blank: today\'s value grown at ' + d.growthPct + '% a year (Projections) to the sale date.</p>') +
    '<div class="sale-grid"><div class="sale-col">' +
      line("Sale price", money(r.salePrice)) + line("Agent and selling costs", "−" + money(r.sellingCosts)) +
      line("Loans paid out", "−" + money(r.loanPayout)) + line("Cash before tax", money(r.cashBeforeTax), "sale-total") +
      line("Paid, with acquisition costs", money(r.paid), "sale-gap") +
      (r.capitalWorksReduction ? line("Less capital works claimed", "−" + money(r.capitalWorksReduction)) : "") +
      line("Capital gain", money(r.gain), "sale-total") +
    '</div><div class="sale-col">' + (owners || '<p class="ledger-note">Set ownership above to split the gain between owners.</p>') +
      (r.owners.length > 1 ? line("Total cash after tax", money(r.cashAfterTax), "sale-total sale-grand") : '') + '</div></div>' +
    '<p class="ledger-note" style="margin:8px 0 0">' + (r.paid == null ? "Add the purchase price (Property value) for the capital gain. " : "") +
      'Taxed in ' + fyLabel(r.fy) + ' on top of each owner\'s taxable income today — the year the rent stops, so if anything that\'s slightly high. A capital loss carries forward against future gains. An offset balance stays yours on top of this. An estimate: your accountant settles the real one.</p>';
}

function ownershipSectionHtml(p){
  var people = getTaxPeople();
  var total = propertyOwnershipTotal(p);
  var isDefault = total == null;
  var offBy = !isDefault && Math.abs(total - 100) > 0.01;
  var result = propertyTaxDeductibleResultAnnual(p);
  if(!people.length){
    return propertySectionHtml(p, "ownership",
      '<div class="property-section-title">Ownership</div>',
      emptyStateHtml('Mark an Income row\'s Type as "Gross" and give it a Person, and they\'ll show up here to take a share of this property\'s result.', { go: "expenses/income", label: "Go to Income →" }));
  }
  var rows = people.map(function(person){
    var pct = propertyOwnershipPct(p, person, people);
    return '<div class="calc-field"><label>' + escapeAttr(person) + ' %</label>' +
      '<input type="number" min="0" max="100" step="1" class="prop-ownership field-control" data-ownership-person="' + escapeAttr(person) + '" value="' + (Math.round(pct * 100) / 100) + '"></div>';
  }).join("");
  return propertySectionHtml(p, "ownership",
    '<div class="property-section-title">Ownership</div>' +
      '<div class="property-section-total' + (offBy ? " is-warn" : "") + '">' + (isDefault ? "Even split" : Math.round(total) + "%") + '</div>',
    '<p class="ledger-note" style="margin-left:0">What share of this property\'s ' +
      (result < 0 ? "loss" : "result") + ' (' + fmtCurrency0.format(result) + '/yr) each person carries on their tax return. ' +
      (isDefault
        ? 'Not set, so it\'s split evenly between everyone with a Gross income row. Change a number to make it explicit.'
        : 'These must add to 100% — the app won\'t rescale them for you, because the number you typed is more likely right than a number it invented.') +
    '</p>' +
    '<div class="calc-grid">' + rows + '</div>' +
    (offBy
      ? '<p class="tax-cap-note warn" style="margin:10px 0 0">These add to ' + Math.round(total) + '%, not 100% — ' +
        fmtCurrency0.format(Math.abs(result * (total - 100) / 100)) + '/yr of this property\'s result is being ' +
        (total > 100 ? "claimed twice" : "claimed by nobody") + ' on Money → Budget → Money in.</p>'
      : '') );
}

function acquisitionCostsSectionHtml(p){
  var rowMeta = acquisitionCostRowMeta(p);
  var total = rowMeta.reduce(function(s, m){ return s + (Number(m.cost.amount) || 0); }, 0);
  var rowsHtml = rowMeta.map(function(m){ return acquisitionCostRowModernHtml(m.cost, m.i, m.colorIdx, p); }).join("");
  var titleHtml = '<div class="property-section-title">Acquisition costs <span data-out="acqcoststotal" style="font-weight:400;color:var(--ink-soft)">' + (total > 0 ? "— " + fmtCurrency0.format(total) + " total" : "") + '</span></div>';
  var bodyHtml =
    '<p class="ledger-note" style="margin-left:0">Stamp duty, legal/conveyancing, buyer\'s agent, building/pest inspection — itemize what you actually paid. Added to Purchase price above for Capital gain and yield-on-cost.</p>' +
    (p.kind === "IP" && (p.loans || []).length ? '<div data-property-help="move-cost"><p class="ledger-note help" id="prop-move-help-' + escapeAttr(p.id) + '">A cost of taking out the loan (LMI, lender fees, mortgage registration) isn\'t part of the purchase: it\'s deducted over five years instead, and doesn\'t go in the CGT cost base.</p></div>' : "") +
    '<div class="acq-rows" id="propAcqCostRows_' + escapeAttr(p.id) + '">' + acquisitionCostCompBarHtml(rowMeta) + rowsHtml + '</div>' +
    '<button type="button" class="btn btn-sm btn-ghost" style="margin-top:8px" data-acq-cost-add="' + escapeAttr(p.id) + '">+ Add cost</button>';
  return propertySectionHtml(p, "acquisition", titleHtml, bodyHtml);
}

// One stat tile — shared by both the always-visible "primary" row and the collapsible "More
// detail" row below it, so the two rows are visually identical, just showing a different subset.
function propertyStatTileHtml(key, label, valueHtml, opts){
  opts = opts || {};
  return '<div class="calc-out' + (opts.emph ? " emph" : "") + '">' +
    '<span>' + label + '</span><b data-out="' + key + '"' + (opts.color ? ' style="color:' + opts.color + '"' : "") + '>' + valueHtml + '</b>' +
    (opts.extraHtml || "") +
  '</div>';
}

// Shared by the initial card and its live patch: an edited balance must not leave the explanation behind.
export function propertyFiguresExplanationHtml(p){
  var line = function(label, text){ return '<p><b>' + escapeAttr(label) + ':</b> ' + escapeAttr(text) + '</p>'; };
  var html = line("Loan repayment", "Combined across every loan below, each converted to a monthly figure regardless of how it's individually displayed.") +
    line("Usable equity", "What you could borrow against this property, up to 80% LVR, without triggering LMI — based on its balance, not netted against any offset (that's a separate liquid asset, not more borrowing capacity).");
  if(propertyLVR(p) != null) html += line("LVR", lvrBadgeParts(p).title);
  if(p.kind === "IP"){
    var gearing = propertyGearingAnnual(p);
    html += line("Gearing", "Rent minus expenses and loan repayments, per year (" + fmtCurrency0.format(gearing) + "/yr). " +
      (gearing >= 0 ? "Positively geared — the property earns more than it costs to hold." : "Negatively geared — the property costs more to hold than it earns, a common tax strategy."));
    if(Number(p.value) > 0) html += line("Gross yield", "Annual rent ÷ current property value");
    if(propertyYieldOnCost(p) != null) html += line("Yield on cost", "Annual rent ÷ what you paid — how your original investment is performing, as opposed to gross yield's 'would this be a good buy at today's price'");
  }
  var gain = propertyCapitalGain(p);
  if(gain) html += line("Capital gain", capitalGainTitle(p, gain));
  return html;
}

// ---------------- Fixed rates and rent (v3.72.0) — calc/propertylife.js ----------------
export var fixedWhatIf = {};
var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthYear(iso){ return iso ? MON[Number(iso.slice(5, 7)) - 1] + " " + iso.slice(0, 4) : ""; }
export function fixedExpiryHtml(p, today){
  today = today || localDateStr();
  var rows = (p.loans || []).map(function(l, li){
    var key = p.id + ":" + li;
    var v = fixedRateView(l, today, fixedWhatIf[key]);
    if(!v) return "";
    var up = v.change >= 0;
    return '<div class="fx-row"><div class="fx-main"><b>' + escapeAttr(l.what || "Loan") + '</b> — fixed at ' + v.rateNow + '% until ' + escapeAttr(monthYear(v.fixedUntil)) + ' (' + (v.months < 1 ? "this month" : Math.round(v.months) + " months") + ').' +
      '<small>Then at <b>' + v.rateAfter + '%</b>: repayments ' + fmtCurrency0.format(v.monthlyNow) + ' → <b>' + fmtCurrency0.format(v.monthlyAfter) + '/mo</b> <span class="' + (up ? "down" : "up") + '">(' + (up ? "+" : "−") + fmtCurrency0.format(Math.abs(v.change)) + ')</span>, interest about ' + fmtCurrency0.format(v.yearlyInterestAfter) + ' a year.</small></div>' +
      '<label class="fx-whatif"><span>What if it rolls to</span><input type="number" step="0.05" min="0" class="field-control" data-fixed-whatif="' + escapeAttr(key) + '" value="' + (fixedWhatIf[key] != null ? fixedWhatIf[key] : "") + '" placeholder="' + v.rateAfter + '" aria-label="What-if rate for ' + escapeAttr(l.what || "loan") + '">%</label></div>';
  }).join("");
  return rows ? '<div class="fx"><div class="property-section-title">When fixed rates end</div>' + rows + '</div>' : "";
}
export function rentPanelHtml(p, today){
  today = today || localDateStr();
  var win = householdYearWindow();
  var r = rentSummary(p, { start: win.start, end: today < win.end ? today : win.end }, state.incomeLog);
  var reviews = r.reviews.slice(0, 3).map(function(rv){
    return '<li>' + escapeAttr(fmtDate(rv.date, { year: true })) + ': ' + fmtCurrency0.format(rv.from) + ' → ' + fmtCurrency0.format(rv.to) + ' ' + escapeAttr(String(rv.freq || "").toLowerCase()) + (rv.change != null ? ' (' + (rv.change >= 0 ? "+" : "") + Math.round(rv.change * 1000) / 10 + '%)' : '') + '</li>';
  }).join("");
  var vac = (p.vacancies || []).map(function(v, i){
    return '<li>' + escapeAttr(fmtDate(v.from)) + ' – ' + escapeAttr(v.to ? fmtDate(v.to) : "now") + ' <button type="button" class="btn btn-danger btn-sm" data-vac-del="' + i + '" aria-label="Remove this vacancy">✕</button></li>';
  }).join("");
  var row = (p.income || [])[0];
  // Item 276: a short month names its reason, from the statement — the Difference line says
  // what made it short, not just that it is short.
  var shortWhy = r.gap < -1 && r.shortfall && r.shortfall.length
    ? "less than expected — " + r.shortfall.map(function(x){ return escapeAttr(x.label) + " " + fmtCurrency0.format(x.amount); }).join(" · ")
    : (r.gap < -1 ? "less than expected" : "on or above");
  return '<div class="rentp"><div class="property-section-title">Rent — ' + escapeAttr(win.label) + (today < win.end ? ' so far' : '') + '</div>' +
    '<div class="rentp-figs"><div><span>Expected</span><b>' + fmtCurrency0.format(r.expected) + '</b><small>' + (r.vacancyWeeks ? r.vacancyWeeks + ' weeks vacant' : 'no vacancy recorded') + '</small></div>' +
      '<div><span>Received</span><b>' + fmtCurrency0.format(r.received) + '</b><small>logged as money in</small></div>' +
      (r.received ? '<div><span>Difference</span><b class="' + (r.gap >= -1 ? "up" : "down") + '">' + (r.gap < 0 ? "−" : "+") + fmtCurrency0.format(Math.abs(r.gap)) + '</b><small>' + shortWhy + '</small></div></div>'
        : '<div><span>Difference</span><b>—</b><small>log rent as it arrives (Money → Budget → Money in)</small></div></div>') +
    '<div class="rentp-grid">' +
      '<label class="cf-filter"><span>Next rent review</span><input type="date" class="field-control" data-rent-next value="' + escapeAttr(r.nextReview) + '"></label>' +
      (row ? '<div class="rentp-review"><label class="cf-filter"><span>Record a review — new rent ' + escapeAttr(String(row.freq || "").toLowerCase()) + '</span><input type="number" min="0" step="1" class="field-control" data-rent-new placeholder="' + (Number(row.amount) || 0) + '"></label>' +
        '<button type="button" class="btn btn-sm" data-rent-review>Record</button></div>' : '') +
      '<div class="rentp-vac"><span class="cf-filter-l">Vacancies</span>' + (vac ? '<ul>' + vac + '</ul>' : '<p class="ledger-note" style="margin:0">None recorded.</p>') +
        '<div class="rentp-vac-add"><label class="cf-filter"><span>Vacant from</span><input type="date" class="field-control" data-vac-from aria-label="Vacant from"></label><label class="cf-filter"><span>Vacant until <small>(optional)</small></span><input type="date" class="field-control" data-vac-to aria-label="Vacant until (blank if still vacant)"></label><button type="button" class="btn btn-sm btn-ghost" data-vac-add>+ Add vacancy</button></div></div>' +
    '</div>' + (reviews ? '<div class="rentp-reviews"><span class="cf-filter-l">Past reviews</span><ul>' + reviews + '</ul></div>' : '') +
    agentStatementHtml(p, win) + '</div>';
}

// v3.208.0 (item 240): an investment property's Overview says when its last statement was logged, with the way to log
// the next one (components/rentstatement.js opens the form on Income & costs).
export function statementLineHtml(p){
  if(!p || p.kind !== "IP") return "";
  var last = latestStatement(p);
  return '<div class="ps-statement"><span>' + (last
    ? 'Last statement ' + escapeAttr(fmtDate(last.date)) + ' · <b>' + fmtCurrency0.format(Number(last.net) || 0) + '</b> paid to you'
    : 'No property manager statement logged yet') + '</span>' +
    '<button type="button" class="btn btn-sm" data-as-open="' + escapeAttr(p.id) + '">Log a statement</button></div>';
}
// v3.79.0: a property manager's monthly statement, entered once (calc/agentstatement.js).
export var agentStatementUi = { open: {}, reviews: {} };
export function rememberAgentStatementForm(panel){
  var review = agentStatementUi.reviews[panel.getAttribute("data-as-panel")];
  if(!review) return;
  review.values = {};
  panel.querySelectorAll("[data-as]").forEach(function(el){ review.values[el.getAttribute("data-as")] = el.value; });
}
function agentStatementHtml(p, win){
  var review = agentStatementUi.reviews[p.id];
  if(review && (review.household !== state || review.property !== p)){ delete agentStatementUi.reviews[p.id]; review = null; }
  var values = review && review.values || {}, disabled = review && review.logged ? " disabled" : "";
  var value = function(k, fallback){ return values[k] != null ? values[k] : fallback || ""; };
  var fy = financialYearOf(win.end < localDateStr() ? win.end : localDateStr());
  var sum = statementsForFy(p, fy);
  var costLines = (p.expenses || []).filter(function(e){ return !e.computed && e.id; });
  var water = waterRatesLine(p);
  var recent = (p.agentStatements || []).slice(-4).reverse().map(function(r){
    return '<li><span>' + escapeAttr(fmtDate(r.date, { year: true })) + '</span> <span>rent ' + fmtCurrency0.format(r.rent) + (r.water ? ' + water ' + fmtCurrency0.format(r.water) : '') + ' · out ' + fmtCurrency0.format(statementTotals(r).moneyOut) + '</span> <b>' + fmtCurrency2.format(r.net) + '</b>' +
      ' <button type="button" class="btn btn-danger btn-sm" data-as-del="' + escapeAttr(r.id) + '" aria-label="Remove this statement">✕</button></li>';
  }).join("");
  // #261: help shows in the field, described — it was a title tooltip. November 2026: floating-label boxes, amounts in
  // dollars (lib/field.js).
  var pid = String(p.id).replace(/[^A-Za-z0-9_-]/g, "_");
  var box = function(key, o){ return fieldHtml(Object.assign({ id: "as-" + key + "-" + pid, box: true, disabled: !!disabled, attrs: { "data-as": key } }, o)); };
  var field = function(key, label, help){ return box(key, { label: label, type: "money", value: value(key), help: help || "" }); };
  var accounts = (state.accounts || []).map(function(a){ return a.name; });
  var defAcct = value("account", (p.income && p.income[0] && p.income[0].account) || "");
  // A deleted account's name stays on the rent line: offer it as itself, or the select silently shows "—".
  var acctOptions = [{ value: "", label: "—" }].concat(accounts.map(function(a){ return { value: a, label: a }; }),
    defAcct && accounts.indexOf(defAcct) === -1 ? [{ value: defAcct, label: defAcct + " (deleted)" }] : []);
  return '<details class="agent-stmt"' + (agentStatementUi.open[p.id] ? ' open' : '') + ' data-as-panel="' + escapeAttr(p.id) + '"><summary>Log a property manager statement</summary>' +
    '<p class="ledger-note">One statement in one go: what was collected, what was paid out of it, and what reached you. Rent received and any bills paid from the rent are logged for you.</p>' +
    (review ? '<p class="ledger-note agent-read-source" data-as-source>Review ' + escapeAttr(review.name || 'statement PDF') + ' for <b>' + escapeAttr(p.what || 'Investment property') + '</b>. ' + (review.logged ? 'This statement could not be saved. Export a backup from the user menu before closing, or discard the unsaved statement.' : 'Check the figures, then Log statement.') + (review.onLogged ? ' The inbox file stays pending until the statement is saved.' : '') + '</p>' + '<button type="button" class="btn btn-sm btn-ghost" data-as-discard>' + (review.logged ? 'Discard unsaved statement' : 'Discard read') + '</button>' : '') +
    '<p class="agent-pdf"><button type="button" class="btn btn-sm btn-ghost" data-as-pick' + disabled + '>Fill from the statement PDF</button><input type="file" accept=".pdf,application/pdf" data-as-pdf hidden></p>' +
    '<div class="agent-grid fgrid">' +
      box("date", { label: "Statement date", type: "date", value: value("date", localDateStr()) }) +
      box("account", { label: "Paid into", type: "select", value: defAcct, options: acctOptions }) +
      '<div class="fsec span2">Money in</div>' +
      field("rent", "Rent") + field("water", "Water recovered", "Water usage the tenant paid back") +
      '<div class="fsec span2">Paid out of it</div>' +
      field("fees", "Fees", "Management and statement fees") + field("waterRates", "Water rates", water ? "" : "No water line on this property — it will be logged without one.") +
      field("otherAmount", "Other cost") +
      box("otherLine", { label: "Which cost", type: "select", value: value("otherLine"), options: costLines.map(function(e){ return { value: e.id, label: e.what }; }) }) +
    '</div>' +
    '<div class="agent-foot"><span>Paid to you <b data-as-net>' + fmtCurrency2.format(statementTotals({rent:asAmount(values.rent),water:asAmount(values.water),fees:asAmount(values.fees),waterRates:asAmount(values.waterRates),others:[{amount:asAmount(values.otherAmount)}]}).net) + '</b></span><button type="button" class="btn btn-sm btn-primary" data-as-log' + disabled + '>' + (review && review.logged ? 'Not saved' : 'Log statement') + '</button></div>' +
    (sum.count ? '<p class="agent-sum">' + escapeAttr(fyLabel(fy)) + ' from ' + sum.count + ' statement' + (sum.count === 1 ? '' : 's') + ': rent ' + fmtCurrency0.format(sum.rent) + ' · water back ' + fmtCurrency0.format(sum.water) + ' · fees ' + fmtCurrency0.format(sum.fees) + ' · bills paid ' + fmtCurrency0.format(sum.waterRates + sum.other) + ' · to you ' + fmtCurrency0.format(sum.net) + '</p>' : '') +
    (recent ? '<ul class="agent-list">' + recent + '</ul>' : '') +
  '</details>';
}
// The live "paid to you" figure while the form is filled in.
export function agentStatementFormValues(panel){
  var v = function(k){ var el = panel.querySelector('[data-as="' + k + '"]'); return el ? el.value : ""; };
  var other = asAmount(v("otherAmount"));
  var others = other > 0 ? [{ lineId: v("otherLine"), amount: other, what: "" }] : [];
  return { date: v("date") || localDateStr(), rent: asAmount(v("rent")), water: asAmount(v("water")), fees: asAmount(v("fees")),
    waterRates: asAmount(v("waterRates")), others: others, account: v("account") };
}
// A money field shows "1,200.50" (lib/field.js): read it as 1200.5; blank or not a number is 0.
function asAmount(v){ var n = Number(String(v == null ? "" : v).replace(/[\s,$]/g, "")); return isFinite(n) ? n : 0; }

// ---------------- Tabs on a property (v3.61.0) ----------------
// A property card had nine collapsible sections stacked one after another — value, purchase costs,
// ownership, depreciation, loans, strategy, income, expenses, sale — so finding the loans meant
// scrolling past the depreciation schedule. The summary stays on top; the rest is five tabs.
// Session-only, per property.
export var propertyTabs = {};
// v3.107.0: a property reads as a summary first; "Edit details" shows the fields. Session-only, like
// the tab, so a card you were editing stays open across re-renders in the same visit.
export var propertyEditing = {};

// The Overview tab's read-only view: what you'd want to know about the property at a glance, each
// line from the same calc functions the tiles and the tax tab use.
export function propertySummaryHtml(p){
  var row = function(k, v, sub){ return v ? '<div class="ps-row"><dt>' + k + '</dt><dd>' + v + (sub ? '<small>' + sub + '</small>' : '') + '</dd></div>' : ''; };
  var value = Number(p.value) || 0;
  var hist = (p.history || []).filter(function(h){ return h && h.date; });
  var last = hist.length ? hist[hist.length - 1] : null;
  var prev = hist.length > 1 ? hist[hist.length - 2] : null;
  var valueSub = last && Math.abs((Number(last.value) || 0) - value) >= 1 ? "last recorded " + fmtCurrency0.format(Number(last.value) || 0) + " on " + fmtDate(last.date)
    : last ? "recorded " + fmtDate(last.date) + (prev ? ", " + (last.value >= prev.value ? "up " : "down ") + fmtCurrency0.format(Math.abs(last.value - prev.value)) + " since " + fmtDate(prev.date) : "") : "not recorded yet";
  var bought = p.purchasePrice != null && p.purchasePrice !== "" ? fmtCurrency0.format(Number(p.purchasePrice) || 0) + (p.purchaseDate ? " on " + fmtDate(p.purchaseDate, { year: true }) : "") : (p.purchaseDate ? fmtDate(p.purchaseDate, { year: true }) : "");
  var acq = (p.acquisitionCosts || []).reduce(function(s, c){ return s + (Number(c.amount) || 0); }, 0);
  var live = (p.loans || []).filter(function(l){ return !loanPaidOut(l); });
  var owed = live.reduce(function(s, l){ return s + loanBalance(l); }, 0);
  var offset = live.reduce(function(s, l){ return s + (Number(l.offsetBalance) || 0); }, 0);
  var loansText = live.length ? fmtCurrency0.format(owed) + " owed" + (live.length > 1 ? " across " + live.length + " loans" : "") : "";
  var loansSub = live.length ? live.map(function(l){ return (l.what || "Loan") + " " + (Number(l.rate) || 0) + "% " + (l.repaymentType === "IO" ? "interest only" : "P&I"); }).join(" · ") +
    (offset > 0 ? " · " + fmtCurrency0.format(offset) + " in offset" : "") + " · " + fmtCurrency0.format(propertyLoanRepaymentMonthly(p)) + "/mo repayments" : "";
  var rentYear = sumField(p.income || [], "yearly");
  var costsYear = sumField(p.expenses || [], "yearly");
  var owners = p.kind === "IP" ? getTaxPeople().map(function(person){ var pct = propertyOwnershipPct(p, person, getTaxPeople()); return pct ? person + " " + Math.round(pct) + "%" : ""; }).filter(Boolean).join(" · ") : "";
  var yieldGross = p.kind === "IP" && value > 0 && rentYear > 0 ? rentYear / value : null;
  // v3.114.0: a value last recorded a while ago, grown at the projection's rate — marked as an estimate.
  var est = propertyEstimate(p, localDateStr());
  if(est && est.days >= 90 && Math.abs(est.value - value) >= 1000) valueSub += " · ≈ " + fmtCurrency0.format(est.value) + " today at " + est.ratePct + "% a year (estimate)";
  return '<dl class="prop-summary">' +
    row("Value", fmtCurrency0.format(value), valueSub) +
    row("Bought", bought, acq > 0 ? fmtCurrency0.format(acq) + " in purchase costs" : "") +
    row("Land", Number(p.landValue) > 0 ? fmtCurrency0.format(Number(p.landValue)) : "", p.state || "") +
    row("Loans", loansText, loansSub) +
    (p.kind === "IP" ? row("Rent", rentYear > 0 ? fmtCurrency0.format(rentYear / 52) + "/wk" : "", yieldGross != null ? fmtPercent1.format(yieldGross) + " gross yield" : "") : "") +
    row("Costs", costsYear > 0 ? fmtCurrency0.format(costsYear) + "/yr" : "", (p.expenses || []).length + " line" + ((p.expenses || []).length === 1 ? "" : "s") + " on Income & costs") +
    row("Owners", owners, "") +
  '</dl>';
}
export function propertyTabsFor(p){
  // November 2026 (calc/propertymoney.js): every dollar for it in one place — Money.
  var t = [{ key: "overview", label: "Overview" }, { key: "money", label: "Money" }, { key: "loans", label: "Loans" }, { key: "income", label: "Income & costs" }];
  // Item 244: an investment property's Activity — everything logged for it this year.
  if(p.kind === "IP") t.push({ key: "activity", label: "Activity" }, { key: "tax", label: "Tax" }, { key: "sale", label: "Sale" });
  return t;
}
export function propertyTabShown(p){
  var k = propertyTabs[p.id];
  return propertyTabsFor(p).some(function(t){ return t.key === k; }) ? k : "overview";
}
function propTabId(p, key){ return "proptab-" + escapeAttr(p.id) + "-" + key; }
function propPanelId(p, key){ return "proppanel-" + escapeAttr(p.id) + "-" + key; }
function propertyTabBarHtml(p, tabs, current){
  // #262: real tabs — one stop in the Tab order (the selected tab), arrow keys between them (lib/tabs.js), each tied to
  // its panel.
  // November 2026 (the owner): chips that wrap, never a dropdown with Done — so not a .subnav, which lib/sectionpicker.js
  // turns into a select when its labels don't fit on one line.
  return '<div class="prop-tabs prop-chips" role="tablist" aria-label="' + escapeAttr(p.what || "Property") + ' sections">' + tabs.map(function(t){
    var on = t.key === current;
    return '<button type="button" class="prop-chip' + (on ? " active" : "") + '" role="tab" id="' + propTabId(p, t.key) + '" aria-controls="' + propPanelId(p, t.key) + '"' +
      ' aria-selected="' + on + '" tabindex="' + (on ? "0" : "-1") + '" data-prop-tab="' + escapeAttr(p.id) + '" data-tab="' + t.key + '">' + t.label + '</button>';
  }).join("") + '</div>';
}
// The Tax tab's lead: this year's rental result line by line, then each owner's share and roughly
// what it does to their tax.
export function propertyTaxTabHtml(p){
  var b = propertyTaxResultBreakdown(p);
  var people = getTaxPeople();
  var owners = people.map(function(person){
    var pct = propertyOwnershipPct(p, person, people);
    if(!pct) return "";
    var share = b.net * pct / 100;
    var rate = 0;
    try { rate = (computePersonTax(person).marginalRate || 0) + 0.02; } catch(e){ rate = 0; }
    return '<div class="ptx-row"><span>' + escapeAttr(person) + ' (' + pct + '%)</span><b>' + (share < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(share)) + '</b>' +
      '<em>' + (share < 0 ? "about " + fmtCurrency0.format(Math.abs(share) * rate) + " less tax" : share > 0 ? "about " + fmtCurrency0.format(share * rate) + " more tax" : "") + '</em></div>';
  }).join("");
  return '<div class="ptx"><div class="property-section-title">' + escapeAttr(householdYearWindow().label) + ' rental result</div>' +
    b.rows.filter(function(r){ return Math.abs(r.amount) >= 0.5; }).map(function(r){
      return '<div class="ptx-row"><span>' + r.label + '</span><b>' + (r.amount < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(r.amount)) + '</b><em></em></div>';
    }).join("") +
    '<div class="ptx-row ptx-total"><span>' + (b.net < 0 ? "Net rental loss" : "Net rental income") + '</span><b>' + (b.net < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(b.net)) + '</b><em></em></div>' +
    (owners ? '<div class="property-section-title" style="margin-top:10px">Each owner\'s share</div>' + owners : '') +
    '<p class="ledger-note" style="margin:6px 0 0">From the plan for the year; Tax → Returns has the year as lodged. The tax effect is at each person\'s marginal rate plus Medicare.</p></div>';
}
// v3.209.0 (item 241): the financial year so far as it actually went (calc/propertyactuals.js), beside the plan for
// the same days — under the plan's rental result.
export function propertyActualHtml(p, today){
  today = today || localDateStr();
  var fy = actualFyFor(householdYearWindow().end, today);
  var a = propertyYearActual(p, fy, today, state, claimItems());
  if(!a) return "";
  var money = function(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n)); };
  var rows = a.rows.filter(function(r){ return Math.abs(r.actual) >= 0.5 || Math.abs(r.plan) >= 0.5; }).map(function(r){
    // Item 243: interest as the bank charged it, as far as its statements go.
    var how = r.charged ? ' <small>' + (r.logged ? 'as charged' : 'charged to ' + escapeAttr(fmtDate(r.chargedTo)) + ', then worked out') + '</small>' : r.logged ? '' : ' <small>worked out</small>';
    return '<div class="ptx-row ptx-act"><span>' + r.label + how + '</span><b>' + money(r.actual) + '</b><b class="ptx-plan">' + money(r.plan) + '</b></div>';
  }).join("");
  var note = a.nothingLogged
    ? "Nothing logged for this property yet this year. Log its property manager statements (Overview → Log a statement), rent as it arrives, and payments against its cost lines, and this fills in."
    : "Rent and costs from what's logged: " + [
        a.statements ? a.statements + " statement" + (a.statements === 1 ? "" : "s") : "",
        a.received ? a.received + " rent payment" + (a.received === 1 ? "" : "s") + " received" : "",
        a.payments ? a.payments + " cost" + (a.payments === 1 ? "" : "s") + " paid" : "",
        a.charges ? a.charges + " loan interest charge" + (a.charges === 1 ? "" : "s") : ""
      ].filter(Boolean).join(", ") + "." + (a.charges ? " Depreciation and borrowing costs are worked out for the same days." : " Interest, depreciation and borrowing costs are worked out for the same days — import the loans' statements for the interest the bank charged.") +
      (a.wholeYear ? "" : " Plan to date is the year's plan for the " + Math.round(a.share * 100) + "% of the year gone.");
  return '<div class="ptx ptx-actual"><div class="property-section-title">' + escapeAttr(fyLabel(fy)) + (a.wholeYear ? ' as it went' : ' so far — to ' + escapeAttr(fmtDate(a.end))) + '</div>' +
    '<div class="ptx-row ptx-act ptx-act-head"><span></span><b>Actual</b><b class="ptx-plan">' + (a.wholeYear ? 'Plan' : 'Plan to date') + '</b></div>' +
    rows +
    '<div class="ptx-row ptx-act ptx-total"><span>' + (a.net < 0 ? "Net rental loss" : "Net rental income") + '</span><b>' + money(a.net) + '</b><b class="ptx-plan">' + money(a.planNet) + '</b></div>' +
    '<p class="ledger-note" style="margin:6px 0 0">' + note + '</p></div>';
}
// #261: the card's labels tied to their fields and its title-tooltip help shown under them (lib/labelfields.js) —
// the state and land value (land tax), construction cost and completion date (capital works), purchase price, a
// loan's settlement date, the PM fee. One pass over the card, so every section and loan row in it is covered.
function propertyCardHtml(p, colorIdx){
  return labelFields(propertyCardBodyHtml(p, colorIdx), "pc-" + String(p.id).replace(/[^A-Za-z0-9_-]/g, "_"));
}
function propertyCardBodyHtml(p, colorIdx){
  var equity = propertyEquityToday(p);
  var hasPmFee = p.kind === "IP";
  var pmFeePanel = hasPmFee
    ? '<div class="proj-controls prop-pmfee-panel">' +
        '<div class="proj-field" title="Applied to this property\'s Property Manager Fee expense row, worked out from its own rent — each property manager can charge a different rate"><label>PM fee % of rent</label><input type="number" min="0" max="100" step="0.1" class="prop-pmfee-percent field-control" aria-label="Property manager fee, % of rent" value="' + (Number(p.pmFee.percent) || 0) + '"></div>' +
        '<div class="proj-field"><label>+ flat $/month</label><input type="number" min="0" step="0.5" class="prop-pmfee-flat field-control" aria-label="Property manager flat fee per month" value="' + (Number(p.pmFee.flat) || 0) + '"></div>' +
      '</div>'
    : "";
  // Purely informational — the amount/frequency on each income row below is still the rate used
  // for every calculation (gearing, cash flow, projections), same as it's always been. This just
  // notes that the actual cash doesn't necessarily land on that same cadence — a weekly-quoted
  // rent is still commonly paid out as one monthly lump sum by a property manager, and that's
  // worth knowing when looking at the numbers, even though it changes nothing about them. Shown
  // unconditionally, even with no income rows yet, rather than gated on p.income.length — adding
  // the first row goes through rerenderTableFor's partial rebuild of just the row list, which
  // wouldn't retroactively reveal a panel that lives outside that container.
  // #261: drawn outside the card's labelFields pass below, so tied here too.
  var incomePaidPanel = labelFields(
    '<div class="proj-controls prop-income-paid-panel">' +
      '<div class="proj-field" title="Doesn\'t change any calculation below — the amount/frequency on each row is still the rate used for planning. This just notes when the money actually lands, e.g. a property manager batching weekly-quoted rent into one monthly payout."><label>Actually received</label><select class="prop-income-paid-freq field-control" aria-label="How often income from this property actually arrives">' + optionsHtml(PAYMENT_FREQS, p.incomePaidFreq || "Monthly") + '</select></div>' +
    '</div>', "pip-" + String(p.id).replace(/[^A-Za-z0-9_-]/g, "_"));
  var gearingBadge = "";
  var yieldBadge = "";
  var lvrBadge = "";
  var mortgageBalance = (p.loans || []).reduce(function(s, l){ return s + loanBalance(l); }, 0);
  // Unlike gearing/yield (IP-only — a PPOR has no rent to gear or yield on), LVR is meaningful for
  // any mortgaged property, so this isn't gated on p.kind. Flagged (brass/warning, same treatment
  // as negative gearing) above 80%, the threshold where a lender would charge LMI on any new
  // borrowing against this property — informational only, doesn't imply LMI is currently owed.
  var lvr = propertyLVR(p);
  if(lvr != null){
    var lb = lvrBadgeParts(p);
    lvrBadge = '<span class="gearing-badge ' + lb.cls + '" data-badge="lvr">' + escapeAttr(lb.text) + '</span>';
  }
  if(p.kind === "IP"){
    var gearing = propertyGearingAnnual(p);
    var isPositive = gearing >= 0;
    gearingBadge = '<span class="gearing-badge ' + (isPositive ? "positive" : "negative") + '" data-badge="gearing">' + (isPositive ? "Positively geared" : "Negatively geared") + '</span>';
    if(Number(p.value) > 0){
      var grossYield = sumField(p.income, "yearly") / Number(p.value);
      yieldBadge = '<span class="gearing-badge neutral" data-badge="yield-value">' + fmtPercent1.format(grossYield) + ' gross yield</span>';
    }
    var yieldOnCost = propertyYieldOnCost(p);
    if(yieldOnCost != null){
      yieldBadge += '<span class="gearing-badge neutral" data-badge="yield-cost">' + fmtPercent1.format(yieldOnCost) + ' yield on cost</span>';
    }
  }
  var usableEquity = Math.max(0, (Number(p.value) || 0) * 0.8 - mortgageBalance);
  var loanRepaymentMonthlyTotal = propertyLoanRepaymentMonthly(p);
  var capitalGain = propertyCapitalGain(p);
  var netCashFlowMonthly = p.kind === "IP" ? propertyGearingAnnual(p) / 12 : null;

  // All seven possible stat tiles, keyed so the primary row (always visible) and the "More
  // detail" row (collapsed by default) can each pull a distinct subset without duplicating any
  // tile's markup — a mobile card showing all seven flat used to be ~450px of numbers before any
  // actual editable content, the single biggest contributor to the page's mobile scroll length.
  var allTiles = {
    valuation: propertyStatTileHtml("valuation", "Valuation", fmtCurrency0.format(Number(p.value) || 0), {
      extraHtml: '<span data-out-spark="valuation">' + (sparklineHtml(p.history) || sparklinePlaceholderHtml()) + '</span>'
    }),
    netequity: propertyStatTileHtml("netequity", "Net equity", fmtCurrency0.format(equity), { emph: true }),
    mortgagebalance: propertyStatTileHtml("mortgagebalance", "Mortgage balance", fmtCurrency0.format(mortgageBalance)),
    loanrepayment: propertyStatTileHtml("loanrepayment", "Loan repayment", fmtCurrency0.format(loanRepaymentMonthlyTotal) + "/mo"),
    usableequity: propertyStatTileHtml("usableequity", "Usable equity", fmtCurrency0.format(usableEquity))
  };
  if(capitalGain){
    allTiles.capitalgain = propertyStatTileHtml("capitalgain", "Capital gain",
      (capitalGain.gain >= 0 ? "+" : "") + fmtCurrency0.format(capitalGain.gain) + ' (' + (capitalGain.gain >= 0 ? "+" : "") + fmtPercent1.format(capitalGain.pct) + ')',
      { color: capitalGain.gain >= 0 ? "var(--good-ink)" : "var(--bad-ink)" });
  }
  if(netCashFlowMonthly != null){
    allTiles.cashflow = propertyStatTileHtml("cashflow", "Net cash flow",
      (netCashFlowMonthly >= 0 ? "+" : "") + fmtCurrency0.format(netCashFlowMonthly) + '/mo',
      { color: netCashFlowMonthly < 0 ? "var(--bad-ink)" : "var(--good-ink)" });
  }
  // Third primary tile: whichever of "how this property is doing right now" is most relevant —
  // net cash flow for an IP (is it costing or earning money this month), capital gain for a PPOR
  // with a known purchase price, usable equity as the fallback when neither applies yet.
  var thirdPrimaryKey = allTiles.cashflow ? "cashflow" : (allTiles.capitalgain ? "capitalgain" : "usableequity");
  var primaryKeys = ["valuation", "netequity", thirdPrimaryKey];
  var primaryTiles = primaryKeys.map(function(k){ return allTiles[k]; }).join("");
  var moreTiles = Object.keys(allTiles).filter(function(k){ return primaryKeys.indexOf(k) === -1; }).map(function(k){ return allTiles[k]; }).join("");

  var allSectionsCollapsed = PROPERTY_SECTION_KEYS.every(function(k){ return !!(p.sectionsCollapsed && p.sectionsCollapsed[k]); });
  var tabs = propertyTabsFor(p);
  var current = propertyTabShown(p);
  var panel = function(key, html){ return '<div class="prop-tab-panel" data-prop-panel="' + key + '" id="' + propPanelId(p, key) + '" aria-labelledby="' + propTabId(p, key) + '"' +
    (key === current ? "" : " hidden") + ' role="tabpanel">' + html + '</div>'; };

  var editing = !!propertyEditing[p.id];
  return '<div class="property-card series-color-' + (colorIdx % 8) + (editing ? " is-editing" : "") + '" data-error-scope="' + escapeAttr(p.what || 'Property') + '" data-property-id="' + escapeAttr(p.id) + '" id="property-card-' + escapeAttr(p.id) + '">' + errorSummaryLiveHtml() +
    '<div class="property-card-head">' +
      '<h3 class="prop-read"><span class="prop-name">' + (p.id ? detailLinkHtml("property", p.id, p.what || "Property") : escapeAttr(p.what || "Property")) + '</span><span class="prop-kind-pill">' + (p.kind === "IP" ? "Investment" : "Home") + '</span></h3>' +
      '<h3 class="prop-edit"><input type="text" class="prop-what inline-name" value="' + escapeAttr(p.what) + '" aria-label="Property name">' +
      '<select class="prop-kind" aria-label="Property kind">' + optionsHtml(["IP", "PPOR"], p.kind) + '</select></h3>' +
      '<button type="button" class="btn btn-danger btn-sm row-del property-del-btn" data-property-del="' + escapeAttr(p.id) + '" aria-label="Delete property">✕</button>' +
    '</div>' +
    '<div class="property-figures" data-property-help="figures">' +
    '<h4 class="section-title">Figures</h4>' +
    '<div class="help ledger-note" data-property-figures-explanations>' + propertyFiguresExplanationHtml(p) + '</div>' +
    (lvrBadge || gearingBadge || yieldBadge ? '<div class="property-card-badges">' + lvrBadge + gearingBadge + yieldBadge + '</div>' : '') +
    '<div class="calc-outputs">' + primaryTiles + '</div>' +
    // v3.34.1: More detail and Expand/Collapse all share one row — the button had a row of its own,
    // right-aligned under an empty stretch, between the tiles and the first section.
    '<div class="property-card-tools">' +
      (moreTiles ? '<details class="tax-advanced m-more-options property-stats-more"><summary>More detail</summary><div class="calc-outputs" style="margin-top:10px">' + moreTiles + '</div></details>' : '<span></span>') +
      '<button type="button" class="btn btn-ghost btn-sm property-collapse-btn" data-prop-collapse-toggle="' + escapeAttr(p.id) + '">' + (allSectionsCollapsed ? "Expand all" : "Collapse all") + '</button>' +
    '</div>' +
    '</div>' +
    propertyTabBarHtml(p, tabs, current) +
    panel("overview", '<div class="prop-read">' + propertySummaryHtml(p) + statementLineHtml(p) +
      '<button type="button" class="btn btn-sm" data-prop-edit="' + escapeAttr(p.id) + '">Edit details</button></div>' +
      '<div class="prop-edit"><div class="prop-edit-bar"><button type="button" class="btn btn-sm" data-prop-edit-done="' + escapeAttr(p.id) + '">Done</button></div>' +
      propertySectionHtml(p, "value",
      '<div class="property-section-title">Value &amp; purchase</div>',
      valuePurchaseHtml(p)) +
    acquisitionCostsSectionHtml(p)  +
    (p.kind === "IP" ? ownershipSectionHtml(p) : "") + '</div>') +
    panel("money", propertyMoneyHtml(p, state)) +
    panel("loans", propertySectionHtml(p, "loans",
      '<div class="property-section-title">Loans</div>',
      '<div class="m-card" id="propLoanRows_' + escapeAttr(p.id) + '">' + modernLoanListHtml(p) + '</div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-loan-add="' + escapeAttr(p.id) + '">+ Add loan</button>' +
      '<div data-fixed-panel="' + escapeAttr(p.id) + '">' + fixedExpiryHtml(p) + '</div>') +
    ((p.loans || []).length ? propertySectionHtml(p, "strategy",
      '<div class="property-section-title">Loan strategy</div>',
      '<div class="ls-wrap" data-strategy-property="' + escapeAttr(p.id) + '">' + loanStrategyHtml(p) + '</div>') : "")) +
    panel("income", (p.kind === "IP" ? '<div data-rent-panel="' + escapeAttr(p.id) + '">' + rentPanelHtml(p) + '</div>' : '') + propertySectionHtml(p, "income",
      '<div class="property-section-title">Income</div>',
      incomePaidPanel +
      '<div class="m-card"><div class="m-rows" id="propIncomeRows_' + escapeAttr(p.id) + '">' + modernPropListHtml(p.income, "propinc:" + p.id, false) + '</div></div>' +
      '<button type="button" class="btn btn-sm btn-ghost group-add-btn" data-add="propinc:' + escapeAttr(p.id) + '">+ Add income</button>') +
    propertySectionHtml(p, "expenses",
      '<div class="property-section-title">Expenses</div>',
      pmFeePanel +
      '<div class="m-card"><div class="m-rows" id="propExpRows_' + escapeAttr(p.id) + '">' + modernPropListHtml(p.expenses, "propexp:" + p.id, true) + '</div></div>' +
      '<button type="button" class="btn btn-sm btn-ghost group-add-btn" data-add="propexp:' + escapeAttr(p.id) + '">+ Add expense</button>' +
      (p.kind === "IP" ? claimedHereHtml(p) : ""))) +
    (p.kind === "IP" ? panel("activity", propertyActivityHtml(p)) : "") +
    (p.kind === "IP" ? panel("tax", propertyTaxTabHtml(p) + propertyActualHtml(p) + (p.kind === "IP" ? depreciationSectionHtml(p) : "")) : "") +
    (p.kind === "IP" ? panel("sale", (p.kind === "IP" ? propertySectionHtml(p, "sale",
      '<div class="property-section-title">If you sold</div>',
      '<div class="sale-body" data-sale-property="' + escapeAttr(p.id) + '">' + saleWhatIfHtml(p, saleWhatIfData(p)) + '</div>') : "")) : "") +
  '</div>';
}
// Budget lines paid from the household budget but claimed against this property (v3.45.0). They're
// on its rental schedule and in its tax result, not in its cash flow — this says so, so the card's
// figures don't look like they've lost a cost.
export function claimedHereHtml(p, items){
  var lines = propertyClaimLines(p.id, items);
  if(!lines.length) return "";
  var total = lines.reduce(function(s, i){ return s + rowDeductionAnnual(i); }, 0);
  return '<p class="ledger-note prop-claimed-here" style="margin:10px 0 0">Also claimed here from your budget: ' +
    lines.map(function(i){ return '<b>' + escapeAttr(i.what || "Line") + '</b> ' + fmtCurrency0.format(rowDeductionAnnual(i)) + '/yr'; }).join(", ") +
    (lines.length > 1 ? ' (' + fmtCurrency0.format(total) + ' in all)' : '') +
    ' — on the rental schedule and in this property\'s tax result, paid from the household budget.</p>';
}
export function setSaleWhatIfField(p, field, value){
  if(!p.saleWhatIf || typeof p.saleWhatIf !== "object") p.saleWhatIf = {};
  if(value === "" || value == null) delete p.saleWhatIf[field];
  else p.saleWhatIf[field] = field === "date" ? value : Number(value);
  persist();
}
// Re-renders just the section body, so typing in one field doesn't rebuild the card.
export function patchSaleWhatIf(p){
  var el = document.querySelector('[data-sale-property="' + p.id + '"]');
  if(!el) return;
  var focused = document.activeElement && el.contains(document.activeElement) ? document.activeElement.getAttribute("data-sale-field") : null;
  el.innerHTML = saleWhatIfHtml(p, saleWhatIfData(p));
  if(focused){ var f = el.querySelector('[data-sale-field="' + focused + '"]'); if(f) f.focus(); }
}

// Session-only (not persisted) — mirrors modernIncomeRowOpen/modernSharedRowOpen, shared across
// every property's income and expense lists (the section string, e.g. "propexp:<id>", already
// makes each property's keys unique within this one map).
export var modernPropRowOpen = {};
function modernPropListHtml(items, section, showClass){
  // An expense row gets the Category field an income row doesn't: an IP's costs are budget lines
  // on the Expenses page now, and they'd be the only ones you couldn't categorise from the page
  // that owns them. Passed off state.categories so both ends offer the same list.
  var opts = { fieldScope:"property", showClass: showClass, showLog: true };
  if(showClass) opts.categories = state.categories;
  return items.map(function(item, i){ return modernPlainRowHtml(item, i, section, modernPropRowOpen, opts); }).join("");
}
// Rebuilds just one property's income or expense list in place — used by rerenderTableFor so
// that, in modern mode, editing a property's rent (which auto-recalculates its Property Manager
// Fee expense row) only touches the expense list's own container, not the whole Properties page
// — the income row the user is actively typing into lives in a separate container and is never
// torn down mid-edit.
export function renderPropListModern(propId, section, items, showClass){
  var container = document.getElementById((showClass ? "propExpRows_" : "propIncomeRows_") + propId);
  if(container) container.innerHTML = modernPropListHtml(items, section, showClass);
}

// ---------------- Portfolio-wide overview (stat tiles, equity/debt bar, compare list) ----------------
// Reuses the same tax-waterfall-bar/-legend component assets.js's own Allocation panel already
// built (colored proportional bar + a legend row per segment) — same visual language, just two
// segments (Equity vs Debt) instead of asset categories.
function propertiesEquityDebtBarHtml(){
  var segs = [
    { key: "Equity", value: propertiesTotalEquityToday(), colorClass: "series-color-2" },
    { key: "Debt", value: propertiesTotalMortgageBalance(), colorClass: "series-color-0" }
  ];
  var visible = segs.filter(function(s){ return s.value > 0; });
  if(!visible.length) return '<p class="ledger-note section-empty" style="margin:0">Add a property to see this.</p>';
  var whole = visible.reduce(function(s, x){ return s + x.value; }, 0);
  var bar = visible.map(function(s){
    var label = s.key + ': ' + fmtCurrency0.format(s.value) + ' (' + fmtPercent1.format(whole > 0 ? s.value / whole : 0) + ')';
    return '<div class="tax-waterfall-seg ' + s.colorClass + '" style="flex:' + s.value + ' 1 0%"' + figureAttrs(label) + '></div>';
  }).join("");
  var legend = visible.map(function(s){
    return '<div class="tax-waterfall-item"><span class="proj-swatch ' + s.colorClass + '"></span><div class="tax-waterfall-item-text"><span class="tax-waterfall-item-label">' + s.key + '</span><span class="tax-waterfall-item-value">' + fmtCurrency0.format(s.value) + '</span></div></div>';
  }).join("");
  return '<div class="tax-waterfall-bar">' + bar + '</div><div class="tax-waterfall-legend">' + legend + '</div>';
}
import { propertyReturns } from "../calc/assetreports.js";

export function propertyComparisonHtml(shock, today=localDateStr()){
  const rentals=state.properties.filter(p=>p.kind==="IP");
  const people=getTaxPeople();
  const taxes=people.map(name=>computePersonTax(name));
  const rates=people.map((name,i)=>[name,taxes[i].marginalRate+.02]);
  const rateOf=p=>rates.reduce((sum,[name,rate])=>sum+rate*propertyOwnershipPct(p,name,people)/100,0);
  const rows=propertyReturns(rentals,{today,rateOf}).map((row,i)=>{
    const p=rentals[i];
    const total=propertyOwnershipTotal(p);
    const interest=(p.loans || []).reduce((sum,l)=>l.endedOn || loanPaidOut(l,today)?sum:
      sum+Math.max(0,loanBalance(l,today)-Math.max(0,Number(l.offsetBalance)||0))*shock/100,0);
    const owned=people.reduce((sum,name)=>sum+propertyOwnershipPct(p,name,people),0);
    const assigned=total!=null && Math.abs(total-100)<.01 && Math.abs(owned-100)<.01;
    const owners=people.map((name,index)=>({name,pct:propertyOwnershipPct(p,name,people),taxable:taxes[index].taxable})).filter(o=>o.pct>0);
    const hold=assigned && holdOneYear(p,today,owners,Number(state.projection.propertyAppreciationRate),row.afterTax);
    return {...row,interest,assigned,hold};
  }).sort((a,b)=>a.afterRepay-b.afterRepay);
  const monthly=n=>fmtCurrency0.format(n/12);
  return '<p class="work-note">Monthly plan, lowest cash flow first. Across rentals, '+monthly(rows.reduce((a,r)=>a+r.afterRepay,0))+
    ' after repayments. Extra interest at +'+shock+' percentage points is '+monthly(rows.reduce((a,r)=>a+r.interest,0))+' a month.</p>'+
    rows.map(r=>'<article><h3>'+escapeAttr(r.name)+'</h3><div class="work-metrics">'+
      [["After repayments",monthly(r.afterRepay)],["Est. after tax",r.assigned?monthly(r.afterTax):"Check owners"],
       ["Net yield before debt",r.netYield==null?"—":(100*r.netYield).toFixed(2)+"%"],["Extra interest",monthly(r.interest)]]
        .map(([k,v])=>'<span>'+k+'<b>'+v+'</b></span>').join("")+'</div>'+
      '<details class="work-fold"><summary>Sell now or hold one year</summary>'+
      (r.hold?'<div class="work-metrics">'+[["Sell now after tax",r.hold.now],["Sale next year",r.hold.later],["Plus rental cash flow",r.afterTax],["Hold total",r.hold.held]]
        .map(([label,value])=>'<span>'+label+'<b>'+fmtCurrency0.format(value)+'</b></span>').join("")+'</div>'+
        '<p>Holding leaves '+fmtCurrency0.format(Math.abs(r.hold.delta))+(r.hold.delta<0?" less":r.hold.delta>0?" more":" difference")+'.</p>'+
        '<p class="work-note">Uses today’s property value, '+Number(state.projection.propertyAppreciationRate)+'% growth, '+r.hold.agentPct+'% agent fees plus '+fmtCurrency0.format(r.hold.otherCosts)+
        '. Includes estimated sale tax and loan payouts. Holds income, costs and rates steady. No reinvestment return or rate shock. Offset cash stays separate.</p>':
        '<p class="work-note">Check purchase date, cost, value and ownership before comparing.</p>')+'</details>'+
      '<button type="button" class="link-btn work-link" data-property-jump="'+escapeAttr(r.id)+'" data-section-key="tax">Review tax and ownership</button></article>').join("")+
    '<p class="work-note">Tax uses each owner’s marginal rate plus 2% Medicare levy. Extra interest is before tax, assuming all loans reprice with today’s balances and offsets. Repayments may change differently.</p>';
}

function propertyOverview(){
  const root=document.getElementById("propertyOverview");
  if(!root) return;
  const loans=[];
  const today=localDateStr();
  const gross=state.properties.reduce((sum,p)=>sum+Math.max(0,Number(p.value)||0),0);
  const assets=totalAssetsValue()+gross;
  const equity = state.properties.reduce((sum,p)=>sum+propertyEquityToday(p),0);
  const cards=state.properties.map(p=>{
    const live=(p.loans || []).filter(l=>!loanPaidOut(l) && !l.endedOn);
    const debt=live.reduce((s,l)=>s+loanBalance(l),0);
    const avoided=live.reduce((s,l)=>s+Math.min(loanBalance(l),Number(l.offsetBalance)||0)*loanRateOn(l,today)/100,0);
    const expiry=live.map(l=>fixedRateView(l,today)).filter(Boolean).sort((a,b)=>a.fixedUntil.localeCompare(b.fixedUntil))[0];
    live.forEach(l=>loans.push({p,l}));
    return '<article data-property-snapshot="'+escapeAttr(p.id)+'"><h3>'+escapeAttr(p.what || "Property")+'</h3><div class="work-metrics">'+
      [["Value",p.value],["Equity incl. offset",propertyEquityToday(p)],["Loans",debt],["Net / month",propertyGearingAnnual(p)/12],["Offset saving / yr",avoided]]
      .map(([k,v])=>'<span>'+k+'<b>'+fmtCurrency0.format(Number(v)||0)+'</b></span>').join("")+
      '<span>Rates<b>'+(live.map(l=>loanRateOn(l,today)+"%").join(" · ") || "—")+'</b></span></div>'+
      (expiry?'<p class="work-note">Next fixed term ends '+escapeAttr(fmtDate(expiry.fixedUntil,{year:true}))+' · estimated repayment change '+fmtCurrency0.format(expiry.change)+'/mo</p>':"")+
      '<details class="work-fold"><summary>Review holding costs and sale proceeds</summary><form class="planning-fields" data-hold="'+escapeAttr(p.id)+'">'+
      [["premium","Current insurance / year"],["renewal","Renewal quote / year"],["maintenance","Extra maintenance reserve / year"],["selling","Selling costs"]]
        .map(([key,label])=>'<label>'+escapeAttr(label)+' ($)<input type="number" inputmode="decimal" class="field-control" name="'+key+'" min="0" step=".01" value="0" required></label>').join("")+
      '<label>Weekly rent change ($)<input type="number" inputmode="decimal" class="field-control" name="rent" value="0" step=".01" required></label>'+
      '<button type="submit" class="btn btn-sm">Review estimates</button><output aria-live="polite"></output></form>'+
      '<p class="work-note">Uses current value and outstanding debt. Excludes offset cash, tax, growth and vacancy. Enter only changes to the current plan.</p></details>'+
      '<nav class="property-shortcuts" aria-label="Open a property section">'+propertyTabsFor(p).filter(t=>t.key!=="overview").map(t=>
        '<button class="btn btn-sm" type="button" data-property-jump="'+escapeAttr(p.id)+'" data-section-key="'+t.key+'">'+t.label+'</button>').join("")+'</nav>'+
      '<button type="button" class="link-btn work-link" data-property-jump="'+escapeAttr(p.id)+'">Manage property</button></article>';
  }).join("");
  const picker=state.properties.length>1?'<label class="work-filter">Show property<select class="field-control" data-pick-property>'+
    '<option value="">All properties</option>'+state.properties.map(p=>'<option value="'+escapeAttr(p.id)+'">'+escapeAttr(p.what || "Property")+'</option>').join("")+'</select></label>':'';
  root.innerHTML='<details class="work-fold" id="refinanceCheck"><summary>Refinance break-even</summary>'+
    (loans.length?'<form class="planning-fields" data-refinance><label>Loan<select class="field-control" name="loan">'+
      loans.map(({p,l})=>'<option value="'+escapeAttr(l.id)+'">'+escapeAttr(p.what+" · "+(l.what || "Loan"))+' · '+loanRateOn(l,today)+'%</option>').join("")+
      '</select></label><label>New rate (%)<input class="field-control" type="number" inputmode="decimal" min="0" step=".01" required name="rate"></label>'+
      '<label>Switching costs ($)<input class="field-control" type="number" inputmode="decimal" min="0" step=".01" value="0" required name="fees"></label>'+
      '<button class="btn btn-sm" type="submit">Compare rates</button><output aria-live="polite"></output></form>'+
      '<p class="work-note">Before tax, using today’s balance and the same offset. Excludes future rate changes, repayments and ongoing fee differences.</p>':
      '<p>Add a loan to compare rates.</p>')+'</details>'+(cards?'<details class="work-fold"><summary>Property overview · '+state.properties.length+'<small class="property-equity">Equity incl. offsets · '+fmtCurrency0.format(equity)+'</small></summary>'+
      (assets>0?'<p class="work-note">Direct property · '+(100*gross/assets).toFixed(1)+'% of recorded property and other asset values before debt, excluding separate loan offsets.</p>':"")+picker+cards+
      '<p class="work-note">Offset saving assumes the balance and rate stay constant for a year. Cash flow includes recorded expenses and repayments.</p></details>':'');
  if(state.properties.some(p=>p.kind==="IP")) root.insertAdjacentHTML("beforeend",
    '<details class="work-fold" data-compare-rentals><summary>Compare rentals</summary>'+
    '<label class="work-filter">Rate increase<select class="field-control" data-rental-shock>'+
    '<option value="1">1 percentage point</option><option value="2" selected>2 percentage points</option><option value="3">3 percentage points</option></select></label>'+
    '<div aria-live="polite" data-rental-results></div></details>');
}

export function renderPropertiesSummary(){
  propertyOverview();
  var summary = document.getElementById("propertiesSummary");
  if(summary) summary.hidden = !state.properties.length;
  var fold = document.getElementById("propertyPortfolioFold");
  if(fold) fold.classList.toggle("mobile-fold-empty", !state.properties.length);
  var listValue = document.getElementById("propertiesListValue");
  if(listValue) listValue.hidden = !state.properties.length;
  var listTotal = document.getElementById("propertiesListTotal");
  if(listTotal) listTotal.textContent = fmtCurrency0.format(propertiesTotalValue());
  var statsEl = document.getElementById("propertiesSummaryStats");
  if(statsEl){
    if(!state.properties.length){
      statsEl.innerHTML = "";
    } else {
      var netCashFlow = propertiesNetCashFlowMonthly();
      var weightedYield = propertiesWeightedGrossYield();
      statsEl.innerHTML =
        '<div class="stat-tile"><span>Total value</span><b>' + fmtCurrency0.format(propertiesTotalValue()) + '</b><small>across ' + state.properties.length + ' propert' + (state.properties.length === 1 ? "y" : "ies") + '</small></div>' +
        '<div class="stat-tile"><span>Total equity</span><b>' + fmtCurrency0.format(propertiesTotalEquityToday()) + '</b><small>' + (propertiesOffsetTotal() > 0 ? "incl. " + fmtCurrency0.format(propertiesOffsetTotal()) + " in offset" : "value less loans") + '</small></div>' +
        '<div class="stat-tile"><span>Total mortgage</span><b>' + fmtCurrency0.format(propertiesTotalMortgageBalance()) + '</b><small>across every loan</small></div>' +
        '<div class="stat-tile"><span>Net cash flow</span><b style="color:' + (netCashFlow < 0 ? "var(--bad-ink)" : "var(--good-ink)") + '">' + (netCashFlow >= 0 ? "+" : "") + fmtCurrency0.format(netCashFlow) + '/mo</b><small>investment properties</small></div>' +
        '<div class="stat-tile"><span>Avg gross yield</span><b>' + (weightedYield != null ? fmtPercent1.format(weightedYield) : "—") + '</b><small>investment properties</small></div>';
    }
  }
  var barEl = document.getElementById("propertiesEquityDebtBar");
  if(barEl) barEl.innerHTML = propertiesEquityDebtBarHtml();
}

// "Total property value over time" — the properties-only counterpart to Assets' Net worth over
// time chart (renderPortfolioHistoryChart), same reconstruction approach: at each date any
// property was logged on, take every property's most-recent logged value at-or-before that date
// (falling back to its current value only on today's synthetic point, for a property that's
// never been logged). Deliberately gross value, not net of loans — the Equity vs debt bar above
// already covers the net point-in-time view; this tracks the honestly-available time series
// (property.history[] snapshots), which is only ever a value log, not a loan-balance log.
export function renderPropertiesValueHistoryChart(){
  var container = document.getElementById("propertiesValueHistoryPanel");
  if(!container) return;
  var dateSet = {};
  state.properties.forEach(function(p){ (p.history || []).forEach(function(h){ dateSet[h.date] = true; }); });
  var dates = Object.keys(dateSet).sort();
  var today = localDateStr();
  if(dates.indexOf(today) === -1) dates.push(today);

  if(dates.length < 2){
    container.innerHTML = '<p class="section-empty" style="color:var(--ink-soft);font-size:var(--fs-sm);margin:0">Log a value for at least one property (the "Log" button under Property value) on two occasions to start tracking total property value over time.</p>';
    return;
  }

  function valueAtDate(history, currentValue, d){
    if(!history || !history.length) return d === today ? (Number(currentValue) || 0) : 0;
    var atOrBefore = history.filter(function(h){ return h.date <= d; });
    if(!atOrBefore.length) return 0;
    return atOrBefore[atOrBefore.length - 1].value;
  }
  var points = dates.map(function(d){
    var total = state.properties.reduce(function(s, p){ return s + valueAtDate(p.history, p.value, d); }, 0);
    return { x: new Date(d + "T00:00:00").getTime(), y: total, dateLabel: d };
  });

  container.innerHTML = "";
  var chartDiv = document.createElement("div");
  container.appendChild(chartDiv);
  renderLineChart(chartDiv, [{ label: "Total property value", colorClass: "series-color-1", points: points }], {
    height: 220,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: dateAxisFormat(points),
    xTickCount: Math.min(7, Math.max(2, dates.length)),
    ariaLabel: "Total property value over time",
    baseline: "auto",
    // Logged valuations, so held until the next one — a diagonal between two revaluations draws a
    // house appreciating day by day, which is not something anybody measured.
    stepped: true,
    alwaysLegend: false
  });
}

// A compact comparison row per property (value/equity/yield) that doubles as jump-nav to its
// card below — only worth showing once there's actually more than one property to compare/jump
// between; a single property has nowhere to jump to and nothing to compare against.
function propertiesCompareListHtml(){
  if(state.properties.length < 2) return "";
  var rows = state.properties.map(function(p, idx){
    var equity = propertyEquityToday(p);
    var yieldOnCost = p.kind === "IP" && Number(p.value) > 0 ? sumField(p.income, "yearly") / Number(p.value) : null;
    return '<button type="button" class="property-compare-row series-color-' + (idx % 8) + '" data-jump-property="' + escapeAttr(p.id) + '">' +
      '<span class="m-row-dot series-color-' + (idx % 8) + '" aria-hidden="true"></span>' +
      '<span class="property-compare-name">' + escapeAttr(p.what) + '</span>' +
      '<span class="property-compare-stat">' + fmtCurrency0.format(Number(p.value) || 0) + '</span>' +
      '<span class="property-compare-stat">' + fmtCurrency0.format(equity) + ' equity</span>' +
      (yieldOnCost != null ? '<span class="property-compare-stat">' + fmtPercent1.format(yieldOnCost) + ' yield</span>' : '') +
    '</button>';
  }).join("");
  return '<div class="property-compare-list">' + rows + '</div>';
}

export function renderProperties(){ return keepUi(drawProperties); }
function drawProperties(){
  var container = document.getElementById("propertiesBody");
  if(!container) return;
  var helpOpen = Array.from(container.querySelectorAll('[data-property-help] [data-help-toggle][aria-expanded="true"]')).map(function(el){
    return { property: el.closest('[data-property-id]').getAttribute('data-property-id'), section: el.closest('[data-property-help]').getAttribute('data-property-help') };
  });
  // A home being bought has its own card above (buying.js): with one, there's no "No properties yet" under it.
  container.innerHTML = state.properties.length
    ? state.properties.map(function(p, idx){ return propertyCardHtml(p, idx); }).join("")
    : (state.purchases || []).length ? "" : emptyStateHtml("No properties yet — add one to start tracking its value, loans, and (for an investment property) rent and expenses.", { add: "#addPropertyBtn", label: "+ Add property" });
  decorateHelp(container);
  helpOpen.forEach(function(open){
    var btn = container.querySelector('[data-property-id="' + CSS.escape(open.property) + '"] [data-property-help="' + CSS.escape(open.section) + '"] [data-help-toggle]');
    if(btn){ btn.classList.add("help-open"); btn.setAttribute("aria-expanded", "true"); }
  });
  renderPropertyExpensesSummary();
  renderPropertiesSummary();
  renderPropertiesValueHistoryChart();
  var compareEl = document.getElementById("propertiesCompareList");
  if(compareEl) compareEl.innerHTML = propertiesCompareListHtml();
}

export function patchPropertyCardComputed(property){
  var card = document.querySelector('.property-card[data-property-id="' + CSS.escape(property.id) + '"]');
  if(!card) return;
  var equity = propertyEquityToday(property);
  var mortgageBalance = (property.loans || []).reduce(function(s, l){ return s + loanBalance(l); }, 0);
  var setOut = function(key, text, color){
    var el = card.querySelector('[data-out="' + key + '"]');
    if(el){ el.textContent = text; if(color) el.style.color = color; }
  };
  setOut("valuation", fmtCurrency0.format(Number(property.value) || 0));
  var vpNow = card.querySelector("[data-vp-now]");
  if(vpNow) vpNow.innerHTML = storyNowHtml(property);
  setOut("mortgagebalance", fmtCurrency0.format(mortgageBalance));
  setOut("loanrepayment", fmtCurrency0.format(propertyLoanRepaymentMonthly(property)) + "/mo");
  setOut("netequity", fmtCurrency0.format(equity));
  setOut("usableequity", fmtCurrency0.format(Math.max(0, (Number(property.value) || 0) * 0.8 - mortgageBalance)));
  if(property.kind === "IP"){
    var netCashFlowMonthly = propertyGearingAnnual(property) / 12;
    setOut("cashflow", (netCashFlowMonthly >= 0 ? "+" : "") + fmtCurrency0.format(netCashFlowMonthly), netCashFlowMonthly < 0 ? "var(--bad-ink)" : "var(--good-ink)");
  }
  (property.loans || []).forEach(function(loan, li){
    var row = card.querySelector('[data-loan-index="' + li + '"]');
    if(!row) return;
    var disp = loanRepaymentDisplay(loan);
    var suffix = PAYMENT_FREQ_SUFFIX[disp.freq] || "/mo";
    var note = row.querySelector(".loan-repayment-cell .computed-note");
    if(note) note.textContent = fmtCurrency0.format(disp.amount) + suffix;
    var headlineAmt = row.querySelector('[data-computed="amt"]');
    if(headlineAmt) headlineAmt.textContent = fmtCurrency2.format(disp.amount) + suffix;
    var sub = row.querySelector('[data-computed="sub"]');
    if(sub){
      var rateDisplay = Math.round((Number(loan.rate) || 0) * 100) / 100;
      sub.textContent = (loanPaidOut(loan) ? "paid out " + loan.endedOn + " · " : "") + fmtCurrency0.format(Number(loan.balance) || 0) + " balance · " + rateDisplay + "% · " + loan.repaymentType + " · paid " + disp.freq.toLowerCase() + (loan.repaymentMode === "manual" ? " (manual)" : "") + bankSubText(loan);
    }
  });
  var loanBarWrap = card.querySelector('#propLoanRows_' + CSS.escape(property.id) + ' [data-comp-bar]');
  if(loanBarWrap) loanBarWrap.outerHTML = modernLoanCompBarHtml(loanRowMeta(property));
  var gearBadge = card.querySelector('[data-badge="gearing"]');
  if(gearBadge && property.kind === "IP"){
    var gearing = propertyGearingAnnual(property);
    var isPositive = gearing >= 0;
    gearBadge.className = "gearing-badge " + (isPositive ? "positive" : "negative");
    gearBadge.textContent = isPositive ? "Positively geared" : "Negatively geared";
  }
  var lvrBadgeOut = card.querySelector('[data-badge="lvr"]');
  if(lvrBadgeOut){
    if(propertyLVR(property) != null){
      var lbNow = lvrBadgeParts(property);
      lvrBadgeOut.className = "gearing-badge " + lbNow.cls;
      lvrBadgeOut.textContent = lbNow.text;
    }
  }
  var yieldBadge = card.querySelector('[data-badge="yield-value"]');
  if(yieldBadge && property.kind === "IP" && Number(property.value) > 0){
    var grossYield = sumField(property.income, "yearly") / Number(property.value);
    yieldBadge.textContent = fmtPercent1.format(grossYield) + " gross yield";
  }
  var yieldCostBadge = card.querySelector('[data-badge="yield-cost"]');
  if(yieldCostBadge && property.kind === "IP"){
    var yieldOnCost = propertyYieldOnCost(property);
    if(yieldOnCost != null) yieldCostBadge.textContent = fmtPercent1.format(yieldOnCost) + " yield on cost";
  }
  var capitalGainOut = card.querySelector('[data-out="capitalgain"]');
  if(capitalGainOut){
    var capitalGain = propertyCapitalGain(property);
    if(capitalGain){
      capitalGainOut.textContent = (capitalGain.gain >= 0 ? "+" : "") + fmtCurrency0.format(capitalGain.gain) + " (" + (capitalGain.gain >= 0 ? "+" : "") + fmtPercent1.format(capitalGain.pct) + ")";
      capitalGainOut.style.color = capitalGain.gain >= 0 ? "var(--good-ink)" : "var(--bad-ink)";
    }
  }
  var explanation = card.querySelector('[data-property-figures-explanations]');
  if(explanation) explanation.innerHTML = propertyFiguresExplanationHtml(property);
  var acqCostsTotalOut = card.querySelector('[data-out="acqcoststotal"]');
  if(acqCostsTotalOut){
    var acqTotal = (property.acquisitionCosts || []).reduce(function(s, c){ return s + (Number(c.amount) || 0); }, 0);
    acqCostsTotalOut.textContent = acqTotal > 0 ? "— " + fmtCurrency0.format(acqTotal) + " total" : "";
  }
  renderPropertyExpensesSummary();
  renderPropertiesSummary();
  var compareEl = document.getElementById("propertiesCompareList");
  if(compareEl) compareEl.innerHTML = propertiesCompareListHtml();
}

export function logPropertySnapshot(id){
  var property = state.properties.find(function(p){ return p.id === id; });
  if(!property) return;
  var num = Number(property.value) || 0;
  if(!Array.isArray(property.history)) property.history = [];
  var dateStr = appendHistorySnapshot(property.history, num);
  renderProperties();
  renderProjectionOutputs();
  persist();
  showToast("Logged " + fmtCurrency0.format(num) + " for " + property.what + " (" + dateStr + ")");
}

// Moves one acquisition cost onto a loan's borrowing costs (v3.28.0). Goes to the only loan, or the
// first one with an earlier settlement date when there are several — the toast names it, and undo
// puts everything back. A loan with no settlement date takes the purchase date, which is when the
// loan was almost always drawn; the five-year spread can't start without one.
export function moveAcquisitionCostToLoan(p, index){
  var cost = (p.acquisitionCosts || [])[index];
  var loans = p.loans || [];
  if(!cost || !loans.length) return null;
  var loan = loans.slice().sort(function(a, b){ return (a.settlementDate || "9999").localeCompare(b.settlementDate || "9999"); })[0];
  var bill = (p.purchaseBills || []).find(b => b.costRecord?.type === "acquisition" && b.costRecord.id === cost.id);
  var costRecord = bill?.costRecord;
  var before = { costs: p.acquisitionCosts.slice(), borrowing: Number(loan.borrowingCosts) || 0, settled: loan.settlementDate || "" };
  p.acquisitionCosts.splice(index, 1);
  loan.borrowingCosts = Math.round(((Number(loan.borrowingCosts) || 0) + (Number(cost.amount) || 0)) * 100) / 100;
  if(bill) bill.costRecord = { type:"loan", id:loan.id, includedAmount:Math.round((Number(cost.amount) || 0) * 100) / 100 };
  if(!loan.settlementDate && p.purchaseDate) loan.settlementDate = p.purchaseDate;
  return {
    cost: cost, loan: loan,
    undo: function(){
      p.acquisitionCosts = before.costs;
      loan.borrowingCosts = before.borrowing;
      loan.settlementDate = before.settled;
      if(bill) bill.costRecord = costRecord;
    }
  };
}
