import { state, savePaydayPlan } from "../state.js";
import { latestPay, paydayWindow } from "../calc/payday.js";
import { supportsDailyForecast } from "../calc/dailyforecast.js";
import { pendingShortfallAmount } from "../calc/cashshortfall.js";
import { goalStatus } from "../calc/savegoals.js";
import { transactionAccount } from "./expenses-lines.js";
import { earmarked, minimumCash, offsetComparison, offsetPlanningModel, sourceTiming } from "./offsetplanner.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";
import { showToast } from "../lib/toast.js";

const money = value => (Number.isInteger(value) ? fmtCurrency0 : fmtCurrency2).format(value);
const CASH = { kind:"cash", target:"", label:"Keep it available", max:0 };
let openPayId = "";

export function paydayFunding(model, receipt, household = state){
  const source = model.sources.find(row => row.linked?.id === receipt.account?.id && row.linked);
  const minimum = minimumCash(model, true);
  const f = model.fullBudgetLiquidity || model.liquidity;
  const householdRoom = minimum == null || f.missing.length || f.events.some(event => event.toConfirm || event.unclassified)
    ? null : Math.max(0, minimum - (f.reserveTarget || 0));
  const committed = pendingShortfallAmount(household,receipt.account?.id) + Object.values(household.offsetPlanning.decisions)
    .filter(row => row?.status === "confirmed" && !row.doneOn && row.plan?.source === source?.id && source)
    .reduce((sum, row) => sum + (row.plan.allocations || []).reduce((total, leg) => total + (Number(leg.amount) || 0), 0), 0) +
    household.savingsGoals.reduce((sum, goal) => {
      const plan = goal.contributionFollowup;
      return plan && !plan.doneOn && source && plan.source === source.id ? sum + plan.amount : sum;
    }, 0);
  const window = paydayWindow(household, receipt, model.today, { items:model.lines, accountOf:transactionAccount, householdRoom, committed });
  if(window.issue || window.available == null) return { source, window };
  if((source && earmarked(source)) || household.purchases.some(row => row.depositAssetId && receipt.account.link === "asset:" + row.depositAssetId)){
    return { source, window:{ ...window, available:0 }, earmarked:true };
  }
  return { source, window };
}

function planningContext(){
  const today = localDateStr();
  const receipt = latestPay(state, today);
  if(!receipt) return null;
  const saved = state.paydayPlan?.payId === receipt.pay.id ? state.paydayPlan : null;
  if(saved?.status === "later" && saved.savedOn === today) return null;
  const result = { ...receipt, today, saved, options:[CASH] };
  const model = offsetPlanningModel(today);
  const { source, window, earmarked:reserved } = paydayFunding(model, receipt);
  result.window = window;
  result.earmarked = reserved;
  if(window.issue || window.available == null) return result;
  if(!source || window.available <= 0 || saved?.status === "done") return result;
  const goals = state.savingsGoals.filter(goal => !goal.contributionFollowup || goal.contributionFollowup.doneOn)
    .filter(goal => (goal.accounts || []).some(name => name !== receipt.account.name &&
      supportsDailyForecast(state.accounts.find(account => account.name === name))))
    .map(goal => ({ goal, status:goalStatus(goal, today) }))
    .filter(({ status }) => status.tracked && !status.missing.length && status.left > 0)
    .sort((a,b) => (a.goal.by || "9999").localeCompare(b.goal.by || "9999"));
  for(const { goal, status } of goals){
    const contribution = goal.plannedMonthly > 0 ? goal.plannedMonthly : status.left;
    result.options.push({ kind:"goal", target:goal.id, label:goal.name || "Savings goal",
      max:Math.min(window.available, status.left, contribution) });
  }
  if(source.eligible && source.rateKnown){
    const timing = sourceTiming(model, source, window.available);
    const room = timing ? Math.min(window.available, timing.room) : 0;
    if(room > 0){
      const offsetModel = { ...model, targets:model.targets.filter(target => target.linked && !target.planned) };
      const comparison = offsetComparison(offsetModel, source, room, today, 365);
      if(comparison.complete){
        const offset = comparison.filter(row => row.net > 0 && row.allocations.length === 1)
          .sort((a,b) => b.net - a.net)[0];
        if(offset){
          const { target, amount } = offset.allocations[0];
          const oneTarget = { ...offsetModel, targets:offsetModel.targets.filter(row => row.id === target.id) };
          result.options.push({ kind:"offset", target:target.id, label:target.linked.name, max:amount,
            estimate(value){
              return value === amount ? offset.net : offsetComparison(oneTarget, source, value, today, 365).best?.net;
            } });
        }
      }
    }
  }
  return result;
}

