// ---------------- Scenario mode (V4 slice 4, docs/design/v4-vision.md Move 4) ----------------
//
// Scenarios become a mode, not a page: one what-if switch puts the whole app into a
// chosen scenario — a persistent bar, a violet frame, and baseline → scenario deltas
// inline on Today, Money, Tax, Plan and Accounts. Out of mode every surface is the
// household as it is (currentScenario(), decision 0005); in mode the scenario figures
// are labelled as the what-if they are, with the baseline beside them, never instead
// of it. Nothing here writes household data: entering or leaving the mode only moves
// state.scenarioMode (this device's view, like activeScenario — persisted across a
// reload, kept per device by sync, never logged as a household change), and edits in
// mode go through the scenario's own changes (calc/scenariochanges.js), never the
// baseline rows.
//
// The deltas read the same computed objects the surfaces render (0011):
// scenarioTotals / scenarioBudgetComposition for the month, personTakeHomeParts for
// the lodgement refund, compareScenario for cash-lowest and net worth in ten years,
// goalStatus for the deposit goal. No figure is re-derived here.
import { state, defaultHomeBlock, defaultPurchaseConfig, defaultInvestConfig } from "../state.js";
import { currentScenario, scenarioTotals, scenarioBudgetComposition } from "./engine.js";
import { compareScenario } from "./compare.js";
import { getTaxPeople, personTakeHomeParts } from "./tax.js";
import { needsTargetFor, needsTargetPct } from "./needstarget.js";
import { goalStatus, addMonths } from "./savegoals.js";
import { DRAFT_PREFIX } from "./scenariodraft.js";
import { fmtCurrency0, fmtPercent1 } from "../lib/format.js";

function r2(n){ return Math.round((Number(n) || 0) * 100) / 100 || 0; }
export function scenarioMoney(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(Number(n) || 0))); }
export function scenarioSigned(n){
  var v = Math.round(Number(n) || 0);
  return (v > 0 ? "+" : v < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(v));
}

// The scenario the app is viewing as a what-if, or null. Validated on every read: a
// name that was renamed away, archived, deleted, is the baseline itself, or is an
// editor draft is not a mode — the app falls back to the household, never to a ghost.
export function scenarioModeName(st){
  st = st || state;
  var name = st.scenarioMode;
  if(!name || typeof name !== "string") return null;
  if(name.indexOf(DRAFT_PREFIX) === 0) return null;
  if(!Array.isArray(st.scenarios) || st.scenarios.indexOf(name) === -1) return null;
  if(name === (st.baselineScenario || currentScenario())) return null;
  return name;
}
// Enter the mode for a scenario (also selecting it to compare, so Plan agrees with
// the bar). Returns the name entered, or null when it can't be viewed (the baseline
// is not a what-if). Mutates state only; the caller commits.
export function enterScenarioMode(name, st){
  st = st || state;
  if(!name || !Array.isArray(st.scenarios) || st.scenarios.indexOf(name) === -1) return null;
  if(name === st.baselineScenario || name.indexOf(DRAFT_PREFIX) === 0) return null;
  st.scenarioMode = name;
  st.activeScenario = name;
  return name;
}
export function exitScenarioMode(st){
  st = st || state;
  var was = scenarioModeName(st);
  st.scenarioMode = null;
  return was;
}
// The scenario a Pip "Open in scenario mode" should open: the one selected to
// compare when it is a what-if, else the first what-if there is, else null.
export function scenarioModeCandidate(st){
  st = st || state;
  var names = (st.scenarios || []).filter(function(n){
    return n !== st.baselineScenario && n.indexOf(DRAFT_PREFIX) !== 0;
  });
  if(!names.length) return null;
  return names.indexOf(st.activeScenario) !== -1 ? st.activeScenario : names[0];
}

var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
export function monthLabel(ym){
  if(!ym) return "";
  return MONTH_NAMES[Number(ym.slice(5, 7)) - 1] + " " + ym.slice(0, 4);
}

// The deposit goal's ready month at a scenario's monthly surplus: what's left,
// divided by what a normal month leaves, if the whole surplus went to it. The same
// goalStatus figures Plan → Goals shows; only the pace is the scenario's. Null when
// there is no unfinished tracked goal, or the surplus never gets there.
function depositReady(today, surplusMonthly){
  var goals = (state.savingsGoals || []).map(function(g){ return goalStatus(g, today); })
    .filter(function(g){ return g.tracked && g.left > 0; });
  if(!goals.length) return null;
  var goal = goals[0];
  var ready = function(surplus){
    if(!(surplus > 0)) return null;
    var months = goal.left / surplus;
    return { months: Math.round(months * 10) / 10, ym: addMonths(today, months) };
  };
  return { name: goal.name, left: goal.left, target: goal.target, current: goal.current,
    base: ready(surplusMonthly.base), scen: ready(surplusMonthly.scen) };
}

