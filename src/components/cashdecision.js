import { goalAccounts } from "../calc/accountlinks.js";
import { accountBalance, rolledBalances } from "../calc/accounts.js";
import { transactionAccount } from "./expenses-lines.js";
import { matchGoalContribution } from "../calc/goalcontribution.js";
import { showToast } from "../lib/toast.js";
import { state, storeGoalContribution } from "../state.js";
import { goalStatus, cashReservations } from "../calc/savegoals.js";
import { loanRateOn } from "../calc/property.js";
import { cashDecision, projectedGoalMonth } from "../calc/cashdecision.js";
import { offsetPlanningModel, offsetComparison, minimumCash, earmarked } from "./offsetplanner.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtDate, localDateStr } from "../lib/format.js";

const money = n => fmtCurrency0.format(n);
const month = value => value ? new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" })
  .format(new Date(value + "-01T00:00:00Z")) : "No date at the recorded pace";
const draft = { source: "", goal: "", mortgage: "", amount: "" };

function choice(label, field, items, selected){
  return '<label class="field">' + label + '<select class="field-control" name="' + field + '"><option value="">Choose ' + label.toLowerCase() +
    '</option>' + items.map(item => '<option value="' + esc(item.id) + '"' + (item.id === selected ? ' selected' : '') +
      '>' + esc(item.name) + '</option>').join("") + '</select></label>';
}

function contributionCard(goal, today){
  const plan = goal.contributionFollowup;
  const status = goalStatus(goal, today);
  const accounts = [...new Set(goalAccounts(goal, state))];
  const rolled = rolledBalances(accounts, { today, accountOf: transactionAccount });
  const current = rolled.reduce((sum, entry, i) => sum + (accountBalance(accounts[i]).owed ? -entry.balance : entry.balance), 0);
  const currentDate = status.tracked && !status.missing.length
    ? projectedGoalMonth(status.target - current, goal.plannedMonthly ?? status.pace, today) : null;
  const match = matchGoalContribution(state, goal, today);
  const statusText = plan.doneOn ? "Marked done on " + fmtDate(plan.doneOn, { year: true }) :
    match ? "Possible transfer match" : "Awaiting contribution";
  return '<article class="planning-suggestion"><h3>' + esc(goal.name || "Savings goal") + '</h3><p><strong>' + esc(statusText) +
    '</strong> · ' + money(plan.amount) + ' from ' + esc(plan.sourceName || "saved cash account") + '</p>' +
    '<p>Date estimated when saved <strong>' + esc(month(plan.goalDate)) + '</strong>.</p>' +
    '<p>Updated estimate from balances and logged activity <strong>' + esc(month(currentDate)) + '</strong>.</p>' +
    '<button type="button" class="btn btn-sm" data-goal-contribution-status="' + esc(goal.id) + '"' +
    (match ? ' data-goal-contribution-match' : '') + '>' +
    (plan.doneOn ? "Mark as pending" : match ? "Confirm transfer" : "Mark as done") + '</button></article>';
}