const optionKey = option => option.kind + ":" + option.target;
function choiceFor(model){
  return model.saved?.status === "saved" ?
    model.options.find(option => option.kind === model.saved.kind && option.target === model.saved.target) :
    model.options[1] || CASH;
}
function actionsHtml(showEdit, saved){
  if(showEdit) return '<div class="planning-actions"><button class="btn btn-sm btn-primary" type="submit">Save plan</button>' +
    '<button class="btn btn-sm btn-ghost" type="button" data-payday-action="close">Cancel</button></div>';
  if(saved?.status === "done") return "";
  return '<div class="planning-actions"><button class="btn btn-sm" type="button" data-payday-action="review">Review plan</button>' +
    (saved?.status === "saved" ? (saved.amount > 0 ? '<button class="btn btn-sm btn-ghost" type="button" data-payday-action="done">Mark done</button>' : '') :
      '<button class="btn btn-sm btn-ghost" type="button" data-payday-action="later">Later</button>') + '</div>';
}

function planForm(model, selected, amount){
  return '<form data-payday-form><div class="planning-fields">' +
    '<label class="field">What to do<select class="field-control" name="choice">' +
    model.options.map(option => '<option value="' + esc(optionKey(option)) + '"' + (option === selected ? " selected" : "") + '>' +
      esc(option.kind === "cash" ? option.label : (option.kind === "goal" ? "Set aside for " : "Move to ") + option.label) + '</option>').join("") +
    '</select></label><label class="field">Amount ($)<input class="field-control" name="amount" type="number" min="0" step="0.01" max="' +
    (selected?.max || 0) + '" value="' + amount + '"' + (selected?.kind === "cash" ? " disabled" : " required") + '></label></div>' +
    actionsHtml(true, model.saved) + '</form>';
}
function sourceQuestion(model){
  const issue = model.window.issue;
  if(issue === "account") return ["Which account received this pay?", "expenses/income", "Review income"];
  if(issue === "schedule") return ["When is your next payday? Check the pay schedule for this income.", "expenses/income", "Review pay schedule"];
  if(issue === "balance") return ["What’s the latest balance in " + model.account.name + "?", "accounts", "Review accounts"];
  if(issue === "buffer") return ["How much do you want to keep as a buffer in " + model.account.name + "?", "accounts", "Review account buffer"];
  if(issue === "bill") return ["Which account pays " + model.window.label + "?", "expenses/bills", "Review bills"];
  if(issue === "card") return ["Which account pays " + model.window.label + "?", "accounts", "Review card account"];
  if(issue === "commitment" || model.window.available == null) return ["Check upcoming commitments before allocating money from this pay.", "plan/scenarios", "Review cash forecast"];
  return null;
}

