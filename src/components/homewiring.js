import { openTransactionReviewInbox, followNotificationItem as openReviewTask } from "./notificationactions.js";
import { openBalances } from "./balancesheet.js";
import { openSpendingHabit } from "./spendinghabits.js";
import { openFigureDetails } from "./figuredetails.js";
import { billPayingAccounts, receivingAccounts, focusAccountForecast, todayCashModel } from "./todayverdict.js";
import { accountFor } from "../calc/accountlinks.js";
import { accountTypeLabel, setRowAccount } from "../calc/accounts.js";
import { allBudgetLines } from "./expenses-lines.js";
import { openBillPaymentReview } from "./billpayment.js";
import { openDetail } from "./searchwiring.js";
import { openMoneyQuestions } from "./moneyquestionswiring.js";
import { wirePlanningSuggestions } from "./offsetplanner.js";
import { wireCashShortfall } from "./cashshortfall.js";
// ---------------- Home, wired (v3.206.1, item 237) ----------------
//
// Home: the scenario cards' and figures' links, Review, Benchmarks, arranging Home and the summary's to-dos.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { focusOnOpen } from "../lib/formfocus.js";
import { renderNotifBadge } from "./notifpanel.js";
import { followNotification } from "./notificationactions.js";
import { getNotifications, markNotificationRead } from "../lib/notifications.js";
import { canReviewBankBalance, markReviewed, setBankStatement, setStatementAmount, monthLabel, monthBounds } from "../calc/monthreview.js";
import { dismissWeekRecap } from "../calc/weekrecap.js";
import { copyBenchmarkTemplateToClipboard } from "../lib/backup.js";
import { fmtDate, localDateStr, parseAmountInput } from "../lib/format.js";
import { selectDialog, textDialog } from "../lib/dialogs.js";
import { loadHomeLayout, saveHomeLayout, moveCard, applyHomeLayout, homeArrangeHtml } from "../lib/homelayout.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { state, saveBatch, commit, setState } from "../state.js";
import { archiveScenario, restoreScenario, deleteArchived, archiveBlocker, restoredName } from "../calc/scenarioarchive.js";
import { renderBenchmarks, setBenchmarkField, applyBenchmarkPaste, addGoal, setGoalField, removeGoal, setPropertyMarketField } from "./benchmarks.js";
import { openReceivedSheetFor } from "./cashflowwiring.js";
import { renderHealth } from "./health.js";
import { householdSnapshot, householdHealth, keptMonthFigure, renderHomeSummary, weekView } from "./home.js";
import { renderMonthReview, stepReviewMonth, reviewMonthShown, setReviewMonth, setReviewStep, dismissReviewIntro } from "./monthreview.js";
import { showPage, showDashboardSubpage, showExpensesSubpage, showAccountsSubpage, showTaxSubpage, showPlanSubpage, currentPageId } from "./nav.js";
import { renderGoalsTab, goalOpen } from "./savegoals.js";
import { chooseScenario, withUndo } from "./redraw.js";
import { renameScenario, cloneScenario, deleteScenario, renderHomeBody, homeBlockCollapsed } from "./scenarios.js";
import { renderPeopleTab } from "./people.js";
import { renderTaxYear, setTaxYearSelected } from "./taxyear.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { scenarioActions } from "./scenariowiring.js";
import { readInput } from "../lib/validate.js";

var monthReviewBody, benchmarksBody, homeArrangeRoot, homeArrangeOpen;

