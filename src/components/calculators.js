// ---------------- Calculators (v3.189.0, item 220; seeded V4 slice 5) ----------------
//
// A page of its own (avatar menu → Calculators): stamp duty, LMI, a loan's repayments and what a lender
// might lend (calc/calculators.js), and — when a scenario's page opens it — that scenario's purchase and
// invest calculators, working on its draft. The scenario's page then shows just what they come to.
//
// Move 5: every standalone field starts from the household's own figures, labelled with
// its source (calc/calculatorseeds.js); editing marks it changed-from-household with a
// one-tap reset, and results end in a decision (Save as goal / Open as scenario, wired
// in scenariowiring.js). In scenario mode the seeds are the what-if's and say so.

import { state } from "../state.js";
import { isDraftKey, DRAFT_PREFIX, buyInvestChanged } from "../calc/scenariodraft.js";
import { stampDutyFigures, lmiFigures, repaymentFigures, borrowingPower } from "../calc/calculators.js";
import { calculatorSeeds } from "../calc/calculatorseeds.js";
import { scenarioModeName } from "../calc/scenariomode.js";
import { recalcPurchase, loanBalance, loanRateOn } from "../calc/property.js";
import { currentScenario } from "../calc/engine.js";
import { scenarioIncomeMonthly, getTaxPeople } from "../calc/tax.js";
import { livingFloor, assessedLiving, RENT_COUNTED, SERVICE_BUFFER } from "../calc/salecgt.js";
import { ipProperties, ipExpensesMonthly, ipLoansMonthly } from "../calc/property.js";
import { scenarioSharedItems } from "../calc/scenariochanges.js";
import { sumField } from "../calc/ledger.js";
import { PURCHASE_STATE_CODES } from "../constants.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { formatMoney, switchHtml } from "../lib/field.js";
import { whyButtonHtml } from "./provenance.js";
import { glanceFoldHtml } from "./glancefold.js";

function money(n){ return n == null ? "—" : (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Number(n) || 0)); }
function money2(n){ return n == null ? "—" : (n < 0 ? "−" : "") + fmtCurrency2.format(Math.abs(Number(n) || 0)); }

// Which scenario (its draft key, and its name) the page is working on, if a scenario's page opened it.
export var calcFor = { key: null, name: null };
// Session only: what's typed into the standalone calculators. Fields start null and are
// seeded from the household on first render — an empty household keeps them blank
// rather than showing an example as if it were theirs.
export var calcQ = { sd: { state: null, price: null, fhb: null, manualDuty: null },
  lmi: { price: null, deposit: null },
  rep: { loan: null, rate: null, term: null, type: null },
  bp: { income: null, living: null, other: null, rate: null, term: null, adults: null, dependants: null } };
var lastSeeds = null;

