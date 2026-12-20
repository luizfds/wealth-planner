import { state, savePlannedProject } from "../state.js";
import { genId } from "../lib/ids.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { keepUi } from "../lib/keepui.js";
import { addDays } from "../calc/weekrecap.js";
import { accountById } from "../calc/accountlinks.js";
import { forecastAccountOptions } from "../calc/dailyforecast.js";
import { eventBudgetTransactions } from "../calc/eventsplits.js";
import { itemSpending } from "../calc/projects.js";
import { checkSplitPurchase, PURCHASE_CHECK_DAYS, SPLIT_PURCHASE_KIND, splitPurchaseProject, splitPurchaseQuestion } from "../calc/purchasecheck.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { suggestedPurchaseAccount, purchaseCheckIssueText } from "./purchasecheck.js";
import { showPage } from "./nav.js";

const money = amount => (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);

export function splitPurchaseReply(question){
  const terms = splitPurchaseQuestion(question);
  if(!terms) return null;
  return { title:"Check a deposit and balance",
    detail:"Choose both payment dates and the account. I’ll compare your cash forecast with and without the purchase.",
    source:{ kind:"splitPurchase", id:genId("project"), ...terms } };
}

function formHtml(source, today){
  const latest = addDays(today, PURCHASE_CHECK_DAYS);
  const accounts = forecastAccountOptions(state, "");
  const suggested = suggestedPurchaseAccount(today);
  const options = accounts.map(option => '<option value="' + esc(option.value) + '"' +
    (option.value === suggested ? ' selected' : '') + '>' + esc(option.value ? option.label : "Choose an account") + '</option>').join("");
  const date = (name, label) => '<label class="field">' + label + '<input class="field-control" type="date" name="' + name +
    '" min="' + today + '" max="' + latest + '" required></label>';
  return '<form class="planning-fields kit-purchase-fields">' +
    '<label class="field">Purchase name<input class="field-control" name="name" maxlength="70" placeholder="Optional"></label>' +
    '<label class="field">Total including fees ($)<input class="field-control" name="amount" type="number" min="0.02" step="0.01" inputmode="decimal" value="' + esc(source.amount) + '" required></label>' +
    '<label class="field">Deposit (%)<input class="field-control" name="percent" type="number" min="0.01" max="99.99" step="0.01" inputmode="decimal" value="' + esc(source.percent) + '" required></label>' +
    date("depositDate", "Deposit date") + date("balanceDate", "Balance due date") +
    '<label class="field">Pay both from<select class="field-control" name="accountId" required>' + options + '</select></label>' +
    '<button class="btn btn-sm" type="submit">Compare payments</button></form><div data-split-result></div>';
}

function comparisonHtml(result){
  if(result.issue){
    const message = result.issue === "input" ? "Enter a deposit and balance above $0 and dates in order within the next 90 days." :
      purchaseCheckIssueText(result.issue, result.label);
    return '<p role="status">' + esc(message) + '</p>';
  }
  const headline = result.fits ? "Both payments fit above your buffer" :
    money(result.shortfall) + " below your buffer on " + fmtDate(result.low.date);
  const row = (label, value) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  return '<div class="planning-result' + (result.fits ? '' : ' is-bad') + '"><p role="status"><strong>' + esc(headline) + '</strong></p><dl>' +
    result.payments.map(payment => row(payment.name + " · " + fmtDate(payment.date), money(payment.amount))).join("") +
    row("Lowest without purchase", money(result.baseline.balance) + " · " + fmtDate(result.baseline.date)) +
    row("Lowest with purchase", money(result.low.balance) + " · " + fmtDate(result.low.date)) +
    row(result.account.name + " buffer", money(result.buffer)) + '</dl>' +
    (result.drivers.length ? '<p>Outgoings on the low day · ' + esc(result.drivers.join(", ")) + '</p>' : '') +
    (result.daily ? '<p>Includes about ' + money(result.daily) + '/day in everyday spending.</p>' : '') +
    (result.dependsOnPay ? '<p>Both dates depend on forecast pay arriving. Check your account before paying.</p>' : '') +
    (result.fits ? '<button class="btn btn-sm btn-primary kit-purchase-save" type="button" data-save-split>Save payment schedule</button>' :
      '<p>Change a payment date or the paying account and compare again.</p>') + '</div>';
}

