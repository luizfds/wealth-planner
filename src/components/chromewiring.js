import { openBalances } from "./balancesheet.js";
import { panel } from "./manage.js";
// ---------------- The app's frame, wired (v3.206.1, item 237) ----------------
//
// Navigation, the + button and its quick actions, the avatar menu, sub-tabs and swiping between them, pull to
// refresh, the period selector and keyboard shortcuts.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { focusOnOpen } from "../lib/formfocus.js";
import { setLineProperty } from "../calc/propertymoney.js";
import { fireSettings } from "../calc/fire.js";
import { setPlanningAge } from "../calc/people.js";
import { onMoneyBlur } from "../lib/moneyfield.js";
import { runManualUpdateCheck } from "./updates.js";
import { cardPaymentsForMonth, usualCardSource } from "../calc/bills.js";
import { selectedYearWindow, yearStartOf, householdYearBasis, selectedMonth } from "../calc/ledger.js";
import { shiftMonth as mdShiftMonth } from "../calc/monthdetail.js";
import { syncOn } from "../lib/foldersync.js";
import { localDateStr, parseAmountInput, fmtDate } from "../lib/format.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { renderNwHistory, nwHistoryUi, NW_HISTORY_PAGE } from "./nwhistory.js";
import { setHistoryValue, removeHistoryDay, putBackHistoryDay } from "../calc/nwauto.js";
import { state, undoChoices, persist, commit } from "../state.js";
import { readPriceSheetNow, readAutoPricesNow } from "./assetswiring.js";
import { autoPricesNeeded } from "./autoprices.js";
import { cashRateDue, readCashRateNow } from "./cashrate.js";
import { renderNotifBadge } from "./notifpanel.js";
import { transferForm } from "./cashflow.js";
import { openQuickLogSheet, openReceivedSheetFor } from "./cashflowwiring.js";
import { logNetWorthSnapshot, renderCashFlowForecastPanel, liqUi } from "./dashboard.js";
import { keepUi } from "../lib/keepui.js";
import { setNetWorthFilter } from "./networth.js";
import { toggleBudgetGroup, setAllBudgetGroupsCollapsed, allBudgetGroupsCollapsed, revealBudgetLine, setLineView } from "./expenses-lines.js";
import { renderTransactions } from "./expenses-transactions.js";
import { renderSharedGroups, setBudgetGroupBy, renderBudgetGroupByToggle } from "./expenses-budget.js";
import { setYearBasis } from "./expenses-accounts.js";
import { renderIncomeGroups, setIncomeShowAs } from "./income.js";
import { showPage, closeNavMenu, showAssetsSubpage, showDashboardSubpage, showExpensesSubpage, showAccountsSubpage, showTaxSubpage, showPlanSubpage, QUICK_ACTIONS, quickActionsSheetHtml, goBackInApp, goCrumb, currentPageAction, currentPageId, dashboardSubpage, planSubpage, appAssetUrl } from "./nav.js";
import { isSimple, setStoredMode, applyMode, endSimpleOffer } from "../lib/mode.js";
import { renderShowMore, showMoreHere, renderSimpleOffer } from "./showmore.js";
import { closeAllOverflowMenus } from "./overlays.js";
import { loadPeriod, applyPeriod, setPeriodRerender, renderPeriodMenu } from "./period.js";
import { priceSheetDue } from "./pricesheet.js";
import { renderTotals, renderAll } from "./redraw.js";
import { runSync, initialSync } from "./safekeepingwiring.js";
import { openSearchOverlay } from "./searchwiring.js";
import { pushActiveOverlay, requestCloseActiveOverlay, overlayOpen, forgetActiveOverlay } from "../lib/overlaystack.js";
import { sheetTrapOpen } from "../lib/sheetfocus.js";
import { openImportChooser } from "./importchooserwiring.js";
import { clearUse } from "../lib/pageuse.js";
import { renderPageUse } from "./pageuse.js";
import { chooseInvestmentProperty, openStatementForm } from "./rentstatement.js";
import { readInput } from "../lib/validate.js";
import { initSectionPickers } from "../lib/sectionpicker.js";

var navMenuToggle, topbar, compact, periodBtn, periodMenu, GO_KEYS, goPending;