function onScenarioControlClick(e){
  // More specific controls first — data-rename/data-delete/data-edit-scenario2 all live
  // *inside* the now-clickable .home-block-head (data-collapse-toggle), so that catch-all has
  // to be checked last or it would swallow clicks meant for the buttons nested inside it.
  var renameBtn = e.target.closest("[data-rename]");
  if(renameBtn){ renameScenario(renameBtn.getAttribute("data-rename")); return true; }
  var cloneBtn = e.target.closest("[data-clone]");
  if(cloneBtn){ cloneScenario(cloneBtn.getAttribute("data-clone")); return true; }
  // November 2026 (the owner): Archive puts it away whole, to restore later; Undo puts it straight back.
  var archBtn = e.target.closest("[data-archive]");
  if(archBtn){
    var aName = archBtn.getAttribute("data-archive"), why = archiveBlocker(state, aName);
    if(why){ showToast(why); return true; }
    undoableScenarios('Archived "' + aName + '" — it\'s under Archived scenarios', function(){ archiveScenario(state, aName, localDateStr()); });
    return true;
  }
  var delBtn = e.target.closest("[data-delete]");
  if(delBtn){ var scName = delBtn.getAttribute("data-delete"); withUndo('Deleted "' + scName + '"', function(){ deleteScenario(scName); return state.scenarios.indexOf(scName) === -1; }); return true; }
  // v3.174.0 (item 209): adding a scenario starts from a question.
  if(e.target.closest("#addScenarioBtn") || e.target.closest("#addScenarioBtn2")){ scenarioActions.openStartSheet(); return true; }
  var editBtn = e.target.closest("[data-edit-scenario]");
  // v3.181.0 (item 212): Edit opens the scenario on its own page, as a draft.
  if(editBtn){
    scenarioActions.openScenarioEditor(editBtn.getAttribute("data-edit-scenario"));
    // Item 257: the card's "Costs $X/mo more than today" opens the page at its breakdown.
    // The page changes inside a view transition (nav.js), so wait until it's showing, then a frame more.
    if(editBtn.hasAttribute("data-sc-open-diff")) (function toDiff(n){
      var d = document.getElementById("scDiff");
      if(d && document.body.getAttribute("data-current-page") === "scenario") requestAnimationFrame(function(){ requestAnimationFrame(function(){ d.scrollIntoView({ block: "start" }); }); });
      else if(n < 30) setTimeout(function(){ toDiff(n + 1); }, 60);
    })(0);
    return true;
  }
  var setActiveBtn = e.target.closest("[data-edit-scenario2]");
  if(setActiveBtn){ chooseScenario(setActiveBtn.getAttribute("data-edit-scenario2")); return true; }
  var collapseBtn = e.target.closest("[data-collapse-toggle]");
  if(collapseBtn){
    var cs = collapseBtn.getAttribute("data-collapse-toggle");
    homeBlockCollapsed[cs] = !homeBlockCollapsed[cs];
    renderHomeBody();
    return true;
  }
  return false;
}
// "Other ASX code…": show the code field without changing the stored symbol until one is typed.
function renderBenchmarksOther(){
  var sel = benchmarksBody.querySelector("[data-bm-symbol]");
  if(!sel || benchmarksBody.querySelector("[data-bm-other]")) return;
  sel.closest("label").insertAdjacentHTML("afterend", '<label>ASX code <input class="field-control" type="text" data-bm-other maxlength="8" style="width:80px;text-transform:uppercase" placeholder="A200"></label>');
  focusOnOpen(benchmarksBody.querySelector("[data-bm-other]"), sel);
}
function renderHomeArrange(focusSel){
  homeArrangeRoot.innerHTML = homeArrangeOpen ? homeArrangeHtml() : "";
  // Opens on the first control (the close button in the header), not Done at the bottom.
  var f = homeArrangeOpen && homeArrangeRoot.querySelector(focusSel || "[data-ha-close]");
  if(f) f.focus({ preventScroll: !focusSel });
}
function openHomeArrange(){ var opener = document.activeElement; homeArrangeOpen = true; renderHomeArrange(); pushActiveOverlay(function(){ homeArrangeOpen = false; renderHomeArrange(); if(opener && opener.isConnected) opener.focus({ preventScroll: true }); }, false, document.getElementById("homeArrangeRoot")); }
function changeHomeLayout(fn, focusSel){ var l = loadHomeLayout(); fn(l); saveHomeLayout(l); applyHomeLayout(); renderHomeArrange(focusSel); }

// Archiving touches every per-scenario part at once, so its Undo puts the whole household back as it was.
var SCENARIO_KEYS = ["scenarios", "scenarioArchive", "home", "purchase", "invest", "scenarioChanges", "scenarioNotes", "shared", "income", "activeScenario"];
function undoableScenarios(message, change){
  var before = JSON.stringify(state);
  change();
  commit(SCENARIO_KEYS);
  showUndoToast(message, function(){ setState(JSON.parse(before)); commit(SCENARIO_KEYS); });
}

