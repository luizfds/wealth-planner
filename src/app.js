import { wireMoneyDecisions } from "./components/moneydecisions.js";
import { wireScheduledPurchases } from "./components/splitpurchase.js";
import { wireNetWorthFigures } from "./components/networth.js";
import { wirePurchaseCheck } from "./components/purchasecheck.js";
import { wirePaydayPlan } from "./components/paydayplan.js";
import { wireFolds } from "./lib/folds.js";
// v3.202.0 (item 233): first, so it is listening before any other module runs.
import { state, startupStorageRecovery, persist, commit } from "./state.js";
import { confirmDialog } from "./lib/dialogs.js";
import { localDateStr } from "./lib/format.js";
import { showToast } from "./lib/toast.js";
import { initHelp, setShowHelp, showHelpPreference } from "./lib/help.js";
import { initTableScrollShadows } from "./lib/scroll-shadow.js";
import { setDeductionPeopleProvider, setDeductionPropertiesProvider, setRentLinesProvider } from "./lib/ledger-table.js";
import { getTaxPeople, setDeductibleItemsProvider } from "./calc/tax.js";
import { currentScenario } from "./calc/engine.js";
import { setAccountOfProvider } from "./calc/accounts.js";
import { renderHealth } from "./components/health.js";
import { renderMonthReview } from "./components/monthreview.js";
import { RENT_EXPENSE_LINES, rentLineFor } from "./calc/taxyear.js";
import { budgetLineItems, transactionAccount } from "./components/expenses-lines.js";
import { wireScenarioEditor } from "./components/scenariowiring.js";
import { netWorthOn } from "./calc/nwhistory.js";
import { backfillNetWorth } from "./calc/nwauto.js";
import { detailTarget } from "./components/detail.js";
import { applyMode, initialMode } from "./lib/mode.js";
import { renderSimpleOffer } from "./components/showmore.js";
import { reportShown } from "./components/reports.js";
import { showPage, parseRouteFromLocation, showAssetsSubpage, showDashboardSubpage, showExpensesSubpage, showAccountsSubpage, showTaxSubpage, showPlanSubpage, taxSubpage, setOverlayCleanup, PAGE_KEY, seedHomeBeneath, restoreScroll } from "./components/nav.js";
import { flushLedgerEdits, wireLedgerEdits, wireRowEditors, wireMoreRowEditors, wireAddButtons } from "./components/rows.js";
import { wireSuggestions, renderGlobalMetrics, renderAll } from "./components/redraw.js";
import { wirePhoneSheets, wireOverflowMenus, wireModalHistory } from "./components/overlays.js";
import { wireCalculators } from "./components/calcwiring.js";
import { wireProjections, wireProjectionCsv, wireWhatIfs, wireRetirement } from "./components/planwiring.js";
import { wireTax } from "./components/taxwiring.js";
import { renderPeopleTab } from "./components/people.js";
import { wireAssets, wireAssetPersonSheet, wireFxRate, wirePrices, wireMarket, wireTrades } from "./components/assetswiring.js";
import { wireProperties, wirePropertyExtras } from "./components/propertieswiring.js";
import { wireBuying, wireSettlement } from "./components/buyingwiring.js";
import { wireOverrides, wireCashflowSheets, wireBillsCalendar, wireForecast, wireAutoPay } from "./components/cashflowwiring.js";
import { wireBillPaymentReview } from "./components/billpayment.js";
import { wireImportChooser } from "./components/importchooserwiring.js";
import { wireSearch } from "./components/searchwiring.js";
import { watchSearchBlurOnScroll } from "./lib/formfocus.js";
import { wireSpending, wireReviewQueue, wireReceipts } from "./components/spendingwiring.js";
import { wireTrips } from "./components/tripswiring.js";
import { wireAccounts, wireGoals } from "./components/accountswiring.js";
import { renderGoalsTab, wireGoalScenarios } from "./components/savegoals.js";
import { wirePayslip, wireImports, pickUpSharedFiles } from "./components/importwiring.js";
import { wireReceiptInbox } from "./components/receiptinboxwiring.js";
import { wireSettings, wireActivity, wireErrorLog, renderSettingsTab } from "./components/settingswiring.js";
import { wireCards, wireMonthReview, wireBenchmarks, wireHomeArrange, wireHomeSummary } from "./components/homewiring.js";
import { wireData, wireFirstRun, buildDemoState, hasRealUserData } from "./components/datawiring.js";
import { wireNavigation, wireSubpages, wirePullToRefresh, wirePeriod, wireShortcuts, wireMoneyFields } from "./components/chromewiring.js";
import { wireAdvice, wireBudgetHistory, wireTidy, wireBudgetSplit, wireAdjust } from "./components/budgettoolswiring.js";
import { wireMoneyQuestions } from "./components/moneyquestionswiring.js";
import { wireDevicePasscode, wireSafekeeping, keepNetWorthHistory } from "./components/safekeepingwiring.js";
import { wireStartupStorageRecovery, wireStorageWriteRecovery } from "./components/storagewiring.js";
import { wireReports } from "./components/reportswiring.js";
import { wireNotifications } from "./components/notifpanel.js";
import { followNotificationItem } from "./components/notificationactions.js";
import { wireAttentionLine } from "./components/attentionline.js";
import { wireUpdates } from "./components/updates.js";
import { wireTour, offerTour } from "./components/tourwiring.js";
import { applyTheme, getThemePref } from "./lib/theme.js";
import { closeActiveOverlayNow, handleOverlayHistory } from "./lib/overlaystack.js";

