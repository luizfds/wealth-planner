import { state } from "../state.js";
import { goalStatus } from "../calc/savegoals.js";
import { loanRateOn } from "../calc/property.js";
import { cashDecision } from "../calc/cashdecision.js";
import { offsetPlanningModel, offsetComparison, minimumCash } from "./offsetplanner.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, localDateStr } from "../lib/format.js";

const money = n => fmtCurrency0.format(n);
const month = value => value ? new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" })
  .format(new Date(value + "-01T00:00:00Z")) : "No date at the recorded pace";
const draft = { source: "", goal: "", mortgage: "", amount: "" };

function choice(label, field, items, selected){
  return '<label class="field">' + label + '<select class="field-control" name="' + field + '"><option value="">Choose ' + label.toLowerCase() +
    '</option>' + items.map(item => '<option value="' + esc(item.id) + '"' + (item.id === selected ? ' selected' : '') +
      '>' + esc(item.name) + '</option>').join("") + '</select></label>';
}

export function renderCashDecision(){
  const root = document.getElementById("cashDecision");
  if(!root) return;
  const today = localDateStr();
  const model = offsetPlanningModel(today);
  // A linked goal's cash is already earmarked. Leave it out of the household comparison.
  const earmarked = new Set(state.savingsGoals.flatMap(goal => goal.accounts || []));
  const sources = model.sources.filter(source => !source.loan && source.balance > 0 && !earmarked.has(source.name));
  const source = sources.find(row => row.id === draft.source) || sources[0];
  const goal = state.savingsGoals.find(row => row.id === draft.goal) || state.savingsGoals[0];
  const goals = state.savingsGoals.map(row => ({ id: row.id, name: row.name || "Savings goal" }));
  const loans = model.targets.filter(row => !row.planned && (!row.start || row.start <= today));
  const mortgage = loans.find(row => row.id === draft.mortgage) || loans[0];
  const amount = Number(draft.amount || Math.min(5000, Math.floor(source?.balance || 0)));
  const valid = source && Number.isFinite(amount) && amount > 0 && amount <= source.balance;
  const status = goal && goalStatus(goal, today);
  const forecast = model.liquidity;
  const minimum = forecast.missing.length ? null : minimumCash(model);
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
    return '<article class="planning-suggestion"><h3>' + esc(titles[row.kind]) + '</h3><p>' + esc(details[row.kind]) +
      '</p><p><strong>' + esc(reserveText) + '</strong></p></article>';
  }
  root.innerHTML = '<section class="planning-panel" aria-labelledby="cashDecisionTitle"><h2 class="section-title" id="cashDecisionTitle">What should I do with spare cash?</h2>' +
    '<p>Compare a one-off amount against your goals, mortgage and cash reserve.</p>' +
    (reserve > 0 ? '<p>Cash reserve target <strong>' + money(reserve) + '</strong></p>' : '') +
    '<form class="planning-fields" data-cash-decision>' +
    choice("Cash account", "source", sources, source?.id) +
    '<label class="field">Amount ($)<input class="field-control" name="amount" type="number" min="0.01" step="0.01" required value="' + esc(amount) + '"></label>' +
    choice("Savings goal", "goal", goals, goal?.id) + choice("Mortgage", "mortgage", loans, mortgage?.id) +
    '<button class="btn" type="submit">Compare</button></form>' +
    (!sources.length ? '<p>Add an AUD cash balance outside your linked savings goals to compare options.</p>' : !valid ? '<p>Enter an amount within the available balance.</p>' : '') +
    rows.map(result).join("") +
    (valid && !offset ? '<p><button type="button" class="btn btn-sm btn-ghost" data-go="assets/Offsets">Review offset terms and savings estimates</button></p>' : '') +
    (valid && goal && (!status.tracked || status.missing.length) ? '<p>Record balances for the goal’s linked accounts to estimate its progress.</p>' : '') +
    '<p class="planning-note">Goal estimates use your planned monthly contribution or recorded pace. Check lender limits and fees before making an extra repayment.</p></section>';
}

export function wireCashDecision(){
  document.getElementById("cashDecision")?.addEventListener("submit", event => {
    if(!event.target.matches("[data-cash-decision]")) return;
    event.preventDefault();
    Object.assign(draft, Object.fromEntries(new FormData(event.target)));
    renderCashDecision();
  });
}