export function wireCards(){
  var archived = document.getElementById("scenarioArchiveList");
  if(archived) archived.addEventListener("click", function(e){
    var restore = e.target.closest("[data-restore-archived]");
    if(restore){
      var idx = Number(restore.getAttribute("data-restore-archived")), was = (state.scenarioArchive || [])[idx];
      if(!was) return;
      undoableScenarios('Restored "' + restoredName(state, was.name) + '"', function(){ restoreScenario(state, idx); });
      return;
    }
    var del = e.target.closest("[data-delete-archived]");
    if(del){
      var i = Number(del.getAttribute("data-delete-archived")), entry = (state.scenarioArchive || [])[i];
      if(entry) undoableScenarios('Deleted "' + entry.name + '" for good', function(){ deleteArchived(state, i); });
    }
  });
  document.getElementById("cards").addEventListener("click", function(e){
    if(onScenarioControlClick(e)) return;
    // The ⋯ menu's own toggle is handled by the page-wide overflow handler; opening it isn't a vote
    // for this scenario.
    if(e.target.closest(".card-overflow")) return;
    var cardSel = e.target.closest(".card-select");
    if(cardSel) chooseScenario(cardSel.getAttribute("data-scenario"));
  });
  document.getElementById("homeBody").addEventListener("click", onScenarioControlClick);
  document.getElementById("scenarioTradeoffsBody").addEventListener("click", function(e){
    const edit = e.target.closest("[data-edit-scenario]");
    if(edit) scenarioActions.openScenarioEditor(edit.getAttribute("data-edit-scenario"));
  });
  document.getElementById("homeBody").addEventListener("keydown", function(e){
    if(e.key !== "Enter" && e.key !== " ") return;
    var collapseBtn = e.target.closest("[data-collapse-toggle]");
    if(!collapseBtn) return;
    e.preventDefault();
    collapseBtn.click();
  });
}

