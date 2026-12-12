// ---------------- The purchase and invest calculators, wired (v3.206.1, item 237) ----------------
//
// A scenario's purchase and invest-instead calculators, in Plan and on the Calculators page.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { recalcComputedItems } from "../calc/engine.js";
import { purchaseCostAmount } from "../calc/property.js";
import { readInput } from "../lib/validate.js";
import { state, persist, defaultInvestConfig } from "../state.js";
import { renderAssets } from "./assets.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { renderHomeBody, patchHomeLoanRowIfSynced, patchCalcOutputs, afterCalcChange, patchInvestOutputs } from "./scenarios.js";

// ---------------- Reading the calculators' number fields (#263) ----------------
// Each field is saved only when it reads as a value its rule allows (lib/validate.js, docs/design/validation.md): a
// cleared price or rate isn't saved as 0, and a deposit outside 0–100% or a term under a year is said, not clamped.
// Blank keeps its meaning where it has one: an LMI quote blank is the estimate, a growth rate blank is the plan's.
function money(empty, what){ return { empty: empty, min: 0, range: what + " can't be negative." }; }
var CALC_RULES = {
  "calc-price": money("Enter the price.", "A price"),
  "calc-depositPct": { empty: "Enter the deposit, from 0 to 100% of the price.", min: 0, max: 100, range: "Enter the deposit, from 0 to 100% of the price." },
  "calc-rate": money("Enter the rate — 0 if it's interest-free.", "A rate"),
  "calc-iorate": money("Enter the rate — 0 if it's interest-free.", "A rate"),
  "calc-term": { empty: "Enter the loan's term in years.", min: 1, range: "A loan's term is at least 1 year." },
  "calc-manual-stampduty": money("Enter the stamp duty — 0 if none.", "Stamp duty"),
  "calc-lmi-quote": { min: 0, range: "A quote can't be negative — or leave it blank for the estimate." },
  "calc-growth-override": {},
  "cc-amount": { empty: "Enter the amount — 0 if there isn't one." },
  "invest-initial": money("Enter the amount — 0 if none.", "An amount"),
  "invest-growth": { empty: "Enter the growth rate — 0 for none." },
  "invest-manual-amount": money("Enter the amount — 0 if none.", "An amount")
};
function readCalc(t){
  var cls = Object.keys(CALC_RULES).find(function(c){ return t.classList.contains(c); });
  return readInput(t, CALC_RULES[cls]);
}

// ---------------- Purchase calculator: wiring ----------------