// ---------------- Quick actions menu (#304: opened from the avatar menu, or by the button on a page with no action of its own) ----------------
var quickActionsOpener = null;
function openQuickActions(){
  const changes=undoChoices();
  document.getElementById("quickFabRoot").innerHTML = quickActionsSheetHtml();
  document.querySelectorAll("#quickFabRoot [data-undo-batch]").forEach(button=>{
    const entry=changes[Number(button.dataset.undoBatch)];
    button.onclick=()=>requestCloseActiveOverlay().then(closed=>{ if(closed) entry?.undo(); });
  });
  quickActionsOpener = document.activeElement;
  pushActiveOverlay(closeQuickActions, false, document.getElementById("quickFabRoot"));
}
function closeQuickActions(){
  document.getElementById("quickFabRoot").innerHTML = "";
  if(quickActionsOpener && quickActionsOpener.isConnected) quickActionsOpener.focus({ preventScroll: true });
  quickActionsOpener = null;
}
function visiblePlusButton(){
  return [document.getElementById("headerAddBtn"), document.getElementById("quickFab")].find(function(b){ return b && b.getClientRects().length; }) || null;
}
// This page's own add or log action (nav.js currentPageAction): the sheet's first row, and an empty state's next step
// with no target of its own. A page with none opens the sheet.
export function runPageAction(){
  var a = currentPageAction();
  if(!a){ openQuickActions(); return; }
  if(a.mode === "spending"){ runQuickAction(QUICK_ACTIONS[0]); return; }
  if(a.mode === "networth"){ logNetWorthSnapshot(); return; }
  var target = a.selector && document.querySelector(a.selector);
  if(!target) return;
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  setTimeout(function(){ target.click(); }, 220);
}
// Unlike the fab itself — which only ever clicks something already on screen — a quick action
// usually has to travel first: "Add shares" from the Dashboard means Assets, then the Shares
// subpage, and only then the add button. Same shape as the search-result handler above,
// including why the menu's own history entry is replaced rather than popped: we're navigating
// straight to a destination, so back should return to wherever you were before opening the
// menu, not resurrect the menu on the way.
function runQuickAction(action){
  closeQuickActions();
  forgetActiveOverlay();
  showPage(action.page, { replace: true });
  if(action.page === "assets" && action.sub) showAssetsSubpage(action.sub, { replace: true });
  if(action.page === "expenses" && action.sub) showExpensesSubpage(action.sub, { replace: true });
  if(action.mode === "networth"){ logNetWorthSnapshot(); return; }
  if(action.mode === "received"){ setTimeout(function(){ openReceivedSheetFor(); }, 240); return; }
  if(action.mode === "paycard"){ const d=panel("Move money",'<button class="manage-row" data-move>Transfer between accounts</button><button class="manage-row" data-pay>Pay a card</button>');
    d.querySelector("[data-move]").onclick=()=>{d.close(); transferForm.open=true; renderTransactions(); document.querySelector("[data-tf=amount]")?.focus();};
    d.querySelector("[data-pay]").onclick=()=>{d.close();openPayCard();}; return; }
  if(action.mode === "balance"){ openBalances(); return; }
  if(action.mode === "rentstatement"){ setTimeout(function(){ chooseInvestmentProperty("Log a statement for…", function(p){ openStatementForm(p); }); }, 240); return; }
  // Deferred for the same reason the search handler defers its scroll: showPage's render and
  // view transition have to settle before the target button exists in its final form.
  setTimeout(function(){
    var target = action.selector
      ? document.querySelector(action.selector)
      : firstVisibleAddButton(action.page);
    if(target) target.click();
  }, 240);
}
// v3.141.0 (item 180): the transfer form, filled in for the card's next repayment — the card (the
// first, if there are several), the account it's paid from (its direct debit, else an everyday
// account) and the payment the bills calendar expects, the soonest unpaid one from last month on.
function openPayCard(){
  var card = (state.accounts || []).find(function(a){ return a.type === "credit" && a.name; });
  // v3.144.0: the direct-debit account, else where its other repayments came from, else everyday.
  var from = (card && usualCardSource(card, state.accounts, state.transfers)) || ((state.accounts || []).find(function(a){ return a.type === "everyday" && a.name; }) || {}).name;
  var amount = 0, today = localDateStr();
  if(card){
    var ym = today.slice(0, 7), months = [mdShiftMonth(ym, -1), ym, mdShiftMonth(ym, 1)];
    for(var i = 0; i < months.length && !amount; i++){
      var due = cardPaymentsForMonth(state.accounts, state.transactions, state.transfers, months[i], today, null, state.monthReviews).find(function(p){ return p.card === card.name && (!p.paid || p.assumed) && p.amount > 0; });
      if(due){ amount = due.amount; if(due.confirmed) from = due.from; }
    }
  }
  transferForm.open = true;
  transferForm.preset = { from: from || "", to: card ? card.name : "", amount: amount, what: card ? card.name + " repayment" : "" };
  renderTransactions();
  transferForm.preset = null;
  var f = document.querySelector('#transactionsTable [data-tf="amount"]');
  if(f) f.scrollIntoView({ block: "center" });
  focusOnOpen(f, document.querySelector("#transactionsTable [data-tf-cancel]"), { preventScroll:true });
  if(!card) showToast("No credit card yet — add one under Accounts → Bank accounts");
}
// Income and Assets name their add buttons after the group they belong to (a person, an asset
// category), so a quick action can't carry a fixed selector for them — it takes whichever one is
// on screen once we've navigated to the right page and subpage, exactly as updateQuickFab does.
function firstVisibleAddButton(pageId){
  var section = document.getElementById("page-" + pageId);
  if(!section) return null;
  return Array.prototype.find.call(section.querySelectorAll("[data-add]"), function(el){
    return el.offsetParent !== null;
  }) || null;
}
function setPeriodMenuOpen(open){
  periodMenu.hidden = !open;
  periodBtn.setAttribute("aria-expanded", open ? "true" : "false");
  if(open){
    renderPeriodMenu();
    periodMenu.style.top = window.innerWidth <= 600 && !periodBtn.closest("#todayPeriod")
      ? Math.round(periodBtn.getBoundingClientRect().bottom + 8) + "px" : "";
    var first = periodMenu.querySelector(".period-chip.active, .seg-option.active");
    if(first) first.focus();
  }
}
function shortcutsDialog(){
  var d = document.getElementById("shortcutsDialog");
  if(d) return d;
  d = document.createElement("dialog");
  d.id = "shortcutsDialog";
  d.className = "shortcuts-dialog";
  d.setAttribute("aria-label", "Keyboard shortcuts");
  var row = function(k, what){ return '<li><span>' + k.map(function(x){ return "<kbd>" + x + "</kbd>"; }).join(" then ") + '</span>' + what + '</li>'; };
  d.innerHTML = '<h2>Keyboard shortcuts</h2><ul>' + row(["/"], "Search") + row(["n"], "Log a spend") +
    Object.keys(GO_KEYS).map(function(k){ return row(["g", k], "Go to " + GO_KEYS[k][1]); }).join("") + row(["?"], "This list") + row(["Esc"], "Close what's open") +
    '</ul><form method="dialog"><button class="btn btn-sm">Close</button></form>';
  document.body.appendChild(d);
  return d;
}