export function wireMonthReview(){
  document.addEventListener("change",e=>{
    if(!e.target.matches("[data-action-filter]")) return;
    const key=e.target.value;
    for(const section of e.target.closest(".bh-review-body").querySelectorAll("[data-review-section]")){
      section.hidden=!!key && section.dataset.reviewSection!==key;
    }
  });  // Dashboard → Review (v3.54.0): every control in the four parts.
  document.addEventListener("click",e=>{
    if(e.target.closest("[data-review-all]")) openTransactionReviewInbox(true);
    if(e.target.closest("[data-review-balances]")) openBalances();
    const task=e.target.closest("[data-review-task]");
    if(task){
      const row=getNotifications().find(n=>n.id===task.dataset.reviewTask);
      if(row) openReviewTask(row,task);
    }
  });
  monthReviewBody = document.getElementById("monthReviewBody");
  monthReviewBody.addEventListener("click", function(e){
    const difference=e.target.closest("[data-income-diff]");
    if(difference){
      const ym=reviewMonthShown();
      saveBatch(["monthReviews"],"Income review updated",st=>{
        st.monthReviews ||= {};
        const record=st.monthReviews[ym] ||= {};
        const accepted=new Set(record.acceptedIncome || []);
        const key=difference.dataset.incomeDiff;
        record.incomeReasons ||= {};
        if(accepted.has(key)){
          accepted.delete(key);
          delete record.incomeReasons[key];
        }else{
          accepted.add(key);
          const reason=difference.closest(".income-variance")?.querySelector("[data-income-reason]")?.value;
          if(reason) record.incomeReasons[key]=reason;
        }
        record.acceptedIncome=[...accepted];
      });
      renderMonthReview();
      return;
    }
    var step = e.target.closest("[data-mr-step]");
    if(step && !step.disabled){ stepReviewMonth(Number(step.getAttribute("data-mr-step"))); renderMonthReview(); return; }
    if(e.target.closest("[data-mr-intro-ok]")){ dismissReviewIntro(); renderMonthReview(); return; }
    var to = e.target.closest("[data-mr-to]");
    if(to){
      setReviewStep(to.getAttribute("data-mr-to"));
      renderMonthReview();
      var card = monthReviewBody.querySelector(".mr-stepcard h3");
      if(card){ card.setAttribute("tabindex", "-1"); card.focus({ preventScroll: true }); monthReviewBody.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
      return;
    }
    var log = e.target.closest("[data-mr-log]");
    // Logged into the month under review: its last day, or today if that's still to come.
    if(log){ var mEnd = monthBounds(reviewMonthShown()).end; openReceivedSheetFor(log.getAttribute("data-mr-log"), mEnd < localDateStr() ? mEnd : localDateStr()); return; }
    var go = e.target.closest("[data-mr-go]");
    if(go){
      var where = go.getAttribute("data-mr-go");
      if(where === "checks"){ showAccountsSubpage("checks"); renderHealth(); }
      else if(where === "accounts"){ showPage("accounts"); }
      else { showPage("expenses"); showExpensesSubpage("spending", { replace: true }); var importCard = document.getElementById("bankImportCard"); if(importCard){ importCard.open = true; setTimeout(function(){ importCard.scrollIntoView({ behavior: "smooth", block: "start" }); }, 80); } }
      return;
    }
    const update=e.target.closest("[data-review-update]");
    if(update){
      saveBatch(["monthReviews"],"Reviewed totals updated",()=>{ markReviewed(update.dataset.reviewUpdate,true,localDateStr()); });
      return;
    }
    var done = e.target.closest("[data-mr-done]");
    if(done){
      var ym = done.getAttribute("data-mr-done");
      var was = !!(state.monthReviews[ym] && state.monthReviews[ym].done);
      setReviewMonth(ym);
      markReviewed(ym, !was, localDateStr());
      commit(["monthReviews"]);
      renderNotifBadge();
      if(!was) showToast(monthLabel(ym) + " reviewed");
    }
  });
  monthReviewBody.addEventListener("change", function(e){
    var acct = e.target.getAttribute("data-mr-statement");
    if(acct == null) return;
    setStatementAmount(reviewMonthShown(), acct, e.target.value, e.target.dataset.mrCardEnd);
    commit(["monthReviews"]);
  });
  monthReviewBody.addEventListener("submit", function(e){
    if(!e.target.matches("[data-mr-bank-form]")) return;
    e.preventDefault();
    const account = state.accounts.find(row => row.id === e.target.querySelector("#mr-bank-account").value);
    const date = e.target.querySelector("#mr-bank-date").value;
    const amount = readInput(e.target.querySelector("#mr-bank-amount"));
    if(!canReviewBankBalance(account) || !date || !amount || !e.target.reportValidity()) return;
    const ym = reviewMonthShown();
    if(date.slice(0, 7) !== ym || date > localDateStr()) return;
    const prior = state.monthReviews?.[ym]?.bankStatements?.[account.id];
    setBankStatement(state, ym, account.id, { date, balance:account.type === "credit" ? Math.abs(amount.value) : amount.value,
      opening:prior?.date === date ? prior.opening : null });
    commit(["monthReviews"]);
    showToast("Statement balance saved");
  });
}

export function wireBenchmarks(){  // v3.35.0: Dashboard → Benchmarks controls. One delegated pair of listeners for every section;
  // each change persists and re-renders the tab.
  benchmarksBody = document.getElementById("benchmarksBody");
  benchmarksBody.addEventListener("change", function(e){
    var t = e.target;
    if(t.matches("[data-bm-symbol]")){
      if(t.value === "__other"){ renderBenchmarksOther(); return; }
      setBenchmarkField("symbol", null, t.value);
    } else if(t.matches("[data-bm-other]")) setBenchmarkField("symbol", null, t.value);
    else if(t.matches("[data-bm-rate]")){
      // #263: a blank or out-of-range rate was ignored without a word — the field showed it, the comparison didn't use it.
      if(!readInput(t, { empty: "Enter a rate — 0 for none.", min: 0, max: 30, range: "Enter a rate from 0 to 30%." })) return;
      setBenchmarkField("rate", null, t.value);
    }
    else if(t.matches("[data-bm-price]")) setBenchmarkField("price", t.getAttribute("data-bm-price"), t.value);
    // v3.36.0: targets.
    else if(t.matches("[data-goal-kind]")){
      var catSel = benchmarksBody.querySelector("[data-goal-category]");
      if(catSel) catSel.hidden = t.value !== "categorySpend";
      return;
    }
    else if(t.matches("[data-goal-category]")) return;
    else if(t.matches("[data-goal-target]")){
      // Blank is no target; a negative one erased the target that was there.
      var pct = /%/.test(t.getAttribute("aria-label") || "");
      if(!readInput(t, pct ? { min: 0, max: 100, range: "Enter a share from 0 to 100%, or leave it blank." } : { min: 0, range: "A target can't be negative — leave it blank for none." })) return;
      setGoalField(Number(t.getAttribute("data-goal-target")), "target", t.value);
    }
    else if(t.matches("[data-goal-by]")) setGoalField(Number(t.getAttribute("data-goal-by")), "by", t.value);
    // v3.37.0: suburb figures.
    else if(t.matches("[data-pm-field]")){
      // A suburb's yield and rent can't be negative (its growth can); blank clears the figure, as before.
      var pmField = t.getAttribute("data-pm-field");
      if((pmField === "yield" || pmField === "rentWeekly") && !readInput(t, { min: 0, range: (pmField === "yield" ? "A yield" : "Rent") + " can't be negative — leave it blank if you don't have it." })) return;
      if(pmField === "growthPa" && !readInput(t, {})) return;
      setPropertyMarketField(t.getAttribute("data-pm-id"), pmField, t.value);
    }
    else return;
    renderBenchmarks();
  });
  benchmarksBody.addEventListener("click", function(e){
    if(e.target.closest("[data-bm-copy]")){ copyBenchmarkTemplateToClipboard(); return; }
    if(e.target.closest("[data-goal-add]")){
      var kind = benchmarksBody.querySelector("[data-goal-kind]").value;
      var cat = benchmarksBody.querySelector("[data-goal-category]").value;
      if(addGoal(kind, cat) === false){ showToast("Add a category first (Settings → Categories)"); return; }
      renderBenchmarks();
      var inputs = benchmarksBody.querySelectorAll("[data-goal-target]");
      focusOnOpen(inputs[inputs.length - 1], benchmarksBody.querySelector("[data-goal-add]"), { select:true });
      return;
    }
    var goalDel = e.target.closest("[data-goal-del]");
    if(goalDel){
      var idx = Number(goalDel.getAttribute("data-goal-del"));
      var removed = removeGoal(idx);
      renderBenchmarks();
      if(removed) showUndoToast("Target removed", function(){ state.goals.splice(idx, 0, removed); commit(["goals"]); renderBenchmarks(); });
      return;
    }
    if(e.target.closest("[data-bm-paste-apply]")){
      var area = benchmarksBody.querySelector("[data-bm-paste]");
      var n = applyBenchmarkPaste(area ? area.value : "");
      showToast(n ? n + " benchmark price" + (n === 1 ? "" : "s") + " saved" : "No benchmark rows found — each line needs a symbol like IOZ@2024-03-01 and a price");
      if(n) renderBenchmarks();
    }
  });
}

export function wireHomeArrange(){
  // ---------------- Arrange Home (v3.165.0, item 195) — lib/homelayout.js decides ----------------
  homeArrangeRoot = document.getElementById("homeArrangeRoot");
  homeArrangeOpen = false;
  document.addEventListener("click", function(e){ if(e.target.closest("[data-ha-open]")) openHomeArrange(); });
  homeArrangeRoot.addEventListener("click", function(e){
    if(e.target.closest("[data-ha-close]") || e.target === e.target.closest("[data-ha-backdrop]")){ requestCloseActiveOverlay(); return; }
    var mv = e.target.closest("[data-ha-move]");
    if(mv){
      var key = mv.getAttribute("data-ha-move"), dir = Number(mv.getAttribute("data-ha-dir"));
      // Focus stays on the arrow that was pressed (or its twin, once the card reaches an end).
      changeHomeLayout(function(l){ var m = moveCard(l, key, dir); l.order = m.order; },
        '[data-ha-move="' + key + '"][data-ha-dir="' + dir + '"]:not([disabled]), [data-ha-move="' + key + '"]:not([disabled])');
      return;
    }
    if(e.target.closest("[data-ha-reset]")){ changeHomeLayout(function(l){ l.order = []; l.hidden = {}; l.pinned = []; }); showToast("Home is back to the default"); }
  });
  homeArrangeRoot.addEventListener("change", function(e){
    var show = e.target.closest("[data-ha-show]"), pin = e.target.closest("[data-ha-pin]");
    if(show){ var k = show.getAttribute("data-ha-show"), on = show.checked; changeHomeLayout(function(l){ if(on) delete l.hidden[k]; else l.hidden[k] = true; }, '[data-ha-show="' + k + '"]'); }
    if(pin){
      var id = pin.getAttribute("data-ha-pin"), want = pin.checked;
      changeHomeLayout(function(l){ l.pinned = l.pinned.filter(function(x){ return x !== id; }); if(want) l.pinned.push(id); }, '[data-ha-pin="' + id + '"]');
    }
  });
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && homeArrangeOpen) requestCloseActiveOverlay(); });
}

