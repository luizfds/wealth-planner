import { wireCashDecision } from "./cashdecision.js";
// ---------------- Accounts and goals, wired (v3.206.1, item 237) ----------------
//
// Accounts — named money sources, their balances and statement cycles — Plan → Goals, savings goals and the
// emergency fund.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { ACCOUNT_TYPE_KEYS, accountBalance, accountSourceOptions, saveCashAccountBalance, setAccountBalance, resolveLink } from "../calc/accounts.js";
import { fillAgentAccount, makeAgentAccount } from "../calc/agentstatement.js";
import { emergencyFund } from "../calc/emergency.js";
import { addSavingsGoal } from "../calc/savegoals.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr, parseAmountInput } from "../lib/format.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { readNumberField, markField, readInput } from "../lib/validate.js";
import { confirmDialog, textDialog } from "../lib/dialogs.js";
import { redraw } from "../lib/views.js";
import { state, commit, genId } from "../state.js";
import { openAccounts, balanceEditing, renderCashHistory } from "./accounts.js";
import { renderEmergencyFund, existingEmergencyGoal } from "./emergency.js";
import { renameAccountEverywhere } from "./expenses-lines.js";
import { renderTransactions, renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { renderAccounts, deleteAccount } from "./expenses-accounts.js";
import { showPage, showPlanSubpage } from "./nav.js";
import { openAddFlow } from "./addflowwiring.js";
import { renderRetirement } from "./retirement.js";
import { renderAll, updateAccountSuggestions } from "./redraw.js";
import { detailTarget, renderDetailPage } from "./detail.js";
import { renderGoalsTab, saveSavingsGoalEdit, goalOpen } from "./savegoals.js";

var goalsBody;

// "Update balance" → Save: written to the record the balance lives in (calc/accounts.js), so net
// worth, runway and the projections move with it.
function saveAccountBalance(inp, idx, cashLink){
  var source = cashLink && resolveLink(cashLink);
  if(cashLink && (!source || !["asset", "offset"].includes(source.kind) || state.accounts.some(acct => acct.link === cashLink))) return;
  var a = source ? { id: cashLink, link: cashLink, name: source.label, type: source.kind === "offset" ? "offset" : "savings" } : state.accounts[idx];
  if(!a || !inp) return;
  var balance = readInput(inp, { empty: "Enter the balance", ...(a.type === "offset" ? { min: 0, range: "An offset balance must be zero or more" } : {}) });
  if(!balance){ inp.focus(); return; }
  if(!setAccountBalance(a, balance.value)){ showToast("Pick the loan this offset sits against first"); return; }
  delete balanceEditing[a.id];
  commit(["accounts", "assets", "debts", "properties"]);
  document.getElementById((cashLink ? "cash-card-" : "acct-card-") + a.id)?.querySelector("[data-acct-bal], [data-cash-update]")?.focus({ preventScroll: true });
  showToast("Updated " + (a.name || "the account") + " to " + fmtCurrency0.format(balance.value));
}

async function recordCashBalance(id){
  const account = state.accounts.find(row => row.id === id);
  if(!account || !["everyday", "savings", "offset"].includes(account.type)) return;
  const { balance, date, source } = accountBalance(account);
  const type = account.type;
  const link = account.link;
  const offset = type === "offset";
  if(source ? source.kind !== (offset ? "offset" : "asset") : offset) return;

  const today = localDateStr();
  const name = account.name || "Account";
  const input = await textDialog(name + " · Record your bank balance for " + fmtDate(today, { year: true }) + ".",
    date === today ? String(balance) : "", {
      title: "Update balance", label: "Balance ($)", inputMode: "decimal", accept: "Save balance",
      validate(value){
        const amount = parseAmountInput(value);
        if(amount == null || !Number.isFinite(amount * 100)) return "Enter a dollar amount.";
        if(offset && amount < 0) return "An offset balance must be zero or more.";
        return "";
      }
    });
  if(input === null) return;
  const current = accountBalance(account);
  if(!state.accounts.includes(account) || account.type !== type || account.link !== link || current.source?.record !== source?.record ||
    current.date !== date || current.balance !== balance || localDateStr() !== today){
    showToast("The account or date changed. Open Update balance again.");
    return;
  }

  const value = parseAmountInput(input);
  if(!saveCashAccountBalance(account, value, today)) return;
  if(document.body.dataset.currentPage === "detail" && detailTarget.kind === "account" && detailTarget.id === id){
    renderDetailPage();
    document.querySelector("#detailBody [data-record-balance]")?.focus({ preventScroll: true });
  }
  showToast("Updated " + name + " to " + fmtCurrency2.format(value));
}

async function editCashRate(link){
  var src = resolveLink(link);
  if(src?.kind !== "asset") return;
  var rate = await textDialog("Annual interest before tax for " + src.label + ". Leave blank if you do not know it.",
    src.record.interestRate == null ? "" : String(src.record.interestRate), {
      title: "Edit interest rate", label: "Interest rate (% p.a.)", accept: "Save",
      validate: function(value){
        var text = value.trim();
        return text && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text) || Number(text) > 25)
          ? "Enter a rate from 0% to 25%, with up to two decimal places." : "";
      }
    });
  if(rate === null || resolveLink(link)?.record !== src.record) return;
  if(rate.trim()) src.record.interestRate = Number(rate);
  else delete src.record.interestRate;
  commit(["assets"]);
}