function onCalcInput(e){
  var panel = e.target.closest("[data-calc-scenario]");
  if(!panel) return;
  var scenario = panel.getAttribute("data-calc-scenario");
  var cfg = state.purchase[scenario];
  if(!cfg) return;
  var t = e.target;
  var matched = true;
  var NUM = { "calc-price": "price", "calc-depositPct": "depositPct", "calc-rate": "rate", "calc-iorate": "ioRate", "calc-term": "termYears",
    "calc-manual-stampduty": "manualStampDuty", "calc-lmi-quote": "lmiQuote", "calc-growth-override": "propertyGrowthRate" };
  var numCls = Object.keys(NUM).find(function(c){ return t.classList.contains(c); });
  if(numCls){
    var r = readCalc(t);
    if(!r) return;
    cfg[NUM[numCls]] = r.value;
  }
  else if(t.classList.contains("calc-buy-month")) cfg.buyMonth = /^\d{4}-\d{2}$/.test(t.value) ? t.value : "";
  else if(t.classList.contains("cc-what") || t.classList.contains("cc-amount")){
    var tr = t.closest(".cc-row");
    // CA-2: index over the cost rows themselves, not the parent's children — the composition bar
    // (<div data-comp-bar>) is the parent's first child whenever ≥2 rows exceed $0.50, so the old
    // indexOf put every keystroke on the neighbouring row and the last row's on nothing at all.
    // patchCalcOutputs already indexed this way for the same rows.
    var idx = Array.prototype.indexOf.call(tr.parentNode.querySelectorAll(".cc-row"), tr);
    var cost = (cfg.otherCosts || [])[idx];
    if(!cost) return;
    // Item 254: a figure typed over a government fee row makes it the person's own (it stops following the state).
    if(t.classList.contains("cc-what")) cost.what = t.value;
    else {
      var amt = readCalc(t);
      if(!amt) return;
      cost.amount = amt.value; delete cost.fee; t.removeAttribute("data-cc-fee");
    }
  } else { matched = false; }
  if(!matched) return;

  recalcComputedItems();
  patchCalcOutputs(panel, scenario);
  patchHomeLoanRowIfSynced(scenario);
  afterCalcChange(scenario);
}
function onCalcChange(e){
  var panel = e.target.closest("[data-calc-scenario]");
  if(!panel) return;
  var scenario = panel.getAttribute("data-calc-scenario");
  var cfg = state.purchase[scenario];
  if(!cfg) return;
  var t = e.target;
  if(t.classList.contains("calc-rate-follows")){
    // Item 249: from the cash rate as it is now; calc/cashrate.js applyCashRate moves it from here.
    cfg.rateFollowsCash = t.checked;
    cfg.rateCashAt = t.checked && state.cashRate && state.cashRate.rate >= 0 ? state.cashRate.rate : null;
  }
  else if(t.classList.contains("calc-enabled")){
    cfg.enabled = t.checked;
    // Mutually exclusive with the invest-instead leg — see the invest-enabled handler below
    // and computeNetWorthSeries()'s own precedence for why both enabled would double-count.
    if(cfg.enabled && state.invest[scenario]) state.invest[scenario].enabled = false;
  }
  else if(t.classList.contains("calc-state")){
    cfg.state = t.value;
    // Item 254: the transfer and mortgage registration fee rows (`fee`) follow the state by themselves
    // (calc/property.js purchaseCostAmount); what's stored is brought up to date for anyone reading it.
    (cfg.otherCosts || []).forEach(function(c){ if(c.fee) c.amount = purchaseCostAmount(c, cfg, cfg.price); });
  }
  else if(t.classList.contains("calc-fhb")) cfg.firstHomeBuyer = t.checked;
  else if(t.classList.contains("calc-sync")) cfg.syncRepayment = t.checked;
  else if(t.classList.contains("calc-repaymenttype")) cfg.repaymentType = t.value;
  else if(t.classList.contains("calc-lmi-capitalize")) cfg.lmiCapitalized = t.checked;
  else return;

  recalcComputedItems();
  renderHomeBody();
  renderCards();
  renderDetail();
  renderAssets();
  persist();
}
function onCalcClick(e){
  // CA-12: the ⓘ help is a button that reveals its text — a title tooltip is unreadable by
  // keyboard and touch. The button sits inside a label, and the click lands on the button
  // itself, so the label doesn't forward it to its checkbox (a label only forwards a click
  // that lands on the label or a non-interactive descendant).
  var helpBtn = e.target.closest("[data-calc-help]");
  if(helpBtn){
    var helpScope = helpBtn.closest(".calc-field, .calc-out");
    var helpText = helpScope && helpScope.querySelector(".calc-help-text");
    if(helpText){ var open = helpText.hidden; helpText.hidden = !open; helpBtn.setAttribute("aria-expanded", String(open)); }
    return;
  }
  var useGrowthBtn = e.target.closest("[data-use-growth]");
  if(useGrowthBtn){
    var growthPanel = e.target.closest("[data-calc-scenario]");
    if(!growthPanel) return;
    var growthScenario = growthPanel.getAttribute("data-calc-scenario");
    var growthCfg = state.purchase[growthScenario];
    if(!growthCfg) return;
    growthCfg.propertyGrowthRate = parseFloat(useGrowthBtn.getAttribute("data-use-growth")) || 0;
    renderHomeBody();
    afterCalcChange(growthScenario);
    return;
  }
  var addBtn = e.target.closest("[data-cc-add]");
  var delBtn = e.target.closest("[data-cc-del]");
  if(!addBtn && !delBtn) return;
  var panel = e.target.closest("[data-calc-scenario]");
  if(!panel) return;
  var scenario = panel.getAttribute("data-calc-scenario");
  var cfg = state.purchase[scenario];
  if(!cfg) return;
  if(!cfg.otherCosts) cfg.otherCosts = [];
  if(addBtn) cfg.otherCosts.push({what:"New cost", amount:0});
  else if(delBtn) cfg.otherCosts.splice(Number(delBtn.getAttribute("data-cc-del")), 1);

  recalcComputedItems();
  renderHomeBody();
  renderCards();
  renderDetail();
  renderAssets();
  persist();
}
// ---------------- Invest-instead-of-buying calculator: wiring ----------------
// Mirrors onCalcInput/onCalcChange's split: per-keystroke number fields patch in place
// (afterCalcChange + patchInvestOutputs, no full re-render — preserves focus mid-keystroke),
// checkbox/select fields go through a full renderHomeBody() since they can change which
// fields are even shown (e.g. contribution mode revealing the manual-amount input).