export function renderCashDecision(){
  const root = document.getElementById("cashDecision");
  if(!root) return;
  const today = localDateStr();
  const model = offsetPlanningModel(today);
  // A linked goal's cash is already earmarked. Leave it out of the household comparison.
  const sources = model.sources.filter(source => !source.loan && source.balance > 0 && !earmarked(source));
  const source = sources.find(row => row.id === draft.source) || sources[0];
  const goal = state.savingsGoals.find(row => row.id === draft.goal) || state.savingsGoals[0];
  const goals = state.savingsGoals.map(row => ({ id: row.id, name: row.name || "Savings goal" }));
  const loans = model.targets.filter(row => !row.planned && (!row.start || row.start <= today));
  const mortgage = loans.find(row => row.id === draft.mortgage) || loans[0];
  const amount = Number(draft.amount || Math.min(5000, Math.floor(source?.balance || 0)));
  const valid = source && Number.isFinite(amount) && amount > 0 && amount <= source.balance;
  const status = goal && goalStatus(goal, today);
  const forecast = model.liquidity;
  const reserved=cashReservations();
  const low=minimumCash(model);
  const minimum = low==null || reserved.unresolved || forecast.missing.length || forecast.events.some(e=>e.toConfirm || e.unclassified)
    ? null : low-reserved.total;
  const reserve = forecast.reserveTarget;
  const offset = valid ? offsetComparison(model, source, amount, today, 365).best : null;
  const rows = valid ? cashDecision({
    amount, minimum, reserve, today, offset,
    goal: status?.tracked && !status.missing.length ? { ...status, monthly: goal.plannedMonthly ?? status.pace } : null,
    mortgage: mortgage ? { ...mortgage.loan, rate: loanRateOn(mortgage.loan, today) } : null
  }) : [];
  const titles = { reserve: "Keep cash available", goal: "Fund " + (goal?.name || "the goal"),
    debt: "Pay down " + (mortgage?.property.what + " mortgage"), offset: "Move cash to an offset" };
  function result(row){
    const reserveText = row.cash == null ? "Cash forecast unavailable" :
      money(row.cash) + " lowest available cash over 12 months" + (row.reserveGap ? " · " + money(row.reserveGap) + " below reserve" : "");
    const details = {
      reserve: "Keep the money in " + source.name + " for upcoming expenses or emergencies.",
      goal: row.kind === "goal" ? money(row.amount) + " earmarked. Estimated goal date " + month(row.goalDate) +
        (row.originalDate ? " (currently " + month(row.originalDate) + ")." : ".") : "",
      debt: row.kind === "debt" ? money(row.amount) + " extra repayment. About " + money(row.interest) +
        " in mortgage interest avoided in year one, before tax and lost savings interest." : "",
      offset: row.offset ? row.offset.allocations.map(a => money(a.amount) + " to " + a.target.name +
        (a.target.planned ? " from settlement" : "")).join(" + ") + ". " + money(row.offset.net) +
        " estimated after-tax savings over a year versus keeping the cash." : ""
    };
    const save = row.kind === "goal" ?
      '<button class="btn btn-sm" type="button" data-save-goal-contribution="' + esc(goal.id) +
      '" data-source="' + esc(source.id) + '" data-amount="' + esc(row.amount) +
      '" data-goal-month="' + esc(row.goalDate || "") + '">' +
      (goal.contributionFollowup ? "Replace saved contribution" : "Save contribution follow-up") + '</button>' : "";
    return '<article class="planning-suggestion"><h3>' + esc(titles[row.kind]) + '</h3><p>' + esc(details[row.kind]) +
      '</p><p><strong>' + esc(reserveText) + '</strong></p>' + save + '</article>';
  }
  const followups = state.savingsGoals.filter(row => row.contributionFollowup);
  root.innerHTML = '<section class="planning-panel" aria-labelledby="cashDecisionTitle"><h2 class="section-title" id="cashDecisionTitle">What should I do with spare cash?</h2>' +
    '<p>Compare a one-off amount against your goals, mortgage and cash reserve.</p>' +
    (reserved.unresolved ? '<p>Review shared goal balances to compare available cash.</p>' :
      reserved.total ? '<p>Available cash excludes '+money(reserved.total)+' reserved for goals.</p>' : '') +
    (reserve > 0 ? '<p>Cash reserve target <strong>' + money(reserve) + '</strong></p>' : '') +
    '<form class="planning-fields" data-cash-decision>' +
    choice("Cash account", "source", sources, source?.id) +
    '<label class="field">Amount ($)<input class="field-control" name="amount" type="number" min="0.01" step="0.01" required value="' + esc(amount) + '"></label>' +
    choice("Savings goal", "goal", goals, goal?.id) + choice("Mortgage", "mortgage", loans, mortgage?.id) +
    '<button class="btn" type="submit">Compare</button></form>' +
    (!sources.length ? '<p>Add an AUD cash balance outside your linked savings goals to compare options.</p>' : !valid ? '<p>Enter an amount within the available balance.</p>' : '') +
    rows.map(result).join("") +
    (followups.length ? '<section id="goalContributions" tabindex="-1"><h3>Goal contribution follow-ups</h3>' +
      followups.map(row => contributionCard(row, today)).join("") + '</section>' : '') +
    (valid && !offset ? '<p><button type="button" class="btn btn-sm btn-ghost" data-go="assets/Offsets">Review offset terms and savings estimates</button></p>' : '') +
    (valid && goal && (!status.tracked || status.missing.length) ? '<p>Record balances for the goal’s linked accounts to estimate its progress.</p>' : '') +
    '<p class="planning-note">Goal estimates use your planned monthly contribution or recorded pace. Check lender limits and fees before making an extra repayment.</p></section>';
}

export function wireCashDecision(){
  const root = document.getElementById("cashDecision");
  root?.addEventListener("click", event => {
    const save = event.target.closest("[data-save-goal-contribution]");
    const toggle = event.target.closest("[data-goal-contribution-status]");
    if(!save && !toggle) return;
    const today = localDateStr();
    const goal = state.savingsGoals.find(row => row.id === (save?.dataset.saveGoalContribution || toggle?.dataset.goalContributionStatus));
    if(!goal) return;
    if(save){
      const source = offsetPlanningModel(today).sources.find(row => row.id === save.dataset.source);
      const amount = Number(save.dataset.amount);
      const status = goalStatus(goal, today);
      if(!source || source.balance < amount || !(amount > 0) || !status.tracked || status.missing.length || amount > status.left){
        renderCashDecision();
        showToast("The figures changed. Review the updated comparison.");
        return;
      }
      const goalDate = projectedGoalMonth(status.left - amount, goal.plannedMonthly ?? status.pace, today);
      if((goalDate || "") !== save.dataset.goalMonth){
        renderCashDecision();
        showToast("The estimated goal date changed. Review the updated comparison.");
        return;
      }
      if(storeGoalContribution(goal.id, { amount, source: source.id, sourceName: source.name, savedOn: today, goalDate })){
        showToast("Goal contribution saved");
      }
      return;
    }
    const plan = goal.contributionFollowup;
    if(!plan) return;
    const match = matchGoalContribution(state, goal, today);
    if(toggle.hasAttribute("data-goal-contribution-match") && !match){
      renderCashDecision();
      showToast("The matching transfer changed. Review the updated follow-up.");
      return;
    }
    storeGoalContribution(goal.id, { ...plan, doneOn: plan.doneOn ? null : match?.date || today });
  });
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-cash-decision]")) return;
    event.preventDefault();
    Object.assign(draft, Object.fromEntries(new FormData(event.target)));
    renderCashDecision();
  });
}