// After a smooth scroll to `el`: each time a scroll ends for the next 2s (the browser's scrollend, so a pause partway —
// a slow device can hold a smooth scroll still for several frames — isn't taken for the end), and once more when the 2s
// are up, if `el` starts under the page header or its section's sticky header, scroll it just clear. On CI a check made
// at a pause found it clear, the scroll went on, and it ended under the section header.
function settleBelowHeaders(el){
  var nudges = 0;
  function clear(){
    if(!el.isConnected) return;
    var bar = document.querySelector(".app-topbar"), section = el.closest("details.ledger"), summary = section && section.querySelector(":scope > summary");
    var barBottom = bar ? bar.getBoundingClientRect().bottom : 0, s = summary && summary.getBoundingClientRect();
    // The section's header covers it only while stuck under the page header — once it's back in its place above `el`,
    // counting it would move the page again at every scrollend (each move ending in one).
    var stuck = !!s && getComputedStyle(summary).position === "sticky" && s.top <= barBottom + 1;
    var short = Math.max(barBottom, stuck ? s.bottom : 0) + 12 - el.getBoundingClientRect().top;
    if(short > 1){
      window.scrollBy({ top: -short, behavior: "instant" });
      // Moving up opens a compact phone header out again (57px → 113px on CI, after the last check had passed): once it
      // has finished changing size, look again — a few times at most.
      if(bar && nudges++ < 4) Promise.all(bar.getAnimations({ subtree: true }).map(function(a){ return a.finished.catch(function(){}); }))
        .then(function(){ requestAnimationFrame(function(){ requestAnimationFrame(clear); }); });
    }
  }
  window.addEventListener("scrollend", clear);
  setTimeout(function(){ window.removeEventListener("scrollend", clear); clear(); }, 2000);
}
export function wireNavigation(){
  initSectionPickers(document.body);
  // Simpler navigation step 1: the header's way back from an inner page (nav.js renderBackLink names it).
  var pageBack = document.getElementById("pageBack");
  if(pageBack) pageBack.addEventListener("click", function(){ goBackInApp(); });
  // #425: a desktop's breadcrumb — each part opens that screen.
  var crumbs = document.getElementById("pageCrumbs");
  if(crumbs) crumbs.addEventListener("click", function(e){ var c = e.target.closest("[data-crumb]"); if(c) goCrumb(c.getAttribute("data-crumb")); });
  // #255 step 3: an empty state's next step (lib/empty.js) — to another page and its tab, or the page's own add.
  document.addEventListener("click", function(e){
    var add = e.target.closest && e.target.closest("[data-empty-add]");
    if(add){ var target = add.getAttribute("data-empty-add"); if(!target){ runPageAction(); return; } var btn = document.querySelector(target); if(btn) btn.click(); return; }
    var to = e.target.closest && e.target.closest("[data-empty-scroll]");
    if(to){
      var where = document.querySelector(to.getAttribute("data-empty-scroll"));
      if(where){
        // Leave the destination below both sticky headers, including while the phone header shrinks.
        var section = where.closest("details.ledger"), summary = section && section.querySelector(":scope > summary");
        var sectionHeight = summary && getComputedStyle(summary).position === "sticky" ? summary.getBoundingClientRect().height : 0;
        where.style.setProperty("--empty-scroll-section-h", sectionHeight + "px");
        where.classList.add("empty-state-scroll-target");
        where.scrollIntoView({ behavior: "smooth", block: "start" });
        // The margin is worked out at the click. If anything above it changes size while the page moves (on CI the list
        // ended 48px under its section's sticky header), it lands short — so once the page stands still, it's checked
        // against both headers as they are then, and moved up just far enough.
        settleBelowHeaders(where);
      }
      return;
    }
    var go = e.target.closest && e.target.closest("[data-go]");
    if(!go) return;
    var parts = go.getAttribute("data-go").split("/"), page = parts[0], sub = parts[1];
    showPage(page);
    if(sub && page === "expenses") showExpensesSubpage(sub, { replace: true });
    else if(sub && page === "tax") showTaxSubpage(sub, { replace: true });
    else if(sub && page === "plan") showPlanSubpage(sub, { replace: true });
    else if(sub && page === "assets") showAssetsSubpage(sub, { replace: true });
    else if(sub && page === "settings") showAccountsSubpage(sub, { replace: true });
    else if(sub && page === "dashboard") showDashboardSubpage(sub, { replace: true });
    var record = go.getAttribute("data-go-record");
    if(record) setTimeout(function(){
      const search=page==="settings" && document.querySelector("[data-find-settings]");
      if(search?.value){
        search.value="";
        search.dispatchEvent(new Event("input",{bubbles:true}));
      }
      var el = document.getElementById(record);
      if(!el) return;
      for(var fold = el.closest("details"); fold; fold = fold.parentElement?.closest("details")) fold.open = true;
      const anchor = el.matches("details") ? el.querySelector("summary") || el : el;
      anchor.scrollIntoView({ block: "center", behavior: "smooth" });
      const focusTarget=page==="settings" && (el.querySelector("button[aria-pressed=true]") || el.querySelector("input,select,button"));
      (focusTarget || anchor).focus({ preventScroll:true });
    }, 300);
  });
  // ---------------- Page navigation ----------------
  document.getElementById("appNav").addEventListener("click", function(e){
    var btn = e.target.closest(".nav-item");
    if(!btn) return;
    if(btn.hasAttribute("data-more-go")) goMore(btn); else goPage(btn.getAttribute("data-page"));
    closeNavMenu();
  });
  // Mobile-only dropdown: appNav is a vertical panel behind this toggle below 880px
  // (see styles.css), so a page's 7 tabs stay reachable without horizontal scroll-hunting.
  navMenuToggle = document.getElementById("navMenuToggle");
  navMenuToggle.addEventListener("click", function(e){
    e.stopPropagation();
    var willOpen = !document.querySelector(".app-sidebar").classList.contains("nav-open");
    document.querySelector(".app-sidebar").classList.toggle("nav-open", willOpen);
    navMenuToggle.setAttribute("aria-expanded", String(willOpen));
  });
  document.getElementById("appNav").addEventListener("click", function(e){ e.stopPropagation(); });
  document.addEventListener("click", closeNavMenu);
  document.addEventListener("keydown", function(e){ if(e.key === "Escape") closeNavMenu(); });
  // Mobile bottom tab bar — the primary nav on a mobile viewport (<880px). #412: Today, Cash flow, Net worth, Plan
  // and More (Tax, Reports, Calculators, Settings, Backup).
  document.getElementById("mobileTabbar").addEventListener("click", function(e){
    var pageBtn = e.target.closest(".mobile-tab[data-page]");
    if(pageBtn) goPage(pageBtn.getAttribute("data-page"), true);
  });
  // #411: the + button — the round one on a phone, the header's on a desktop — always opens one sheet: this page's own
  // action first (nav.js updateQuickFab finds it), then logging, importing and adding.
  document.getElementById("quickFab").addEventListener("click", openQuickActions);
  // #304: the header's button (desktop) is the same action; the menu of the others opens from the avatar menu.
  document.getElementById("headerAddBtn").addEventListener("click", openQuickActions);
  document.getElementById("avatarQuickActions").addEventListener("click", openQuickActions);
  document.getElementById("quickFabRoot").addEventListener("click", function(e){
    if(e.target.closest("[data-qfab-close]") || e.target === e.target.closest("[data-qfab-backdrop]")){
      requestCloseActiveOverlay();
      return;
    }
    // This page's own action runs here, once the sheet's history entry is gone (it may open its own sheet).
    if(e.target.closest("[data-merchant-rules]")){
      requestCloseActiveOverlay().then(async closed=>{
        if(closed && await showPage("accounts")!==false) showAccountsSubpage("rules");
      });
      return;
    }
    if(e.target.closest("[data-quick-page]")){ requestCloseActiveOverlay().then(function(closed){ if(closed) runPageAction(); }); return; }
    // The import chooser takes the sheet's place, history entry and all, so Back doesn't reopen the sheet.
    if(e.target.closest("[data-quick-import]")){ closeQuickActions(); forgetActiveOverlay(); openImportChooser(null, { opener: visiblePlusButton(), replace: true }); return; }
    var actionBtn = e.target.closest("[data-quick-action]");
    if(!actionBtn) return;
    var action = QUICK_ACTIONS[Number(actionBtn.getAttribute("data-quick-action"))];
    if(action?.selector==="#quickLogBtn"){
      const events=[...document.querySelectorAll("#tripsBody [data-book-trip]:not([data-book-item])")].filter(b=>b.getClientRects().length && b.getBoundingClientRect().top < innerHeight && b.closest("[data-event-id]").getBoundingClientRect().bottom>0);
      if(events.length===1){
        const id=events[0].dataset.bookTrip;
        requestCloseActiveOverlay().then(closed=>{ if(closed) openQuickLogSheet(id); });
        return;
      }
    }
    if(action) runQuickAction(action);
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    if(document.querySelector("[data-qfab-backdrop]")) requestCloseActiveOverlay();
  });
  // v3.140.0: the avatar menu — the version, its links into the app, and the dot that says a save failed.
  // On a phone the page title is the header: large at the top, slim once you scroll.
  topbar = document.querySelector(".app-topbar");
  compact = false;
  // Going slim takes ~50px off the header, and the browser keeps what you're looking at in place by moving the
  // scroll position up as much — which, with one threshold, put it back under the line, the header grew, the
  // position went back down, and the header flickered between the two many times a second. So it goes slim only
  // past more than it loses, and comes back only at the top: neither change can undo itself.
  var shrinkBy = 56;
  window.addEventListener("scroll", function(){
    var y = window.scrollY;
    var c = compact ? y > 4 : y > shrinkBy + 24;
    if(c === compact) return;
    var before = topbar.offsetHeight;
    compact = c; topbar.classList.toggle("is-compact", c);
    // Measured from the transition's end state, not mid-way: the larger of what it's lost before.
    if(c) requestAnimationFrame(function(){ setTimeout(function(){ shrinkBy = Math.max(shrinkBy, before - topbar.offsetHeight); }, 200); });
  }, { passive: true });
  document.getElementById("avatarVersion").textContent = document.querySelector(".app-version-num").textContent;
  document.getElementById("avatarFeedback").href = appAssetUrl("about/#feedback");
  document.querySelector(".avatar-menu").addEventListener("click", function(e){
    var go = e.target.closest("[data-avatar-go]");
    if(!go) return;
    var where = go.getAttribute("data-avatar-go");
    closeAllOverflowMenus(null);
    if(where === "updates"){ document.getElementById("checkUpdatesLink").click(); return; }
    if(where === "backup"){ showPage("settings"); showAccountsSubpage("preferences"); return; }
    showPage(where);
  });
  // Retirement draws new fields after a person or a setting changes, so listen on their container.
  //
  // Written on "change" (not "input"): re-rendering the panel mid-keystroke would pull the field
  // out from under the caret, and a half-typed "5" on the way to "52" would briefly report a plan
  // that fails. Blurring or pressing Enter commits it.
  document.getElementById("retirementBody").addEventListener("change", function(e){
    var isCurrent = e.target.id === "fireCurrentAge";
    var isRetire = e.target.id === "fireRetireAge";
    if(!isCurrent && !isRetire) return;
    // #263: blank is "not set"; an age outside 16–99 is said, not quietly made 16 or 99.
    var age = readInput(e.target, { min: 16, max: 99, whole: true, range: "Enter an age from 16 to 99, in whole years." });
    if(!age) return;
    if(isCurrent){
      var settings = fireSettings();
      if(settings.ageFromPeople) return;
      setPlanningAge(state, settings.person, age.value);
    } else {
      if(!state.fire) state.fire = {};
      state.fire.retireAge = age.value;
    }
    commit(["fire"]);
  });
  // #454: the cash forecast's rate rise and the scenario set beside it — a what-if for this visit, so nothing is saved.
  document.getElementById("cashFlowForecastPanel").addEventListener("change", function(e){
    if(e.target.hasAttribute("data-liq-stress")) liqUi.stress = Number(e.target.value) || 0;
    else if(e.target.hasAttribute("data-liq-compare")) liqUi.compare = e.target.value;
    else return;
    keepUi(renderCashFlowForecastPanel);
  });
  document.getElementById("checkUpdatesLink").addEventListener("click", runManualUpdateCheck);
  // v3.138.0: Income → Show as — the same figures per year, month, fortnight, week, day or hour.
  document.getElementById("incomeGroups").addEventListener("click", function(e){
    var b = e.target.closest("[data-showas]");
    if(!b) return;
    setIncomeShowAs(b.getAttribute("data-showas"));
    renderIncomeGroups();
    renderTotals();
  });
  // #412: Today's other views open from its links (no tab rail); each has the header's way back.
  document.querySelector(".today-more").addEventListener("click", function(e){
    var btn = e.target.closest("[data-dashboard-sub]");
    if(btn) openTodayView(btn.getAttribute("data-dashboard-sub"));
  });
  // #414: Simple or Advanced (Settings → Preferences and More), and a page's "Show more on this page".
  document.addEventListener("change", function(e){
    var box = e.target.closest && e.target.closest("[data-mode-toggle]");
    if(!box) return;
    var mode = box.checked ? "advanced" : "simple";
    setStoredMode(mode); endSimpleOffer(); applyMode(mode); renderShowMore(); renderSimpleOffer();
    showToast(mode === "simple" ? "Simple: the tools used now and then are put away. Show more on a page brings them back." : "Showing everything.");
  });
  document.addEventListener("click", function(e){
    if(e.target.closest && e.target.closest("[data-show-more]")) showMoreHere();
  });
  // #426: Preferences → Screens you rarely open — forgetting the device's count.
  document.getElementById("pageUseClear").addEventListener("click", function(){ clearUse(); renderPageUse(); showToast("Forgotten"); });
  // #426: Today's one-time offer of Simple (drawn by app.js once the mode is decided).
  document.getElementById("modeOffer").addEventListener("click", function(e){
    var choice = e.target.closest("[data-mode-offer]");
    if(!choice) return;
    endSimpleOffer();
    if(choice.getAttribute("data-mode-offer") === "simple"){
      setStoredMode("simple"); applyMode("simple"); renderShowMore();
      showToast("Simple: the tools used now and then are put away. Switch back any time in More.");
    }
    renderSimpleOffer();
  });
  // #413: Net worth's list by kind.
  // Accounts → Net worth history (November 2026): a day's figure changed, or the day taken out (with undo).
  var nwh = document.getElementById("nwHistoryBody");
  if(nwh){
    nwh.addEventListener("change", function(e){
      var date = e.target.getAttribute && e.target.getAttribute("data-nwh-value");
      if(!date) return;
      var v = parseAmountInput(e.target.value);
      if(v == null || !isFinite(v)){ showToast("Enter an amount"); renderNwHistory(); return; }
      if(setHistoryValue(state.netWorthLog, date, v)) commit(["netWorthLog"]);
    });
    nwh.addEventListener("click", function(e){
      if(e.target.closest("[data-nwh-more]")){ nwHistoryUi.shown += NW_HISTORY_PAGE; renderNwHistory(); return; }
      var rm = e.target.closest("[data-nwh-remove]");
      if(!rm) return;
      var gone = removeHistoryDay(state.netWorthLog, rm.getAttribute("data-nwh-remove"));
      if(!gone) return;
      commit(["netWorthLog"]);
      showUndoToast("Removed " + fmtDate(gone.entry.date) + " from the history", function(){ putBackHistoryDay(state.netWorthLog, gone); commit(["netWorthLog"]); });
    });
  }
  document.getElementById("netWorthBody").addEventListener("click", function(e){
    var chip = e.target.closest("[data-nw-filter]");
    if(chip){ setNetWorthFilter(chip.getAttribute("data-nw-filter")); var again = document.querySelector('#netWorthBody [data-nw-filter="' + chip.getAttribute("data-nw-filter") + '"]'); if(again) again.focus(); }
  });
  // #412: More's rows, a phone's way to Tax, Reports, Calculators, Settings and Backup.
  document.getElementById("moreList").addEventListener("click", function(e){
    var btn = e.target.closest(".more-item");
    if(btn) goMore(btn);
  });
}