function onInvestInput(e){
  var panel = e.target.closest("[data-invest-scenario]");
  if(!panel) return;
  var scenario = panel.getAttribute("data-invest-scenario");
  var cfg = state.invest[scenario];
  if(!cfg) return;
  var t = e.target;
  var INVEST = { "invest-initial": "initialAmount", "invest-growth": "growthRatePct", "invest-manual-amount": "monthlyContribution" };
  var investCls = Object.keys(INVEST).find(function(c){ return t.classList.contains(c); });
  if(!investCls) return;
  var r = readCalc(t);
  if(!r) return;
  cfg[INVEST[investCls]] = r.value;

  patchInvestOutputs(panel, scenario);
  afterCalcChange(scenario);
}
function onInvestChange(e){
  var panel = e.target.closest("[data-invest-scenario]");
  if(!panel) return;
  var scenario = panel.getAttribute("data-invest-scenario");
  var cfg = state.invest[scenario];
  if(!cfg) return;
  var t = e.target;
  if(t.classList.contains("invest-enabled")){
    cfg.enabled = t.checked;
    // Mutually exclusive with the purchase leg — see computeNetWorthSeries()'s own precedence
    // for why having both enabled would double-count.
    if(cfg.enabled && state.purchase[scenario]) state.purchase[scenario].enabled = false;
  }
  else if(t.classList.contains("invest-assettype")){
    var oldType = cfg.assetType;
    var oldDefault = defaultInvestConfig(oldType).growthRatePct;
    cfg.assetType = t.value;
    // Only follow the new type's suggested rate if the field still held the old type's
    // default — a rate the user deliberately typed in is left alone, same reasoning as the
    // Transfer/Mortgage Registration fee re-sync on the purchase panel's state field.
    // CA-5: a cleared rate (null — the migration repairs it on load, but it can exist
    // in-session) counts as "still the default" too, so it follows the new type instead of
    // staying a blank that the projection reads as 0%.
    if(cfg.growthRatePct == null || (Number(cfg.growthRatePct) || 0) === oldDefault) cfg.growthRatePct = defaultInvestConfig(t.value).growthRatePct;
  }
  else if(t.classList.contains("invest-contribmode")) cfg.contributionMode = t.value;
  else return;

  recalcComputedItems();
  renderHomeBody();
  renderCards();
  renderDetail();
  renderAssets();
  persist();
}

export function wireCalculators(){
  document.getElementById("homeBody").addEventListener("input", onCalcInput);  // v3.189.0 (item 220): a scenario's calculators also work on the Calculators page.
  ["input", "change", "click"].forEach(function(type){
    var el = document.getElementById("calcScenarioBody");
    el.addEventListener(type, type === "input" ? onCalcInput : type === "change" ? onCalcChange : onCalcClick);
    if(type !== "click") el.addEventListener(type, type === "input" ? onInvestInput : onInvestChange);
  });
  document.getElementById("homeBody").addEventListener("change", onCalcChange);
  document.getElementById("homeBody").addEventListener("click", onCalcClick);
  document.getElementById("homeBody").addEventListener("input", onInvestInput);
  document.getElementById("homeBody").addEventListener("change", onInvestChange);
}
