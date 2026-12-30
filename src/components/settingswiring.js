// ---------------- Settings, wired (v3.206.1, item 237) ----------------
//
// Settings → Import rules, Categories and Preferences, the year's transactions as CSV, who changed what and the
// problems the app hit.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { focusOnOpen } from "../lib/formfocus.js";
import { markField } from "../lib/validate.js";
import { undoEntry } from "../calc/activity.js";
import { normaliseDescription } from "../calc/bank-import.js";
import { recalcComputedItems } from "../calc/engine.js";
import { mergeSimilarRules } from "../calc/import-rules.js";
import { startActivityLog, setDevicePerson } from "../lib/activity.js";
import { errorLog, clearErrorLog } from "../lib/errorlog.js";
import { PIP_WEBLLM_KEY, pipWebLLMEnabled, setPipWebLLMEnabled } from "../lib/pipwebllm.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { state, persist, genId, onSaved, commit, saveBatch } from "../state.js";
import { readInput } from "../lib/validate.js";
import { setNeedsTarget } from "../calc/needstarget.js";
import { setPlanCheckIn } from "../calc/planprogress.js";
import { renderActivity, activityUi } from "./activity.js";
import { renderAssets } from "./assets.js";
import { renameCategoryEverywhere } from "./expenses-lines.js";
import { renderCategories, addCategory, deleteCategory, setCategoryLook, categoryLookUi } from "./expenses-categories.js";
import { renderTransactions, renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { renderSharedGroups, renderBudgetGroupByToggle } from "./expenses-budget.js";
import { renderYearBasisPreference, setYearBasis } from "./expenses-accounts.js";
import { renderHealth } from "./health.js";
import { renderTaxSuper } from "./income.js";
import { showAccountsSubpage } from "./nav.js";
import { applyPeriod } from "./period.js";
import { renderAll } from "./redraw.js";
import { setRuleField, ruleIsEmpty, ruleTest, ruleView, RULES_PAGE, renderRules } from "./rules.js";
import { renderSafekeeping } from "./safekeeping.js";
import { renderNeedsTargetPref } from "./needstarget.js";
import { renderPeopleTab } from "./people.js";

var rulesBody, rulesTestTimer;

// ---------------- Settings → Import rules (v3.60.0) ----------------
// ST-8: which target the add-a-rule form offers, by the kind picked — toggling `hidden` on
// the labels directly, with no re-render, so the words already typed stay typed.
function syncRuleAddTargets(){
  var kind = rulesBody.querySelector('[data-rl-new="kind"]');
  var k = kind ? kind.value : "line";
  rulesBody.querySelectorAll("[data-rl-new-target]").forEach(function(el){ el.hidden = el.getAttribute("data-rl-new-target") !== k; });
}
function renderSettingsTab(id){
  if(id === "rules") renderRules();
  if(id === "categories") renderCategories();
  if(id === "people") renderPeopleTab();
  if(id === "checks") renderHealth();
  if(id === "preferences"){ renderYearBasisPreference(); renderNeedsTargetPref(); }
}
// A category rename or delete changes what the Budget rows' selects offer and what both
// by-category charts total, so all of it is re-derived together rather than left to whatever
// happens to re-render next. Not renderCategories() itself — that would rebuild the row being
// typed into and drop the caret.
function refreshCategoryUi(){
  renderBudgetGroupByToggle();
  renderSharedGroups();
  renderActualVsPlannedPanel();
}
export function wireSettings(){
  const preferences=document.getElementById("reviewPreferences");
  preferences?.addEventListener("change",e=>{
    const key=e.target.dataset.reviewPref;
    if(!["region","priority"].includes(key)) return;
    saveBatch(["reviewPreferences"],"Preference updated",household=>{
      household.reviewPreferences={...household.reviewPreferences,[key]:e.target.value};
    });
  });
  preferences?.querySelector("[data-clear-review]")?.addEventListener("click",()=>{
    saveBatch(["reviewPreferences"],"Saved comparison removed",household=>{ delete household.reviewPreferences.baseline; });
  });
  preferences?.addEventListener("click",e=>{
    if(e.target.closest("[data-reset-hidden]")) saveBatch(["reviewPreferences"],"Opportunities restored",st=>{delete st.reviewPreferences.hidden;});
    const date=e.target.closest("[data-remove-local]")?.dataset.removeLocal;
    if(date) saveBatch(["reviewPreferences"],"Local date removed",st=>{
      st.reviewPreferences.localDates=st.reviewPreferences.localDates.filter(d=>d!==date);
    });
  });
  preferences?.querySelector("[data-local-holiday]")?.addEventListener("change",e=>{
    const date=e.target.value, dates=state.reviewPreferences?.localDates || [];
    if(!date || dates.includes(date) || dates.length>=60) return;
    saveBatch(["reviewPreferences"],"Local holiday added",st=>{st.reviewPreferences.localDates=[...dates,date].sort();});
    e.target.value="";
  });
  const search=document.querySelector("[data-find-settings]");
  if(search){
    const shortcuts=document.createElement("div");
    shortcuts.className="pref-shortcuts";
    const links=[["Year","yearBasisControl"],["Budget target","needsTargetPref"],["Kit","pipWebLLMToggle"],["Display","showHelpToggle"]];
    for(const [label,id] of links){
      const group=document.getElementById(id)?.closest("details.ledger");
      if(!group) continue;
      const button=document.createElement("button");
      button.type="button";
      button.className="btn btn-sm";
      button.textContent=label;
      button.addEventListener("click",()=>{
        search.value="";
        search.dispatchEvent(new Event("input",{bubbles:true}));
        group.open=true;
        const summary=group.querySelector("summary");
        summary.focus({preventScroll:true});
        summary.scrollIntoView({block:"start"});
      });
      shortcuts.append(button);
    }
    search.closest("label").after(shortcuts);
  }
  document.addEventListener("input",e=>{
    const input=e.target;
    if(!input.matches("[data-find-category], [data-find-settings]")) return;
    const categories=input.matches("[data-find-category]");
    const root=input.closest(categories?"#categoriesTable":"#accountsSub-preferences");
    const rows=root.querySelectorAll(categories?".cat-fold":"details.ledger");
    const terms=input.value.toLowerCase().trim().split(/\s+/);
    let shown=0;
    for(const row of rows){
      const text=(categories?row.querySelector(".cat-fold-name"):row).textContent.toLowerCase();
      row.hidden=!terms.every(term=>text.includes(term));
      if(!row.hidden) shown++;
    }
    if(!categories){
      const active=!!input.value.trim();
      root.querySelector(".pref-shortcuts").hidden=active;
      for(const row of rows){
        if(active && !("beforeFind" in row.dataset)) row.dataset.beforeFind=String(row.open);
        if(active && shown===1 && !row.hidden) row.open=true;
        else if("beforeFind" in row.dataset) row.open=row.dataset.beforeFind==="true";
        if(!active) delete row.dataset.beforeFind;
      }
    }
    root.querySelector(categories?"[data-category-status]":"[data-settings-status]").textContent=input.value.trim()?(shown?shown+" of "+rows.length+" shown":"No matches. Try a shorter search."):"";
  });
  var pipWebLLMToggle = document.getElementById("pipWebLLMToggle");
  pipWebLLMToggle.checked = pipWebLLMEnabled();
  pipWebLLMToggle.addEventListener("change",function(){
    if(setPipWebLLMEnabled(pipWebLLMToggle.checked)) return;
    pipWebLLMToggle.checked = pipWebLLMEnabled();
    showToast("This browser couldn’t save the WebLLM preference.");
  });
  window.addEventListener("storage",function(event){
    if(event.key === PIP_WEBLLM_KEY || event.key === null) pipWebLLMToggle.checked = pipWebLLMEnabled();
  });
  rulesBody = document.getElementById("rulesBody");
  rulesBody.addEventListener("change", function(e){
    if(e.target.hasAttribute("data-rl-sort")){ ruleView.sort = e.target.value; ruleView.shown = RULES_PAGE; renderRules(); return; }
    if(e.target.hasAttribute("data-rl-new")){ if(e.target.getAttribute("data-rl-new") === "kind") syncRuleAddTargets(); return; }
    var t = e.target, i = t.getAttribute("data-rl-index");
    if(i == null) return;
    if(!setRuleField(Number(i), t.getAttribute("data-rl-key"), t.value)){ showToast("A rule needs some words to match"); renderRules(); return; }
    var r = state.importRules[Number(i)];
    persist();
    renderRules();
    if(r && ruleIsEmpty(r)) showToast("This rule now files nothing — give it a line or a category, or it's removed next time the app opens");
  });
  rulesTestTimer = null;
  rulesBody.addEventListener("input", function(e){
    var finding = e.target.hasAttribute("data-rl-find");
    if(!finding && !e.target.hasAttribute("data-rl-test")) return;
    if(finding){ ruleView.q = e.target.value; ruleView.shown = RULES_PAGE; }
    else ruleTest.text = e.target.value;
    var which = finding ? "[data-rl-find]" : "[data-rl-test]";
    clearTimeout(rulesTestTimer);
    rulesTestTimer = setTimeout(function(){
      var pos = document.activeElement === e.target ? e.target.selectionStart : null;
      renderRules();
      var again = rulesBody.querySelector(which);
      if(again && pos !== null){ again.focus(); again.setSelectionRange(pos, pos); }
    }, 180);
  });
  // Which rules are opened out survives a redraw (an edit redraws the list); toggle doesn't bubble, so it's caught.
  rulesBody.addEventListener("toggle", function(e){
    var item = e.target && e.target.matches && e.target.matches("[data-rl-item]") ? e.target : null;
    if(item) ruleView.open[item.getAttribute("data-rl-item")] = item.open;
  }, true);
  rulesBody.addEventListener("click", function(e){
    if(e.target.closest("[data-rl-merge]")){
      ruleView.open = {}; // rules are renumbered
      var before = state.importRules.slice().map(function(r){ return Object.assign({}, r); });
      var res = mergeSimilarRules(state.importRules);
      state.importRules = res.rules;
      persist(); renderRules();
      showUndoToast("Merged " + (before.length - res.rules.length) + " rules", function(){ state.importRules = before; persist(); renderRules(); });
      return;
    }
    if(e.target.closest("[data-rl-more]")){ ruleView.shown = (ruleView.shown || RULES_PAGE) + RULES_PAGE; renderRules(); return; }
    var del = e.target.closest("[data-rl-del]");
    if(del){
      var i = Number(del.getAttribute("data-rl-del"));
      ruleView.open = {}; // rules after it are renumbered
      var gone = state.importRules.splice(i, 1)[0];
      persist(); renderRules();
      if(gone) showUndoToast("Rule deleted", function(){ state.importRules.splice(i, 0, gone); persist(); renderRules(); });
      return;
    }
    if(e.target.closest("[data-rl-add]")){
      var m = rulesBody.querySelector('[data-rl-new="match"]').value;
      var kindEl = rulesBody.querySelector('[data-rl-new="kind"]');
      var kind = kindEl ? kindEl.value : "line";
      var key = normaliseDescription(m);
      if(!key){ showToast("Type the words to match"); return; }
      // ST-8: a rule can now be created for any kind the page edits — a line, a category,
      // money in, or a transfer — not only a line. A duplicate match updates the existing
      // rule of that kind instead of adding a second.
      var target = kind === "line" ? rulesBody.querySelector('[data-rl-new="line"]').value
        : kind === "category" ? rulesBody.querySelector('[data-rl-new="category"]').value
        : kind === "income" ? rulesBody.querySelector('[data-rl-new="income"]').value
        : rulesBody.querySelector('[data-rl-new="transfer"]').value;
      if(!target){ showToast("Type the words to match and pick where it files to"); return; }
      var existing = null;
      if(kind === "income") existing = state.importRules.find(function(r){ return r.match === key && r.incomeTarget; });
      else if(kind === "transfer"){
        var dir = (rulesBody.querySelector('[data-rl-new="direction"]') || {}).value || "debit";
        existing = state.importRules.find(function(r){ return r.match === key && r.transferAccount && (r.transferDirection || "debit") === dir; });
      }
      else existing = state.importRules.find(function(r){ return r.match === key && !r.incomeTarget && !r.transferAccount; });
      if(existing){
        if(kind === "line"){ existing.linkedExpenseId = target; existing.category = ""; }
        else if(kind === "category"){ existing.linkedExpenseId = null; existing.category = target; }
        else if(kind === "income"){ existing.incomeTarget = target; }
        else { existing.transferAccount = target; existing.transferDirection = dir; }
      }
      else {
        var rule = { id: genId("rule"), match: key, linkedExpenseId: null, category: "", account: "", hits: 0 };
        if(kind === "line") rule.linkedExpenseId = target;
        else if(kind === "category") rule.category = target;
        else if(kind === "income") rule.incomeTarget = target;
        else { rule.transferAccount = target; rule.transferDirection = dir; }
        state.importRules.push(rule);
      }
      persist(); renderRules();
      showToast(existing ? "Updated the rule for “" + key + "”" : "Added a rule for “" + key + "”");
    }
  });
  document.getElementById("accountsSubnav").addEventListener("click", function(e){
    var accountsSubBtn = e.target.closest("[data-accounts-sub]");
    if(!accountsSubBtn) return;
    var accountsSubId = accountsSubBtn.getAttribute("data-accounts-sub");
    showAccountsSubpage(accountsSubId);
    if(accountsSubId === "rules") renderRules();
    // Each category row carries a live "used by N lines" count, which goes stale every time a
    // budget line is added, deleted, recategorised or imported — none of which re-render this
    // normally-hidden tab, and none of which should have to know it exists. Recounting on the way
    // in is both cheaper and more reliable than adding a renderCategories() to all of them.
    if(accountsSubId === "categories") renderCategories();
    if(accountsSubId === "people") renderPeopleTab();
    if(accountsSubId === "checks") renderHealth();
    // Same reasoning as renderCategories() above: this tab is normally hidden, and its labels are
    // derived from today's date ("FY26/27 so far", "20% through it"), so they go stale on their
    // own without anything having changed.
    if(accountsSubId === "preferences") renderYearBasisPreference();
  });
  // #389: the Needs target — Preferences' field and the one beside a scenario's comparison are the same setting.
  // Saved only as a number from 1 to 100; anything else is said beside the field and not saved (#263).
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-needs-target]")) return;
    var r = readInput(e.target, { empty: "Enter a share from 1 to 100.", min: 1, max: 100, range: "Enter a share from 1 to 100." });
    if(r && setNeedsTarget(state, r.value)) commit(["needsTarget"]);
  });
  // #400: the monthly check-in on next year's plan, off by default.
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-plan-checkin]")) return;
    if(setPlanCheckIn(state, e.target.checked)) commit(["planCheckIn"]);
  });
  document.getElementById("yearBasisControl").addEventListener("click", function(e){
    var btn = e.target.closest("[data-year-basis]");
    if(!btn) return;
    setYearBasis(btn.getAttribute("data-year-basis"));
    applyPeriod(null, "");
    renderYearBasisPreference();
    // The household year reaches further than any other preference in this app: the year-to-date
    // spending panel, every reserve line that hasn't been given its own budget year (so the
    // Actual-vs-planned panel and the budget rows' progress), the shares YTD timeframe, and the
    // tax estimate's heading. Re-rendering all of it is the cheap, reliable option.
    renderActualVsPlannedPanel();
    renderSharedGroups();
    renderAssets();
    renderTaxSuper();
  });
  document.getElementById("addCategoryBtn").addEventListener("click", function(){
    addCategory();
    var lastCatInput = document.querySelector("#categoriesTable .m-row:last-child .cat-mgmt-name");
    focusOnOpen(lastCatInput, document.getElementById("addCategoryBtn"));
  });
  document.addEventListener("click", function(e){
    var delCatBtn = e.target.closest("[data-cat-del]");
    if(delCatBtn){ deleteCategory(Number(delCatBtn.getAttribute("data-cat-del"))); refreshCategoryUi(); }
  });  // v3.157.0 (item 187): a category's colour and icon, picked from its badge.
  document.addEventListener("click", function(e){
    var pick = e.target.closest("[data-cat-look]");
    if(!pick) return;
    var i = Number(pick.getAttribute("data-cat-look"));
    if(pick.hasAttribute("data-cat-color")) setCategoryLook(i, "color", pick.getAttribute("data-cat-color"));
    else if(pick.hasAttribute("data-cat-icon")) setCategoryLook(i, "icon", pick.getAttribute("data-cat-icon"));
    else if(pick.hasAttribute("data-cat-look-reset")) setCategoryLook(i, "reset");
    else return;
    categoryLookUi.open = state.categories[i] || "";
    renderCategories();
    refreshCategoryUi();
    renderTransactions();
    persist();
  });
  document.addEventListener("toggle", function(e){
    if(e.target.matches && e.target.matches("[data-cat-look-for]")) categoryLookUi.open = e.target.open ? e.target.getAttribute("data-cat-look-for") : (categoryLookUi.open === e.target.getAttribute("data-cat-look-for") ? "" : categoryLookUi.open);
  }, true);
  document.addEventListener("input", function(e){
    if(!e.target.closest("#categoriesTable")) return;
    if(!e.target.classList.contains("cat-mgmt-name")) return;
    var catIdx = Number(e.target.getAttribute("data-cat-index"));
    var oldCatName = state.categories[catIdx];
    if(oldCatName == null) return;
    // #263: a rename runs as it's typed, so a blank name — clearing it to retype — renamed the category to nothing and
    // left every line in it uncategorised, and typing through another category's name would merge the two. Neither is
    // applied now: the field says why and the lines keep the last good name until a valid one renames them.
    var typed = e.target.value.trim();
    var clash = typed && state.categories.some(function(c, i){ return i !== catIdx && String(c).trim().toLowerCase() === typed.toLowerCase(); });
    if(!markField(e.target, !typed ? { ok: false, message: "Enter a name — a category can't be blank." }
        : clash ? { ok: false, message: "There's already a category called “" + typed + "”." } : { ok: true })) return;
    // ST-6: store the trimmed name, not the raw field — the check above validates the
    // trimmed value, and storing the untrimmed one kept a trailing space on the registry
    // and on every line. The field itself is left alone while typing: trimming it on
    // every keystroke would swallow the space in "Eating out" as it is typed. The next
    // render shows the stored (trimmed) name.
    state.categories[catIdx] = typed;
    renameCategoryEverywhere(oldCatName, typed);
    refreshCategoryUi();
    persist();
  });
}