function compareProject(project, today){
  return checkSplitPurchase(state, project, today, { items:budgetLineItems(), accountOf:transactionAccount });
}

export function mountSplitPurchase(host, source, viewSchedule){
  const household = state;
  function showSaved(project){
    host.innerHTML = '<p role="status">' + esc(project.name) + ' saved to Plan.</p>' +
      (project.archived ? '<p>Archived in Event budgets.</p>' : '<button class="link-btn" type="button">View payment schedule</button>');
    host.querySelector("button")?.addEventListener("click", viewSchedule);
  }
  const saved = state.projects.find(project => project.id === source.id && project.kind === SPLIT_PURCHASE_KIND);
  if(saved){ showSaved(saved); return; }

  const today = localDateStr();
  host.innerHTML = formHtml(source, today);
  const form = host.querySelector("form");
  const output = host.querySelector("[data-split-result]");
  function readProject(){
    const fields = Object.fromEntries(new FormData(form));
    return splitPurchaseProject({ ...fields, amount:Number(fields.amount), percent:Number(fields.percent) }, source.id, localDateStr());
  }
  function showComparison(result){
    output.innerHTML = comparisonHtml(result);
    output.scrollIntoView({ block:"nearest" });
  }
  let reviewed;
  form.addEventListener("input", () => {
    if(reviewed){ reviewed = null; output.textContent = "Compare the edited payments again before saving."; }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const project = readProject();
    const result = compareProject(project, localDateStr());
    reviewed = result.fits ? JSON.stringify({ project, result }) : null;
    showComparison(result);
  });
  output.addEventListener("click", event => {
    if(!event.target.closest("[data-save-split]") || household !== state) return;
    const current = state.projects.find(project => project.id === source.id);
    if(current){ showSaved(current); return; }
    const project = readProject();
    const result = compareProject(project, localDateStr());
    if(!result.fits || JSON.stringify({ project, result }) !== reviewed){
      reviewed = result.fits ? JSON.stringify({ project, result }) : null;
      showComparison(result);
      showToast("Review the updated forecast before saving.");
      return;
    }
    if(savePlannedProject(project)){
      showSaved(project);
      host.querySelector("button")?.focus({ preventScroll:true });
    }
  });
}

export function scheduledPurchasesHtml(st, today = localDateStr()){
  const projects = (st.projects || []).filter(project => project.kind === SPLIT_PURCHASE_KIND && !project.archived);
  if(!projects.length) return "";
  return '<details class="ledger plan-scheduled-purchases" id="scheduledPurchasesFold" open><summary>Scheduled purchases</summary><div class="ledger-body">' +
    projects.map(project => {
      const spent = itemSpending(project, eventBudgetTransactions(st, project).filter(row => row.date <= today));
      const payments = (project.items || []).map(item => {
        const remaining = Math.max(0, Math.round(Number(item.budget) * 100) - (spent.get(item.id) || 0)) / 100;
        const account = accountById(item.paymentAccountId, st);
        const date = item.paymentDate ? fmtDate(item.paymentDate) : "Date to set";
        return '<li><span><strong>' + esc(item.name) + '</strong><small>' + esc(date + (account ? " · " + account.name : "")) +
          '</small></span><b>' + esc(remaining ? money(remaining) + " due" : "Paid") + '</b></li>';
      }).join("");
      return '<section class="plan-purchase-entry" id="scheduled-purchase-' + esc(project.id) + '" tabindex="-1"><h3 class="section-title">' +
        esc(project.name) + '</h3><ul>' + payments + '</ul><button type="button" class="link-btn" data-go="expenses/trips" data-go-record="event-budget-' +
        esc(project.id) + '">Edit or log payments</button></section>';
    }).join("") + '</div></details>';
}

export function renderScheduledPurchases(){
  const root = document.getElementById("planScheduledPurchases");
  if(root) keepUi(() => { root.innerHTML = scheduledPurchasesHtml(state); });
}

export async function openScheduledPurchase(id){
  await showPage("plan");
  renderScheduledPurchases();
  const row = document.getElementById("scheduled-purchase-" + id);
  if(!row) return;
  row.closest("details").open = true;
  row.scrollIntoView({ block:"center" });
  row.focus({ preventScroll:true });
}
