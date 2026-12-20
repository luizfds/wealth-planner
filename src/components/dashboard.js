import { hasDraft, draftChanged } from "../calc/scenariodraft.js";
import { state, persist } from "../state.js";
import { setupProgress, shouldShowSetup } from "../lib/setup.js";
import { firstRun } from "./firstrun.js";
import { sumByAccount, resolveSharedAmount, appendHistorySnapshot } from "../calc/ledger.js";
import { ipExpenseItemsForClassification, homeMortgageBudgetRows, loanBalance, ipProperties } from "../calc/property.js";
import { scenarioTotals, currentScenario, computeNetWorthSeries, totalNetWorthValue, actualAssetGrowthLastMonth, staleAssets, toAudAmount, unconvertedHoldings } from "../calc/engine.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { liquidityForecast } from "../calc/liquidity.js";
import { accountBalance, rolledBalances } from "../calc/accounts.js";
import { transactionAccount } from "./expenses-lines.js";
import { cashOnHand } from "./buying.js";
import { pillsHtml, fieldHtml } from "../lib/field.js";
import { emergencyFund } from "../calc/emergency.js";
import { budgetPlanHtml } from "./cashflow.js";
import { fireSettings, fireWealthSplit, simulateRetirementAt, earliestWorkableRetirementAge } from "../calc/fire.js";
import { MONTH_NAMES } from "../constants.js";
import { observationDates, categorySeries, trimUntracked, contributionsVsGrowth } from "../calc/history.js";
import { fmtCurrency0, fmtCompact, fmtPercent1, fmtRunway, localDateStr, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { renderLineChart } from "../lib/charts.js";
import { proposeHouseholdBudget } from "../calc/budgetfromhistory.js";
import { scenarioSharedItems, effectiveChanges } from "../calc/scenariochanges.js";
import { rateStress, breakEvenGrowthCached } from "../calc/scenariostress.js";
import { keepUi } from "../lib/keepui.js";
import { emptyStateHtml } from "../lib/empty.js";

// What a normal month leaves: bonuses land in their own month, so they're in the year, not each month.
// Items 252, 253: on each card, a normal month if rates rise, and — for a scenario that buys its home — the price
// growth it needs to match the household in ten years. The second runs the projection a few dozen times, so it's
// filled in just after the cards are drawn, and kept until what it depends on changes.
var RATE_STEPS = [0.5, 1];
export function scenarioSturdinessHtml(scenario, t){
  var hasLoan = ipProperties().some(function(p){ return (p.loans || []).length; }) || scenarioBuysHome(scenario) || effectiveChanges(scenario, state).some(function(c){ return c && c.kind === "ip"; });
  var stress = hasLoan ? RATE_STEPS.map(function(p){ return rateStress(scenario, p, t); }) : [];
  var money = function(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n)); };
  return (stress.length ? '<div class="card-stats card-stress" title="A normal month if every variable rate — your loans, this scenario\'s purchase and anything it buys — rose this much"><span>If rates rise ' + RATE_STEPS.map(function(p){ return p + "%"; }).join(" · ") + '</span><b>' +
      stress.map(function(x){ return '<span class="' + (x.regularNetMonthly < 0 ? "neg" : "") + '">' + money(x.regularNetMonthly) + '</span>'; }).join(" · ") + '<small>/mo</small></b></div>' : '') +
    (scenarioBuysHome(scenario) && scenario !== currentScenario() ? '<div class="card-stats card-breakeven" data-card-breakeven="' + escapeAttr(scenario) + '" title="The yearly growth in this home\'s price at which, ten years from now, this scenario\'s net worth matches ' + escapeAttr(currentScenario()) + '\'s — the projection on Plan, with only the price growth changed"><span>Matches ' + escapeAttr(currentScenario()) + ' in 10 yrs if prices grow</span><b>…</b></div>' : '');
}
function scenarioBuysHome(scenario){
  var cfg = state.purchase && state.purchase[scenario], inv = state.invest && state.invest[scenario];
  return !!(cfg && cfg.enabled && !(inv && inv.enabled));
}
export function breakEvenText(be){
  if(!be) return "";
  if(be.below != null) return "even if they fall";
  if(be.above != null) return "over " + be.above + "%/yr";
  return be.pct + "%/yr";
}
var breakEvenTimer = null;
function fillBreakEvensSoon(){
  if(breakEvenTimer) clearTimeout(breakEvenTimer);
  breakEvenTimer = setTimeout(function(){
    breakEvenTimer = null;
    var base = currentScenario();
    var baseKey = JSON.stringify([state.projection, scenarioTotals(base).netMonthly, totalNetWorthValue(), state.cashRate && state.cashRate.rate]);
    document.querySelectorAll("#cards [data-card-breakeven]").forEach(function(el){
      var sc = el.getAttribute("data-card-breakeven");
      // This runs a tick after the cards were drawn. If the household was replaced in between (reset, an import,
      // sample data, another tab's save) the cards still on screen name scenarios that are gone, and
      // scenarioTotals() threw on one — found by the keyboardaudit journey on a slowed CPU (#267).
      if((state.scenarios || []).indexOf(sc) === -1 || !state.home[sc]) return;
      var key = baseKey + JSON.stringify([state.purchase[sc], effectiveChanges(sc, state), scenarioTotals(sc).netMonthly]);
      var b = el.querySelector("b");
      if(b) b.textContent = breakEvenText(breakEvenGrowthCached(sc, 10, key)) || "—";
    });
  }, 0);
}
function regularOf(t){ return t.regularNetMonthly != null ? t.regularNetMonthly : t.netMonthly; }

// Every scenario's normal month of savings on one scale — which comes out ahead, at a glance, before reading a card.
// Shown with two or more. The Current situation is marked; the selected scenario is highlighted.
// Today deliberately keeps showing the Current situation (figures describing today must not
// become what-ifs), so nothing here promises to put a scenario on Today.
export function scenarioCompareHtml(){
  if((state.scenarios || []).length < 2) return "";
  var rows = state.scenarios.map(function(s){ var v = 0; try { v = regularOf(scenarioTotals(s)); } catch(e){ v = 0; } return { name: s, v: v }; });
  var max = Math.max.apply(null, rows.map(function(r){ return Math.abs(r.v); }).concat([1]));
  return '<p class="sc-compare-title">Saved in a normal month</p><ul class="sc-compare-list">' + rows.map(function(r){
    var base = r.name === state.baselineScenario, active = r.name === state.activeScenario;
    return '<li class="' + (active ? 'is-active' : '') + '"><span class="sc-compare-name">' + escapeAttr(r.name) + (base ? ' <small>today</small>' : '') + '</span>' +
      '<span class="sc-compare-track" role="img" aria-label="' + escapeAttr(r.name + (base ? " (current situation)" : "") + ": " + fmtCurrency0.format(r.v) + " a month") + '">' +
        '<span class="sc-compare-fill' + (r.v < 0 ? ' neg' : base ? ' base' : '') + '" style="width:' + (Math.abs(r.v) / max * 100).toFixed(1) + '%"></span></span>' +
      '<b class="' + (r.v < 0 ? 'neg' : '') + '">' + fmtCompact(r.v) + '</b></li>';
  }).join("") + '</ul>';
}
function renderScenarioCompare(){
  var el = document.getElementById("scenarioSavingsStrip");
  if(!el) return;
  var html = scenarioCompareHtml();
  el.hidden = !html;
  el.innerHTML = html;
}
// Archived scenarios (November 2026): each with when it was put away, Restore, and Delete for good.
export function archivedScenariosHtml(list){
  list = list || [];
  if(!list.length) return "";
  return '<details class="ledger sc-archive"><summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8" aria-hidden="true"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg>' +
      '<h2 class="section-title">Archived scenarios</h2></div><div class="ledger-total">' + list.length + '</div></summary>' +
    '<div class="ledger-body"><p class="ledger-note" style="margin:0 0 8px">Put away with everything they had. Restore one to see it again.</p><ul class="sc-archive-list">' +
    list.map(function(e, i){
      return '<li><span class="sc-archive-name"><b>' + escapeAttr(e.name) + '</b>' + (e.archivedOn ? '<small>Archived ' + escapeAttr(fmtDate(e.archivedOn, { year: true })) + '</small>' : '') + '</span>' +
        '<button type="button" class="btn btn-sm" data-restore-archived="' + i + '">Restore</button>' +
        '<button type="button" class="btn btn-sm btn-danger" data-delete-archived="' + i + '" aria-label="' + escapeAttr("Delete " + e.name + " for good") + '">Delete</button></li>';
    }).join("") + '</ul></div></details>';
}