(function(){
  "use strict";

  applyTheme(getThemePref());
  if(startupStorageRecovery){
    wireDevicePasscode();
    wireModalHistory();
    wireStartupStorageRecovery();
    document.getElementById("appLoading")?.remove();
    return;
  }
  wireProjections();
  wireTax();
  wireCalculators();
  wireAssets();
  wireProperties();
  wireBuying();
  wireSettlement();
  wireLedgerEdits();

  // Every Modern-mode row (Income, Expenses, Transactions, Assets, Properties, Scenarios) used to
  // open the row in the shared native dialog. The row stays in its ledger for delegated edits.
  //
  // The overlay Back closes: lib/overlaystack.js.
  wirePhoneSheets();

  // Two providers registered once at startup, both for the same reason: calc/ and lib/ can't import
  // a component, but the data they need (which budget lines exist, who the tax people are) is
  // assembled by one. See setDeductibleItemsProvider's own comment for why this beats threading the
  // list through every caller of computePersonTax.
  // v3.131.0: the household's own budget — the current scenario's — whichever what-if is being looked
  // at. A tax estimate is about the year you're actually living; it moved with the scenario picker.
  setDeductibleItemsProvider(function(){ return budgetLineItems(currentScenario()); });
  // v3.135.0: net worth rolls each account forward by what's logged against it (a line's default
  // account counts, as on the Accounts page).
  setAccountOfProvider(transactionAccount);
  setDeductionPeopleProvider(getTaxPeople);
  setDeductionPropertiesProvider(function(){ return state.properties.filter(function(p){ return p.kind === "IP"; }).map(function(p){ return { id: p.id, what: p.what }; }); });
  setRentLinesProvider(function(){ return { lines: RENT_EXPENSE_LINES, lineFor: rentLineFor }; });
  setOverlayCleanup(function(){ flushLedgerEdits(); closeActiveOverlayNow(); });
  wireAssetPersonSheet();
  wireOverflowMenus();
  wireRowEditors();
  wireOverrides();
  wireCashflowSheets();
  wireSearch();
  watchSearchBlurOnScroll();
  wireImportChooser();
  wireSpending();
  wireAccounts();
  wirePayslip();
  wireSettings();
  wireMoreRowEditors();
  wireCards();
  wireAddButtons();

  wireImports();


  wireData();
  wireStorageWriteRecovery();
  wireNavigation();
  wireMonthReview();
  wirePaydayPlan();
  wirePurchaseCheck();
  wireScheduledPurchases();
  wireMoneyDecisions();
  wireSubpages();


  // A fresh load of a deep link (e.g. /wealth-planner/assets/shares) has no matching file
  // on GitHub Pages, so 404.html stashes the intended path and bounces here — restore it
  // before parsing the route, so a shared/bookmarked URL lands on the right page.
  try{
    var stashedPath = sessionStorage.getItem("wealthPlanner.redirectPath");
    if(stashedPath){
      sessionStorage.removeItem("wealthPlanner.redirectPath");
      history.replaceState(null, "", stashedPath);
    }
  }catch(e){}

  var routeFromUrl = parseRouteFromLocation();
  var initialPage = "dashboard";
  var initialAssetsSub = "Cash";
  var initialExpensesSub = "budget";
  var initialTaxSub = null;
  var initialPlanSub = "scenarios";
  var initialSettingsSub = null;
  if(routeFromUrl){
    initialPage = routeFromUrl.page;
    if(routeFromUrl.detail){ detailTarget.kind = routeFromUrl.detail.kind; detailTarget.id = routeFromUrl.detail.id; }
    if(routeFromUrl.sub && routeFromUrl.page === "assets") initialAssetsSub = routeFromUrl.sub;
    if(routeFromUrl.sub && routeFromUrl.page === "expenses") initialExpensesSub = routeFromUrl.sub;
    if(routeFromUrl.sub && routeFromUrl.page === "tax") initialTaxSub = routeFromUrl.sub;
    if(routeFromUrl.sub && routeFromUrl.page === "plan") initialPlanSub = routeFromUrl.sub;
    if(routeFromUrl.page === "settings") initialSettingsSub = routeFromUrl.sub || "categories";
    if(routeFromUrl.sub && routeFromUrl.page === "reports") reportShown.key = routeFromUrl.sub;
  } else {
    try{ initialPage = localStorage.getItem(PAGE_KEY) || "dashboard"; }catch(e){}
    // A page remembered from before v3.57.0 that is now a subpage.
    var legacyPage = { income: ["expenses", "income"], scenarios: ["plan", "scenarios"], projections: ["plan", "projections"] }[initialPage];
    if(legacyPage){
      initialPage = legacyPage[0];
      if(legacyPage[0] === "expenses") initialExpensesSub = legacyPage[1]; else initialPlanSub = legacyPage[1];
    }
    if(initialPage === "settings") initialSettingsSub = "categories";
  }

  wireModalHistory();
  window.addEventListener("popstate", function(e){
    // A back navigation while an overlay (row modal, search, expense review) was open pops the
    // history entry pushActiveOverlay() pushed for it — this is that entry landing, so just run
    // the overlay's own close callback and stop, rather than also running the page-nav logic
    // below: the URL/page never actually changed underneath it, so that logic would at best no-op
    // and at worst reset scroll position for no reason.
    if(handleOverlayHistory(e)) return;
    var route = parseRouteFromLocation() || { page: "dashboard", sub: null };
    if(route.page === "detail" && route.detail){ detailTarget.kind = route.detail.kind; detailTarget.id = route.detail.id; }
    if(route.page === "reports" && route.sub) reportShown.key = route.sub;
    showPage(route.page, { skipUrl: true });
    if(route.page === "assets") showAssetsSubpage(route.sub || "Cash", { skipUrl: true });
    if(route.page === "expenses") showExpensesSubpage(route.sub || "budget", { skipUrl: true });
    if(route.page === "tax") showTaxSubpage(route.sub || taxSubpage(), { skipUrl: true });
    if(route.page === "plan") showPlanSubpage(route.sub || "scenarios", { skipUrl: true });
    if(route.page === "settings") showAccountsSubpage(route.sub || "categories", { skipUrl: true });
    if(route.page === "tax" && route.sub === "people") renderPeopleTab();
    if(route.page === "dashboard"){ showDashboardSubpage(route.sub || "overview", { skipUrl: true }); if(route.sub === "review"){ renderMonthReview(); renderHealth(); } }
    // #425: back where you were on that screen.
    restoreScroll(route.page, e.state && e.state.scroll);
  });
  wireAdvice();

  wireSuggestions();

  // Catch-all so the sticky header stays correct after ANY edit anywhere in the app,
  // not just the paths that happen to call renderTotals() already. Registered last, so
  // by the time this fires in the bubble phase every other handler for the same event
  // has already run and mutated state.
  document.addEventListener("input", renderGlobalMetrics);
  wireBenchmarks();
  wireBillsCalendar();
  wireBillPaymentReview();
  wirePropertyExtras();
  wireProjectionCsv();
  wireFxRate();
  // v3.33.0: section explanations behind an ⓘ unless this device asks for them all.
  initHelp();
  var showHelpToggle = document.getElementById("showHelpToggle");
  if(showHelpToggle){
    showHelpToggle.checked = showHelpPreference();
    showHelpToggle.addEventListener("change", function(){ setShowHelp(showHelpToggle.checked); });
  }
  document.addEventListener("change", renderGlobalMetrics);
  wireSafekeeping();
  wireTrips();
  wireFolds();
  wirePrices();
  wirePullToRefresh();
  wireReviewQueue();
  // ---------------- Plan → Scenarios: changes, the question sheet, a scenario's page, Make it real ----------------
  // v3.200.0 (item 230): wired in components/scenariowiring.js, from here — the order listeners are added in is kept.
  wireScenarioEditor();
  wireForecast();
  wireMarket();
  wireWhatIfs();
  wireActivity();
  wireReceipts();
  wireHomeArrange();
  wireFirstRun();
  wireBudgetHistory();
  wireTidy();
  wireBudgetSplit();
  wireMoneyQuestions();
  wireGoalScenarios();
  wireNetWorthFigures();
  wireReceiptInbox();
  wireAdjust();
  wireTrades();
  wireRetirement();
  wireGoals();
  wireReports();
  wireAutoPay();
  wireErrorLog();
  wireHomeSummary();
  wirePeriod();

  // v3.139.0 (item 171): the weeks before the first automatic point, rebuilt once from what each
  // record already knows, then today's point.
  (function(){
    if(!Array.isArray(state.netWorthLog)) state.netWorthLog = [];
    var today = localDateStr();
    var added = backfillNetWorth(state.netWorthLog, function(d){ return netWorthOn(d, today); }, today, 104);
    // #269: a background save — it never overwrites another tab's, and is skipped when nothing changed.
    if(keepNetWorthHistory() || added) persist({ background: true });
  })();
  // #414: Simple or Advanced, per device — a household with something in it the first time this version opens keeps
  // everything on screen; a new one starts Simple.
  applyMode(initialMode(["income", "shared", "transactions", "assets", "properties", "accounts"].some(function(k){ return (state[k] || []).length > 0; })));
  renderSimpleOffer();
  renderAll();
  initTableScrollShadows();
  // Simpler navigation step 1: anything but Home opens with Home beneath it, so Back reaches Home before leaving the app.
  seedHomeBeneath(initialPage);
  showPage(initialPage, { replace: true, skipScroll: true });
  // v3.203.1 (item 234): the speed budget (scripts/journeys.mjs) times startup to here.
  try { performance.mark("wp:ready"); } catch(e){}
  document.documentElement.setAttribute("data-wp-ready", "");
  // The speed budget compares a step with a full redraw, in the same browser at the same speed — only with ?perf=1.
  if(/[?&]perf=1\b/.test(location.search)) window.__wpRenderAll = renderAll;
  if(initialPage === "assets") showAssetsSubpage(initialAssetsSub, { replace: true });
  // Always applied, not just when landing on Expenses: showExpensesSubpage seeds the module's
  // currentExpensesSub, which buildRoutePath needs to be correct the first time the user
  // navigates *to* Expenses from somewhere else.
  showExpensesSubpage(initialExpensesSub, { skipUrl: initialPage !== "expenses", replace: true });
  // Same seeding for Tax, whose default tab depends on the time of year (nav.js defaultTaxSub).
  showTaxSubpage(initialTaxSub || taxSubpage(), { skipUrl: initialPage !== "tax", replace: true });
  showPlanSubpage(initialPlanSub, { skipUrl: initialPage !== "plan", replace: true });
  if(initialSettingsSub){ showAccountsSubpage(initialSettingsSub, { replace: true }); renderSettingsTab(initialSettingsSub); }
  if(initialPage === "tax" && initialTaxSub === "people") renderPeopleTab();
  if(initialPage === "plan" && initialPlanSub === "goals") renderGoalsTab();
  if(initialPage === "dashboard" && routeFromUrl && routeFromUrl.sub){ showDashboardSubpage(routeFromUrl.sub, { replace: true }); if(routeFromUrl.sub === "review"){ renderMonthReview(); renderHealth(); } }

  // The landing page's "Try it with sample data" link lands here with ?mock=1 — generate it
  // after confirming replacement if a household already exists. A sample link can be
  // revisited after setup, so the URL alone is never permission to discard saved data.
  var entryQuery = new URLSearchParams(location.search);
  var wantsSample = entryQuery.get("mock") === "1";
  const demoOptions = ["webllm", "habits", "purchasecheck", "decisions", "eventbudget"].map(name => entryQuery.get(name) === "1");
  function fillSample(){
    buildDemoState(...demoOptions);
    renderAll();
    commit(["*"]);
    showToast("Sample data generated");
    if(demoOptions[4]) Promise.resolve(showPage("expenses")).then(ok => { if(ok !== false) showExpensesSubpage("trips",{replace:true}); });
    else offerTour();
  }
  if(wantsSample && !hasRealUserData()) fillSample();
  else if(wantsSample) queueMicrotask(function(){
    confirmDialog("Replace this household with sample data? Export a backup first to keep your data.", {title:"Use sample data",accept:"Replace with sample",danger:true})
      .then(function(ok){ if(ok) fillSample(); }).catch(function(){ showToast("Sample data could not be loaded."); });
  });
  if(entryQuery.has("mock") || entryQuery.get("start") === "1"){
    entryQuery.delete("mock");
    if(wantsSample){
      entryQuery.delete("habits");
      entryQuery.delete("purchasecheck");
      entryQuery.delete("decisions");
      entryQuery.delete("eventbudget");
    }
    entryQuery.delete("start");
    var remainingQuery = entryQuery.toString();
    history.replaceState(history.state, "", location.pathname + (remainingQuery ? "?" + remainingQuery : "") + location.hash);
  }
  wireShortcuts();
  wireMoneyFields();
  window.addEventListener("wp-unlocked", pickUpSharedFiles);
  queueMicrotask(pickUpSharedFiles);

  // Matching #appLoading's inline styles in index.html — fades out only once the real UI above
  // has actually been built, not on a fixed timer, so a slow first load (cold cache, slow device)
  // keeps the loading screen up for exactly as long as it's needed and no longer.
  var appLoadingEl = document.getElementById("appLoading");
  if(appLoadingEl){
    appLoadingEl.classList.add("is-hidden");
    setTimeout(function(){ appLoadingEl.remove(); }, 300);
  }
})();

if(!startupStorageRecovery){
  wireNotifications(followNotificationItem);
  wireAttentionLine();
  wireUpdates();
  wireTour();
}
