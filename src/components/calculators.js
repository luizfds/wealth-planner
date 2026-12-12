// ---------------- Calculators (v3.189.0, item 220) ----------------
//
// A page of its own (avatar menu → Calculators): stamp duty, LMI, a loan's repayments and what a lender
// might lend (calc/calculators.js), and — when a scenario's page opens it — that scenario's purchase and
// invest calculators, working on its draft. The scenario's page then shows just what they come to.

import { state } from "../state.js";
import { isDraftKey, DRAFT_PREFIX, buyInvestChanged } from "../calc/scenariodraft.js";
import { stampDutyFigures, lmiFigures, repaymentFigures, borrowingPower } from "../calc/calculators.js";
import { recalcPurchase } from "../calc/property.js";
import { currentScenario } from "../calc/engine.js";
import { scenarioIncomeMonthly, getTaxPeople } from "../calc/tax.js";
import { livingFloor, assessedLiving, RENT_COUNTED } from "../calc/salecgt.js";
import { ipProperties, ipExpensesMonthly, ipLoansMonthly } from "../calc/property.js";
import { scenarioSharedItems } from "../calc/scenariochanges.js";
import { sumField } from "../calc/ledger.js";
import { PURCHASE_STATE_CODES } from "../constants.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { formatMoney, switchHtml } from "../lib/field.js";

function money(n){ return n == null ? "—" : (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Number(n) || 0)); }

// Which scenario (its draft key, and its name) the page is working on, if a scenario's page opened it.
export var calcFor = { key: null, name: null };
// Session only: what's typed into the standalone calculators. `other` starts null (not 0) so the
// prefill below can fill it — see householdDefaults.
export var calcQ = { sd: { state: "NSW", price: 750000, fhb: "no", manualDuty: null }, lmi: { price: 750000, deposit: 10 },
  rep: { loan: 600000, rate: 6, term: 30, type: "PI" }, bp: { income: null, living: null, other: null, rate: 6, term: 30, adults: null, dependants: null } };