export function renderCards(){
  var el = document.getElementById("cards");
  var allRates = state.scenarios.map(function(s){ return scenarioTotals(s).rate; });
  var maxAbsRate = Math.max.apply(null, allRates.map(Math.abs).concat([0.01]));
  var canDelete = state.scenarios.length > 1;

  var baseT = null;
  try { baseT = scenarioTotals(currentScenario()); } catch(e){ baseT = null; }
  var html = state.scenarios.map(function(scenario){
    var t = scenarioTotals(scenario);
    var fundingShort = t.draw && t.draw.short > 0;
    var isActive = state.activeScenario === scenario;
    var isBaseline = state.baselineScenario === scenario;
    return (
      // v3.139.0: the card is still clicked as a whole, but the radio a keyboard and a screen reader
      // reach is its dot — the card also holds the ⋯ menu and an Edit link, and a radio can't hold buttons.
      '<div class="card-select" data-scenario="' + escapeAttr(scenario) + '">' +
        '<div class="card' + (isActive ? " is-active" : "") + '">' +
          '<div class="card-top">' +
            '<span class="card-name"><span class="card-name-text">' + escapeAttr(scenario) + '</span>' + (isBaseline ? '<span class="home-baseline-badge" title="Your current, real-life situation">Current situation</span>' : "") + '</span>' +
            '<span class="card-controls">' +
              // v3.32.1: rename/clone/delete moved behind one ⋯ — three icon buttons took ~150px of a
              // ~200px header and cut every name but the first to "Buy …".
              '<span class="page-overflow card-overflow">' +
                '<button type="button" class="page-overflow-btn card-overflow-btn" data-overflow-toggle aria-haspopup="true" aria-expanded="false" aria-label="More for ' + escapeAttr(scenario) + '" title="Rename, clone or delete">⋯</button>' +
                '<span class="page-overflow-menu" data-overflow-menu hidden>' +
                  '<button type="button" class="btn btn-sm btn-ghost" data-rename="' + escapeAttr(scenario) + '">Rename</button>' +
                  '<button type="button" class="btn btn-sm btn-ghost" data-clone="' + escapeAttr(scenario) + '" title="Copy this scenario\'s home costs, purchase/invest setup and any overrides into a new one">Clone</button>' +
                  // v3.181.0: Make it real moved here from the scenario's block.
                  (!isBaseline ? '<button type="button" class="btn btn-sm btn-ghost" data-make-real="' + escapeAttr(scenario) + '">Make it real…</button>' : "") +
                  // November 2026 (the owner): put away, to restore later — kept whole, off every list till then.
                  (canDelete && !isBaseline ? '<button type="button" class="btn btn-sm btn-ghost" data-archive="' + escapeAttr(scenario) + '">Archive</button>' : "") +
                  (canDelete && !isBaseline ? '<button type="button" class="btn btn-sm btn-danger menu-danger" data-delete="' + escapeAttr(scenario) + '">Delete</button>' : "") +
                '</span>' +
              '</span>' +
              '<button type="button" class="card-radio" role="radio" aria-checked="' + (isActive ? "true" : "false") + '" aria-label="Select ' + escapeAttr(scenario) + ' to compare"></button>' +
            '</span>' +
          '</div>' +
          '<div>' +
            // v3.102.0: /mo is a normal month — the same figure as the header — and the year carries
            // the bonuses, so the two never disagree without saying why.
            '<div class="card-savings' + (regularOf(t) < 0 ? " neg" : "") + '">' + fmtCurrency0.format(regularOf(t)) + '<span style="font-size:var(--fs-sm);font-weight:400;color:var(--ink-soft)"> /mo</span></div>' +
            '<div class="card-sub">' + fmtCurrency0.format(t.netYearly) + ' / year net savings' + (t.oneOffYearly > 0.5 ? ', incl. ' + fmtCurrency0.format(t.oneOffYearly) + ' bonuses' : '') + '</div>' +
          '</div>' +
          (fundingShort ? '<p class="card-funding down">Funding incomplete · ' + fmtCurrency0.format(t.draw.short) + ' short<br><small>Projection assumes this gap is funded.</small></p>' : '') +
          '<div class="card-bar-track"><div class="card-bar-fill' + (t.rate < 0 ? " neg" : "") + '" style="width:' + Math.min(100, Math.abs(t.rate) / maxAbsRate * 100) + '%"></div></div>' +
          '<div class="card-stats"><span>Savings rate</span><b>' + fmtPercent1.format(t.rate) + '</b></div>' +
          '<div class="card-stats"><span>Home cost / mo</span><b>' + fmtCurrency0.format(t.homeMonthly) + '</b></div>' +
          scenarioSturdinessHtml(scenario, t) +
          // Item 257: what it changes in a month's spending, opening the breakdown on its page.
          (!isBaseline && baseT && Math.abs(t.expensesMonthly - baseT.expensesMonthly) >= 1 ? '<button type="button" class="card-diff-link" data-edit-scenario="' + escapeAttr(scenario) + '" data-sc-open-diff>' +
            (t.expensesMonthly >= baseT.expensesMonthly ? 'Costs ' + fmtCurrency0.format(t.expensesMonthly - baseT.expensesMonthly) + '/mo more than today' : 'Costs ' + fmtCurrency0.format(baseT.expensesMonthly - t.expensesMonthly) + '/mo less than today') + ' →</button>' : '') +
          // v3.181.0 (item 212): Edit opens the scenario on its own page; a draft left there says so.
          ((state.scenarioNotes || {})[scenario] ? '<p class="card-note">' + escapeAttr(state.scenarioNotes[scenario]) + '</p>' : '') +
          (hasDraft(scenario) && draftChanged(scenario) ? '<span class="card-draft">Unsaved changes</span>' : '') +
          '<button type="button" class="card-edit-link" data-edit-scenario="' + escapeAttr(scenario) + '">' + (isBaseline && !(state.home[scenario] || []).length ? "Where you live today →" : hasDraft(scenario) && draftChanged(scenario) ? "Continue editing →" : "Edit this scenario →") + '</button>' +
        '</div>' +
      '</div>'
    );
  }).join("") +
  '<button type="button" class="add-card" id="addScenarioBtn"><span class="add-plus">+</span> <span class="add-label">Add scenario</span></button>';

  el.innerHTML = html;
  var archiveEl = document.getElementById("scenarioArchiveList");
  if(archiveEl){ var a = archivedScenariosHtml(state.scenarioArchive); archiveEl.innerHTML = a; archiveEl.hidden = !a; }
  renderScenarioCompare();
  fillBreakEvensSoon();
  renderDashboardStats();
}

// The setup panel: what's still empty, and one link to the next thing worth doing.
//
// Eight independent pages, and nothing ever connected them — enter income and the app says nothing
// about expenses. Every Dashboard figure is derived from data spread across four tabs, so until all
// four have something in them the page is a wall of zeroes with no hint as to which tab is the
// missing one. This is the thread through it. Not a wizard: every page stays reachable in any
// order, and the whole thing dismisses for good.
export function renderSetupPanel(nothingEntered){
  var el = document.getElementById("dashboardSetup");
  if(!el) return;
  var opts = setupOpts();
  // #309: one setup at a time — the first month waits while the setup sheet is open, or about to open by itself at
  // startup, and appears once setup is finished or skipped. (Not whenever setup is merely due: after Reset, nothing
  // opens the sheet, and the card's Guided setup is the way in.) One count too: the planning profile's "0 of 5
  // sections" was a second one beside "step 1 of 4" (Reports still has it).
  var show = shouldShowSetup(state, opts) && !firstRun.open && !firstRun.pending;
  el.hidden = !show;
  if(!show){ el.innerHTML = ""; return; }
  el.innerHTML = firstMonthHtml(state, setupProgress(state, opts), nothingEntered);
}
// What the budget step needs to know: whether a budget can be proposed from the spending yet.
export function setupOpts(){
  var budget = null;
  try { budget = proposeHouseholdBudget(state, currentScenario(), localDateStr()); } catch(e){ budget = null; }
  return { budget: budget, today: localDateStr() };
}
// v3.162.0 (item 192): "Your first month" — the household's own month as the setup has it so far, and
// one next step. The list of everything left is gone: one step is a next move, five are a chore.
export function firstMonthHtml(st, p, nothingEntered){
  var t = null;
  try { t = scenarioTotals(st.activeScenario); } catch(e){ t = null; }
  var figures = t && t.incomeMonthly > 0
    ? '<div class="fm-figures">' +
        '<div><span>Comes in</span><b>' + fmtCurrency0.format(t.incomeMonthly) + '</b></div>' +
        '<div><span>Planned out</span><b>' + fmtCurrency0.format(t.expensesMonthly) + '</b></div>' +
        '<div><span>Left a month</span><b class="' + (t.netMonthly < 0 ? "neg" : "pos") + '">' + (t.netMonthly < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(t.netMonthly)) + '</b></div>' +
      '</div>'
    : '';
  var n = p.next;
  return '<div class="setup-head">' +
      '<div><b>Your first month</b> <span class="setup-count">step ' + ((p.nextIndex >= 0 ? p.nextIndex : p.done) + 1) + ' of ' + p.total + '</span></div>' +
      '<button type="button" class="icon-btn" data-setup-dismiss aria-label="Hide your first month" title="Hide this — every page stays in the menu">✕</button>' +
    '</div>' + figures +
    '<p class="setup-next"><b>' + escapeAttr(n.label) + '</b><br><span>' + escapeAttr(n.hint) + '</span></p>' +
    '<div class="setup-actions">' +
      '<button type="button" class="btn btn-primary" data-setup-go="' + escapeAttr(n.page) + '"' + (n.sub ? ' data-setup-sub="' + escapeAttr(n.sub) + '"' : '') + (n.open ? ' data-setup-open="' + escapeAttr(n.open) + '"' : '') + '>' + escapeAttr(n.label) + ' →</button>' +
      (nothingEntered ? '<button type="button" class="btn" data-firstrun-open>Guided setup</button><button type="button" class="btn" data-dash-start="sample">Look around with sample data</button>' : "") +
    '</div>';
}