function savePaydaySetup(record, field, value, touched, message){
  const previous = record[field];
  record[field] = value;
  let saved = true;
  commit([touched], { rollback(){
    saved = false;
    if(previous === undefined) delete record[field];
    else record[field] = previous;
  } });
  if(saved){
    focusAccountForecast();
    showToast(message);
  }
}

async function confirmPayAccount(cash, today){
  const pay = cash.pay;
  const before = pay.account;
  const accounts = receivingAccounts(state.accounts);
  const suggested = accounts.includes(cash.suggestedAccount) ? cash.suggestedAccount.id : "";
  const options = accounts.map(account => ({
    value:account.id, label:account.name + (account.id === suggested ? " (from your income plan)" : "")
  }));
  const id = await selectDialog("Choose the account that received the pay you logged on " + fmtDate(pay.date, { year:true }) + ".",
    [{ value:"", label:"Choose an account" }, ...options], suggested, {
      title:"Confirm receiving account", label:"Receiving account", accept:"Confirm account",
      validate: value => value ? "" : "Choose a receiving account."
    });
  if(id === null) return;
  const latest = todayCashModel(localDateStr());
  const account = receivingAccounts(state.accounts).find(row => row.id === id);
  if(localDateStr() !== today || latest.setup !== "account" || latest.pay !== pay || pay.account !== before || !accounts.includes(account)){
    showToast("The pay record or account changed. Open the cash forecast again.");
    return;
  }
  savePaydaySetup(pay, "account", account.name, "incomeLog", "Receiving account confirmed");
}