function openTodayView(sub){ showDashboardSubpage(sub); }   // which draws the view
// A row of More (or the sidebar's same five): its page, or Backup & sync — Settings → Preferences.
function goMore(btn){
  if(btn.getAttribute("data-more-go") === "backup"){ showPage("settings"); showAccountsSubpage("preferences"); return; }
  showPage(btn.getAttribute("data-page"));
}
// Today's tab (the sidebar's or the bar's), chosen while on Insights or the review, goes back to Today itself.
function goPage(pageId, resumeTab = false){
  if(pageId === "dashboard" && currentPageId() === "dashboard" && dashboardSubpage() !== "overview"){ showDashboardSubpage("overview"); return; }
  // #414: in Simple mode Plan's Scenarios, Projections and Retirement tabs are put away, so its tab opens on Goals.
  if(pageId === "plan" && isSimple() && planSubpage() !== "goals"){ showPage("plan"); showPlanSubpage("goals", { replace: true }); return; }
  showPage(pageId, { resumeTab });
}
export function wireSubpages(){
  // No swipe between Investments' sections now: each is its own page, opened from its group on Accounts.  // v3.164.0 (item 194): a flexible category rolls what it doesn't spend into next month, from this month on.
  document.addEventListener("change", function(e){
    var cb = e.target.closest && e.target.closest("[data-rollover]");
    if(!cb) return;
    if(!state.rollover) state.rollover = {};
    var cat = cb.getAttribute("data-rollover");
    if(cb.checked) state.rollover[cat] = selectedMonth(); else delete state.rollover[cat];
    renderSharedGroups(); persist();
  });
  document.getElementById("budgetSplitBody").addEventListener("click", function(e){
    const id = e.target.closest("[data-budget-jump]")?.dataset.budgetJump;
    if(!id) return;
    const target = document.getElementById(id) || document.getElementById("budgetLines");
    const fold = target.closest("details");
    if(fold) fold.open = true;
    const control = target.matches("details") ? target.querySelector("summary") : target;
    control.focus({ preventScroll:true });
    control.scrollIntoView({ block:"center" });
  });
  document.getElementById("sharedGroups").addEventListener("click", function(e){
    const id = e.target.closest("[data-edit-match]")?.dataset.editMatch;
    if(!id || !revealBudgetLine(id)) return;
    renderSharedGroups();
    renderBudgetGroupByToggle();
    const row = document.querySelector('#sharedGroups [data-line-id="' + CSS.escape(id) + '"]');
    const toggle = row?.querySelector("[data-row-toggle]");
    toggle?.scrollIntoView({block:"center"});
    toggle?.focus({preventScroll:true});
    if(toggle && !row.classList.contains("open")) toggle.click();
  });
  document.getElementById("budgetGroupBy").addEventListener("click", function(e){
    var groupByBtn = e.target.closest("[data-budget-groupby]");
    if(groupByBtn){ setBudgetGroupBy(groupByBtn.getAttribute("data-budget-groupby")); return; }
    if(!e.target.closest("#budgetCollapseAllBtn")) return;
    setAllBudgetGroupsCollapsed(!allBudgetGroupsCollapsed());
    renderSharedGroups();
    renderBudgetGroupByToggle();
    persist();
  });  // One group card's head. Delegated off #sharedGroups because the whole list is rebuilt whenever
  // a budget line changes, so a listener bound to a head would be thrown away on the first edit.
  document.getElementById("sharedGroups").addEventListener("click", function(e){
    // November 2026: which lines show, and their order — this device's view, not the household's data.
    // November 2026: a line for a property (calc/propertymoney.js) — a home's stays household spending; an investment's is its.
    var lp = e.target.closest("[data-line-property]");
    if(lp){
      var lpLine = (state.shared || []).find(function(l){ return l && l.id === lp.getAttribute("data-line-property-for"); });
      if(lpLine){ setLineProperty(state, lpLine, lp.getAttribute("data-line-property")); commit(["shared"]); var lpAgain = document.querySelector('[data-line-property="' + lp.getAttribute("data-line-property") + '"][data-line-property-for="' + lpLine.id + '"]'); if(lpAgain) lpAgain.focus({ preventScroll: true }); }
      return;
    }
    var lf = e.target.closest("[data-line-filter], [data-line-sort]");
    if(lf){
      var attr = lf.hasAttribute("data-line-filter") ? "data-line-filter" : "data-line-sort", value = lf.getAttribute(attr);
      setLineView(attr === "data-line-filter" ? "filter" : "sort", value);
      renderSharedGroups();
      renderBudgetGroupByToggle();
      var again = document.querySelector("#sharedGroups [" + attr + '="' + value + '"]');
      if(again) again.focus();
      return;
    }
    var head = e.target.closest("[data-budget-group-toggle]");
    if(!head) return;
    toggleBudgetGroup(head.getAttribute("data-budget-group-toggle"));
    renderSharedGroups();
    renderBudgetGroupByToggle();
    persist();
  });
  document.getElementById("sharedGroups").addEventListener("keydown", function(e){
    if(e.key !== "Enter" && e.key !== " ") return;
    var head = e.target.closest("[data-budget-group-toggle]");
    if(!head) return;
    e.preventDefault();
    toggleBudgetGroup(head.getAttribute("data-budget-group-toggle"));
    renderSharedGroups();
    renderBudgetGroupByToggle();
    persist();
  });
  document.getElementById("expensesSubnav").addEventListener("click", function(e){
    var expensesSubBtn = e.target.closest("[data-expenses-sub]");
    if(!expensesSubBtn) return;
    showExpensesSubpage(expensesSubBtn.getAttribute("data-expenses-sub"));
  });
  // November 2026: no swipe between Money's tabs. It was the one page a sideways swipe changed tab on, so it read as
  // random, and it fired on swipes meant for what was under the thumb (a row of chips, a chart). Tabs are tapped,
  // everywhere; a swipe belongs to the thing it starts on (a transaction's actions, the review card, a tax card).
}

