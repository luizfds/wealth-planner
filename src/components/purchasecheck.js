import { state, savePlannedProject, onStateReplaced } from "../state.js";
import { genId } from "../lib/ids.js";
import { purchaseCheck, purchaseCheckQuestion, purchaseProject, PURCHASE_CHECK_DAYS } from "../calc/purchasecheck.js";
import { activePaydayAllocation, latestPay } from "../calc/payday.js";
import { supportsDailyForecast } from "../calc/dailyforecast.js";
import { liquidityForecast } from "../calc/liquidity.js";
import { addDays } from "../calc/weekrecap.js";
import { offsetPlanningModel, sourceTiming } from "./offsetplanner.js";
import { paydayFunding } from "./paydayplan.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { showDashboardSubpage, showPage } from "./nav.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { showToast } from "../lib/toast.js";

let draft = null, savedId = "", shownResult = "";
onStateReplaced(() => { draft = null; savedId = ""; shownResult = ""; });
const money = amount => (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
const accountChoices = () => state.accounts.filter(account => account.id && supportsDailyForecast(account));

export function suggestedPurchaseAccount(today){
  const payAccount = latestPay(state, today)?.account;
  if(supportsDailyForecast(payAccount)) return payAccount.id;
  const accounts = accountChoices();
  return accounts.length === 1 ? accounts[0].id : "";
}

function paydayImpact(expense, result, today){
  const saved = state.paydayPlan;
  if(!activePaydayAllocation(saved, today)) return null;
  const receipt = latestPay(state, today);
  if(!receipt?.next || saved.payId !== receipt.pay.id || saved.accountId !== receipt.account?.id) return null;
  const model = offsetPlanningModel(today);
  const { source, window:before } = paydayFunding(model, receipt);
  if(before.available == null) return null;
  // The same scheduled expense will feed both forecasts after saving.
  const projects = state.projects.concat(purchaseProject(expense, ""));
  const household = { ...state, projects };
  const inputs = { ...model.inputs, projects };
  const after = paydayFunding({ ...model, inputs, liquidity:liquidityForecast(inputs),
    fullBudgetLiquidity:model.fullBudgetInputs && liquidityForecast({ ...model.fullBudgetInputs, projects }) },
    receipt, household).window;
  if(after.available == null) return null;
  const sameOffsetSource = saved.kind === "offset" && saved.accountId === expense.accountId;
  const roomBefore = sameOffsetSource ? sourceTiming(model, source, saved.amount)?.room ?? Infinity : Infinity;
  const roomAfter = sameOffsetSource ? Math.max(0, Math.round((result.fullLow - result.buffer) * 100) / 100) : Infinity;
  const current = Math.min(saved.amount, before.available, roomBefore);
  const revised = Math.min(current, after.available, roomAfter);
  if(revised >= current) return null;
  const target = saved.kind === "goal" ? state.savingsGoals.find(goal => goal.id === saved.target)?.name :
    model.targets.find(row => row.id === saved.target)?.linked?.name;
  return { revised, saved:saved.amount, target, kind:saved.kind, dueOnPayday:expense.date === receipt.next };
}

function resultFor(expense, today){
  const result = purchaseCheck(state, expense, today, { items:budgetLineItems(), accountOf:transactionAccount });
  if(result.issue) return result;
  return { ...result, impact:paydayImpact(expense, result, today) };
}

export function purchaseCheckIssueText(issue, label){
  if(issue === "account") return "Choose the account that will pay for this purchase.";
  if(issue === "balance") return "Record a recent balance for the paying account to check this purchase.";
  if(issue === "buffer") return "Set a buffer for the paying account in Accounts. Use $0 if you have no minimum.";
  if(issue === "payment") return "Which account pays " + label + "? Assign it to check the purchase.";
  if(issue === "commitment") return "Confirm the amount of the upcoming property payment before checking this purchase.";
  return "Enter an amount and a purchase date within the next 90 days.";
}

function impactText(impact){
  if(!impact) return "";
  const allocation = impact.target ? (impact.kind === "goal" ? "goal contribution for " : "offset transfer to ") + impact.target :
    "Payday Plan allocation";
  return "This purchase would reduce room for your saved " + allocation + " from " + money(impact.saved) + " to " + money(impact.revised) + "." +
    (impact.dueOnPayday ? " Payday Plan protects payments due that day until pay is confirmed." : "");
}

function resultText(result, date){
  if(result.fits) return "On " + fmtDate(date) + ", this fits your account buffer.";
  if(result.first) return "The first date it fits your account buffer is " + fmtDate(result.first) + ".";
  return "No date in the forecast keeps the buffer intact for this purchase.";
}

export function purchaseCheckReply(question, today){
  const expense = purchaseCheckQuestion(question, today);
  if(!expense) return null;
  const source = { kind:"purchase", ...expense, accountId:suggestedPurchaseAccount(today) };
  if(!source.accountId) return { title:"Which account would pay?", detail:"Open the purchase check to choose an account and review the figures.", source };
  const result = resultFor(source, today);
  if(result.issue) return { title:"Check this purchase", detail:purchaseCheckIssueText(result.issue, result.label), source };
  const detail = [resultText(result, source.date), result.dependsOnPay ? "This estimate depends on forecast pay arriving." : "",
    impactText(result.impact)].filter(Boolean).join(" ");
  return { title:"Checking " + money(expense.amount) + (expense.name ? " for " + expense.name : ""), detail, source,
    rows:[{ label:"Projected low after purchase", value:money(result.low.balance) + " on " + fmtDate(result.low.date) },
      { label:result.account.name + " buffer", value:money(result.buffer) }] };
}

function summaryHtml(expense, result){
  if(result.issue) return '<p class="payday-warning" role="status">' + esc(purchaseCheckIssueText(result.issue, result.label)) + '</p>';
  const conditional = result.dependsOnPay ? '<p class="planning-note">This timing depends on forecast pay arriving. Check your balance before paying.</p>' : '';
  const earlier = result.earlyLow ? '<p class="payday-warning">' + esc(result.account.name) + ' is already forecast to dip below its buffer before this purchase.</p>' : '';
  const payday = result.impact ? '<p class="payday-warning">' + esc(impactText(result.impact)) + '</p>' : '';
  return '<div class="planning-result' + (result.fits ? '' : ' is-bad') + '" data-purchase-check-result aria-live="polite">' +
    '<p class="planning-note">' + (expense.name ? esc(expense.name) + ' · ' : '') + money(expense.amount) +
    ' from ' + esc(result.account.name) + '</p>' +
    '<p><strong>' + esc(resultText(result, expense.date)) + '</strong></p>' +
    '<dl class="payday-amounts"><div><dt>Projected low after purchase</dt><dd>' + money(result.low.balance) + '</dd></div>' +
    '<div><dt>Room on ' + esc(fmtDate(expense.date)) + '</dt><dd>' + money(result.room) + '</dd></div></dl>' +
    '<p class="planning-note">Low on ' + esc(fmtDate(result.low.date)) + ' · ' + money(result.buffer) + ' account buffer' +
    (result.laterBill ? ' · after ' + esc(result.laterBill) : '') + '</p>' + earlier + conditional + payday +
    '<div class="planning-actions">' + (result.first && result.first > expense.date ?
      '<button type="button" class="btn btn-sm" data-purchase-check-date="' + result.first + '">Check ' + esc(fmtDate(result.first)) + '</button>' : '') +
    '<button type="button" class="btn btn-sm btn-ghost" data-purchase-check-save>Save planned expense</button></div></div>';
}

export function renderPurchaseCheck(){
  const root = document.getElementById("purchaseCheck");
  if(!root) return;
  const today = localDateStr();
  const editing = root.querySelector("details")?.open;
  const accounts = accountChoices();
  const fields = draft || { name:"", amount:"", date:today, accountId:suggestedPurchaseAccount(today) };
  const saved = savedId && state.projects.find(project => project.id === savedId);
  const options = accounts.map(account => '<option value="' + esc(account.id) + '"' + (account.id === fields.accountId ? ' selected' : '') +
    '>' + esc(account.name) + '</option>').join("");
  const result = draft && !saved ? resultFor(draft, today) : null;
  shownResult = JSON.stringify(result);
  root.innerHTML = '<details id="purchaseCheckPanel" class="planning-panel purchase-check-panel" data-home-card="purchase-check"' +
    (editing || draft || saved ? ' open' : '') + '><summary class="section-title">Can I afford this?</summary>' +
    (saved ? '<p role="status">' + esc(saved.name) + ' saved as a planned expense.</p><div class="planning-actions">' +
      '<button type="button" class="btn btn-sm" data-go="expenses/trips" data-go-record="event-budget-' + esc(saved.id) + '">View planned expense</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-purchase-check-reset>Check another purchase</button></div>' :
      '<form data-purchase-check-form><div class="planning-fields">' +
      '<label class="field">Purchase<input class="field-control" name="name" maxlength="80" value="' + esc(fields.name) + '" placeholder="Optional"></label>' +
      '<label class="field">Amount ($)<input class="field-control" name="amount" type="number" min="0.01" step="0.01" value="' + esc(fields.amount) + '" required></label>' +
      '<label class="field">Payment date<input class="field-control" name="date" type="date" min="' + today + '" max="' +
        addDays(today, PURCHASE_CHECK_DAYS) + '" value="' + esc(fields.date) + '" required></label>' +
      '<label class="field">Pay from<select class="field-control" name="accountId" required><option value="">Choose an account</option>' + options + '</select></label>' +
      '<button type="submit" class="btn btn-sm">Check purchase</button></div></form>' +
      (result ? summaryHtml(draft, result) : '')) + '</details>';
}

export async function openPurchaseCheck(source){
  const today = localDateStr();
  draft = { name:String(source.name || "").slice(0, 80), amount:Number(source.amount),
    date:source.date >= today ? source.date : today, accountId:source.accountId || suggestedPurchaseAccount(today) };
  savedId = "";
  await showPage("dashboard");
  showDashboardSubpage("overview", { replace:true });
  document.getElementById("homePlanningDetails").open = true;
  renderPurchaseCheck();
  const details = document.querySelector("#purchaseCheck details");
  details?.scrollIntoView({ block:"center" });
  details?.querySelector("summary")?.focus({ preventScroll:true });
}

function readDraft(form){
  const data = Object.fromEntries(new FormData(form));
  return { ...data, amount:Number(data.amount) };
}

export function wirePurchaseCheck(){
  const root = document.getElementById("purchaseCheck");
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-purchase-check-form]")) return;
    event.preventDefault();
    draft = readDraft(event.target);
    renderPurchaseCheck();
  });
  root?.addEventListener("click", event => {
    const button = event.target.closest("[data-purchase-check-date], [data-purchase-check-save], [data-purchase-check-reset]");
    if(!button) return;
    if(button.hasAttribute("data-purchase-check-reset")){
      savedId = "";
      draft = null;
      renderPurchaseCheck();
      return;
    }
    if(!draft) return;
    const form = root.querySelector("[data-purchase-check-form]");
    const fields = readDraft(form);
    if(button.dataset.purchaseCheckDate){
      draft = { ...fields, date:button.dataset.purchaseCheckDate };
      renderPurchaseCheck();
      return;
    }
    if(["name", "date", "accountId", "amount"].some(key => fields[key] !== draft[key])){
      showToast("Check the edited purchase before saving.");
      form.querySelector('button[type="submit"]')?.focus();
      return;
    }
    const result = resultFor(draft, localDateStr());
    if(result.issue || JSON.stringify(result) !== shownResult){
      renderPurchaseCheck();
      showToast("Review the updated purchase figures before saving.");
      return;
    }
    const project = purchaseProject(draft, genId("project"));
    savedId = project.id;
    if(savePlannedProject(project)){
      showToast("Planned expense saved");
      root.querySelector("[data-purchase-check-reset]")?.focus();
    }else{
      savedId = "";
      renderPurchaseCheck();
    }
  });
}