export function dashboardRiskSignals(t, emergency, missing){
  if(missing) return ["Add income and spending to assess cash-flow risk."];
  var warnings = [], monthly = t.regularNetMonthly != null ? t.regularNetMonthly : t.netMonthly;
  if(Number.isFinite(monthly) && monthly < 0) warnings.push("Normal-month cash flow is negative; review income and costs.");
  if(emergency.monthly > 0 && emergency.available < emergency.target) warnings.push("Essential cash reserve is below the " + emergency.months + "-month target.");
  if(emergency.unclassified && emergency.unclassified.length) warnings.push(emergency.unclassified.length + " expense line(s) need classification; reserve estimate may change.");
  if(!emergency.monthly) warnings.push("Essential expenses are missing or zero; reserve coverage cannot be assessed.");
  return warnings;
}
export function dashboardRiskSignalsHtml(warnings){
  if(!warnings.length) return '<p class="ledger-note">No immediate cash-flow or essential-reserve warnings from entered figures. Estimates only.</p>';
  return '<ul class="ledger-note" aria-label="Financial decision risks">' + warnings.map(function(w){ return '<li>' + escapeAttr(w) + '</li>'; }).join("") + '</ul>';
}
// Side-by-side scenario trade-offs reuse the same monthly figures as the scenario cards.
export function scenarioTradeoffRows(scenarios, totalsFn, baseline, reserveFn, projectionFn){
  var base = totalsFn(baseline);
  var baselineProjection = projectionFn ? projectionFn(baseline) : null;
  return scenarios.map(function(name){
    var t = totalsFn(name);
    var reserve = reserveFn ? reserveFn(name) : null;
    var funding = t.draw || null;
    var projected = projectionFn ? projectionFn(name) : null;
    return { name: name, monthly: regularOf(t), monthlyDifference: regularOf(t) - regularOf(base),
      homeMonthly: t.homeMonthly, expenseDifference: t.expensesMonthly - base.expensesMonthly,
      projectedNetWorth: Number.isFinite(projected) ? projected : null,
      projectedDifference: Number.isFinite(projected) && Number.isFinite(baselineProjection) ? projected - baselineProjection : null,
      upfrontCash: Number(t.cashOut) || 0,
      fundingShortfall: funding ? Math.max(0, Number(funding.short) || 0) : 0,
      reserve: reserve ? { essentialMonthly: reserve.monthly, available: reserve.available,
        coveredMonths: reserve.coveredMonths, target: reserve.target,
        targetGap: Number.isFinite(reserve.target) && Number.isFinite(reserve.available) ? Math.max(0, reserve.target - reserve.available) : null,
        unclassified: (reserve.unclassified || []).length } : null };
  });
}
// Explicitly flag inputs that make a comparison incomplete or potentially outdated.
export function scenarioComparisonDataNotes(rows, staleCount, hasIncome, hasExpenses){
  var notes = [];
  if(!hasIncome) notes.push('Income is missing; monthly cash-flow comparisons are incomplete.');
  if(!hasExpenses) notes.push('Expenses are missing; savings and runway comparisons are incomplete.');
  if(staleCount > 0) notes.push(staleCount + ' asset value(s) are due an update; liquidity and net-worth figures may be outdated.');
  if(rows.some(function(r){ return r.reserve && r.reserve.unclassified > 0; }))
    notes.push('Some expenses are unclassified; essential-reserve estimates may change.');
  if(rows.some(function(r){ return r.fundingShortfall > 0; }))
    notes.push('At least one scenario has an upfront funding gap; do not treat it as fully funded.');
  if(rows.some(function(r){ return Number.isFinite(r.monthly) && r.monthly < 0; }))
    notes.push('At least one scenario has negative normal-month cash flow; review how ongoing shortfalls would be funded.');
  if(rows.some(function(r){ return !Number.isFinite(r.monthly) || !Number.isFinite(r.homeMonthly) || !Number.isFinite(r.expenseDifference); }))
    notes.push('At least one scenario has missing or invalid cash-flow inputs; comparisons may be incomplete.');
  if(rows.some(function(r){ return Number.isFinite(r.homeMonthly) && r.homeMonthly < 0; }))
    notes.push('At least one scenario has negative housing costs; check for incorrectly signed or duplicated inputs.');
  if(rows.some(function(r){ return r.reserve && Number.isFinite(r.reserve.essentialMonthly) && r.reserve.essentialMonthly < 0; }))
    notes.push('At least one scenario has negative essential expenses; check classifications and expense amounts.');
  return notes;
}
export function scenarioComparisonDataNotesHtml(notes){
  if(!notes.length) return '';
  return '<div class="ledger-note" role="note" aria-label="Comparison data quality"><strong>Check these inputs</strong><ul>' +
    notes.map(function(note){ return '<li>' + escapeAttr(note) + '</li>'; }).join('') + '</ul></div>';
}
// A short, readable overview before the wide comparison table on narrow screens.
export function scenarioTradeoffHighlightsHtml(rows, baseline){
  if(rows.length < 2) return '';
  var signed = function(n){ return (n < 0 ? '−' : '+') + fmtCurrency0.format(Math.abs(n)); };
  return '<div class="ledger-note" role="group" aria-label="Scenario comparison highlights"><strong>At a glance</strong><ul>' +
    rows.map(function(r){
      var parts = ['normal-month difference ' + signed(r.monthlyDifference)];
      if(Number.isFinite(r.projectedDifference)) parts.push('projected net-worth difference ' + signed(r.projectedDifference));
      if(r.fundingShortfall > 0) parts.push('upfront funding gap ' + fmtCurrency0.format(r.fundingShortfall));
      if(r.reserve && r.reserve.targetGap > 0) parts.push('essential-reserve target gap ' + fmtCurrency0.format(r.reserve.targetGap));
      return '<li><strong>' + escapeAttr(r.name) + '</strong>: ' + parts.join('; ') + '</li>';
    }).join('') + '</ul><small>Differences are against ' + escapeAttr(baseline) + '. These figures are not a recommendation or ranking; review the full comparison and assumptions below.</small></div>';
}
export function scenarioTradeoffHtml(rows, baseline, notes, horizonYears){
  if(rows.length < 2) return '';
  var money = function(n){ return (n < 0 ? '−' : '+') + fmtCurrency0.format(Math.abs(n)); };
  var hasReserve = rows.every(function(r){ return !!r.reserve; });
  var hasProjection = Number.isFinite(horizonYears) && horizonYears > 0 && rows.every(function(r){ return Number.isFinite(r.projectedNetWorth); });
  var hasProjectedDifference = hasProjection && rows.every(function(r){ return Number.isFinite(r.projectedDifference); });
  var hasReserveGap = hasReserve && rows.every(function(r){ return Number.isFinite(r.reserve.targetGap); });
  var hasFunding = rows.every(function(r){ return Number.isFinite(r.upfrontCash) && Number.isFinite(r.fundingShortfall); });
  var coverage = function(r){ return r.reserve.essentialMonthly > 0 && r.reserve.coveredMonths != null && Number.isFinite(r.reserve.coveredMonths) ? fmtRunway.format(r.reserve.coveredMonths) + ' mo' : '—'; };
  return '<details class="scenario-tradeoffs"><summary>Compare monthly trade-offs</summary>' +
    scenarioTradeoffHighlightsHtml(rows, baseline) + '<div class="ledger-note" role="region" aria-label="Scenario comparison table; scroll horizontally to see all columns" tabindex="0" style="overflow-x:auto"><table><caption>Normal-month cash flow and spending, compared with ' + escapeAttr(baseline) + '</caption>' +
    '<thead><tr><th scope="col">Scenario</th><th scope="col">Net / mo</th><th scope="col">Difference / mo</th><th scope="col">Home / mo</th><th scope="col">Costs difference / mo</th>' + (hasProjection ? '<th scope="col">Projected net worth (' + horizonYears + ' yr)</th>' : '') + (hasProjectedDifference ? '<th scope="col">Projected difference vs baseline</th>' : '') + (hasFunding ? '<th scope="col">Upfront cash</th><th scope="col">Funding gap</th>' : '') + (hasReserve ? '<th scope="col">Essential / mo</th><th scope="col">Cash + offsets</th><th scope="col">Essential runway</th>' : '') + (hasReserveGap ? '<th scope="col">Reserve target gap</th>' : '') + '</tr></thead><tbody>' +
    // #266: each outcome links to what makes it — the scenario's own page, where its changes are edited. The button is
    // named by the scenario alone: it's also the row's header, which every cell in the row is read with.
    rows.map(function(r){ return '<tr><th scope="row"><button type="button" class="link-btn" data-edit-scenario="' + escapeAttr(r.name) + '">' + escapeAttr(r.name) + '</button></th><td>' + money(r.monthly) +
      '</td><td>' + money(r.monthlyDifference) + '</td><td>' + fmtCurrency0.format(r.homeMonthly) +
      '</td><td>' + money(r.expenseDifference) + '</td>' + (hasProjection ? '<td>' + fmtCurrency0.format(r.projectedNetWorth) + '</td>' : '') + (hasProjectedDifference ? '<td>' + money(r.projectedDifference) + '</td>' : '') + (hasFunding ? '<td>' + fmtCurrency0.format(r.upfrontCash) + '</td><td>' + (r.fundingShortfall > 0 ? fmtCurrency0.format(r.fundingShortfall) + ' short' : '—') + '</td>' : '') + (hasReserve ? '<td>' + fmtCurrency0.format(r.reserve.essentialMonthly) + '</td><td>' + fmtCurrency0.format(r.reserve.available) + '</td><td>' + coverage(r) + (r.reserve.unclassified ? ' (check classifications)' : '') + '</td>' : '') + (hasReserveGap ? '<td>' + (r.reserve.targetGap > 0 ? fmtCurrency0.format(r.reserve.targetGap) + ' short' : '—') + '</td>' : '') + '</tr>'; }).join('') +
    '</tbody></table></div>' +
    '<p class="ledger-note sc-tradeoff-links">Change a scenario: tap its name. The horizon' + (hasProjection ? ' (' + horizonYears + ' yr)' : '') + ', returns and rates: ' +
      '<button type="button" class="link-btn" data-go="plan/projections">Plan → Projections</button>.</p>' +
    scenarioComparisonDataNotesHtml(notes || []) + '<p class="ledger-note">Differences use the current situation as reference. Positive cost difference means more spending. Normal months exclude one-off income. Projected difference compares each scenario with the baseline at the same horizon, not with today’s net worth. Projected net worth uses the same scenario projection engine and selected horizon as Plan’s long-term projection; it depends on assumed returns, rates and costs and is not a guaranteed outcome. Upfront cash and funding gap come from each scenario’s existing purchase and cash-draw calculation. A funding gap means the modeled cash sources cannot fully cover the upfront cost. Essential runway and reserve target gap use the current recorded cash and offset balances for every scenario, not a forecast of cash left after a future purchase or investment. Reserve target gap is the difference between the scenario’s essential-reserve target and those current balances; it is not the same as an upfront funding gap. A dash means essential spending is missing or zero. These are estimates, not guarantees.</p></details>';
}
// Keep the setup entry and the scenario comparison current after an edit.
export function renderDashboardStats(){ return keepUi(drawDashboardStats); }
function drawDashboardStats(){
  const intro = document.getElementById("dashboardIntro");
  if(intro && !intro.closest(".app-page").hidden){
    const empty = !state.assets.length && !state.properties.length && !state.income.length && !state.shared.length;
    intro.classList.toggle("help", !empty);
    intro.textContent = empty
      ? "Your household finances start with your pay. Add your income to get going."
      : "Check cash through payday and take care of what needs you.";
    renderSetupPanel(empty);
  }
  const el = document.getElementById("scenarioTradeoffsBody");
  if(!el || el.closest(".app-page").hidden || el.closest(".plan-subpage").hidden) return;
  if(state.scenarios.length < 2){ el.innerHTML = ""; return; }
  const baseline = state.baselineScenario || currentScenario();
  const horizon = Math.max(1, Number(state.projection.horizonYears) || 1);
  const rows = scenarioTradeoffRows(state.scenarios, scenarioTotals, baseline,
    name => emergencyFund({ scenario: name }),
    name => computeNetWorthSeries(name, horizon).at(-1)?.y ?? null);
  const notes = scenarioComparisonDataNotes(rows, staleAssets().length, state.income.length > 0,
    rows.some(row => scenarioTotals(row.name).expensesMonthly > 0));
  el.innerHTML = scenarioTradeoffHtml(rows, baseline, notes, horizon);
}