function purchaseSnapshot(name){
  var cfg = name && state.purchase && state.purchase[name];
  if(!cfg || !cfg.enabled || !(Number(cfg.price) > 0)) return null;
  var o = recalcPurchase(name) || {};
  return { name: name, price: Number(cfg.price), depositPct: Number(cfg.depositPct) || 0,
    rate: Number(cfg.rate) || 0, termYears: Number(cfg.termYears) || 30, state: cfg.state || "NSW",
    firstHomeBuyer: !!cfg.firstHomeBuyer, repaymentType: cfg.repaymentType === "IO" ? "IO" : "PI",
    loanAmount: Number(o.loanAmount != null ? o.loanAmount : o.loanBalance) || 0,
    repaymentMonthly: Number(o.repaymentMonthly) || 0 };
}
function biggestLoan(today){
  var best = null;
  (state.properties || []).forEach(function(p){
    (p.loans || []).forEach(function(l){
      var balance = loanBalance(l, today);
      if(balance > 0 && (!best || balance > best.balance))
        best = { name: (p.what || "Property") + (l.what ? " · " + l.what : ""), balance: balance,
          rate: loanRateOn(l, today), termYears: Number(l.termYears) || 30,
          type: l.repaymentType === "IO" ? "IO" : "PI" };
    });
  });
  return best;
}
// The household snapshot the seeds are built from — the same sums the rest of the app
// renders (0011). In scenario mode the plan figures are the what-if's: its income, its
// budget, and its own mortgage repayment counted in Other repayments, because a
// household that has bought already owes it. Out of mode they are the baseline's, and
// stamp duty/LMI seed from the first purchase scenario being modelled, named as such.
export function calculatorSnapshot(today){
  today = today || localDateStr();
  var mode = scenarioModeName();
  var cs = mode || currentScenario();
  var ipRent = ipProperties().reduce(function(s, p){ return s + sumField(p.income, "monthly"); }, 0);
  var income = 0;
  try {
    // Take-home pay, with investment rent counted at 80% the way lenders count it
    // (serviceability's RENT_COUNTED) instead of in full (CA-1).
    income = scenarioIncomeMonthly({ scenario: cs }) - (1 - RENT_COUNTED) * ipRent;
  } catch(e){ income = 0; }
  // The budget, loan/mortgage lines left out — today's home lines (rent, water…) already
  // live in the shared lines with homeCost, so they are in here already and adding
  // state.home would count them twice — plus the investment property's running costs.
  var living = sumField(scenarioSharedItems(cs, state).filter(function(l){
    return !/\b(loan|mortgage)\b/i.test(String(l.what || ""));
  }), "monthly") + ipExpensesMonthly();
  var purchase = purchaseSnapshot(mode) ||
    (state.scenarios || []).map(purchaseSnapshot).find(Boolean) || null;
  var other = ipLoansMonthly(today) + (mode && purchase && purchase.name === mode ? purchase.repaymentMonthly : 0);
  var household = !!((state.income || []).length || (state.shared || []).length ||
    (state.properties || []).length || income > 0 || living > 0);
  return { household: household, modeName: mode, scenarioName: cs,
    incomeMonthly: income, ipRentMonthly: ipRent, livingMonthly: living,
    ipExpensesMonthly: ipExpensesMonthly(), otherMonthly: other,
    adults: getTaxPeople().length, dependants: Number(state.dependants) || 0,
    purchase: purchase, loan: biggestLoan(today) };
}