// Baseline → scenario, every figure a surface shows. Null out of mode.
// today: "YYYY-MM-DD" (now-logic passes today explicitly, 0011).
export function scenarioDeltas(today){
  var scenario = scenarioModeName();
  if(!scenario) return null;
  var baseline = currentScenario();
  var baseT = scenarioTotals(baseline), scenT = scenarioTotals(scenario);
  var baseNeeds = needsTargetFor(scenarioBudgetComposition(baseline), needsTargetPct(state));
  var scenNeeds = needsTargetFor(scenarioBudgetComposition(scenario), needsTargetPct(state));
  var refundOf = function(name, totals){
    var people = getTaxPeople().map(function(p){
      var parts = personTakeHomeParts(p, { scenario: name });
      return { person: p, amount: r2(parts.refund ? parts.refund.amount : 0) };
    });
    // A scenario change's tax effect (an investment property bought or sold in the
    // what-if) lands at lodgement too — scenarioTotals already works it out a month
    // at a time; here it joins the refund it changes, and is named as doing so.
    var legTaxYearly = r2((totals.changesTaxMonthly || 0) * 12);
    return { people: people, legTaxYearly: legTaxYearly,
      total: r2(people.reduce(function(s, p){ return s + p.amount; }, 0) + legTaxYearly) };
  };
  var baseCmp = compareScenario(baseline, { baseline: baseline });
  var scenCmp = compareScenario(scenario, { baseline: baseline });
  var nw10 = function(c){ return (c.netWorth.find(function(x){ return x.year === 10; }) || c.netWorth[0] || {}).value; };
  return {
    baseline: baseline, scenario: scenario,
    month: {
      planBase: r2(baseT.expensesMonthly), planScen: r2(scenT.expensesMonthly),
      planDelta: r2(scenT.expensesMonthly - baseT.expensesMonthly),
      leavesBase: r2(baseT.regularNetMonthly), leavesScen: r2(scenT.regularNetMonthly),
      leavesDelta: r2(scenT.regularNetMonthly - baseT.regularNetMonthly)
    },
    essentials: {
      shareBase: baseNeeds.share, shareScen: scenNeeds.share,
      needsBase: r2(baseNeeds.needs), needsScen: r2(scenNeeds.needs),
      incomeBase: r2(baseNeeds.income), incomeScen: r2(scenNeeds.income),
      target: needsTargetPct(state)
    },
    tax: { base: refundOf(baseline, baseT), scen: refundOf(scenario, scenT) },
    plan: {
      cashLowestBase: baseCmp.lowestCash, cashLowestScen: scenCmp.lowestCash,
      cashLowestDelta: scenCmp.lowestCash - baseCmp.lowestCash,
      deposit: depositReady(today, { base: baseT.regularNetMonthly, scen: scenT.regularNetMonthly })
    },
    accounts: { nw10Base: nw10(baseCmp), nw10Scen: nw10(scenCmp),
      nw10Delta: nw10(scenCmp) - nw10(baseCmp) }
  };
}

// Today's verdict in mode: what the what-if does to a normal month and to cash,
// from the same delta objects — never the baseline's overdue bills dressed as the
// scenario's. Tone follows the month and the cash low point.
export function scenarioVerdict(deltas){
  if(!deltas) return null;
  var m = deltas.month, cash = deltas.plan;
  var leaves = m.leavesScen, delta = m.leavesDelta;
  var headline, tone;
  if(leaves < 0){
    tone = "bad";
    headline = "In " + deltas.scenario + ", a normal month runs " + scenarioMoney(-leaves) + " short.";
  } else if(cash.cashLowestScen < 0){
    tone = "warn";
    headline = "In " + deltas.scenario + ", a month still leaves " + scenarioMoney(leaves) + " — but cash runs out on the way.";
  } else if(delta < -0.5){
    tone = "warn";
    headline = "In " + deltas.scenario + ", a month leaves " + scenarioMoney(leaves) + " — " + scenarioMoney(-delta) + " less than " + deltas.baseline + ".";
  } else if(delta > 0.5){
    tone = "good";
    headline = "In " + deltas.scenario + ", a month leaves " + scenarioMoney(leaves) + " — " + scenarioMoney(delta) + " more than " + deltas.baseline + ".";
  } else {
    tone = "info";
    headline = "In " + deltas.scenario + ", a month leaves the same " + scenarioMoney(leaves) + " as " + deltas.baseline + ".";
  }
  var detail = "Money plan " + scenarioMoney(m.planBase) + " → " + scenarioMoney(m.planScen) + "/mo" +
    (deltas.essentials.shareBase != null && deltas.essentials.shareScen != null
      ? " · Essentials " + fmtPercent1.format(deltas.essentials.shareBase) + " → " + fmtPercent1.format(deltas.essentials.shareScen) + " of take-home" : "") +
    " · cash lowest " + scenarioMoney(cash.cashLowestBase) + " → " + scenarioMoney(cash.cashLowestScen) + ".";
  return { tone: tone, headline: headline, detail: detail };
}

// A new scenario starting from today, opened in scenario mode — Pip's "Save
// scenario" write (the same starting shape addScenario gives one). False when the
// name is taken; the caller commits.
export function createScenarioInMode(name, st){
  st = st || state;
  if(!name || (st.scenarios || []).some(function(n){ return n.toLowerCase() === name.toLowerCase(); })) return false;
  st.scenarios.push(name);
  st.home[name] = defaultHomeBlock();
  st.purchase[name] = defaultPurchaseConfig(0, 20, 6.0, 30, "NSW", false);
  st.invest[name] = defaultInvestConfig();
  return enterScenarioMode(name, st) === name;
}
// Undo for that: the scenario goes, and mode/selection fall back to the household.
export function deleteCreatedScenario(name, st){
  st = st || state;
  var idx = (st.scenarios || []).indexOf(name);
  if(idx === -1 || name === st.baselineScenario) return false;
  st.scenarios.splice(idx, 1);
  delete st.home[name]; delete st.purchase[name]; delete st.invest[name];
  if(st.scenarioChanges) delete st.scenarioChanges[name];
  if(st.scenarioMode === name) st.scenarioMode = null;
  if(st.activeScenario === name) st.activeScenario = st.baselineScenario || st.scenarios[0];
  return true;
}
// The mode pointer follows a rename, and clears when its scenario goes away.
export function renameScenarioModePointer(oldName, name, st){
  st = st || state;
  if(st.scenarioMode === oldName) st.scenarioMode = name;
}
export function clearScenarioModeIf(name, st){
  st = st || state;
  if(st.scenarioMode === name) st.scenarioMode = null;
}