var SAVINGS_GO = {
  income: ["expenses", "income", "Income"], budget: ["expenses", "budget", "Budget"],
  property: ["properties", "", "Accounts → Property"], scenario: ["plan", "scenarios", "Plan → Scenarios"]
};
export function savingsBreakdownHtml(b, scenario){
  var line = function(r){ return { label: r.label, monthly: r.monthly, oneOff: r.oneOff }; };
  var used = {};
  b.income.concat(b.out).forEach(function(r){ if(r.go) used[r.go] = true; });
  var links = Object.keys(SAVINGS_GO).filter(function(k){ return used[k]; }).map(function(k){
    var g = SAVINGS_GO[k];
    return '<button type="button" class="calc-hint-link" data-adv-go="' + g[0] + '"' + (g[1] ? ' data-adv-sub="' + g[1] + '"' : '') + '>' + escapeAttr(g[2]) + '</button>';
  });
  return '<p class="savings-why-source">Scenario: <strong>' + escapeAttr(scenario) + '</strong></p>' +
    '<p class="savings-why-note">Money in after tax, less everything that goes out each month — the budget and, worked out from each loan, ' +
      'an investment property\'s repayments. Bonuses and refunds come once a year, so a normal month leaves them out.</p>' +
    budgetPlanHtml({ income: b.income.map(line), groups: b.out.map(line), net: b.average }) +
    // Item 256: what isn't money out but still costs — a P&I loan paying down slower.
    ((b.notes || []).length ? '<ul class="savings-why-notes">' + b.notes.map(function(n){ return '<li>' + escapeAttr(n) + '</li>'; }).join("") + '</ul>' : '') +
    (links.length ? '<p class="savings-why-links">Change these in ' + links.join(" · ") + '</p>' : '');
}
// Every other total on this page (scenarioTotals, the cards above) smooths every item — Weekly
// through Yearly alike — into one flat monthly-equivalent average. That hides real shape: a
// Yearly bonus or house-insurance bill doesn't actually land evenly across the year, it lands
// once, in one month. This instead places every less-than-monthly item (Quarterly, Half-yearly,
// Yearly) in the actual month it's due
// (calc/cashflow.js) so a month that's genuinely going to run tight — or genuinely has room to
// save more — shows up as such, rather than being averaged away.
function renderCashFlowForecastPanel(){
  var panel = document.getElementById("cashFlowForecastPanel");
  if(!panel) return;
  var caption = document.getElementById("cashFlowLowestBalance");
  if(!state.income.length && !state.shared.length){
    if(caption) caption.textContent = "";
    panel.innerHTML = '<h2 class="section-title">12-month cash flow forecast</h2><p class="fire-note">Add some income and expenses to see a month-by-month forecast here.</p>';
    return;
  }
  var forecast = monthlyCashFlowForecast(12);
  var liquidity = liquidityForecast(liquidityInputs(forecast.months));
  if(caption){
    var low = liquidity.lowest;
    caption.textContent = low ? "Lowest balance " + liquidityMoney(low.balance) + " · " + liquidityLowWhen(low) : "";
    caption.className = "mobile-fold-caption " + liquidityTone(liquidity);
  }
  // v3.33.0: a run of months with nothing landing in them is one row ("Oct – Jan · 4 steady
  // months"), not twelve identical "steady month — no one-off items" lines with the months that
  // actually differ buried among them.
  var groups = [];
  forecast.months.forEach(function(m){
    var last = groups[groups.length - 1];
    if(!m.items.length && last && last.steady && Math.round(last.net) === Math.round(m.net)) last.months.push(m);
    else groups.push({ steady: !m.items.length, net: m.net, months: [m] });
  });
  var rows = groups.map(function(g){
    var first = g.months[0], end = g.months[g.months.length - 1];
    var label = MONTH_NAMES[first.month - 1].slice(0, 3) + " " + String(first.year).slice(2) +
      (g.months.length > 1 ? " – " + MONTH_NAMES[end.month - 1].slice(0, 3) + " " + String(end.year).slice(2) : "");
    var note = g.steady
      ? (g.months.length > 1 ? g.months.length + " steady months" : "steady month")
      : first.items.map(function(it){ return escapeAttr(it.what) + " " + (it.side === "income" ? "+" : "−") + fmtCurrency0.format(it.amount); }).join(", ");
    var color = g.net < -0.5 ? "var(--bad-ink)" : (g.net > 0.5 ? "var(--good-ink)" : "");
    return '<div class="forecast-row' + (g.steady ? " is-steady" : "") + '"><span class="forecast-when">' + escapeAttr(label) + '</span>' +
      '<span class="forecast-note">' + note + '</span>' +
      '<span class="forecast-amt"' + (color ? ' style="color:' + color + '"' : '') + '>' + (g.net >= 0 ? "+" : "−") + fmtCurrency0.format(Math.abs(g.net)) +
      (g.months.length > 1 ? '<small> each</small>' : '') + '</span></div>';
  }).join("");
  var reserveNote = (forecast.reserveIncome || forecast.reserveExpense)
    ? '<p class="fire-note help">Includes ' + fmtCurrency0.format(Math.max(0, forecast.reserveExpense - forecast.reserveIncome)) + '/mo set aside for items marked "no fixed timing" (e.g. Extras, property maintenance) — spread evenly rather than expected on a specific date.</p>'
    : '';
  var fullBudget = forecast.fullBudgetMonths ? liquidityForecast(liquidityInputs(forecast.fullBudgetMonths)) : null;
  var spendingNote = fullBudget ? '<p class="fire-note help">Uses your expected spending where you’ve entered an amount.' +
    (fullBudget.lowest ? ' If you use the full budget, the lowest projected balance is ' + liquidityMoney(fullBudget.lowest.balance) +
      ' ' + liquidityLowWhen(fullBudget.lowest) + '.' : '') + '</p>' : '';
  const coverage = liquidity.missing.length ? '<div class="forecast-coverage"><strong>Partial forecast</strong><p>' +
    escapeAttr(liquidity.missing[0]) + '</p><button type="button" class="link-btn" data-go="' +
    (liquidity.startCash == null ? 'networth' : 'properties') + '">' +
    (liquidity.startCash == null ? 'Review cash balances' : 'Review purchase details') + '</button></div>' : '';
  panel.innerHTML = '<h2 class="section-title">12-month cash flow forecast</h2>' +
    '<p class="forecast-scope">Household cash and offsets · month-end balances</p>' + coverage + spendingNote + liquidityHtml(liquidity) +
    '<h3 class="liq-sub">What each month adds or takes</h3>' +
    '<p class="fire-note help" style="margin-bottom:10px">Steady baseline ' + fmtCurrency0.format(forecast.baselineNet) + '/mo, adjusted below for annual/quarterly items landing in their actual month.</p>' +
    rows + reserveNote;
}
export { renderCashFlowForecastPanel };