export function wireActivity(){
  // ---------------- Who changed what (v3.171.0, item 202) ----------------
  // The watcher logs edits made here a moment after they're saved (lib/activity.js); this is the
  // Settings section: whose device it is, the list, Undo.
  startActivityLog();
  onSaved(function(){ setTimeout(renderActivity, 1800); });
  document.addEventListener("change", function(e){
    if(!e.target.matches || !e.target.matches("[data-act-name]")) return;
    var nm = e.target.value.trim();
    setDevicePerson(nm);
    persist(); // stamps the name on this copy, for the other device's merge question
    showToast(nm ? "Changes made here now say they're from " + nm : "Changes made here are no longer named");
    e.target.blur(); renderActivity();
  });
  document.addEventListener("click", function(e){
    if(!e.target.closest) return;
    if(e.target.closest("[data-act-more]")){ activityUi.shown += 40; renderActivity(); return; }
    var u = e.target.closest("[data-act-undo]");
    if(!u) return;
    var entry = (state.activity || []).find(function(x){ return x.id === u.getAttribute("data-act-undo"); });
    if(!entry) return;
    if(!undoEntry(state, entry)){ showToast("That can't be undone any more — what it changed has changed again or gone"); return; }
    entry.undone = true;
    recalcComputedItems(); persist(); renderAll();
    showToast("Undone: " + entry.what);
  });
}

export function wireErrorLog(){
  // ---------------- Problems the app hit (v3.202.0, item 233) — lib/errorlog.js ----------------
  document.addEventListener("click", function(e){
    if(e.target.closest("[data-el-clear]")){ clearErrorLog(); renderSafekeeping(); showToast("Cleared"); return; }
    if(e.target.closest("[data-el-copy]")){
      var text = errorLog().map(function(x){ return [x.at, x.kind, x.message, x.where, x.version, x.count > 1 ? "x" + x.count : ""].filter(Boolean).join(" | "); }).join("\n");
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function(){ showToast("Copied"); }, function(){ showToast("Couldn't copy — select the list instead"); });
    }
  });
}

export { renderSettingsTab };
