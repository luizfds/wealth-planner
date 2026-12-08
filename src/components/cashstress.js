import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { compareCashStress } from "../calc/cashstress.js";
import { liquidityInputs } from "./dashboard.js";
import { fmtCurrency0 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";

const draft = { rateRise: 0, incomeChange: 0, incomeStart: "", expense: 0, expenseMonth: "" };
const money = n => fmtCurrency0.format(n);
const formatter = new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" });
const label = month => formatter.format(new Date(Date.UTC(month.year, month.month - 1, 1)));

function key(month){
  return month.year + "-" + String(month.month).padStart(2, "0");
}

function monthChoice(title, name, months, selected){
  return '<label class="field">' + title + '<select class="field-control" name="' + name + '">' +
    months.map(month => '<option value="' + key(month) + '"' + (key(month) === selected ? ' selected' : '') + '>' +
      escapeAttr(label(month)) + '</option>').join("") + '</select></label>';
}

function numberInput(title, name, value, constraints){
  return '<label class="field">' + title + '<input class="field-control" type="number" name="' + name +
    '" value="' + value + '" ' + constraints + ' required></label>';
}

function outcome(title, forecast){
  const lowest = forecast.lowest;
  const firstBreach = forecast.months.find(month => month.balance < forecast.reserveTarget);
  const when = lowest.now ? "Today" : "End of " + label(lowest);
  return '<article class="planning-suggestion"><h3>' + title + '</h3><p><strong>' + money(lowest.balance) +
    '</strong> lowest cash balance · ' + escapeAttr(when) + '</p><p>' + money(forecast.months.at(-1).balance) +
    ' at the end of 12 months</p>' +
    (forecast.reserveTarget > 0 ? '<p>' + forecast.monthsUnderReserve + (forecast.monthsUnderReserve === 1 ? ' month' : ' months') + ' below the ' +
      money(forecast.reserveTarget) + ' cash reserve' + (firstBreach ? ' · first in ' + escapeAttr(label(firstBreach)) : '') + '</p>' : '') + '</article>';
}

export function renderCashStress(){
  const root = document.getElementById("cashStress");
  if(!root) return;
  const { months } = monthlyCashFlowForecast(12);
  const incomeStart = months.findIndex(month => key(month) === draft.incomeStart);
  const expenseMonth = months.findIndex(month => key(month) === draft.expenseMonth);
  const controls = { ...draft, incomeStart: incomeStart < 0 ? 1 : incomeStart, expenseMonth: expenseMonth < 0 ? 1 : expenseMonth };
  const { baseline, trial, difference } = compareCashStress(liquidityInputs(months, 0), controls);
  const active = draft.rateRise || draft.incomeChange || draft.expense;
  root.innerHTML = '<section class="planning-panel" aria-labelledby="cashStressTitle">' +
    '<h2 class="section-title" id="cashStressTitle">What if things change?</h2>' +
    '<p>See what a rate rise, income change or large expense could do to your household cash over the next year.</p>' +
    '<form class="planning-fields" data-cash-stress>' +
    numberInput("Rate rise (percentage points)", "rateRise", draft.rateRise, 'min="0" max="10" step="0.25"') +
    numberInput("Monthly take-home change ($)", "incomeChange", draft.incomeChange, 'step="0.01"') +
    monthChoice("Income change starts", "incomeStart", months, key(months[controls.incomeStart])) +
    numberInput("One-off expense ($)", "expense", draft.expense, 'min="0" step="0.01"') +
    monthChoice("Expense month", "expenseMonth", months, key(months[controls.expenseMonth])) +
    '<button class="btn" type="submit">Compare</button>' +
    (active ? '<button class="btn btn-ghost" type="reset">Reset</button>' : '') + '</form>' +
    (difference == null ? '<p>Record a cash or offset balance to estimate the lowest cash balance.</p>' :
      outcome("Current plan", baseline) + (active ? outcome("With these changes", trial) +
        '<p class="planning-result' + (difference < 0 ? ' is-bad' : '') + '"><strong>' + (difference === 0 ? "The lowest cash balance stays the same." :
          money(Math.abs(difference)) + (difference < 0 ? " less" : " more") + " at the lowest point than in the current plan.") +
        '</strong></p>' : '')) +
    (active && trial.missing.length && difference != null ? '<ul>' + trial.missing.map(note => '<li>' + escapeAttr(note) + '</li>').join("") + '</ul>' : '') +
    (active ? '<details><summary>Month-by-month balances</summary>' + (difference == null ? '<p>Add a starting balance to compare monthly balances.</p>' :
      '<ul>' + trial.months.map((month, i) => '<li>' + escapeAttr(label(month)) + ' · ' + money(baseline.months[i].balance) +
        ' current, ' + money(month.balance) + ' with changes</li>').join("") + '</ul>') + '</details>' : '') +
    '<p class="planning-note">Income changes apply from the selected month. Rates use the forecast’s interest-cost estimate from this month. This comparison is temporary.</p>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="plan/projections">Open long-term projections</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="plan/retirement">Open retirement and super</button></section>';
}

export function wireCashStress(){
  const root = document.getElementById("cashStress");
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-cash-stress]")) return;
    event.preventDefault();
    const data = new FormData(event.target);
    const rateRise = Number(data.get("rateRise")), incomeChange = Number(data.get("incomeChange")), expense = Number(data.get("expense"));
    if(![rateRise, incomeChange, expense].every(Number.isFinite) || rateRise < 0 || rateRise > 10 || expense < 0) return;
    Object.assign(draft, { rateRise, incomeChange, expense, incomeStart: data.get("incomeStart"), expenseMonth: data.get("expenseMonth") });
    renderCashStress();
  });
  root?.addEventListener("reset", event => {
    if(!event.target.matches("[data-cash-stress]")) return;
    event.preventDefault();
    Object.assign(draft, { rateRise: 0, incomeChange: 0, expense: 0, incomeStart: "", expenseMonth: "" });
    renderCashStress();
  });
}