// #454: the cash held, carried month by month through the forecast — a home being bought settling in its month, its
// loan's repayments after — with a rate rise to try and another scenario to set beside it (calc/liquidity.js).
// Session-only, like the app's other what-ifs.
export var liqUi = { stress: 0, compare: "" };
// #457: Today's "Where you stand" gathers the same inputs (with no rate rise).
export function liquidityInputs(months, stressPct){
  var loans = [];
  (state.properties || []).forEach(function(p){ (p.loans || []).forEach(function(l){ if(!l.endedOn) loans.push({ balance: loanBalance(l), offsetBalance: Number(l.offsetBalance) || 0, rate: Number(l.rate) || 0 }); }); });
  var hasCash = (state.assets || []).some(function(a){ return a.category === "Cash"; }) || (state.properties || []).some(function(p){ return (p.loans || []).some(function(l){ return Number(l.offsetBalance) > 0; }); });
  var reserve = null;
  try { reserve = emergencyFund().target; } catch(e){ reserve = null; }
  var today = localDateStr(), seen = new Set();
  var accounts = (state.accounts || []).filter(account => {
    const balance = accountBalance(account);
    const source = balance.source;
    if(balance.owed || (source?.kind !== "offset" && !(source?.kind === "asset" && source.record.category === "Cash")) ||
      seen.has(account.link)) return false;
    seen.add(account.link);
    return true;
  });
  var rolled = rolledBalances(accounts, { today, accountOf: transactionAccount });
  var movements = rolled.reduce((sum, row, i) => {
    const source = accountBalance(accounts[i]).source;
    return sum + (source.kind === "asset" ? toAudAmount(source.record, row.moved) : row.moved);
  }, 0);
  return { months: months, startCash: hasCash ? cashOnHand() + movements : null, projects: state.projects, transactions: state.transactions, eventSharing: state.eventSharing, accounts: state.accounts, purchases: state.purchases || [], properties:state.properties, loans: loans, stressPct: stressPct == null ? liqUi.stress : stressPct, reserveTarget: reserve, today: today };
}
function liquidityMonth(m){ return MONTH_NAMES[m.month - 1].slice(0, 3) + " " + String(m.year).slice(2); }
export function liquidityMoney(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n)); }
function liquidityLowWhen(low){ return low.now ? "today" : "end of " + liquidityMonth(low); }
function liquidityTone(f){ return f.shortfall > 0 ? "is-bad" : f.monthsUnderReserve > 0 ? "is-warn" : "is-good"; }
export function cashSourceLinkHtml(entry, label){
  if(entry.transactionId){
    return '<button type="button" class="btn btn-sm btn-ghost" data-detail="transaction" data-detail-id="' + escapeAttr(entry.transactionId) + '">' +
      escapeAttr(label) + '</button>';
  }
  if(!entry.eventId && !entry.purchaseId && !entry.propertyId) return escapeAttr(label);
  const page = entry.eventId ? "expenses/trips" : "properties";
  const record = entry.eventId ? "event-budget-" + entry.eventId : entry.propertyId ? "property-card-" + entry.propertyId : "buying-" + entry.purchaseId;
  return '<button type="button" class="btn btn-sm btn-ghost" data-go="' + page + '" data-go-record="' + escapeAttr(record) + '">' +
    escapeAttr(label) + '</button>';
}

function liquidityLowBreakdown(f, money, label){
  const end = f.months.findIndex(m => m.year === f.lowest.year && m.month === f.lowest.month);
  if(f.startCash == null || f.lowest.now || end < 0) return "";
  const months = f.months.slice(0, end + 1);
  const entries = months.flatMap((month, index) =>
    month.payments.concat(f.events.filter(event => event.index === index).map(event => ({
      ...event, what: event.what + " · settlement", amount: -event.cashToBring
    }))).map(entry => ({ ...entry, label: label(month) })));
  const commitments = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const other = f.lowest.balance - f.startCash - commitments;
  return '<details data-low-cash-breakdown><summary>What brings cash to this low point</summary><ul>' +
    '<li>Starting cash <b>' + money(f.startCash) + '</b></li><li>Other forecast changes through ' + label(f.lowest) +
    ' <b>' + money(other) + '</b></li>' + entries.map(entry => '<li>' + escapeAttr(entry.label) + ' · ' +
      cashSourceLinkHtml(entry, entry.what) + ' <b>' + money(entry.amount) + '</b></li>').join("") +
    '<li>Lowest month-end balance <b>' + money(f.lowest.balance) + '</b></li></ul></details>';
}

