import { renderPurchaseCheck } from "./purchasecheck.js";
import { renderPaydayPlan } from "./paydayplan.js";
import { renderCashStress, renderCashStressProjection, renderCashStressRetirement } from "./cashstress.js";
import { renderCashDecision } from "./cashdecision.js";
// ---------------- Drawing the app (v3.206.1, item 237) ----------------
//
// The full redraw (renderAll, the views it's made of — lib/views.js), the header's figures, the badges, the
// suggestion lists and Undo's snapshot. Draw functions come from the view components so the
// handlers can request a redraw without becoming dependencies of this module.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { renderNotifBadge } from "./notifpanel.js";
import { recalcComputedItems, scenarioTotals, currentScenario, totalNetWorthValue } from "../calc/engine.js";
import { sumField } from "../calc/ledger.js";
import { effectiveIncomeItems, getTaxPeople } from "../calc/tax.js";
import { syncOn } from "../lib/foldersync.js";
import { fmtCurrency0 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { showUndoToast } from "../lib/toast.js";
import { defineView, drawViews, redrawTouched } from "../lib/views.js";
import { state, setState, persist, onCommit } from "../state.js";
import { renderSavingsGoals } from "./savegoals.js";
import { renderActivity } from "./activity.js";
import { renderAdvice } from "./advice.js";
import { renderAttentionLine } from "./attentionline.js";
import { renderOffsetPlanner, renderPlanningSuggestions } from "./offsetplanner.js";
import { renderAssets, renderAssetsSummary, renderNetWorthPanel, renderPortfolioHistoryChart, renderAllocationChart, renderDebts } from "./assets.js";
import { renderBankImportHelp } from "./bank-import.js";
import { renderBenchmarks } from "./benchmarks.js";
import { renderBudgetFromHistory } from "./budgethistory.js";
import { renderRecurring } from "./recurring.js";
import { renderCompare } from "./compare.js";
import { renderCards, renderDetail, renderCashFlowForecastPanel } from "./dashboard.js";
import { renderCategories } from "./expenses-categories.js";
import { renderBillsCalendar, budgetMonthlyTotal } from "./expenses-bills.js";
import { renderTransactions, renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { renderSharedGroups, renderBudgetGroupByToggle } from "./expenses-budget.js";
import { renderAccounts, renderYearBasisPreference } from "./expenses-accounts.js";
import { renderHealth } from "./health.js";
import { renderHomeSummary, needsYouUrgent } from "./home.js";
import { renderNetWorthPage } from "./networth.js";
import { renderNwHistory } from "./nwhistory.js";
import { renderIncomeGroups, renderTaxSuper, incomeHeaderTotal } from "./income.js";
import { renderMonthReview } from "./monthreview.js";
import { applyParts, renderPartsSettings } from "./parts.js";
import { renderPeriodButton } from "./period.js";
import { renderLifeEvents } from "./lifeevents.js";
import { syncProjBasisControl } from "./projections.js";
import { renderProperties } from "./properties.js";
import { renderBuying } from "./buying.js";
import { renderReceived } from "./received.js";
import { renderReports } from "./reports.js";
import { goalsFireHtml, renderRetirement } from "./retirement.js";
import { renderSafekeeping } from "./safekeeping.js";
import { selectScenario, renderHomeBody, renderScenarioEditorSummary } from "./scenarios.js";
import { renderNeedsTargetPref } from "./needstarget.js";
import { renderRules } from "./rules.js";
import { renderSettingsIndex } from "./settingsindex.js";
import { renderPlanCheckInPref } from "./planprogress.js";
import { renderTxReviewBanner } from "./reviewqueue.js";
import { renderTrips } from "./trips.js";
import { renderPeopleTab } from "./people.js";
import { renderTaxYear } from "./taxyear.js";
import { renderTrim } from "./trim.js";
import { renderTidy } from "./tidy.js";
import { renderBudgetSplit } from "./budgetsplit.js";
import { renderScenarioMode } from "./scenariomode.js";
import { scenarioModeName } from "../calc/scenariomode.js";
import { renderAdjust } from "./adjustplan.js";
import { renderCashRatePanel } from "./cashrate.js";

// v3.205.0 (item 236a): a full redraw draws the page on screen and what's on every page; every other page is
// marked stale and drawn when it's opened (lib/views.js — nav.js calls drawStale before showing a page). The
// data work (applying parts, recalculating derived rows) still happens here, every time, whatever's showing.
// Each view's pages were measured: its writes, run under a MutationObserver, landed in those pages.
var viewsDefined = false;
var datalist, personDatalist;

// v3.140.0: the avatar is the household's first person's initial (a dot until there is one), and its
// menu says whether backup & sync is on.
function updateAvatar(){
  var first = getTaxPeople()[0] || "";
  var el = document.getElementById("avatarInitial");
  if(el) el.textContent = first ? first.trim().charAt(0).toUpperCase() : "·";
  var sync = document.getElementById("avatarSyncState");
  if(sync) sync.textContent = syncOn() ? "on" : "off";
}
function renderTotals(){
  updateAvatar();
  // v3.138.0: in the period Income is shown in (Show as).
  var incTotal = incomeHeaderTotal(sumField(effectiveIncomeItems(), "monthly"));
  document.getElementById("totalIncomeMonthly").textContent = incTotal.value;
  document.getElementById("totalIncomeLabel").textContent = incTotal.label;
  // Totals what the list actually shows — shared plus the active scenario's housing — not just
  // state.shared, or the header disagrees with the cards beneath it by the size of your rent.
  // Scenario-resolved, matching the cards below it and every other total in the app.
  // Item 247: and the investment loan repayments listed under them, so the Budget total is everything that goes out.
  document.getElementById("totalSharedMonthly").textContent = fmtCurrency0.format(budgetMonthlyTotal());
  renderGlobalMetrics();
}
// Selecting a scenario re-renders the pages that follow it; the header follows the Current situation
// (v3.102.0), but its tooltip names the selected what-if, so it's redrawn too.
function chooseScenario(name){ selectScenario(name); renderGlobalMetrics(); }
// Sticky header figures — always visible regardless of which tab is open, so a change
// made three tabs deep is immediately reflected in the two numbers that matter most.
function renderGlobalMetrics(){
  var netWorthEl = document.getElementById("globalNetWorth");
  var cashFlowEl = document.getElementById("globalCashFlow");
  if(!netWorthEl || !cashFlowEl) return;
  netWorthEl.textContent = fmtCurrency0.format(totalNetWorthValue());
  // v3.102.0: the household as it is (Current situation), not the scenario selected for a look —
  // picking a Buy scenario on Plan used to turn this headline, on every page, into a what-if.
  var cur = currentScenario();
  // V4 slice 4: in scenario mode the header's planned figure is the what-if's, and
  // its tooltip says so; net worth is recorded balances, the same either way.
  var mode = scenarioModeName();
  var t = scenarioTotals(mode || cur);
  // v3.80.0: what a normal month leaves — bonuses arrive in their own month, not a twelfth a month.
  var m = t.regularNetMonthly != null ? t.regularNetMonthly : t.netMonthly;
  cashFlowEl.textContent = (m >= 0 ? "+" : "") + fmtCurrency0.format(m) + "/mo";
  cashFlowEl.classList.toggle("pos", m >= 0);
  cashFlowEl.classList.toggle("neg", m < 0);
  var tip = mode ? "What a normal month leaves in " + mode + " (what-if). Exit scenario mode for " + cur + "."
    : "What a normal month leaves in " + cur + ".";
  if(t.oneOffYearly > 0.5) tip += " Plus " + fmtCurrency0.format(t.oneOffYearly) + " a year in bonuses, which land in their own month.";
  cashFlowEl.title = tip;
}
// v3.138.0: a delete that used to ask "are you sure?" first now just happens, with Undo on the
// toast — the whole state as it was, put back. `change` returns false when it did nothing.
function withUndo(message, change){
  var before = JSON.stringify(state);
  if(change() === false) return;
  persist();
  showUndoToast(message, function(){ setState(JSON.parse(before)); persist(); renderAll(); });
}
function defineViews(){
  if(viewsDefined) return;
  viewsDefined = true;
  // v3.206.0 (item 236b): every commit redraws the views that read what it touched (lib/views.js).
  onCommit(redrawTouched);
  defineView("partsSettings", ["settings"], renderPartsSettings, ["parts", "properties", "assets"]);
  defineView("txReviewBanner", null, renderTxReviewBanner, ["transactions"]);
  defineView("projectionInputs", ["plan"], function(){
    document.getElementById("projHorizon").value = state.projection.horizonYears;
    document.getElementById("projInvestRate").value = state.projection.investReturnRate;
    document.getElementById("projInvestRateRange").value = state.projection.investReturnRate;
    document.getElementById("projPropertyRate").value = state.projection.propertyAppreciationRate;
    document.getElementById("projPropertyRateRange").value = state.projection.propertyAppreciationRate;
    document.getElementById("projInflationRate").value = state.projection.inflationRate;
    document.getElementById("projInflationRateRange").value = state.projection.inflationRate;
    document.getElementById("projIncomeGrowth").value = state.projection.incomeGrowthRate;
    document.getElementById("projIncomeGrowthRange").value = state.projection.incomeGrowthRate;
    document.getElementById("projRateShock").value = state.projection.rateShockPct;
    document.getElementById("projRateShockRange").value = state.projection.rateShockPct;
    renderLifeEvents();
    document.getElementById("projInvestVol").value = state.projection.investVolatility;
    document.getElementById("projInvestVolRange").value = state.projection.investVolatility;
    document.getElementById("projPropertyVol").value = state.projection.propertyVolatility;
    document.getElementById("projPropertyVolRange").value = state.projection.propertyVolatility;
    syncProjBasisControl();
  }, ["projection", "lifeEvents"]);
  // Static copy, but rendered from the component that owns the parser it describes — see renderBankImportHelp.
  defineView("bankImportHelp", ["expenses"], renderBankImportHelp, []);
  defineView("incomeGroups", ["expenses"], renderIncomeGroups, ["income", "incomeLog", "tax", "properties", "people", "accounts"]);
  defineView("cashRate", ["properties"], renderCashRatePanel, ["cashRate", "properties"]); // item 249
  // A home being bought (November 2026): its card reads the cash on hand (cash accounts, offsets) too.
  defineView("buying", ["properties"], renderBuying, ["trips", "projects", "eventSharing", "transactions", "purchases", "assets", "properties", "accounts", "balances",
    "shared", "home", "income", "incomeLog", "transfers", "autoPayments", "debts", "scenarios", "scenarioChanges"]);
  // On Cash flow it draws one block, Budget's property expenses (propertyExpensesModern).
  defineView("properties", ["properties", "expenses"], renderProperties, ["projects", "trips", "eventSharing", "properties", "balances", "shared", "transactions", "accounts", "income", "tax", "incomeLog"],
    { tabs: { expenses: ["expensesSub-budget"] } });
  defineView("sharedGroups", ["expenses"], renderSharedGroups, ["shared", "transactions", "home", "categories", "categoryLooks", "properties", "purchases", "accounts", "budgetGroupBy", "budgetGroupsCollapsed", "rollover", "yearBasis", "autoPayments", "tidyOk", "trips", "projects", "eventSharing"]);
  defineView("accounts", ["accounts"], renderAccounts, ["accounts", "monthReviews", "balances", "assets", "debts", "properties", "transactions", "transfers", "incomeLog", "autoPayments", "savingsGoals"]);
  defineView("categories", ["settings"], renderCategories, ["categories", "categoryLooks", "shared", "transactions", "home", "properties"]);
  // ST-3: the rules list had no view — it only rendered on the subnav tap, so Back-button
  // entry (and rules adopted by sync) showed stale data until the tab was re-tapped.
  defineView("rules", ["settings"], renderRules, ["importRules"]);
  defineView("budgetGroupBy", ["expenses"], renderBudgetGroupByToggle, ["budgetGroupBy"]);
  defineView("yearBasis", ["settings"], renderYearBasisPreference, ["yearBasis"]);
  // #389: the Needs target, in Preferences and under a scenario being edited. ST-9: the
  // Preferences copy now also reads the budget it measures, so it redraws when that moves.
  defineView("needsTarget", ["settings"], renderNeedsTargetPref, ["needsTarget", "shared", "home", "income", "properties"]);
  // V4 improvements: the Settings index reads the same figures — the target, the rules,
  // the people — so it redraws when any of them moves.
  defineView("settingsIndex", ["settings"], renderSettingsIndex, ["needsTarget", "shared", "home", "income", "properties", "importRules", "categories"]);
  defineView("planCheckIn", ["settings"], renderPlanCheckInPref, ["planCheckIn"]);
  defineView("scenarioSummary", ["scenario"], renderScenarioEditorSummary, ["needsTarget"]);
  defineView("transactions", ["expenses"], renderTransactions, ["transactions", "transfers", "incomeLog", "shared", "home", "properties", "accounts", "txViews", "projects", "trips", "eventSharing", "categories", "categoryLooks", "income"]);
  defineView("actualVsPlanned", ["expenses"], renderActualVsPlannedPanel, ["transactions", "shared", "home", "properties", "accounts", "income", "incomeLog", "categories"]);
  // The bills calendar is drawn by the panel above too; a transfer or an automatic payment touches only it.
  defineView("billsCalendar", ["expenses"], renderBillsCalendar, ["transfers", "autoPayments", "dismissedBillOccurrences", "monthReviews", "accounts", "subscriptionNotes"], { tabs: { expenses: ["expensesSub-bills"] } });
  defineView("homeBody", ["plan", "scenario", "calc"], renderHomeBody, ["scenarioChanges", "scenarios", "purchase", "invest", "home", "shared", "properties", "scenarioNotes", "income"]);
  defineView("cards", ["plan", "dashboard"], renderCards, ["*"]);
  // Insights' panels, now on Plan and Money (the follow-up review); on Today only when pinned there (Arrange).
  defineView("detail", ["dashboard", "plan", "expenses"], renderDetail, ["*"], { tabs: { plan: ["planSub-projections", "planSub-retirement"], expenses: ["expensesSub-bills"] } });
  // The cash forecast is Plan → Scenarios' now (the app assessment), drawn when that tab shows.
  defineView("cashStressProjection", ["plan"], renderCashStressProjection, ["*"], { tabs: { plan: ["planSub-projections"] } });
  defineView("cashStressRetirement", ["plan"], renderCashStressRetirement, ["*"], { tabs: { plan: ["planSub-retirement"] } });
  defineView("cashStress", ["plan"], renderCashStress, ["*"], { tabs: { plan: ["planSub-scenarios"] } });
  defineView("cashforecast", ["plan"], renderCashFlowForecastPanel, ["*"], { tabs: { plan: ["planSub-scenarios"] } });
  defineView("benchmarks", ["dashboard"], renderBenchmarks, ["*"]);
  defineView("totals", null, renderTotals, ["*"]);
  defineView("offsetPlanner", ["assets"], renderOffsetPlanner, ["*"], { tabs: { assets: ["assetsSub-Offsets"] } });
  defineView("purchaseCheck", ["dashboard"], renderPurchaseCheck, ["*"], { tabs:{ dashboard:["dashboardSub-overview"] } });
  defineView("paydayPlan", ["dashboard"], renderPaydayPlan, ["*"], { tabs:{ dashboard:["dashboardSub-overview"] } });
  defineView("planningSuggestions", ["dashboard"], renderPlanningSuggestions, ["*"]);
  defineView("assets", ["assets", "plan"], renderAssets, ["*"]);
  // #413: Investments → Summary's parts — the mix, what buying would do, net worth and its shape over time — under Net
  // worth's list, and its debts on Accounts.
  // AC-3: the list itself is a view too — the folds above had one, but #netWorthBody didn't, so
  // an in-place commit (household adoption/sync) while sitting on Accounts redrew the folds
  // and left the list stale until you navigated away and back.
  defineView("netWorth", ["networth"], renderNetWorthPage, ["*"]);
  defineView("netWorthMore", ["networth"], function(){ renderAssetsSummary(); renderPortfolioHistoryChart(); renderAllocationChart(); }, ["*"]);
  defineView("nwHistory", ["networth"], renderNwHistory, ["netWorthLog"]);
  // Net worth if you buy: a scenario's purchase against today's cash and net worth, on Plan → Scenarios.
  defineView("purchaseFunding", ["plan"], renderNetWorthPanel, ["*"], { tabs: { plan: ["planSub-scenarios"] } });
  defineView("debts", ["accounts"], renderDebts, ["*"]);
  defineView("personSuggestions", null, updatePersonSuggestions, ["income", "assets"]);
  defineView("accountSuggestions", null, updateAccountSuggestions, ["accounts"]);
  defineView("taxSuper", ["tax"], renderTaxSuper, ["*"]);
  defineView("taxYear", ["tax"], renderTaxYear, ["*"]);
  defineView("people", ["tax"], renderPeopleTab, ["*"]);
  defineView("received", ["expenses"], renderReceived, ["incomeLog", "income", "properties", "accounts"]);
  defineView("health", ["dashboard"], renderHealth, ["*"]);
  defineView("monthReview", ["dashboard"], renderMonthReview, ["*"], { tabs: { dashboard: ["dashboardSub-review"] } });
  defineView("notifBadge", null, renderNotifBadge, ["*"], { later: true });
  defineView("periodButton", null, renderPeriodButton, ["yearBasis"]);
  defineView("homeSummary", ["dashboard"], renderHomeSummary, ["*"]);
  // V4 slice 4: the mode bar, frame and delta cards — on every page, from anything.
  defineView("scenarioMode", null, renderScenarioMode, ["*"]);
  defineView("reports", ["reports"], renderReports, ["*"]);
  defineView("checksBadge", null, renderChecksBadge, ["*"], { later: true });
  defineView("safekeeping", ["settings"], renderSafekeeping, ["*"]);
  defineView("activity", ["settings"], renderActivity, ["*"]);
  defineView("compare", ["plan"], renderCompare, ["*"]);
  defineView("savingsGoals", ["plan"], renderSavingsGoals, ["*"]);
  defineView("cashDecision", ["plan"], renderCashDecision, ["*"], { tabs: { plan: ["planSub-goals"] } });
  defineView("goalsFire", ["plan"], function(){ var goalsFire = document.getElementById("goalsFireBody"); if(goalsFire) goalsFire.innerHTML = goalsFireHtml(); }, ["*"]);
  // Home → Insights only: since #305 the other pages' notice strips are one line (attentionLine, below), and drawing
  // the advice here on Cash flow, Plan and Tax worked it all out after every save for nothing on screen.
  defineView("advice", ["dashboard"], renderAdvice, ["*"]);
  // #305: a page's one line of notices follows the same figures, on every page that can carry one.
  // Drawn after the save, like the bell's badge: it reads every notification and all the advice, and doing that
  // inside each save took saving a transfer from about 225ms to over 400ms on the speed budget's slowed CPU (#267).
  defineView("attentionLine", ["expenses", "tax", "plan", "assets", "properties", "accounts", "networth"], function(){ renderAttentionLine(true); }, ["*"], { later: true });
  defineView("budgetSplit", ["expenses"], renderBudgetSplit, ["shared", "transactions", "home", "properties", "purchases", "accounts", "transfers", "autoPayments", "income", "incomeLog", "tidyOk", "scenarioChanges", "scenarios", "yearBasis", "noticesDismissed", "parts", "trips", "projects", "eventSharing", "receiptInbox", "subscriptionNotes"], { tabs: { expenses: ["expensesSub-budget"] } });
  defineView("adjustPlan", ["expenses"], renderAdjust, ["shared", "transactions", "home", "properties", "scenarioChanges", "scenarios", "income", "tax"], { tabs: { expenses: ["expensesSub-budget"] } });
  defineView("tidy", ["expenses"], renderTidy, ["transactions", "shared", "home", "properties", "tidyOk", "trips", "projects", "importRules", "income", "autoPayments", "scenarioChanges"], { tabs: { expenses: ["expensesSub-budget"] } });
  defineView("trim", ["expenses"], renderTrim, ["shared", "transactions", "home", "scenarioChanges", "scenarios"]);
  defineView("recurring", ["expenses"], renderRecurring, ["transactions", "shared"]);
  defineView("budgetFromHistory", ["expenses"], renderBudgetFromHistory, ["transactions", "shared", "home", "properties", "purchases"]);
  defineView("trips", ["expenses"], renderTrips, ["projects", "purchases", "trips", "eventSharing", "transactions", "transfers", "shared", "home", "properties", "yearBasis", "accounts"], { tabs: { expenses: ["expensesSub-trips"] } });
  defineView("retirement", ["plan"], renderRetirement, ["*"]);
}
function renderAll(){
  defineViews();
  // v3.161.0 (item 191): which parts show, before anything that lists them renders.
  applyParts();
  // recalcComputedItems() rewrites the derived rows — a vehicle's declining-balance value, the
  // synthetic net-income rows — against *today*. It has always run here and the result has never
  // been persisted, so localStorage kept whatever those rows were when something was last edited:
  // on a test household's data the Income page showed $9,415.20/mo while storage still held
  // $9,612.75 for the same row, and a vehicle a few days stale. The screen was right and the
  // stored copy was behind it. Harmless day to day (it self-corrects on the next edit) but it
  // means an exported backup and the browser's own copy could disagree, which is a bad property
  // for the one file standing between this app and losing everything.
  var beforeRecalc = JSON.stringify(state.income) + JSON.stringify(state.assets);
  recalcComputedItems();
  // Only when it actually changed something: persist() on every render would write to
  // localStorage on every page switch for no reason.
  if(JSON.stringify(state.income) + JSON.stringify(state.assets) !== beforeRecalc) persist();
  drawViews();
}
// A logged distribution is a holding's payout too, which moves its return and the year's tax.
export function afterReceivedChange(){
  renderReceived();
  renderTransactions();
  renderHomeSummary();
  renderMonthReview();
  renderAssets();
  renderTaxSuper();
  persist();
}

// The Today tab's mark (v3.63.0 counted Checks to fix; the follow-up review, November 2026): a dot when something in
// Needs you is urgent — a late bill, a red to-do. Needs you's own badge is the one count.
function renderChecksBadge(){
  var n = 0;
  try { n = needsYouUrgent(); } catch(e){ n = 0; }
  document.querySelectorAll("[data-checks-badge]").forEach(function(el){
    el.hidden = !n;
    el.textContent = n ? "!" : "";
    el.setAttribute("aria-hidden", "true");
    const today = el.closest("button");
    if(n) today?.setAttribute("aria-label", "Today, " + n + " urgent " + (n === 1 ? "item" : "items") + " in Needs you");
    else today?.removeAttribute("aria-label");
  });
}
// A few generic starting points, plus whatever the user has actually named in the Accounts
// card (Expenses page) — real names first since they're the ones actually meaningful to
// autocomplete against.
function updateAccountSuggestions(){
  var defaults = ["Everyday Account", "Savings Account", "Offset Account", "Credit Card"];
  var names = state.accounts.map(function(a){ return a.name; }).filter(Boolean);
  defaults.forEach(function(n){ if(names.indexOf(n) === -1) names.push(n); });
  datalist.innerHTML = names.map(function(n){ return '<option value="' + escapeAttr(n) + '">'; }).join("");
}
function updatePersonSuggestions(){
  var names = {};
  state.income.forEach(function(i){ if(i.person) names[i.person] = true; });
  state.assets.forEach(function(a){ if(a.person) names[a.person] = true; });
  personDatalist.innerHTML = Object.keys(names).map(function(n){ return '<option value="' + escapeAttr(n) + '">'; }).join("");
}

export function wireSuggestions(){
  datalist = document.createElement("datalist");
  datalist.id = "acctSuggestions";
  document.body.appendChild(datalist);
  updateAccountSuggestions();
  personDatalist = document.createElement("datalist");
  personDatalist.id = "personSuggestions";
  document.body.appendChild(personDatalist);
}

export { chooseScenario, renderAll, renderChecksBadge, renderGlobalMetrics, renderTotals, updateAccountSuggestions, updatePersonSuggestions, withUndo };