export function wirePullToRefresh(){
  // ---------------- Pull to refresh (v3.167.0, item 197) ----------------
  // On a phone, pulling the page down from the top runs what "refresh" means here: share prices,
  // when there are holdings to price, and sync, when it's on. Not while a sheet or the review is open.
  (function(){
    var phone = window.matchMedia("(max-width: 880px)"), ptr = document.createElement("div"), pull = null, busy = false;
    ptr.className = "ptr"; ptr.setAttribute("aria-hidden", "true"); ptr.innerHTML = "<span>↻</span>";
    document.body.appendChild(ptr);
    function place(dy){ var d = Math.min(dy, 90); ptr.style.transform = "translateY(" + (d - 60) + "px) rotate(" + (d * 3) + "deg)"; ptr.style.opacity = String(Math.min(1, d / 70)); }
    function hide(){ ptr.classList.remove("is-busy"); ptr.style.transition = "transform .2s ease, opacity .2s ease"; ptr.style.transform = ""; ptr.style.opacity = "0"; }
    document.addEventListener("touchstart", function(e){
      pull = null;
      if(!phone.matches || busy || e.touches.length !== 1 || window.scrollY > 0) return;
      if(e.target.closest(".review-backdrop, .m-row.open, .page-overflow-menu, input, select, textarea, .table-scroll, .subnav, .m-row.tx-row") || overlayOpen()) return;
      pull = { y0: e.touches[0].clientY, dy: 0 };
    }, { passive: true });
    document.addEventListener("touchmove", function(e){
      if(!pull) return;
      pull.dy = (e.touches[0].clientY - pull.y0) * 0.5;
      if(pull.dy <= 0 || window.scrollY > 0){ pull.dy = 0; ptr.style.opacity = "0"; return; }
      ptr.style.transition = "none"; place(pull.dy);
    }, { passive: true });
    document.addEventListener("touchend", function(){
      if(!pull) return;
      var go = pull.dy >= 70; pull = null;
      if(!go){ hide(); return; }
      var hasShares = state.assets.some(function(a){ return a.category === "Shares" && a.symbol; });
      if(!hasShares && !syncOn()){ hide(); showToast("Nothing to refresh — prices and sync are for shares and a second device"); return; }
      busy = true; ptr.classList.add("is-busy"); place(70);
      (hasShares ? readAutoPricesNow(true) : Promise.resolve())
        .then(function(){ return syncOn() ? runSync({ manual: true }) : null; })
        .catch(function(){})
        .then(function(){ busy = false; hide(); });
    });
  })();
  // data-wp-settled (beside data-wp-ready): the startup reads below have all finished, whether or not they found
  // anything. Until then a price or the cash rate can still land and save. The journeys wait for it (#267) —
  // "no network for half a second" turned out not to mean the same thing, and sometimes never came.
  var settled = function(){ document.documentElement.setAttribute("data-wp-settled", ""); };
  setTimeout(function(){ (typeof initialSync !== "undefined" ? initialSync : Promise.resolve()).then(function(){
    var first = autoPricesNeeded() && state.assets.some(function(a){ return a.category === "Shares" && a.symbol; }) ? readAutoPricesNow(false) : Promise.resolve();
    return first.then(function(){ if(priceSheetDue()) return readPriceSheetNow(false); })
      // Item 249: the RBA cash rate, once a day, from this site's file.
      .then(function(){ if(cashRateDue()) return readCashRateNow().then(function(news){ if(news) renderNotifBadge(); }); });
  }).catch(function(){}).then(settled); }, 800);
}