function liquidityHtml(f){
  if(!f.months.length) return "";
  var other = liqUi.compare && (state.scenarios || []).indexOf(liqUi.compare) !== -1 && liqUi.compare !== currentScenario() ? liqUi.compare : "";
  var g = other ? liquidityForecast(liquidityInputs(monthlyCashFlowForecast(12, other).months)) : null;
  var label = liquidityMonth, money = liquidityMoney;
  // The balance at each month's end as columns, a scenario's as a line over them, the reserve as a dashed line.
  var all = f.months.map(function(m){ return m.balance; }).concat(g ? g.months.map(function(m){ return m.balance; }) : []).concat(f.reserveTarget > 0 ? [f.reserveTarget] : []).concat([0]);
  var hi = Math.max.apply(null, all), lo = Math.min.apply(null, all), span = Math.max(1, hi - lo), W = 360, H = 120, n = f.months.length, cw = W / n;
  var y = function(v){ return Math.round((hi - v) / span * (H - 8) + 4); };
  var cols = f.months.map(function(m, i){
    var top = Math.min(y(m.balance), y(0)), h = Math.max(1, Math.abs(y(m.balance) - y(0)));
    return '<rect x="' + (i * cw + cw * 0.18).toFixed(1) + '" y="' + top + '" width="' + (cw * 0.64).toFixed(1) + '" height="' + h + '" class="liq-col' + (m.balance < 0 ? ' is-neg' : '') + (f.lowest && m.year === f.lowest.year && m.month === f.lowest.month && !f.lowest.now ? ' is-low' : '') + '"/>';
  }).join("");
  var line = g ? '<polyline class="liq-line" points="' + g.months.map(function(m, i){ return (i * cw + cw / 2).toFixed(1) + "," + y(m.balance); }).join(" ") + '"/>' : "";
  var reserve = f.reserveTarget > 0 ? '<line class="liq-reserve" x1="0" x2="' + W + '" y1="' + y(f.reserveTarget) + '" y2="' + y(f.reserveTarget) + '"/>' : "";
  var low = f.lowest;
  var summary = (f.startCash == null ? "From $0 (no cash balance recorded)" : "From " + money(f.startCash) + " in cash and offsets") + ", the lowest is " + money(low.balance) + (low.now ? " — today's" : " at the end of " + label(low)) + ".";
  var chart = '<svg class="liq-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + escapeAttr("Cash at the end of each month. " + summary + (g ? " The line is " + other + "." : "")) + '" preserveAspectRatio="none">' +
    '<line class="liq-zero" x1="0" x2="' + W + '" y1="' + y(0) + '" y2="' + y(0) + '"/>' + reserve + cols + line + '</svg>' +
    '<div class="liq-axis" aria-hidden="true"><span>' + label(f.months[0]) + '</span><span>' + label(f.months[n - 1]) + '</span></div>';
  var head = '<div class="liq-head ' + liquidityTone(f) + '"><span>Lowest balance</span><b>' + money(low.balance) + '</b><small>' + liquidityLowWhen(low) + '</small></div>';
  var notes = [];
  if(f.shortfall > 0) notes.push('<p class="liq-note is-bad">' + fmtCurrency0.format(f.shortfall) + ' short at the lowest point — move a payment, or plan where it comes from.</p>');
  else if(f.monthsUnderReserve > 0) notes.push('<p class="liq-note is-warn">' + f.monthsUnderReserve + ' month' + (f.monthsUnderReserve === 1 ? "" : "s") + ' under your emergency reserve of ' + fmtCurrency0.format(f.reserveTarget) + '.</p>');
  if(f.earmarked > 0 && f.available != null) notes.push('<p class="liq-note">' + (f.available >= 0
    ? fmtCurrency0.format(f.earmarked) + ' of today\'s cash is for settlement and Buying costs — ' + fmtCurrency0.format(f.available) + ' is free for emergencies' + (f.reserveTarget > 0 ? ' (reserve ' + fmtCurrency0.format(f.reserveTarget) + ')' : '') + '.'
    : 'Settlement and Buying costs need ' + fmtCurrency0.format(f.earmarked) + ' — ' + fmtCurrency0.format(-f.available) + ' more than today\'s cash and offsets, so none of it is free for emergencies.') + '</p>');
  f.events.forEach(function(e){ notes.push('<p class="liq-note">' + escapeAttr(e.what) + ' settles end of ' + label(f.months[e.index]) + ': ' + fmtCurrency0.format(e.cashToBring) + ' to bring' + (e.repayment > 0 ? ', then ' + fmtCurrency0.format(e.repayment) + '/mo on the loan' : '') + '.</p>'); });
  var scenarioOpts = [{ value: "", label: "Nothing" }].concat((state.scenarios || []).filter(function(n2){ return n2 !== currentScenario(); }).map(function(n2){ return { value: n2, label: n2 }; }));
  var controls = '<div class="liq-controls">' +
    pillsHtml({ id: "liq-stress", label: "Rates", name: "liq-stress", value: String(liqUi.stress), attrs: { "data-liq-stress": "1" },
      options: [{ value: "0", label: "As they are" }, { value: "1", label: "+1%" }, { value: "2", label: "+2%" }] }) +
    (scenarioOpts.length > 1 ? fieldHtml({ id: "liq-compare", label: "Set beside", type: "select", box: true, value: other, options: scenarioOpts, attrs: { "data-liq-compare": "1" } }) : '') + '</div>';
  var payments = f.months.filter(function(m){ return m.payments.length; }).map(function(m){
    return '<li><b>' + label(m) + '</b><ul>' + m.payments.map(function(payment){
      return '<li>' + cashSourceLinkHtml(payment, payment.what) +
        (payment.dueDate ? ' · Due ' + escapeAttr(fmtDate(payment.dueDate)) : '') + ' · ' + money(payment.amount) + '</li>';
    }).join("") + '</ul></li>';
  }).join("");
  var table = '<details class="liq-table"><summary>The numbers' + (f.assumptions.length || f.missing.length ? ' and what it assumes' : '') + '</summary>' +
    '<table><thead><tr><th scope="col">Month</th><th scope="col">In and out</th><th scope="col">Cash at the end</th>' + (g ? '<th scope="col">' + escapeAttr(other) + '</th>' : '') + '</tr></thead><tbody>' +
    f.months.map(function(m, i){ return '<tr><th scope="row">' + label(m) + '</th><td>' + money(m.net) + '</td><td>' + money(m.balance) + '</td>' + (g ? '<td>' + money(g.months[i].balance) + '</td>' : '') + '</tr>'; }).join("") +
    '</tbody></table>' +
    (payments ? '<p class="liq-k">' + (f.months.some(m => m.payments.some(payment => payment.kind === "purchase-bill")) ?
      'Planned payments by month' : 'Event payments by month') + '</p><ul>' + payments + '</ul>' : '') +
    (f.missing.length ? '<p class="liq-k">Missing</p><ul>' + f.missing.map(function(x){ return '<li>' + escapeAttr(x) + '</li>'; }).join("") + '</ul>' : '') +
    (f.assumptions.length ? '<p class="liq-k">Assumed</p><ul>' + f.assumptions.map(function(x){ return '<li>' + escapeAttr(x) + '</li>'; }).join("") + '</ul>' : '') + '</details>';
  return '<div class="liq">' + head + '<p class="liq-summary">' + escapeAttr(summary) + '</p>' + chart + notes.join("") + liquidityLowBreakdown(f, money, label) + controls + table + '</div>';
}

// v3.154.0: Insights' Upcoming bills panel is gone — the same list heads Home → Overview (Bills — next
// 2 weeks) and the Bills tab has the month.


// Compares real month-over-month asset growth (from logged history snapshots) against what the
// active scenario's own cash flow says should have been saved — a reality check on whether the
// plan's assumptions are holding up, not just a forward projection.
function renderActualVsExpectedPanel(scenario, t){
  var panel = document.getElementById("actualVsExpectedPanel");
  if(!panel) return;
  var expected = t.netMonthly;
  var actual = actualAssetGrowthLastMonth();
  if(!actual.hasData){
    panel.innerHTML =
      '<h3>Actual vs. expected <span style="font-weight:400;color:var(--ink-soft)">— last 30 days</span></h3>' +
      '<p class="fire-note">Record a value for at least one asset (Record value on each one in Accounts → Investments) on two occasions ~a month apart to compare real growth against ' + escapeAttr(scenario) + '\'s expected monthly surplus.</p>';
    return;
  }
  var gap = actual.deltaSum - expected;
  var gapWord = gap >= 0 ? "ahead of" : "behind";
  panel.innerHTML =
    '<h3>Actual vs. expected <span style="font-weight:400;color:var(--ink-soft)">— last 30 days</span></h3>' +
    '<div class="fire-stat-row"><span>Actual asset growth</span><b' + (actual.deltaSum < 0 ? ' style="color:var(--bad-ink)"' : '') + '>' + fmtCurrency0.format(actual.deltaSum) + '</b></div>' +
    '<div class="fire-stat-row"><span>' + escapeAttr(scenario) + ' expected surplus</span><b>' + fmtCurrency0.format(expected) + '/mo</b></div>' +
    '<div class="fire-stat-row"><span>Gap</span><b' + (gap < 0 ? ' style="color:var(--bad-ink)"' : ' style="color:var(--good-ink)"') + '>' + fmtCurrency0.format(Math.abs(gap)) + " " + gapWord + " plan</b></div>" +
    '<p class="fire-note help">Based on ' + actual.trackedCount + ' asset' + (actual.trackedCount === 1 ? "" : "s") + ' with a logged value from ~30 days ago and a current one. Doesn\'t include properties (no monthly re-valuation) or assets without an old-enough snapshot — log values regularly for a fuller picture.</p>';
}

// ---------------- Rendering: 50/30/20 + accounts ----------------
// The panels that were Insights' (the follow-up review, November 2026), each now on the page it's about: by account on
// Money → Bills, financial independence on Plan → Retirement, actual vs expected, how the projection has tracked and
// saved vs grown on Plan → Projections. One draw for all of them — each skips a panel that isn't in the page.
export function renderDetail(){
  // v3.172.0 (item 207): these describe the household as it is — never a scenario picked on Plan.
  var scenario = currentScenario();
  var t = scenarioTotals(scenario);
  renderActualVsExpectedPanel(scenario, t);
  renderProjectionAccuracyPanel();
  renderContributionsGrowth();
  renderFireProgress(scenario, t);
  var acctList = document.getElementById("acctList");
  if(!acctList) return;
  // state.shared items may carry a per-scenario override (see scenarioOverrides) — resolve each to its effective
  // amount before this breakdown sums them, so it agrees with what scenarioTotals() uses.
  var sharedForScenario = scenarioSharedItems(scenario, state).map(function(item){
    var amt = resolveSharedAmount(item, scenario);
    return amt === item.amount ? item : Object.assign({}, item, { amount: amt });
  });
  // MO-10: the PPOR mortgage rows are budget lines too (budgetLineItems lists them) — include
  // them here or the panel omits the household's largest outgoing. They carry their repayment
  // account from loanRepaymentAccount (MO-9), like the IP loan rows above.
  var combined = ipExpenseItemsForClassification().concat(sharedForScenario).concat(state.home[scenario] || []).concat(homeMortgageBudgetRows(state, scenario));
  var acctMap = sumByAccount(combined, "monthly");
  var entries = Object.keys(acctMap).map(function(k){ return [k, acctMap[k]]; }).sort(function(a,b){ return b[1]-a[1]; });
  var maxAcct = Math.max.apply(null, entries.map(function(e){ return e[1]; }).concat([1]));
  acctList.innerHTML = entries.length ? entries.map(function(e, i){
    return '<div class="acct-row"><span class="acct-name" title="' + e[0] + '">' + e[0] + '</span>' +
      '<span class="acct-track"><span class="acct-fill series-color-' + (i % 8) + '" style="width:' + (e[1]/maxAcct*100) + '%"></span></span>' +
      '<span class="acct-amt">' + fmtCurrency0.format(e[1]) + '</span></div>';
  }).join("") : emptyStateHtml("No budget lines yet.", { go: "expenses/budget", label: "Go to Budget →" });
}