async function adoptAccount(link, type){
  var src = resolveLink(link);
  if(!src || state.accounts.some(acct => acct.link === link)) return;
  if((src.kind === "asset" || src.kind === "offset") &&
    !(await confirmDialog("Create an account for " + src.label + " using its existing balance and history.",
      { title: "Link cash to an account", accept: "Create linked account" }))) return;
  if(resolveLink(link)?.record !== src.record || state.accounts.some(acct => acct.link === link)) return;
  var base = src.label.replace(/ — offset$/, " offset");
  var name = base, suffix = 2;
  while(state.accounts.some(acct => acct.name === name)) name = base + " " + suffix++;
  var id = genId("acct");
  state.accounts.push({ id: id, name: name, type: type || "savings", statementStartDay: 1, link: link });
  if(openAccounts[link]) openAccounts[id] = true;
  delete openAccounts[link];
  delete balanceEditing[link];
  commit(["accounts"]);
  var card = document.getElementById("acct-card-" + id);
  if(card){ card.scrollIntoView({ block: "nearest" }); card.querySelector(".acct-card-toggle")?.focus({ preventScroll: true }); }
  showToast("Added " + name + " to Accounts");
}
export function wireAccounts(){  // ---------------- Accounts: named money sources, used for credit-card statement cycles ----------------
  // November 2026 (the owner): adding asks one question at a time — what kind, its name, today's balance
  // (addflowwiring.js). An account's other details (a card's limit, its statement day) are on it once it's added.
  document.getElementById("addAccountBtn").addEventListener("click", function(){ openAddFlow("account"); });
  document.getElementById("accountsCashHistory").addEventListener("toggle", function(e){ if(e.target.open) renderCashHistory(); });
  document.getElementById("accountsTable").addEventListener("input", function(e){
    const input = e.target;
    if(!input.matches(".acct-bal-input")) return;
    const output = input.closest(".acct-bal-edit").querySelector("output");
    const delta = Math.round((input.valueAsNumber - Number(input.defaultValue)) * 100);
    output.textContent = !input.defaultValue || !Number.isFinite(delta) ? "" :
      delta === 0 ? "No change" : fmtCurrency2.format(Math.abs(delta) / 100) +
        (delta > 0 ? " more" : " less") + " than shown";
  });
  document.getElementById("accountsTable").addEventListener("keydown", function(e){
    if(!e.target.classList.contains("acct-bal-input")) return;
    var idx = Number(e.target.getAttribute("data-acct-index")), link = e.target.getAttribute("data-cash-balance");
    if(e.key === "Enter"){ e.preventDefault(); saveAccountBalance(e.target, idx, link); }
    if(e.key === "Escape"){ delete balanceEditing[link || state.accounts[idx]?.id]; renderAccounts(); }
  });
  document.addEventListener("click", function(e){
    const record = e.target.closest("[data-record-balance]");
    if(record){ recordCashBalance(record.dataset.recordBalance); return; }
    var delAcctBtn = e.target.closest("[data-acct-del]");
    if(delAcctBtn){ deleteAccount(Number(delAcctBtn.getAttribute("data-acct-del"))); updateAccountSuggestions(); return; }
    var tog = e.target.closest("[data-acct-toggle]");
    if(tog){ var tid = tog.getAttribute("data-acct-toggle"); openAccounts[tid] = !openAccounts[tid]; renderAccounts(); return; }
    var rate = e.target.closest("[data-acct-rate]");
    if(rate){ editCashRate(rate.getAttribute("data-acct-rate")); return; }
    var cashUpdate = e.target.closest("[data-cash-update]");
    if(cashUpdate){
      var cashKey = cashUpdate.getAttribute("data-cash-update");
      balanceEditing[cashKey] = true; renderAccounts();
      var cashInput = document.getElementById("cash-card-" + cashKey)?.querySelector(".acct-bal-input");
      focusOnOpen(cashInput, cashInput?.closest("form, .acct-card")?.querySelector("[data-acct-bal-cancel]"), { select:true });
      return;
    }
    var balBtn = e.target.closest("[data-acct-bal]");
    if(balBtn){
      var bid = balBtn.getAttribute("data-acct-bal");
      balanceEditing[bid] = true; renderAccounts();
      var inp = document.querySelector('#accountsTable .acct-card[data-acct-index="' + state.accounts.findIndex(function(x){ return x.id === bid; }) + '"] .acct-bal-input');
      focusOnOpen(inp, inp?.closest(".acct-card")?.querySelector("[data-acct-bal-cancel]"), { select:true });
      return;
    }
    var cancelBal = e.target.closest("[data-acct-bal-cancel]");
    if(cancelBal){ delete balanceEditing[cancelBal.getAttribute("data-acct-bal-cancel")]; renderAccounts(); return; }
    var saveBal = e.target.closest("[data-acct-bal-save], [data-cash-save]");
    if(saveBal){
      saveAccountBalance(saveBal.closest(".acct-bal-edit")?.querySelector(".acct-bal-input"),
        Number(saveBal.getAttribute("data-acct-bal-save")), saveBal.getAttribute("data-cash-save"));
      return;
    }
    var adopt = e.target.closest("[data-acct-adopt]");
    if(adopt){
      adoptAccount(adopt.getAttribute("data-acct-adopt"), adopt.getAttribute("data-acct-adopt-type"));
      return;
    }
  });
  document.addEventListener("input", function(e){
    if(!e.target.closest("#accountsTable")) return;
    var idx = Number(e.target.getAttribute("data-acct-index"));
    var a = state.accounts[idx];
    if(!a) return;
    if(e.target.classList.contains("acct-mgmt-name")){
      // v3.204.0 (item 235b): the account's record, then the name copies on rows linked to it by id.
      renameAccountEverywhere(a, e.target.value);
      renderTransactions();
      updateAccountSuggestions();
    }
    else if(e.target.classList.contains("acct-mgmt-type")){
      a.type = ACCOUNT_TYPE_KEYS.indexOf(e.target.value) !== -1 ? e.target.value : "everyday";
      // A link only makes sense for the kinds of record this type can draw from.
      if(a.link && !accountSourceOptions(a).some(function(o){ return o.key === a.link; })) a.link = "";
      // v3.101.0: a property manager's account picks up the statement bills logged before it existed.
      if(a.type === "agent"){
        var filled = makeAgentAccount(state, a);
        if(filled) showToast(filled + " bill" + (filled === 1 ? "" : "s") + " from statements now on " + (a.name || "this account"));
      }
      renderActualVsPlannedPanel();
      commit(["accounts", "assets", "debts", "properties"]);
      // Deferred: showing/hiding the statement-day field means rebuilding #accountsTable, an
      // ancestor of this <select> that's still mid-event right now — same reentrant-DOM-mutation
      // issue as the Transactions date field above.
      setTimeout(renderAccounts, 0);
      return;
    }
    else if(e.target.classList.contains("acct-mgmt-day")){
      // #263: said, not clamped — 31 isn't quietly the 28th, and blank isn't quietly the 1st.
      var sd = readInput(e.target, { empty: "Enter the day the statement starts, 1 to 28.", min: 1, max: 28, whole: true, range: "Enter a day from 1 to 28." });
      if(!sd) return;
      a.statementStartDay = sd.value;
    }
    else if(e.target.classList.contains("acct-mgmt-autopay")){
      if(e.target.value) a.autoPayFrom = e.target.value; else delete a.autoPayFrom;
    }
    else if(e.target.classList.contains("acct-mgmt-payday")){
      // Blank is none; a day outside 1–31 is said rather than quietly removing the one that was set.
      var pd = readInput(e.target, { min: 1, max: 31, whole: true, range: "Enter a day from 1 to 31, or leave it blank." });
      if(!pd) return;
      if(pd.value == null) delete a.payDay; else a.payDay = pd.value;
    }
    else if(e.target.classList.contains("acct-mgmt-limit")){
      var lim = readInput(e.target, { min: 0, range: "A limit can't be negative — leave it blank for none." });
      if(!lim) return;
      if(lim.value == null) delete a.limit; else a.limit = lim.value;
    }
    else if(e.target.classList.contains("acct-mgmt-link")){
      a.link = e.target.value;
      if(a.type === "agent") fillAgentAccount(state);
      commit(["accounts", "assets", "debts", "properties"]);
      setTimeout(function(){ renderAll(); }, 0);
      return;
    }
    else return;
    renderActualVsPlannedPanel();
    commit(["accounts", "assets", "debts", "properties"]);
  });
  // ---------------- Categories: the spending rollup ----------------
  document.getElementById("planSubnav").addEventListener("click", function(e){
    var b = e.target.closest("[data-plan-sub]");
    if(b){ showPlanSubpage(b.getAttribute("data-plan-sub")); if(b.getAttribute("data-plan-sub") === "goals") renderGoalsTab(); }
  });
  document.addEventListener("click", function(e){
    var pg = e.target.closest && e.target.closest("[data-plan-sub-go]");
    if(pg){ showPage("plan"); showPlanSubpage(pg.getAttribute("data-plan-sub-go"), { replace: true }); if(pg.getAttribute("data-plan-sub-go") === "retirement") renderRetirement(); }
  });
}