// What the borrowing-power card prefills from the household (CA-1, CA-4). `prev` is what the
// prefill was last time it was worked out: a field that still holds its prefilled value is
// refreshed when the household changes, and a cleared one (null) is filled again; one the user
// typed over is left alone. That keeps the card honest within the session instead of frozen at
// whatever the household looked like the first time the page rendered — and a cleared income
// field comes back on the next render instead of stranding the card at $0 until reload.
function householdDefaults(){
  var cs = currentScenario();
  var fresh = { income: 0, living: 0, other: 0, adults: 2, dependants: 0 };
  var ipRent = ipProperties().reduce(function(s, p){ return s + sumField(p.income, "monthly"); }, 0);
  try {
    // Take-home pay, with investment rent counted at 80% the way lenders count it
    // (serviceability's RENT_COUNTED) instead of in full.
    fresh.income = Math.round(scenarioIncomeMonthly({ scenario: cs }) - (1 - RENT_COUNTED) * ipRent);
  } catch(e){ fresh.income = 0; }
  // The budget, loan/mortgage lines left out — today's home lines (rent, water…) already live
  // in the shared lines with homeCost (scenariochanges.js), so they are in here already and
  // adding state.home would count them twice — plus the investment property's running costs.
  fresh.living = Math.round(sumField(scenarioSharedItems(cs, state).filter(function(l){ return !/\b(loan|mortgage)\b/i.test(String(l.what || "")); }), "monthly") + ipExpensesMonthly());
  // The investment property's loan repayments are repayments, not living costs — they belong in
  // the card's own Other repayments field, where a lender would count them.
  fresh.other = Math.round(ipLoansMonthly());
  fresh.adults = Math.min(2, Math.max(1, getTaxPeople().length));
  fresh.dependants = Number(state.dependants) || 0;
  var prev = calcQ.bp._prefill || null;
  ["income", "living", "other", "adults", "dependants"].forEach(function(k){
    if(calcQ.bp[k] == null) calcQ.bp[k] = fresh[k];
    else if(prev && calcQ.bp[k] === prev[k]) calcQ.bp[k] = fresh[k];
  });
  calcQ.bp._prefill = fresh;
}
function field(path, label, type, opts){
  opts = opts || {};
  var parts = path.split("."), v = calcQ[parts[0]][parts[1]];
  // November 2026 (the Property, Tax and Settings review): amounts in the app's money field ("750,000"), a yes/no as
  // its switch — they were bare number boxes and a No/Yes select.
  // CA-10: `hidden` starts a field out of sight (the stamp-duty card's manual-duty input, and its
  // first-home-buyer switch when the state is Other) — the wiring toggles it when the state changes.
  if(type === "switch") return '<div class="cq-field cq-field-wide"' + (opts.hidden ? ' style="display:none"' : '') + '>' + switchHtml({ id: "cq-" + path.replace(".", "-"), label: label, checked: v === "yes", attrs: { "data-cq": path, "data-cq-switch": "" } }) + '</div>';
  if(type === "money") return '<label class="cq-field' + (opts.wide ? ' cq-field-wide' : '') + '"' + (opts.hidden ? ' style="display:none"' : '') + '><span>' + label + '</span><span class="cq-money"><span aria-hidden="true">$</span><input class="field-control" type="text" inputmode="decimal" autocomplete="off" data-money data-cq="' + path + '" value="' + escapeAttr(v == null ? "" : formatMoney(v)) + '"></span></label>';
  var input = type === "select"
    ? '<select class="field-control" data-cq="' + path + '">' + opts.options.map(function(o){ var val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o; return '<option value="' + escapeAttr(val) + '"' + (String(val) === String(v) ? " selected" : "") + '>' + escapeAttr(lab) + '</option>'; }).join("") + '</select>'
    : '<input class="field-control" type="number" inputmode="decimal" step="' + (opts.step || "any") + '" data-cq="' + path + '" value="' + escapeAttr(v == null ? "" : v) + '">';
  return '<label class="cq-field' + (opts.wide ? ' cq-field-wide' : '') + '"><span>' + label + '</span>' + input + '</label>';
}
export function calcOutHtml(tool){
  var q = calcQ[tool];
  if(tool === "sd"){
    var sd = stampDutyFigures(q.state, q.price, q.fhb === "yes");
    // CA-10: no modelled scale for Other — the duty is typed in above (the purchase calculator
    // has the same manual input), and the first-home-buyer switch is hidden for Other since it
    // has nothing to apply to.
    if(sd.duty == null){
      var manual = Number(q.manualDuty) || 0;
      return (manual > 0 ? '<p class="cq-big">' + money(manual) + '</p>' : '') + '<p>Not worked out for ' + escapeAttr(q.state) + ' — enter the duty above' + (manual > 0 ? ', as typed' : '') + '.</p>';
    }
    return '<p class="cq-big">' + money(sd.duty) + '</p>' + (sd.saving > 0 ? '<p class="cq-note">' + money(sd.saving) + ' less as a first home buyer.</p>' : '');
  }
  if(tool === "lmi"){
    var l = lmiFigures(q.price, q.deposit);
    return '<p class="cq-big">' + (l.lmi > 0 ? money(l.lmi) : "None") + '</p><p class="cq-note">Deposit ' + money(l.deposit) + ', loan ' + money(l.loan) + ' (' + fmtPercent1.format(l.lvr) + ' of the price).' +
      (l.depositFor80 > 0 ? ' ' + money(l.depositFor80) + ' more deposit avoids it.' : '') + '</p>';
  }
  if(tool === "rep"){
    var r = repaymentFigures(q.loan, q.rate, q.term, q.type);
    return '<p class="cq-big">' + fmtCurrency2.format(r.monthly) + ' <small>a month</small></p><p class="cq-note">' + fmtCurrency2.format(r.fortnightly) + ' a fortnight · ' + money(r.totalInterest) + ' of interest over the term.</p>';
  }
  if(tool === "bp"){
    // v3.198.0 (item 229): living costs as a lender takes them — yours, or their floor where that's higher.
    var lv = assessedLiving(q.living, livingFloor({ adults: q.adults, dependants: q.dependants, incomeMonthly: q.income }));
    var b = borrowingPower(q.income, lv.used, q.other, q.rate, q.term);
    return '<p class="cq-big">' + money(b.maxLoan) + '</p><p class="cq-note">' + money(b.spare) + ' a month spare, assessed at ' + b.assessedRate + '% over ' + (Number(q.term) || 30) + ' years' +
      (lv.source === "floor" ? ', with living costs at ' + money(lv.used) + ' — lenders\' floor for ' + (Number(q.adults) >= 2 ? 'two adults' : 'one adult') + (Number(q.dependants) > 0 ? ' and ' + q.dependants + ' dependant' + (Number(q.dependants) === 1 ? '' : 's') : '') + ' on this income, above the ' + money(lv.declared) + ' typed' : ', with your living costs (above lenders\' floor of ' + money(lv.floor) + ')') +
      '. Lenders differ — a broker can tell you what yours would do.</p>';
  }
  return "";
}
function card(tool, title, fields, help){
  return '<section class="cq-card"><h3>' + title + '</h3><div class="cq-fields">' + fields.join("") + '</div><div class="cq-out" data-cq-out="' + tool + '" aria-live="polite">' + calcOutHtml(tool) + '</div>' +
    (help ? '<p class="cq-help">' + help + '</p>' : '') + '</section>';
}
export function calcToolsHtml(){
  householdDefaults();
  return '<div class="cq-grid">' +
    card("sd", "Stamp duty", [field("sd.state", "State", "select", { options: PURCHASE_STATE_CODES }), field("sd.price", "Price", "money"),
      field("sd.fhb", "First home buyer", "switch", { hidden: calcQ.sd.state === "Other" }), field("sd.manualDuty", "Stamp duty — enter it", "money", { hidden: calcQ.sd.state !== "Other" })],
      "The same figures a purchase in a scenario uses. Concessions have conditions — check your state's revenue office.") +
    card("lmi", "Lenders mortgage insurance", [field("lmi.price", "Price", "money"), field("lmi.deposit", "Deposit %", "number", { step: 1 })],
      "Typical premiums by how much of the price is borrowed; lenders and insurers differ.") +
    card("rep", "Loan repayments", [field("rep.loan", "Loan", "money"), field("rep.rate", "Interest %", "number", { step: 0.05 }), field("rep.term", "Years", "number", { step: 1 }),
      field("rep.type", "Type", "select", { wide: true, options: [["PI", "Principal & interest"], ["IO", "Interest only"]] })]) +
    card("bp", "What a lender might lend", [field("bp.income", "Take-home a month", "money"), field("bp.living", "Living costs a month", "money"),
      field("bp.other", "Other repayments a month", "money"), field("bp.adults", "Adults", "select", { options: [["1", "One"], ["2", "Two"]] }), field("bp.dependants", "Dependants (saved to your household)", "number", { step: 1 }), field("bp.rate", "Interest %", "number", { step: 0.05 }), field("bp.term", "Years", "number", { step: 1 })],
      "Starts from your household's take-home (investment rent at 80%, as lenders count it) and budget (loan lines left out), plus the investment property's running costs, with its loan repayments in Other repayments. Assessed at the rate plus 3 points, and at the higher of your living costs and a benchmark like lenders' for the household (an estimate, not their tables); take rent out of living costs if buying would end it.") +
    '</div>';
}
// The scenario section at the top of the page, when a scenario opened it. Its panels are drawn by
// components/scenarios.js (renderHomeBody), which owns them.
export function calcScenarioHeadHtml(){
  if(!calcFor.key) return "";
  return '<div class="cq-for"><div><span class="cq-for-k">Working on</span> <b>' + escapeAttr(calcFor.name) + '</b> <small>— changes go to its draft; save them on its page</small></div>' +
    '<button type="button" class="btn btn-sm btn-primary" data-calc-done>Done — back to ' + escapeAttr(calcFor.name) + '</button></div>';
}