// Financial independence, as two questions rather than one — see calc/fire.js for why.
//
// The old version of this panel reported a single "progress %" of total net worth against a 4%
// target. On a test household's data that counted $140,000 of super (about a third of the figure) and a car, and would
// have counted the family home the moment a Buy scenario was active. It answered "will the pot be
// big enough?" while staying silent on "can you reach 60 on what isn't super?", which is the
// question that actually decides whether an early retirement is possible.
function fireAgeSummaryHtml(settings){
  var person = settings.person ? escapeAttr(settings.person) + " · " : "";
  if(settings.currentAge == null) return '<p class="fire-age-context">' + person + 'Set a current age in Retirement above.</p>';
  var source = settings.ageFromPeople ? "From Tax → People" : "Saved planning age";
  var retire = settings.retireAge == null ? "Set a stop-working age in Retirement above." : "Stop working at " + settings.retireAge;
  return '<p class="fire-age-context">' + person + 'Age ' + settings.currentAge + ' today · ' + source + '<br>' + retire + '</p>';
}

// A timeline, not a progress bar: the point is *when* each pot becomes usable, which a percentage
// can't show. Accumulation up to the retirement age, then the bridge years that have to come from
// non-super money, then the wall at preservation age where super unlocks.
function fireBridgeHtml(settings, run){
  var span = Math.max(1, settings.preservationAge - settings.currentAge);
  var workPct = Math.max(0, Math.min(100, ((run.retireAge - settings.currentAge) / span) * 100));
  var bridgePct = Math.max(0, 100 - workPct);
  var bridgeClass = run.bridgeSurvives ? "ok" : "short";
  return '<div class="fire-timeline">' +
      '<div class="fire-seg work" style="flex:' + workPct + ' 1 0%"><span>' + (run.retireAge - settings.currentAge) + 'y saving</span></div>' +
      (bridgePct > 0 ? '<div class="fire-seg bridge ' + bridgeClass + '" style="flex:' + bridgePct + ' 1 0%"><span>' + run.bridgeYears + 'y bridge</span></div>' : "") +
    '</div>' +
    '<div class="fire-timeline-axis">' +
      '<span>now · ' + settings.currentAge + '</span>' +
      '<span>stop · ' + run.retireAge + '</span>' +
      '<span>super unlocks · ' + settings.preservationAge + '</span>' +
    '</div>';
}

function renderFireProgress(scenario, t){
  var panel = document.getElementById("firePanel");
  if(!panel) return;
  var settings = fireSettings();
  var split = fireWealthSplit();
  var annualExpenses = (t.sharedMonthly + t.homeMonthly) * 12;
  var targetFI = annualExpenses * 25;
  var head = '<h3>Financial independence <span style="font-weight:400;color:var(--ink-soft)">— 4% rule, in today\'s dollars</span></h3>';

  // What the money can and can't do, which is true whether or not any age has been entered yet.
  var excluded = split.pporEquity + split.vehicleOther;
  var splitHtml =
    '<div class="fire-stat-row"><span>Could fund an early retirement</span><b>' + fmtCurrency0.format(split.accessible) + '</b></div>' +
    '<div class="fire-stat-row"><span>Super — locked until ' + settings.preservationAge + '</span><b>' + fmtCurrency0.format(split.superValue) + '</b></div>' +
    (excluded > 0 ? '<div class="fire-stat-row"><span>Excluded (home, vehicles)</span><b>' + fmtCurrency0.format(excluded) + '</b></div>' : "") +
    '<div class="fire-stat-row"><span>Target to sustain ' + fmtCurrency0.format(annualExpenses) + '/yr</span><b>' + fmtCurrency0.format(targetFI) + '</b></div>';

  if(settings.currentAge == null || settings.retireAge == null){
    panel.innerHTML = head + fireAgeSummaryHtml(settings) + splitHtml +
      '<p class="fire-note">With both ages set, this can show whether you can reach ' + settings.preservationAge +
      ' on the money that isn\'t super. Until then this only answers whether the pot could ever be big enough — not whether you could get there.</p>';
    return;
  }

  var run = simulateRetirementAt(settings.retireAge);
  if(!run){ panel.innerHTML = head + fireAgeSummaryHtml(settings) + splitHtml; return; }
  var earliest = earliestWorkableRetirementAge();

  var verdict, verdictClass;
  if(run.passes){
    verdict = "Retiring at " + run.retireAge + " works on these numbers.";
    verdictClass = "ok";
  } else if(!run.bridgeSurvives){
    verdict = "Retiring at " + run.retireAge + " runs out before super unlocks.";
    verdictClass = "short";
  } else {
    verdict = "You'd reach " + settings.preservationAge + ", but the pot wouldn't sustain " + fmtCurrency0.format(annualExpenses) + "/yr.";
    verdictClass = "short";
  }
  var earliestNote = run.passes
    ? (earliest != null && earliest < run.retireAge ? " You could stop as early as " + earliest + "." : "")
    : (earliest != null ? " The earliest that works is " + earliest + "." : " No age up to 75 works on these numbers.");

  panel.innerHTML = head + fireAgeSummaryHtml(settings) +
    '<p class="fire-verdict ' + verdictClass + '">' + escapeAttr(verdict) + escapeAttr(earliestNote) + '</p>' +
    fireBridgeHtml(settings, run) +
    '<div class="fire-stat-row"><span>Accessible at ' + run.retireAge + '</span><b>' + fmtCurrency0.format(run.accessibleAtRetire) + '</b></div>' +
    (run.bridgeYears > 0
      ? '<div class="fire-stat-row"><span>Needed to cover the ' + run.bridgeYears + '-year bridge</span><b>' + fmtCurrency0.format(run.bridgeNeeded) + '</b></div>'
      : "") +
    '<div class="fire-stat-row"><span>Pot at ' + settings.preservationAge + ' (accessible + super)</span><b>' + fmtCurrency0.format(run.potAtPreservation) + '</b></div>' +
    '<div class="fire-stat-row"><span>Target at 4%</span><b>' + fmtCurrency0.format(run.targetFI) + '</b></div>' +
    splitHtml +
    '<p class="fire-note">Today\'s dollars throughout — returns are net of inflation, so these figures compare directly with the expenses you entered. Super keeps growing through the bridge but is never drawn on before ' + settings.preservationAge + '. Excludes the home you live in: selling it means buying or renting another.</p>';
}

// Freezes today's projection for the active scenario as a fixed line to grade real net worth
// against later (see renderProjectionAccuracyPanel()). Deliberately never re-run automatically —
// comparing against a projection re-computed with today's assumptions would make every check
// trivially "on track", since a fresh projection always starts from wherever you actually are.
// Re-clicking this (labelled "Reset" once a reference exists) intentionally throws the old one
// away, undoable via the toast — use it when you've knowingly changed the plan (new job,
// refinance), not as routine maintenance, since resetting erases whatever drift you'd otherwise
// be trying to see.
export function setProjectionReference(){
  var old = state.projectionReference;
  var scenario = currentScenario();
  var horizon = Math.max(1, Number(state.projection.horizonYears) || 1);
  state.projectionReference = {
    date: localDateStr(),
    scenario: scenario,
    horizonYears: horizon,
    // Pinned nominal: this reference is graded against state.netWorthLog, which records real
    // logged dollars. Deflating one side and not the other would make every check drift.
    series: computeNetWorthSeries(scenario, horizon, { realTerms: false })
  };
  renderDashboardStats();
  persist();
  showUndoToast((old ? "Reference projection reset" : "Reference projection set") + " to today's " + scenario + " projection", function(){
    state.projectionReference = old;
    renderDashboardStats();
    persist();
  });
}

// A manual, roughly-monthly data point — deliberately not derived from assets/properties/debts
// history, since those get logged whenever the user happens to update each item, not necessarily
// together or on any particular cadence.
export function logNetWorthSnapshot(){
  if(unconvertedHoldings().length){ showToast("Set the USD to AUD rate in Shares before recording net worth."); return; }
  var value = totalNetWorthValue();
  var dateStr = appendHistorySnapshot(state.netWorthLog, value);
  renderDashboardStats();
  persist();
  showToast("Logged net worth " + fmtCurrency0.format(value) + " (" + dateStr + ")");
}

function yearsSinceDate(dateStr, refDateStr){
  var ms = new Date(dateStr + "T00:00:00").getTime() - new Date(refDateStr + "T00:00:00").getTime();
  return ms / (365.25 * 24 * 60 * 60 * 1000);
}