async function setPaydayBuffer(cash, today){
  const account = cash.account;
  const before = account.buffer;
  const input = await textDialog("Enter the minimum balance you want to keep in " + account.name + ".", "", {
    title:"Set cash buffer", label:"Minimum balance ($)", inputMode:"decimal", accept:"Save buffer",
    validate(value){
      const amount = parseAmountInput(value);
      return amount == null || amount < 0 || !Number.isFinite(amount * 100) ? "Enter zero or a positive dollar amount." : "";
    }
  });
  if(input === null) return;
  const latest = todayCashModel(localDateStr());
  if(localDateStr() !== today || latest.setup !== "buffer" || latest.pay !== cash.pay ||
    latest.account !== account || !Object.is(account.buffer, before)){
    showToast("The pay record or buffer changed. Open the cash forecast again.");
    return;
  }
  savePaydaySetup(account, "buffer", Math.round(parseAmountInput(input) * 100) / 100, "accounts", "Cash buffer saved");
}

async function confirmBillPayer(line, today){
  const before = { account:line.account, accountId:line.accountId };
  const accounts = billPayingAccounts(state.accounts);
  const current = accountFor(line, "account", state);
  const options = accounts.map(account => ({ value:account.id, label:account.name + " (" + accountTypeLabel(account.type) + ")" }));
  const id = await selectDialog("Choose how you pay " + (line.what || "this bill") + ". This updates the cash forecast.",
    [{ value:"", label:"Choose an account" }, ...options], accounts.includes(current) ? current.id : "", {
      title:"Check paying account", label:"Paying account", accept:"Save paying account",
      details:before.account && !current ? ["Previously set to " + before.account + ", which is no longer available."] : [],
      validate: value => value ? "" : "Choose a paying account."
    });
  if(id === null) return;
  const latest = todayCashModel(localDateStr());
  const match = allBudgetLines().find(row => row.item === line);
  const account = billPayingAccounts(state.accounts).find(row => row.id === id);
  if(localDateStr() !== today || currentPageId() !== "dashboard" || latest.line !== line || !match ||
    line.account !== before.account || line.accountId !== before.accountId || !accounts.includes(account)){
    showToast("The bill or account changed. Open the warning again.");
    return;
  }
  setRowAccount(line, "account", id);
  const touched = { shared:"shared", home:"home", propexp:"properties" }[match.section.split(":")[0]];
  let saved = true;
  commit([touched], { rollback(){
    saved = false;
    for(const [key, value] of Object.entries(before)){
      if(value === undefined) delete line[key];
      else line[key] = value;
    }
  } });
  if(saved){
    focusAccountForecast();
    showToast("Paying account saved. Cash forecast updated.");
  }
}

async function openAccountForecast(id){
  if(!await openDetail("account", id)) return;
  const heading = document.getElementById("accountForecastHeading");
  if(!heading?.getClientRects().length) return;
  heading.scrollIntoView({ block:"start" });
  heading.focus({ preventScroll:true });
}