export function wirePeriod(){
  // ---------------- The period selector (v3.55.0) ----------------
  // One year (and optionally a month) beside the page title that every page reads — see
  // components/period.js. Choosing re-renders everything; the menu stays open so a year and then a
  // month can be picked in one go.
  loadPeriod();
  setPeriodRerender(function(){ renderAll(); renderPeriodMenu(); });
  periodBtn = document.getElementById("periodBtn");
  periodMenu = document.getElementById("periodMenu");
  periodBtn.addEventListener("click", function(){ setPeriodMenuOpen(periodMenu.hidden); });
  document.getElementById("homePlanningDetails").addEventListener("toggle", function(e){
    if(!e.currentTarget.open && periodBtn.closest("#todayPeriod")) setPeriodMenuOpen(false);
  });
  periodMenu.addEventListener("click", function(e){
    var b = e.target.closest("button");
    if(!b || b.disabled) return;
    if(b.hasAttribute("data-period-basis")){
      if(b.getAttribute("data-period-basis") === householdYearBasis()) return;
      setYearBasis(b.getAttribute("data-period-basis"));
      // A year number means a different twelve months on the other basis — start again from today.
      applyPeriod(null, "");
    } else if(b.hasAttribute("data-period-year")){
      applyPeriod(Number(b.getAttribute("data-period-year")), "");
    } else if(b.hasAttribute("data-period-month")){
      applyPeriod(yearStartOf(householdYearBasis(), selectedYearWindow().start), b.getAttribute("data-period-month"));
    } else if(b.hasAttribute("data-period-today")){
      applyPeriod(null, "");
      setPeriodMenuOpen(false);
      periodBtn.focus();
      return;
    }
    var again = periodMenu.querySelector(b.hasAttribute("data-period-month") ? '[data-period-month="' + b.getAttribute("data-period-month") + '"]' : ".period-chip.active");
    if(again) again.focus();
  });
  document.addEventListener("click", function(e){
    if(periodMenu.hidden) return;
    // A chip inside the menu is rebuilt by the re-render its own click causes, so by the time this
    // runs it's detached and .closest() finds nothing — that's still a click inside.
    if(!e.target.isConnected) return;
    if(!e.target.closest(".period-wrap")) setPeriodMenuOpen(false);
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && !periodMenu.hidden){ setPeriodMenuOpen(false); periodBtn.focus(); }
  });
}