// What a scenario's buying or investing comes to, for its page (the calculators themselves are on the
// Calculators page).
export function buyInvestSummaryHtml(key){
  var cfg = state.purchase && state.purchase[key], inv = state.invest && state.invest[key];
  var buying = !!(cfg && cfg.enabled && !(inv && inv.enabled)), investing = !!(inv && inv.enabled);
  var line = function(k, v){ return '<span><small>' + k + '</small><b>' + v + '</b></span>'; };
  var body;
  if(buying){
    var o = recalcPurchase(key) || {};
    body = '<div class="bis-head"><b>Buying a home to live in</b></div><div class="bis-figs">' +
      line("Price", money(o.price != null ? o.price : cfg.price)) + line("Deposit", money(o.depositAmt) + ' (' + (Number(cfg.depositPct) || 0) + '%)') + line("Loan", money(o.loanBalance)) +
      line("Repayments", money(o.repaymentMonthly) + '/mo') + line("Stamp duty", money(o.stampDutyForTotal != null ? o.stampDutyForTotal : o.stampDuty)) + (o.lmi ? line("LMI", money(o.lmi)) : '') + line("At settlement", (o.price > 0 ? money(o.upfrontCash) : "—")) + '</div>';
  } else if(investing){
    body = '<div class="bis-head"><b>Investing instead</b></div><div class="bis-figs">' +
      line("Now", money(Number(inv.initialAmount) || 0)) + line("Each month", inv.contributionMode === "manual" ? money(Number(inv.monthlyContribution) || 0) : "what's left over") +
      line("Into", escapeAttr(inv.assetType || "Shares")) + line("Growth", (Number(inv.growthRatePct) || 0) + "% a year") + '</div>';
  } else body = '<div class="bis-head"><b>Not buying a home or investing a lump sum</b><small>Either is worked out in the calculators.</small></div>';
  // v3.191.0 (item 222): changed since it was opened, and back to as saved.
  var name = isDraftKey(key) ? key.slice(DRAFT_PREFIX.length) : null, changed = !!(name && buyInvestChanged(name));
  return '<div class="bis' + (changed ? ' is-changed' : '') + '">' + (changed ? '<span class="sc-badge">Changed</span>' : '') + body + '<div class="bis-actions"><button type="button" class="btn btn-sm" data-sc-calc>' + (buying || investing ? "Change in the calculator" : "Open the calculators") + ' →</button>' +
    (changed ? ' <button type="button" class="link-btn sc-undo" data-sc-reset-buy>Back to saved</button>' : '') + '</div></div>';
}

export function renderCalcTools(){
  var el = typeof document !== "undefined" && document.getElementById("calcTools");
  if(el) el.innerHTML = calcToolsHtml();
}