export function wireHomeSummary(){
  document.getElementById("homeDaily").addEventListener("click",e=>{
    const key=e.target.closest("[data-hide-opportunity]")?.dataset.hideOpportunity;
    if(key) saveBatch(["reviewPreferences"],"Hidden until the estimate changes",st=>{
      const prefs=st.reviewPreferences ||= {};
      prefs.hidden=[...(prefs.hidden || []),key].slice(-60);
    });
  });
  document.getElementById("homeSnapshot").addEventListener("click",e=>{
    if(!e.target.closest("[data-store-snapshot]")) return;
    const baseline=householdSnapshot(localDateStr());
    if(!baseline){ showToast("Check balances before saving."); return; }
    saveBatch(["reviewPreferences"],"Comparison saved",household=>{
      household.reviewPreferences={...household.reviewPreferences,baseline};
    });
  });
  document.getElementById("homeSnapshot").addEventListener("toggle",event=>{
    if(event.target.matches(".household-health") && event.target.open && event.target.querySelector(":scope > div")){
      event.target.querySelector("div").innerHTML=householdHealth();
    }
  },true);
  document.getElementById("homeDaily").addEventListener("change",e=>{
    if(!e.target.matches("[data-home-horizon],[data-home-payday]")) return;
    const layout=loadHomeLayout();
    if(e.target.matches("[data-home-horizon]")) layout.outlookMonths=Number(e.target.value);
    else layout.paydayOpen=e.target.checked;
    saveHomeLayout(layout);
    renderHomeSummary();
    const control=document.querySelector(e.target.matches("[data-home-horizon]")?"[data-home-horizon]":"[data-home-payday]");
    if(control){ control.closest("details").open=true; control.focus(); }
  });
  wirePlanningSuggestions();
  wireCashShortfall(renderHomeSummary);
  document.getElementById("homePlanningDetails").addEventListener("toggle", function(e){
    if(e.currentTarget.open) renderHomeSummary();
  });
  // A tab left open on Today past midnight kept yesterday's bills, month, week recap and
  // badge. Re-render when the day has changed — on coming back to the tab, and once a minute
  // while it stays open. Only while Today is showing: leaving and coming back re-renders
  // through navigation anyway.
  var homeDaySeen = localDateStr();
  var rollHomeOverIfNewDay = function(){
    var now = localDateStr();
    if(now === homeDaySeen || currentPageId() !== "dashboard") return;
    homeDaySeen = now;
    renderHomeSummary(); renderNotifBadge();
  };
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) rollHomeOverIfNewDay(); });
  setInterval(rollHomeOverIfNewDay, 60000);
  // ---------------- Home (v3.58.0): the summary's links and to-dos ----------------
  document.getElementById("homeSummary").addEventListener("click", function(e){
    const habit = e.target.closest("[data-log-habit], [data-habit-prompt], [data-habit-upcoming], [data-habit-manage]");
    if(habit){ openSpendingHabit(habit); return; }
    const setup = e.target.closest("[data-payday-setup]");
    if(setup){
      const today = localDateStr();
      const cash = todayCashModel(today);
      if(cash.setup !== setup.dataset.paydaySetup) return;
      if(cash.setup === "received") openReceivedSheetFor();
      if(cash.setup === "account") confirmPayAccount(cash, today);
      if(cash.setup === "buffer") setPaydayBuffer(cash, today);
      if(cash.setup === "bill") confirmBillPayer(cash.line, today);
      return;
    }
    const accountForecast = e.target.closest("[data-home-account-forecast]");
    if(accountForecast){
      openAccountForecast(accountForecast.dataset.homeAccountForecast);
      return;
    }
    const paydayForecast = e.target.closest("[data-payday-forecast]");
    if(paydayForecast){
      const cash = todayCashModel(localDateStr());
      if(cash.figure) openFigureDetails(paydayForecast, cash.figure, [
        { label:"Open daily account forecast", run:() => openAccountForecast(cash.account.id) },
        { label:"Ask Kit", run:() => openMoneyQuestions(paydayForecast, { initialQuestion:"How is my payday forecast worked out?" }) }
      ]);
      return;
    }
    const kept = e.target.closest("[data-home-kept]");
    if(kept){
      const figure = keptMonthFigure();
      const subpage = figure.hasIncome ? "spending" : "income";
      openFigureDetails(kept, figure, [{
        label: figure.hasIncome ? "See spending" : "Review income",
        run: () => { showPage("expenses"); showExpensesSubpage(subpage, { replace: true }); }
      }]);
      return;
    }
    // A goal's name goes where goals live — Plan → Goals, that goal open — the same place
    // "All goals →" goes. It used to land on Bank accounts.
    var goalGo = e.target.closest("[data-goal-go]");
    if(goalGo){
      var gid = goalGo.getAttribute("data-goal-toggle");
      if(gid) goalOpen[gid] = true;
      showPage("plan"); showPlanSubpage("goals", { replace: true }); renderGoalsTab();
      return;
    }
    // The glance: each figure is a way to its card — scrolled to, and focus on it so a keyboard carries on from there.
    var glance = e.target.closest("[data-glance-go]");
    if(glance){
      var card = document.querySelector('#homeSummary [data-home-card="' + glance.getAttribute("data-glance-go") + '"]');
      if(card && !card.hidden){
        if(!card.hasAttribute("tabindex")) card.setAttribute("tabindex", "-1");
        card.scrollIntoView({ behavior: "smooth", block: "start" });
        card.focus({ preventScroll: true });
      }
      return;
    }
    // v3.166.0: Your week — step back through the last four, or put this week's away (synced).
    var step = e.target.closest("[data-wk-step]");
    if(step){
      weekView.back = Math.max(0, weekView.back + Number(step.getAttribute("data-wk-step")));
      renderHomeSummary();
      var again = document.querySelector('#homeSummary [data-wk-step="' + step.getAttribute("data-wk-step") + '"]:not([disabled]), #homeSummary [data-wk-step]:not([disabled])');
      if(again) again.focus();
      return;
    }
    if(e.target.closest("[data-wk-dismiss]")){
      dismissWeekRecap(state, localDateStr()); weekView.back = 0; commit(["weekRecaps"]);
      renderHomeSummary(); renderNotifBadge();
      showToast("Put away until next Monday");
      return;
    }
    // #396: the year in review card — open it (the bell's item, followed the same way) or put it away.
    var yrOff = e.target.closest("[data-yr-dismiss]");
    if(yrOff){
      markNotificationRead(yrOff.getAttribute("data-yr-dismiss"));
      renderHomeSummary(); renderNotifBadge();
      showToast("Put away — Reports → Year in review is there whenever you want it");
      return;
    }
    var yrOpen = e.target.closest("[data-yr-open]");
    if(yrOpen){ followNotification(yrOpen); return; }
    // #305: a To do row is the bell's item, followed the same way. Since Today's redesign the rows are buttons in Needs you
    // (.home-todo-btn), not inside a .home-todo card — the old selector matched nothing and every to-do went nowhere.
    var todo = e.target.closest(".home-todo-btn[data-notif-id], .home-todo [data-notif-id]");
    if(todo){
      if(todo.dataset.notifAction === "catchup"){
        const reminder = getNotifications().find(item => item.id === todo.dataset.notifId);
        openBillPaymentReview(reminder?.entries, todo);
      }else followNotification(todo);
      return;
    }
    var b = e.target.closest("[data-home-go]");
    if(!b) return;
    var go = b.getAttribute("data-home-go"), sub = b.getAttribute("data-home-sub"), fy = b.getAttribute("data-home-fy");
    if(go === "backup"){ var exp = document.getElementById("exportBtn"); if(exp) exp.click(); return; }
    if(go === "dashboard"){
      showDashboardSubpage(sub || "overview");
      if(sub === "review") renderMonthReview();
      // v3.147.0: the tabs head the page now, so the top of it is where that tab starts.
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // Savings goals live on Plan → Goals, drawn when its tab opens (as planwiring's own links do).
    if(go === "plan" && sub === "goals"){ showPage("plan"); showPlanSubpage("goals", { replace: true }); renderGoalsTab(); return; }
    // Where you stand's "Lowest cash" opens Plan → Scenarios at the cash forecast (moved there from Insights). showPage
    // applies inside a view transition, so the scroll waits for the page to be there.
    if(go === "plan" && sub){
      showPage("plan"); showPlanSubpage(sub, { replace: true });
      var to = b.getAttribute("data-home-scroll");
      if(to) setTimeout(function(){
        var el = document.querySelector(to);
        if(!el || currentPageId() !== "plan" || el.closest(".plan-subpage")?.hidden) return;
        var fold = el.closest("[data-mobile-fold]");
        if(fold) fold.open = true;
        if(b.hasAttribute("data-home-cash-breakdown")){
          var breakdown = el.querySelector("[data-low-cash-breakdown], .liq-table");
          if(breakdown) breakdown.open = true;
        }
        var heading = fold && fold.querySelector("summary");
        var target = heading && heading.getClientRects().length ? heading : el;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        if(target === el) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }, 350);
      return;
    }
    if(go === "settings"){ showAccountsSubpage(sub || "categories"); if(sub === "checks") renderHealth(); if(sub === "people") renderPeopleTab(); return; }
    if(go === "tax"){ if(fy) setTaxYearSelected(fy); showPage("tax"); showTaxSubpage(sub || "returns", { replace: true }); renderTaxYear(); return; }
    showPage(go);
    if(go === "expenses" && sub) showExpensesSubpage(sub, { replace: true });
  });
}