// November 2026: a money field shows "575,000", tidied back to that when it's left (lib/moneyfield.js). Its own
// handlers read it through readInput, which takes the separators in its stride.
export function wireMoneyFields(){
  document.addEventListener("focusout", onMoneyBlur, true);
}

export function wireShortcuts(){
  // ---------------- Keyboard shortcuts (v3.138.0) ----------------
  // For a desktop: / search, n log a spend, g then a letter to go to a page, ? to list them. Never
  // while typing in a field, and never with a modifier held (those belong to the browser).
  GO_KEYS = { h: ["dashboard", "Home"], c: ["expenses", "Money"], w: ["networth", "Accounts"], t: ["tax", "Tax"], p: ["plan", "Plan"], r: ["reports", "Reports"], s: ["settings", "Settings"] };
  goPending = 0;
  document.addEventListener("keydown", function(e){
    if(e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target;
    if(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if(document.querySelector('.row-dialog[open]')) return;
    // A2: a sheet is open — no shortcut navigates or opens anything. "?" is blocked too
    // while a sheet is on top, but still works when a native dialog sits above the sheet
    // (the dialog's own carve-out, kept). Other overlays (Kit, first run) block
    // everything but "?".
    if(document.querySelector("dialog[open]") && e.key !== "?") return;
    if(sheetTrapOpen() && !(e.key === "?" && document.querySelector("dialog[open]"))) return;
    if(overlayOpen() && e.key !== "?") return;
    if(goPending && Date.now() - goPending < 1200 && GO_KEYS[e.key]){
      goPending = 0; e.preventDefault();
      var nav = document.querySelector('.nav-item[data-page="' + GO_KEYS[e.key][0] + '"]');
      if(nav) nav.click();
      return;
    }
    goPending = 0;
    if(e.key === "g"){ goPending = Date.now(); return; }
    if(e.key === "/"){ e.preventDefault(); openSearchOverlay(); return; }
    if(e.key === "n"){ e.preventDefault(); openQuickLogSheet(); return; }
    if(e.key === "?"){ e.preventDefault(); var d = shortcutsDialog(); if(d.open) d.close(); else d.showModal(); }
  });
}