// The reference projection's own points already sit on a whole-year grid (x: 0..horizonYears,
// from computeNetWorthSeries()); actual log entries are irregularly-dated real-world snapshots,
// converted to the same "years since reference" x-axis so the two overlay on one chart.
function renderProjectionAccuracyPanel(){
  var panel = document.getElementById("projectionAccuracyPanel");
  if(!panel) return;
  var ref = state.projectionReference;
  var setBtnHtml = '<button type="button" class="btn btn-sm btn-ghost" data-set-projection-reference>' + (ref ? "Reset reference projection" : "Set reference projection") + '</button>';
  if(!ref){
    panel.innerHTML =
      '<h3>Projection accuracy</h3>' +
      '<p class="fire-note">Set a reference projection to start tracking how ' + escapeAttr(currentScenario()) + '\'s projection holds up against reality over time. Once set, log your net worth roughly monthly ("Record net worth now" below) to build up the comparison.</p>' +
      '<div class="fire-stat-row" style="justify-content:flex-start;gap:8px">' + setBtnHtml + '</div>';
    return;
  }
  var logBtnHtml = '<button type="button" class="btn btn-sm btn-ghost" data-log-networth>Record net worth now</button>';
  var actualPoints = state.netWorthLog
    .filter(function(h){ return h.date >= ref.date; })
    .map(function(h){ return { x: yearsSinceDate(h.date, ref.date), y: h.value }; });
  var series = [
    { label: "Reference — " + ref.scenario + " (set " + fmtDate(ref.date) + ")", colorClass: "series-color-0", points: ref.series },
    // Stepped: these are snapshots, and joining two of them with a diagonal would draw growth
    // between the months nobody logged. The reference line above it is a model, so it slopes.
    { label: "Actual net worth (logged)", colorClass: "series-color-2", points: actualPoints, stepped: true }
  ];
  panel.innerHTML =
    '<h3>Projection accuracy</h3>' +
    '<p class="fire-note">Grading against the ' + escapeAttr(ref.scenario) + ' projection frozen on ' + escapeAttr(fmtDate(ref.date)) + '. Log your net worth roughly monthly to fill in the actual line.</p>' +
    '<div id="projAccuracyChartHost"></div>' +
    '<div class="fire-stat-row" style="justify-content:flex-start;gap:8px">' + logBtnHtml + setBtnHtml + '</div>';
  renderLineChart(document.getElementById("projAccuracyChartHost"), series, {
    height: 220,
    yFormat: function(v){ return fmtCurrency0.format(v); },
    xFormat: function(v){ return "Yr " + (Math.round(v * 10) / 10); },
    ariaLabel: "Projection accuracy: reference projection vs actual logged net worth",
    alwaysLegend: true,
    emptyMessage: "Log your net worth at least once to see it plotted against the reference projection."
  });
}

// The follow-up review (November 2026): Income vs spending, by month, went with Insights — Reports → Cash flow says it.

// ---------------- Contributions vs growth ----------------
// The question a net-worth line can't answer: did this rise because you saved, or because what you
// own went up? Usually the two differ by an order of magnitude, so even a loose split is worth
// having — but the split is an *inference*, not a measurement, and this panel says so rather than
// presenting it as a fact the app measured.
export function renderContributionsGrowth(){
  var panel = document.getElementById("contributionsGrowthPanel");
  if(!panel) return;
  var histories = state.assets.map(function(a){ return a.history; })
    .concat(state.properties.map(function(p){ return p.history; }))
    .concat((state.debts || []).map(function(d){ return d.history; }));
  var logged = observationDates(histories, []);
  if(logged.length < 2){
    panel.innerHTML = '<h3>Saved vs grown</h3>' +
      '<p class="fire-note">Log your assets on two different dates and this splits the change in your net worth into the part you saved and the part your assets did on their own.</p>';
    return;
  }
  var today = localDateStr();
  var records = state.assets.map(function(a){
    // In AUD, snapshots included — same reason as the allocation chart: this panel's "net worth
    // now" has to be the same number as the one in the page header, and the header converts.
    return {
      history: (a.history || []).map(function(h){ return { date: h.date, value: toAudAmount(a, h.value) }; }),
      current: toAudAmount(a, a.amount)
    };
  })
    .concat(state.properties.map(function(p){
      var loanNet = (p.loans || []).reduce(function(sum, l){
        return sum + Math.max(0, loanBalance(l) - (Number(l.offsetBalance) || 0));
      }, 0);
      return {
        history: (p.history || []).map(function(h){ return { date: h.date, value: Math.max(0, (Number(h.value) || 0) - loanNet) }; }),
        current: Math.max(0, (Number(p.value) || 0) - loanNet)
      };
    }))
    // Debts enter as negative records, so the series this panel calls "net worth" actually is one.
    // Without them it read $12,500 above the header on a test household's data, and a panel that
    // disagrees with the number directly above it teaches you to trust neither.
    .concat((state.debts || []).map(function(d){
      return {
        history: (d.history || []).map(function(h){ return { date: h.date, value: -(Number(h.value) || 0) }; }),
        current: -(Number(d.balance) || 0)
      };
    }));
  var points = trimUntracked(categorySeries(records, observationDates(histories, [today]), { today: today }));
  var split = contributionsVsGrowth(points, scenarioTotals(currentScenario()).netMonthly);
  if(!split){
    panel.innerHTML = '<h3>Saved vs grown</h3><p class="fire-note">Not enough logged history yet.</p>';
    return;
  }
  // The window only opens once every asset you track now was already being tracked — see
  // fullCoverageFrom(). Until there are two such dates there is nothing honest to say, and saying
  // it anyway is how "I added my house to the app" gets reported as "my assets grew $290,000".
  if(split.tooShort){
    panel.innerHTML = '<h3>Saved vs grown</h3>' +
      '<p class="fire-note">You started logging some assets on ' + escapeAttr(split.coverageFrom || "a later date") +
      ', later than others (' + escapeAttr(split.earliest) + '). Comparing across that point would report ' +
      'the assets you <em>added to the app</em> as growth. Log everything once more and this splits your ' +
      'net-worth change into the part you saved and the part your assets did on their own.</p>';
    return;
  }
  var total = Math.abs(split.contributed) + Math.abs(split.growth);
  var pct = function(v){ return total > 0 ? (Math.abs(v) / total) * 100 : 0; };
  var growthNeg = split.growth < 0;
  // "Markets took $72,800" was, on a test household's data, the household revaluing its own house from
  // $720k to $647k — over 0.4 months. The arithmetic was right and the word was wrong: this half
  // of the split is every price change in the portfolio, and for most people the largest of those
  // is a property valuation they typed in themselves, not a market that moved. "Revalued" names
  // what the app can actually see. The tooltip and the note below say the rest.
  var growthLabel = growthNeg ? "Assets revalued down" : "Assets grew";
  // The reasoning, behind the heading's ⓘ.
  var helpNote = '<p class="fire-note help">' +
      (split.droppedPoints
        ? 'Measured from ' + escapeAttr(fmtDate(split.from)) + ', not ' + escapeAttr(fmtDate(split.earliest)) +
          ': that is when everything you track now was already being tracked. Comparing across the ' +
          'earlier gap would count assets you added to the app as growth. '
        : "") +
      'The saved half is this scenario\'s net savings rate — ' +
      fmtCurrency0.format(scenarioTotals(currentScenario()).netMonthly) + '/mo — times the elapsed time; whatever the change doesn\'t account for is attributed to growth. ' +
      'That makes it a <b>remainder, not a measurement</b>: a month you underspent your budget lands in it, ' +
      'and so does any valuation you revised yourself — re-entering what your house is worth shows up here as ' +
      'the assets moving. Treat the direction as solid and the exact split as rough.</p>';
  panel.innerHTML = '<h3>Saved vs grown <span style="font-weight:400;color:var(--ink-soft)">— since ' + escapeAttr(fmtDate(split.from)) + '</span></h3>' +
    helpNote +
    '<div class="fire-stat-row"><span>Net worth then</span><b>' + fmtCurrency0.format(split.start) + '</b></div>' +
    '<div class="fire-stat-row"><span>Net worth now</span><b>' + fmtCurrency0.format(split.end) + '</b></div>' +
    '<div class="fire-stat-row"><span>Change</span><b' + (split.totalChange < 0 ? ' style="color:var(--bad-ink)"' : '') + '>' +
      (split.totalChange >= 0 ? "+" : "") + fmtCurrency0.format(split.totalChange) + '</b></div>' +
    '<div class="rule-bar" style="margin-top:10px">' +
      // The legend under the bar names both figures; a tooltip saying them again isn't help a touch screen can reach.
      '<div class="rule-seg series-color-0" style="width:' + pct(split.contributed) + '%"></div>' +
      '<div class="rule-seg series-color-3" style="width:' + pct(split.growth) + '%"></div>' +
    '</div>' +
    '<div class="rule-legend">' +
      '<div class="rule-legend-item"><span class="rule-swatch series-color-0"></span>You saved <b>' + fmtCurrency0.format(split.contributed) + '</b></div>' +
      '<div class="rule-legend-item"><span class="rule-swatch series-color-3"></span>' + growthLabel + ' <b>' + fmtCurrency0.format(Math.abs(split.growth)) + '</b></div>' +
    '</div>' +
    // v3.154.0: one line says how to read it; the reasoning is behind the ⓘ.
    '<p class="fire-note">Over ' + split.months.toFixed(1) + ' months. The saved part is worked out from the plan, the rest counted as growth — trust the direction more than the split.</p>';
}