export function wireGoals(){
  wireCashDecision();
  // ---------------- Accounts → Emergency fund (v3.94.0) ----------------
  document.getElementById("emergencyBody").addEventListener("click", function(e){
    var m = e.target.closest("[data-ef-months]");
    if(m){
      if(!state.emergency) state.emergency = {};
      state.emergency.months = Number(m.getAttribute("data-ef-months"));
      commit(["emergency"]); renderEmergencyFund();
      return;
    }
    if(e.target.closest("[data-ef-goal]")){
      var f = emergencyFund();
      var g = existingEmergencyGoal();
      if(g){ var was = g.target; g.target = f.target; commit(["savingsGoals"]);
        showUndoToast(g.name + " set to " + fmtCurrency0.format(f.target), function(){ g.target = was; commit(["savingsGoals"]); });
        return; }
      var accts = state.accounts.filter(function(a){ return a.type === "savings" || a.type === "offset"; }).map(function(a){ return a.name; });
      var ng = addSavingsGoal({ name: "Emergency fund", target: f.target, accounts: accts });
      goalOpen[ng.id] = true;
      commit(["savingsGoals"]);
      showUndoToast("Emergency fund goal added — on " + (accts.length ? accts.join(", ") : "no accounts yet; tick them on the goal"), function(){
        state.savingsGoals = state.savingsGoals.filter(function(x){ return x.id !== ng.id; }); commit(["savingsGoals"]);
      });
    }
  });
  goalsBody = document.getElementById("savingsGoalsBody");
  goalsBody.addEventListener("click", function(e){
    if(e.target.closest("[data-goal-add]")){
      var g = addSavingsGoal({ name: "New goal", target: 0, accounts: state.accounts.filter(function(a){ return a.type === "savings"; }).map(function(a){ return a.name; }) });
      goalOpen[g.id] = true;
      commit(["savingsGoals"]);
      var nameIn = goalsBody.querySelector('.sgl.is-open [data-goal-field="name"]');
      focusOnOpen(nameIn, nameIn?.closest(".sgl")?.querySelector("[data-goal-toggle]"), { select:true });
      return;
    }
    var tog = e.target.closest("[data-goal-toggle]");
    // Through the views (lib/views.js), so the redraw keeps focus on the toggle (lib/keepui.js).
    if(tog){ var id = tog.getAttribute("data-goal-toggle"); goalOpen[id] = !goalOpen[id]; redraw(["savingsGoals"]); return; }
    var del = e.target.closest("[data-goal-del]");
    if(del){
      var i = Number(del.getAttribute("data-goal-del"));
      var gone = state.savingsGoals.splice(i, 1)[0];
      commit(["savingsGoals"]);
      if(gone) showUndoToast("Goal deleted", function(){ state.savingsGoals.splice(i, 0, gone); commit(["savingsGoals"]); });
    }
  });
  goalsBody.addEventListener("change", function(e){
    var t = e.target, i = t.getAttribute("data-goal-index");
    if(i == null) return;
    var g = state.savingsGoals[Number(i)];
    if(!g) return;
    if(t.hasAttribute("data-cover")){
      if(t.value) g.cover=t.value;
      else delete g.cover;
    } else if(t.hasAttribute("data-goal-reserve")){
      const id=t.dataset.goalReserve;
      if(!state.accounts.some(a=>a.id===id && g.accounts.includes(a.name)) || !t.reportValidity()) return;
      g.reservations={...g.reservations};
      if(t.value==="") delete g.reservations[id];
      else g.reservations[id]=Math.round(t.valueAsNumber*100)/100;
    } else if(t.hasAttribute("data-goal-acct")){
      var n = t.getAttribute("data-goal-acct");
      g.accounts = g.accounts.filter(function(x){ return x !== n; });
      if(t.checked) g.accounts.push(n);
      const field=t.closest("label").nextElementSibling;
      if(field?.hasAttribute("data-goal-reservation")){
        field.hidden=!t.checked;
        const input=field.querySelector("input");
        if(!t.checked && input){ input.value=""; if(g.reservations) delete g.reservations[input.dataset.goalReserve]; }
      }
    } else {
      var f = t.getAttribute("data-goal-field");
      // #263: a target is saved only when it reads — blank was saved as 0 and a negative clamped to 0.
      if(f === "target"){
        var read = readNumberField(t.value, { badInput: !!(t.validity && t.validity.badInput), empty: "Enter a target — the amount the goal is for.", min: 0, range: "A target can't be negative." });
        if(!markField(t, read)) return;
        g.target = read.value;
      }
      else if(f === "by") g.by = t.value || "";
      else if(f === "name") g.name = t.value.trim() || "Savings goal";
    }
    saveSavingsGoalEdit(t.closest(".sgl"));
  });
}