// Apply fresh seeds: a field still holding its last seed (or blank) follows the
// household; one typed over is left alone and reads as changed (CA-4's rule, every card).
export function seedCalculators(today){
  var seeds = calculatorSeeds(calculatorSnapshot(today));
  Object.keys(seeds).forEach(function(path){
    var parts = path.split("."), prev = lastSeeds && lastSeeds[path];
    var current = calcQ[parts[0]][parts[1]];
    if(current == null || (prev && String(current) === String(prev.value)))
      calcQ[parts[0]][parts[1]] = seeds[path].value;
  });
  lastSeeds = seeds;
  calcQ.bp._prefill = { income: seeds["bp.income"].value, living: seeds["bp.living"].value,
    other: seeds["bp.other"].value, adults: seeds["bp.adults"].value,
    dependants: seeds["bp.dependants"].value };
  return seeds;
}
export function calculatorSeed(path){
  if(!lastSeeds) seedCalculators();
  return lastSeeds[path] || null;
}
export function resetCalculatorField(path){
  var seed = calculatorSeed(path);
  if(!seed) return false;
  var parts = path.split(".");
  calcQ[parts[0]][parts[1]] = seed.value;
  return true;
}
function seedDisplay(path, value){
  if(value == null) return "blank";
  if(/price|loan|income|living|other|manualDuty/.test(path)) return money2(value);
  if(/rate|deposit/.test(path)) return value + "%";
  if(/term/.test(path)) return value + " years";
  if(path === "sd.fhb") return value === "yes" ? "yes" : "no";
  if(path === "rep.type") return value === "IO" ? "interest only" : "principal & interest";
  return String(value);
}
// The source line under a field: where the figure came from, or — once edited — that
// it changed from the household figure, with the way back.
export function calcSourceHtml(path){
  var seed = calculatorSeed(path);
  if(!seed) return "";
  var parts = path.split("."), current = calcQ[parts[0]][parts[1]];
  var changed = String(current == null ? "" : current) !== String(seed.value == null ? "" : seed.value);
  if(changed)
    return '<span class="cq-source is-changed" data-cq-source="' + path + '">Changed from ' +
      escapeAttr(seed.source) + ' (' + escapeAttr(seedDisplay(path, seed.value)) + ')' +
      '<button type="button" class="cq-reset" data-cq-reset="' + path +
      '" aria-label="Reset to ' + escapeAttr(seedDisplay(path, seed.value)) + ' from ' +
      escapeAttr(seed.source) + '">Reset</button></span>';
  return '<span class="cq-source" data-cq-source="' + path + '">' + escapeAttr(seed.source) +
    (seed.detail ? ' · ' + escapeAttr(seed.detail) : '') + '</span>';
}
function field(path, label, type, opts){
  opts = opts || {};
  var parts = path.split("."), v = calcQ[parts[0]][parts[1]];
  // November 2026: amounts in the app's money field ("750,000"), a yes/no as its switch.
  // CA-10: `hidden` starts a field out of sight (the stamp-duty card's manual-duty input,
  // and its first-home-buyer switch when the state is Other) — wiring toggles it.
  var control;
  if(type === "switch")
    control = switchHtml({ id: "cq-" + path.replace(".", "-"), label: label, checked: v === "yes",
      attrs: { "data-cq": path, "data-cq-switch": "" } });
  else if(type === "money")
    control = '<label class="cq-label"><span>' + label + '</span><span class="cq-money"><span aria-hidden="true">$</span>' +
      '<input class="field-control" type="text" inputmode="decimal" autocomplete="off" data-money data-cq="' + path +
      '" value="' + escapeAttr(v == null ? "" : formatMoney(v)) + '"></span></label>';
  else {
    var input = type === "select"
      ? '<select class="field-control" data-cq="' + path + '">' + opts.options.map(function(o){
          var val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o;
          return '<option value="' + escapeAttr(val) + '"' + (String(val) === String(v) ? " selected" : "") + '>' +
            escapeAttr(lab) + '</option>';
        }).join("") + '</select>'
      : '<input class="field-control" type="number" inputmode="decimal" step="' + (opts.step || "any") +
        '" data-cq="' + path + '" value="' + escapeAttr(v == null ? "" : v) + '">';
    control = '<label class="cq-label"><span>' + label + '</span>' + input + '</label>';
  }
  return '<div class="cq-field' + (opts.wide || type === "switch" ? ' cq-field-wide' : '') + '"' +
    (opts.hidden ? ' style="display:none"' : '') + '>' + control + calcSourceHtml(path) + '</div>';
}
function actionsHtml(tool, save, open){
  if(!save && !open) return "";
  return '<div class="cq-actions">' +
    (save ? '<button type="button" class="btn btn-sm" data-cq-action="save-goal" data-cq-tool="' + tool + '">Save as goal</button>' : '') +
    (open ? '<button type="button" class="btn btn-sm" data-cq-action="open-scenario" data-cq-tool="' + tool + '">Open as scenario</button>' : '') +
    '</div>';
}
// The borrowing-power card's computed object — the result the card renders and the
// provenance sheet explains are this one object (0011).
export function borrowingModel(){
  if(!lastSeeds) seedCalculators();
  var q = calcQ.bp;
  var lv = assessedLiving(q.living, livingFloor({ adults: q.adults, dependants: q.dependants, incomeMonthly: q.income }));
  var result = borrowingPower(q.income, lv.used, q.other, q.rate, q.term);
  return { q: q, living: lv, result: result, seeds: lastSeeds, modeName: scenarioModeName() };
}
export function calcOutHtml(tool){
  var q = calcQ[tool];
  if(tool === "sd"){
    if(q.price == null && q.state !== "Other")
      return '<p class="cq-note">Enter a price — or model a purchase on Plan and this starts from it.</p>';
    var sd = stampDutyFigures(q.state, q.price, q.fhb === "yes");
    // CA-10: no modelled scale for Other — the duty is typed in above (the purchase
    // calculator has the same manual input), and the first-home-buyer switch is hidden
    // for Other since it has nothing to apply to.
    if(sd.duty == null){
      var manual = Number(q.manualDuty) || 0;
      return (manual > 0 ? '<p class="cq-big">' + money(manual) + '</p>' : '') +
        '<p>Not worked out for ' + escapeAttr(q.state) + ' — enter the duty above' +
        (manual > 0 ? ', as typed' : '') + '.</p>' + actionsHtml(tool, manual > 0, false);
    }
    return '<p class="cq-big">' + money(sd.duty) + '</p>' +
      (sd.saving > 0 ? '<p class="cq-note">' + money(sd.saving) + ' less as a first home buyer.</p>' : '') +
      actionsHtml(tool, sd.duty > 0, Number(q.price) > 0);
  }
  if(tool === "lmi"){
    if(q.price == null || q.deposit == null)
      return '<p class="cq-note">Enter a price and deposit — or model a purchase on Plan and this starts from it.</p>';
    var l = lmiFigures(q.price, q.deposit);
    return '<p class="cq-big">' + (l.lmi > 0 ? money(l.lmi) : "None") + '</p><p class="cq-note">Deposit ' +
      money(l.deposit) + ', loan ' + money(l.loan) + ' (' + fmtPercent1.format(l.lvr) + ' of the price).' +
      (l.depositFor80 > 0 ? ' ' + money(l.depositFor80) + ' more deposit avoids it.' : '') + '</p>' +
      actionsHtml(tool, l.depositFor80 > 0 || l.deposit > 0, Number(q.price) > 0);
  }
  if(tool === "rep"){
    if(q.loan == null || q.rate == null || q.term == null)
      return '<p class="cq-note">Enter a loan, rate and term — a loan on Accounts seeds this for you.</p>';
    var r = repaymentFigures(q.loan, q.rate, q.term, q.type);
    return '<p class="cq-big">' + fmtCurrency2.format(r.monthly) + ' <small>a month</small></p><p class="cq-note">' +
      fmtCurrency2.format(r.fortnightly) + ' a fortnight · ' + money(r.totalInterest) +
      ' of interest over the term.</p>' + actionsHtml(tool, false, Number(q.loan) > 0);
  }
  if(tool === "bp"){
    if(q.income == null || q.living == null)
      return '<p class="cq-note">Add income and budget lines on Money and this starts from your household — or type the figures above.</p>';
    var model = borrowingModel(), lv = model.living, b = model.result;
    return '<div class="cq-result-head"><p class="cq-big">' + money(b.maxLoan) + '</p>' +
      whyButtonHtml("borrowing", "what a lender might lend") + '</div>' +
      '<p class="cq-note">' + money(b.spare) + ' a month spare, assessed at ' + b.assessedRate +
      '% over ' + (Number(q.term) || 30) + ' years' +
      (lv.source === "floor"
        ? ', with living costs at ' + money(lv.used) + ' — lenders\' floor for ' +
          (Number(q.adults) >= 2 ? 'two adults' : 'one adult') +
          (Number(q.dependants) > 0 ? ' and ' + q.dependants + ' dependant' + (Number(q.dependants) === 1 ? '' : 's') : '') +
          ' on this income, above the ' + money(lv.declared) + ' typed'
        : ', with your living costs (above lenders\' floor of ' + money(lv.floor) + ')') +
      '. Lenders differ — a broker can tell you what yours would do.</p>' +
      actionsHtml(tool, b.maxLoan > 0, b.maxLoan > 0);
  }
  return "";
}