export function renderPaydayPlan(){
  const root = document.getElementById("paydayPlan");
  if(!root) return;
  const model = planningContext();
  root.hidden = !model;
  if(!model){ root.innerHTML = ""; return; }
  const { pay, account, next, window, saved } = model;
  const receipt = '<p><strong>' + money(Number(pay.amount)) + '</strong> received ' + esc(fmtDate(pay.date)) +
    (account ? ' in ' + esc(account.name) : '') + '.</p>';
  const question = sourceQuestion(model);
  const header = '<section class="planning-panel payday-panel" data-home-card="payday" aria-labelledby="paydayPlanTitle"><h2 class="section-title" id="paydayPlanTitle">Payday plan</h2>' + receipt;
  if(question && saved?.status !== "done"){
    root.innerHTML = header + '<p>' + esc(question[0]) + '</p><div class="planning-actions">' +
      '<button class="btn btn-sm" data-go="' + question[1] + '">' + question[2] + '</button>' +
      (saved?.status === "saved" ? '' : '<button class="btn btn-sm btn-ghost" type="button" data-payday-action="later">Later</button>') + '</div></section>';
    return;
  }
  if(saved?.status === "done"){ root.innerHTML = header + '<p>Payday plan marked done.</p></section>'; return; }
  const reviewed = saved?.status === "saved";
  const chosen = choiceFor(model);
  const option = chosen || CASH;
  const amount = reviewed ? Math.min(saved.amount, option.max) : option.max;
  const editing = openPayId === pay.id;
  const upcomingHabits = window.bills.some(entry => entry.kind === "habit");
  const delta = reviewed ? Math.round((window.total - saved.bills) * 100) / 100 : 0;
  const timingChanged = reviewed && (saved.accountId !== account.id || saved.next !== next);
  const risk = reviewed && (timingChanged || !chosen || amount < saved.amount);
  const available = window.available;
  const detail = '<dl class="payday-amounts"><div><dt>Keep from this pay</dt><dd>' + money(Number(pay.amount) - available) +
    '</dd></div><div><dt>Available to allocate</dt><dd>' + money(available) + '</dd></div></dl>' +
    '<p class="planning-note">' + money(window.total) + (upcomingHabits ? ' in upcoming payments through ' : ' in bills through ') + esc(fmtDate(next)) + ' · ' +
    money(window.buffer) + ' account buffer' + (window.daily > 0 ? ' · about ' + money(window.daily) + '/day in usual spending' : '') + '</p>' +
    (window.limitedByReserve ? '<p class="planning-note">Your household reserve limits what’s available.</p>' : '') +
    (window.committed > 0 ? '<p class="planning-note">' + money(window.committed) + ' is already planned from this account.</p>' : '');
  const explanation = window.shortfall > 0 ? '<p class="payday-warning">Projected ' + money(window.shortfall) +
    ' below the buffer on ' + esc(fmtDate(window.lowest.date)) + '.</p>' : model.earmarked ?
    '<p class="planning-note">This account is earmarked for a savings goal.</p>' : '';
  const estimatedSaving = amount > 0 ? option.estimate?.(amount) : null;
  const suggestion = amount > 0 ? '<p><strong>' + (reviewed && !risk ? 'Saved plan' : 'Suggested') + '</strong> · ' +
    (option.kind === "goal" ? 'Set aside ' + money(amount) + ' for ' : 'Move ' + money(amount) + ' to ') + esc(option.label) +
    (estimatedSaving > 0 ? '. About ' + money(estimatedSaving) + ' in estimated after-tax savings over a year.' : '.') + '</p>' :
    '<p>' + (reviewed && !risk ? '<strong>Saved plan</strong> · ' : '') + 'Keep the remaining cash available.</p>';
  const change = delta ? '<p class="planning-note">' + (upcomingHabits ? 'Expected payments before payday are ' : 'Bills before payday are ') + money(Math.abs(delta)) +
    (delta > 0 ? ' higher' : ' lower') + ' since you saved this plan.</p>' : '';
  const rows = window.bills.slice().sort((a,b) => a.date.localeCompare(b.date));
  const bills = rows.length ? '<details class="payday-bills"><summary>' + (upcomingHabits ? 'See upcoming payments' : 'See upcoming bills') + '</summary><ul>' +
    rows.map(bill => '<li>' + esc(fmtDate(bill.date)) + ' · ' + esc(bill.what) + ' · ' + money(-bill.amount) + '</li>').join("") +
    '</ul></details>' : '';
  root.innerHTML = header + detail + explanation + change + (risk ? '<p class="payday-warning">Your saved plan needs review. ' +
      (timingChanged ? 'The receiving account or next payday changed.' : 'You saved ' + money(saved.amount) + ' in this plan.') + '</p>' : '') +
    suggestion + bills + (editing ? planForm(model, option, amount) : actionsHtml(false, saved)) + '</section>';
}

export function wirePaydayPlan(){
  const root = document.getElementById("paydayPlan");
  root?.addEventListener("click", event => {
    const action = event.target.closest("[data-payday-action]")?.dataset.paydayAction;
    if(!action) return;
    const model = planningContext();
    if(!model){ renderPaydayPlan(); return; }
    if(action === "review" || action === "close"){
      openPayId = action === "review" ? model.pay.id : "";
      renderPaydayPlan();
      root.querySelector(action === "review" ? "select" : '[data-payday-action="review"]')?.focus();
      return;
    }
    if(action === "later" && model.saved?.status !== "saved") savePaydayPlan({ payId:model.pay.id, savedOn:model.today, status:"later" });
    if(action === "done" && model.saved?.status === "saved") savePaydayPlan({ ...model.saved, status:"done" });
  });
  root?.addEventListener("change", event => {
    if(event.target.name !== "choice") return;
    const model = planningContext();
    const option = model?.options.find(row => optionKey(row) === event.target.value);
    if(!option) return;
    const amount = event.target.form.elements.amount;
    amount.max = String(option.max);
    amount.value = String(option.max);
    amount.disabled = option.kind === "cash";
    amount.required = option.kind !== "cash";
  });
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-payday-form]")) return;
    event.preventDefault();
    const data = new FormData(event.target);
    const model = planningContext();
    const option = model?.options.find(row => optionKey(row) === data.get("choice"));
    const amount = Number(data.get("amount"));
    if(!model?.window || model.pay.id !== openPayId || sourceQuestion(model) || !option ||
      !Number.isFinite(amount) || amount < 0 || amount > option.max || (option.kind !== "cash" && amount === 0)){
      renderPaydayPlan();
      showToast("Check the updated payday plan before saving.");
      return;
    }
    openPayId = "";
    if(savePaydayPlan({ payId:model.pay.id, accountId:model.account.id, savedOn:model.today, next:model.next,
      status:"saved", kind:option.kind, target:option.target, amount, bills:model.window.total })){
      showToast("Payday plan saved");
      root.querySelector('[data-payday-action="review"]')?.focus({ preventScroll:true });
    }
  });
}