// What a result becomes when it ends in a decision (Move 5): the goal it saves as and
// the purchase scenario it opens, worked out from the same figures the card renders.
// Null halves simply aren't offered. The wiring confirms before either write.
export function calculatorDecision(tool){
  seedCalculators();
  var depositPct = calcQ.lmi.deposit != null && calcQ.lmi.deposit >= 0 && calcQ.lmi.deposit < 100
    ? Number(calcQ.lmi.deposit) : 20;
  var scenario = function(name, price, dep, rate, term, type){
    if(!(price > 0)) return null;
    return { name: name, price: Math.round(price), depositPct: dep,
      rate: Number(rate) || 6, termYears: Number(term) || 30,
      state: calcQ.sd.state || "NSW", firstHomeBuyer: calcQ.sd.fhb === "yes",
      repaymentType: type === "IO" ? "IO" : "PI" };
  };
  if(tool === "bp"){
    var b = borrowingModel().result;
    if(!(b.maxLoan > 0)) return { goal: null, scenario: null };
    return { goal: { name: "Borrowing-power goal", target: b.maxLoan,
        detail: "Tracks your savings and offset balances toward " + money(b.maxLoan) +
          " — the loan a lender might offer, not an amount you need to save. Rename it or change the target and accounts on Plan → Goals." },
      scenario: scenario("Borrowing power " + money(b.maxLoan), b.maxLoan / (1 - depositPct / 100),
        depositPct, calcQ.bp.rate, calcQ.bp.term, "PI") };
  }
  if(tool === "sd"){
    var sd = stampDutyFigures(calcQ.sd.state, calcQ.sd.price, calcQ.sd.fhb === "yes");
    var duty = sd.duty == null ? Number(calcQ.sd.manualDuty) || 0 : sd.duty;
    return { goal: duty > 0 ? { name: "Stamp duty", target: duty,
        detail: "Tracks your savings and offset balances toward the " + money(duty) + " duty." } : null,
      scenario: scenario("Buy at " + money(calcQ.sd.price), calcQ.sd.price, depositPct,
        calcQ.bp.rate, calcQ.bp.term, "PI") };
  }
  if(tool === "lmi"){
    if(calcQ.lmi.price == null || calcQ.lmi.deposit == null) return { goal: null, scenario: null };
    var l = lmiFigures(calcQ.lmi.price, calcQ.lmi.deposit);
    var target = l.deposit + l.depositFor80;
    return { goal: target > 0 ? { name: l.depositFor80 > 0 ? "Deposit to avoid LMI" : "Deposit",
        target: target,
        detail: "Tracks your savings and offset balances toward a " + money(target) + " deposit" +
          (l.depositFor80 > 0 ? " — 20% of the price, where LMI falls away." : ".") } : null,
      scenario: scenario("Buy at " + money(calcQ.lmi.price), calcQ.lmi.price,
        Number(calcQ.lmi.deposit), calcQ.bp.rate, calcQ.bp.term, "PI") };
  }
  if(tool === "rep"){
    return { goal: null,
      scenario: scenario("Loan " + money(calcQ.rep.loan),
        Number(calcQ.rep.loan) > 0 ? calcQ.rep.loan / 0.8 : 0, 20,
        calcQ.rep.rate, calcQ.rep.term, calcQ.rep.type) };
  }
  return { goal: null, scenario: null };
}
// The result in one figure, for the folded card's header — the same figures
// calcOutHtml renders, so header and card can't disagree.
export function calcSummaryText(tool){
  var q = calcQ[tool];
  if(tool === "sd"){
    if(q.price == null && q.state !== "Other") return "";
    var sd = stampDutyFigures(q.state, q.price, q.fhb === "yes");
    return money(sd.duty == null ? Number(q.manualDuty) || 0 : sd.duty);
  }
  if(tool === "lmi"){
    if(q.price == null || q.deposit == null) return "";
    var l = lmiFigures(q.price, q.deposit);
    return l.lmi > 0 ? money(l.lmi) : "None";
  }
  if(tool === "rep"){
    if(q.loan == null || q.rate == null || q.term == null) return "";
    return fmtCurrency2.format(repaymentFigures(q.loan, q.rate, q.term, q.type).monthly) + "/mo";
  }
  if(tool === "bp"){
    if(q.income == null || q.living == null) return "";
    return money(borrowingModel().result.maxLoan);
  }
  return "";
}
// V4 declutter: each calculator is a glance fold stating its result; borrowing
// power (the headline sum) leads and starts open, the rest fold. The seeded
// fields, sources and decision buttons inside are slice 5's, unchanged.
function card(tool, title, fields, help){
  var body = '<div class="cq-fields">' + fields.join("") +
    '</div><div class="cq-out" data-cq-out="' + tool + '" aria-live="polite">' + calcOutHtml(tool) + '</div>' +
    (help ? '<p class="cq-help">' + help + '</p>' : '');
  return glanceFoldHtml({ id: "calcFold-" + tool, title: title, level: 3,
    className: "cq-card", open: tool === "bp",
    summary: calcSummaryText(tool), summaryAttrs: 'data-cq-summary="' + tool + '"', body: body });
}
export function calcToolsHtml(){
  seedCalculators();
  var mode = scenarioModeName();
  return (mode ? '<p class="cq-mode-note">Seeded from ' + escapeAttr(mode) +
      ' (what-if) — edits here change the calculator, not the scenario or your household.</p>' : '') +
    '<div class="cq-grid">' +
    card("bp", "What a lender might lend", [field("bp.income", "Take-home a month", "money"),
      field("bp.living", "Living costs a month", "money"),
      field("bp.other", "Other repayments a month", "money"),
      field("bp.adults", "Adults", "select", { options: [["1", "One"], ["2", "Two"]] }),
      field("bp.dependants", "Dependants (saved to your household)", "number", { step: 1 }),
      field("bp.rate", "Interest %", "number", { step: 0.05 }), field("bp.term", "Years", "number", { step: 1 }),
      '<div class="cq-field cq-field-wide"><span class="cq-buffer"><span>Buffer</span><b>' +
        SERVICE_BUFFER.toFixed(1) + '%</b></span><span class="cq-source">lender standard · added to the rate when assessed</span></div>'],
      "Starts from your household's take-home (investment rent at 80%, as lenders count it) and budget (loan lines left out), plus the investment property's running costs, with its loan repayments in Other repayments. Assessed at the rate plus 3 points, and at the higher of your living costs and a benchmark like lenders' for the household (an estimate, not their tables); take rent out of living costs if buying would end it.") +
    card("sd", "Stamp duty", [field("sd.state", "State", "select", { options: PURCHASE_STATE_CODES }),
      field("sd.price", "Price", "money"),
      field("sd.fhb", "First home buyer", "switch", { hidden: calcQ.sd.state === "Other" }),
      field("sd.manualDuty", "Stamp duty — enter it", "money", { hidden: calcQ.sd.state !== "Other" })],
      "The same figures a purchase in a scenario uses. Concessions have conditions — check your state's revenue office.") +
    card("lmi", "Lenders mortgage insurance", [field("lmi.price", "Price", "money"),
      field("lmi.deposit", "Deposit %", "number", { step: 1 })],
      "Typical premiums by how much of the price is borrowed; lenders and insurers differ.") +
    card("rep", "Loan repayments", [field("rep.loan", "Loan", "money"),
      field("rep.rate", "Interest %", "number", { step: 0.05 }), field("rep.term", "Years", "number", { step: 1 }),
      field("rep.type", "Type", "select", { wide: true, options: [["PI", "Principal & interest"], ["IO", "Interest only"]] })]) +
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
