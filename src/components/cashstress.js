import { genId, onStateReplaced, state, storeCashWhatIfs } from "../state.js";
import { validCashWhatIf } from "../lib/cashwhatifs.js";
import { confirmDialog } from "../lib/dialogs.js";
import { showToast } from "../lib/toast.js";
import { computeNetWorthSeries, currentScenario } from "../calc/engine.js";
import { earliestWorkableRetirementAge, fireSettings, simulateRetirementAt } from "../calc/fire.js";
import { redraw } from "../lib/views.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { cashStressResponses, compareCashStress } from "../calc/cashstress.js";
import { liquidityInputs } from "./dashboard.js";
import { fmtCurrency0 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { glanceFoldHtml } from "./glancefold.js";

const defaults = { rateRise: 0, incomeChange: 0, incomeStart: "", expense: 0, expenseMonth: "", monthlyImprovement: 0 };
const draft = { ...defaults };
let openedId = "";
let comparedIds = [];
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

function stressComparison(){
  const { months } = monthlyCashFlowForecast(12);
  const incomeStart = months.findIndex(month => key(month) === draft.incomeStart);
  const expenseMonth = months.findIndex(month => key(month) === draft.expenseMonth);
  const controls = { ...draft, incomeStart: incomeStart < 0 ? 1 : incomeStart, expenseMonth: expenseMonth < 0 ? 1 : expenseMonth };
  const inputs = liquidityInputs(months, 0);
  return { months, controls, inputs, ...compareCashStress(inputs, controls) };
}

function hasChanges(){
  return Boolean(draft.rateRise || draft.incomeChange || draft.expense || draft.monthlyImprovement);
}

export function renderCashStress(){
  const root = document.getElementById("cashStress");
  if(!root) return;
  const { months, controls, inputs, baseline, trial, difference } = stressComparison();
  const active = hasChanges();
  // V4 declutter: the what-if form folds; its header states whether changes
  // are on. Open by default only while a comparison is active.
  var body = '<p>See what a rate rise, income change or large expense could do to your household cash over the next year.</p>' +
    '<form class="planning-fields" data-cash-stress>' +
    numberInput("Rate rise (percentage points)", "rateRise", draft.rateRise, 'min="0" max="10" step="0.25"') +
    numberInput("Monthly take-home change ($)", "incomeChange", draft.incomeChange, 'step="0.01"') +
    monthChoice("Income change starts", "incomeStart", months, key(months[controls.incomeStart])) +
    numberInput("One-off expense ($)", "expense", draft.expense, 'min="0" step="0.01"') +
    monthChoice("Expense month", "expenseMonth", months, key(months[controls.expenseMonth])) +
    numberInput("Extra saved each month ($)", "monthlyImprovement", draft.monthlyImprovement, 'min="0" step="0.01"') +
    '<button class="btn" type="submit">Compare</button>' +
    (active ? '<button class="btn btn-ghost" type="reset">Reset</button>' : '') + '</form>' +
    (difference == null ? '<p>Record a cash or offset balance to estimate the lowest cash balance.</p>' :
      outcome("Current plan", baseline) + (active ? outcome("With these changes", trial) +
        '<p class="planning-result' + (difference < 0 ? ' is-bad' : '') + '"><strong>' + (difference === 0 ? "The lowest cash balance stays the same." :
          money(Math.abs(difference)) + (difference < 0 ? " less" : " more") + " at the lowest point than in the current plan.") +
        '</strong></p>' : '')) +
    (active ? responsesHtml(cashStressResponses(inputs, controls, trial), months) : "") +
    (active && trial.missing.length && difference != null ? '<ul>' + trial.missing.map(note => '<li>' + escapeAttr(note) + '</li>').join("") + '</ul>' : '') +
    (active ? '<details><summary>Month-by-month balances</summary>' + (difference == null ? '<p>Add a starting balance to compare monthly balances.</p>' :
      '<ul>' + trial.months.map((month, i) => '<li>' + escapeAttr(label(month)) + ' · ' + money(baseline.months[i].balance) +
        ' current, ' + money(month.balance) + ' with changes</li>').join("") + '</ul>') + '</details>' : '') +
    savedWhatIfs(active) +
    '<p class="planning-note">Income changes apply from the selected month. Rates use the forecast’s interest-cost estimate from this month. This comparison is temporary.</p>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="plan/projections">Compare long-term projections</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-go="plan/retirement">Compare retirement and super</button>';
  root.innerHTML = '<section class="planning-panel" aria-labelledby="cashStressTitle">' +
    '<h2 class="section-title visually-hidden" id="cashStressTitle" tabindex="-1">What if things change?</h2>' +
    glanceFoldHtml({ id: "cashStressFold", title: "What if things change?", level: 2,
      className: "is-inner", open: active,
      summary: active ? "changes on" : "rate rise · income · one-off",
      body: body }) + '</section>';
}

function savedWhatIfs(active){
  const rows = state.cashWhatIfs || [];
  const opened = rows.find(row => row.id === openedId);
  if(!active && !rows.length) return "";
  return '<section class="planning-saved" aria-label="Saved cash-flow what-ifs"><h3>Saved what-ifs</h3>' +
    '<p>Reopened comparisons use your latest household figures. Timing stays relative to the month you reopen them.</p>' +
    rows.map(row => '<article class="planning-suggestion"><h3>' + escapeAttr(row.name) +
      (row === opened ? ' · Open' : '') + '</h3><div class="planning-actions">' +
      '<button type="button" class="btn btn-sm" data-open-cash-what-if="' + escapeAttr(row.id) + '">Open</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-remove-cash-what-if="' + escapeAttr(row.id) +
      '" aria-label="' + escapeAttr("Delete " + row.name) + '">Delete</button></div></article>').join("") +
    (active ? '<form class="planning-fields" data-save-cash-what-if><label class="field">What-if name' +
      '<input class="field-control" name="name" maxlength="60" required value="' + escapeAttr(opened?.name || "") + '"></label>' +
      '<button type="submit" class="btn">' + (opened ? "Save a copy" : "Save what-if") + '</button>' +
      (opened ? '<button type="submit" class="btn btn-ghost" value="update">Update saved what-if</button>' : '') + '</form>' : '') +
    compareSavedWhatIfs(rows) + '</section>';
}

function compareSavedWhatIfs(rows){
  if(rows.length < 2) return "";
  const selected = comparedIds.map(id => rows.find(row => row.id === id));
  const choice = (title, field, id) => '<label class="field">' + title + '<select class="field-control" name="' + field + '">' +
    rows.map(row => '<option value="' + escapeAttr(row.id) + '"' + (row.id === id ? ' selected' : '') +
      '>' + escapeAttr(row.name) + '</option>').join("") + '</select></label>';
  const results = selected.length === 2 && selected.every(Boolean) ?
    (selected[0] === selected[1] ? '<p role="status">Choose two different saved what-ifs.</p>' : savedComparisonResults(selected)) : "";
  return '<details id="savedWhatIfComparison"' + (results ? ' open' : '') + '><summary>Compare saved what-ifs</summary>' +
    '<form class="planning-fields" data-compare-saved-what-ifs>' +
    choice("First what-if", "first", selected[0]?.id || rows[0].id) +
    choice("Second what-if", "second", selected[1]?.id || rows[1].id) +
    '<button type="submit" class="btn">Compare saved plans</button></form>' + results + '</details>';
}

function savedComparisonResults(rows){
  const { months } = monthlyCashFlowForecast(12);
  const inputs = liquidityInputs(months, 0);
  const scenario = currentScenario();
  const hasAge = fireSettings().currentAge != null;
  const comparisons = rows.map(row => compareCashStress(inputs, row));
  const notes = [...new Set(comparisons.flatMap(comparison => comparison.trial.missing))];
  const metrics = comparisons.map(({ trial, monthlyCashAdjustments }, i) => {
    const row = rows[i];
    const lowest = trial.lowest;
    const known = trial.startCash != null && lowest;
    const firstYearCashAdjustment = monthlyCashAdjustments.reduce((sum, amount) => sum + amount, 0);
    const netWorth = computeNetWorthSeries(scenario, 10, { realTerms: true, monthlyCashAdjustments })[10].y;
    const age = hasAge ? earliestWorkableRetirementAge({ scenario, firstYearCashAdjustment }) : null;
    return [
      known ? money(lowest.balance) + " · " + (lowest.now ? "Today" : label(lowest)) : "Balance needed",
      known ? money(trial.months.at(-1).balance) : "Balance needed",
      known && trial.reserveTarget > 0 ? String(trial.monthsUnderReserve) : "—",
      money(netWorth),
      !hasAge ? "Current age needed" : age == null ? "Beyond age-75 test" : String(age),
      row.rateRise + " pp",
      row.incomeChange ? money(row.incomeChange) + "/mo from " + label(months[row.incomeStart]) : "No change",
      row.expense ? money(row.expense) + " in " + label(months[row.expenseMonth]) : "None",
      money(row.monthlyImprovement)
    ];
  });
  const names = rows.map(row => escapeAttr(row.name));
  const labels = ["Lowest cash balance", "Cash at 12 months", "Months below cash reserve", "Net worth in 10 years (today’s dollars)",
    "Earliest workable retirement age", "Mortgage rate rise", "Take-home income change", "One-off expense", "Extra saved per month"];
  return '<div class="planning-table" role="region" aria-label="Saved what-if comparison" tabindex="0"><table><thead><tr>' +
    '<th scope="col">Assumption or outcome</th>' + names.map(name => '<th scope="col">' + name + '</th>').join("") +
    '</tr></thead><tbody>' + labels.map((title, i) => '<tr><th scope="row">' + title + '</th>' +
    metrics.map((values, k) => '<td data-label="' + names[k] + '">' + escapeAttr(values[i]) + '</td>').join("") + '</tr>').join("") +
    '</tbody></table></div>' + (notes.length ? '<ul>' + notes.map(note => '<li>' + escapeAttr(note) + '</li>').join("") + '</ul>' : '');
}

function responsesHtml(responses, months){
  if(!responses) return "";
  const { target, monthlyExtra, improvedLow, delay, openingGap } = responses;
  const threshold = target ? "the cash reserve" : "zero cash";
  return '<section aria-label="Ways to protect cash"><h3>Ways to protect cash</h3>' +
    (openingGap > 0 ? '<p>Today’s balance is already ' + money(openingGap) + ' below ' + threshold + '.</p>' : '') +
    (delay ? '<article class="planning-suggestion"><h3>Move the expense to ' + escapeAttr(label(months[delay.month])) + '</h3>' +
      '<p>The lowest month-end balance improves by ' + money(delay.improvement) + ' to ' + money(delay.lowest) +
      (delay.lowest < target ? ', still below ' + threshold : '') + '.</p>' +
      '<button type="button" class="btn btn-sm" data-cash-response="delay">Try this month</button></article>' : '') +
    '<article class="planning-suggestion"><h3>Keep ' + money(monthlyExtra) + ' more each month</h3>' +
    '<p>Starting this month, extra take-home income or lower spending could bring the lowest month-end balance to ' +
    money(improvedLow) + '.</p><button type="button" class="btn btn-sm" data-cash-response="save">Try this amount</button></article></section>';
}

function impactPanel(title, details, comparison){
  const change = comparison.monthlyCashAdjustments.reduce((sum, month) => sum + month, 0);
  return '<section class="planning-panel"><h2 class="section-title">' + title + '</h2>' +
    '<p>First-year cash change <strong>' + money(change) + '</strong>. Cash-flow assumptions return to the current plan after 12 months.</p>' +
    (comparison.trial.missing.length ? '<ul>' + comparison.trial.missing.map(note => '<li>' + escapeAttr(note) + '</li>').join("") + '</ul>' : '') +
    details + '<button type="button" class="btn btn-sm btn-ghost" data-go="plan/scenarios" data-go-record="cashStress">Edit cash-flow what-if</button></section>';
}

function compareValue(title, baseline, trial){
  return '<article class="planning-suggestion"><h3>' + title + '</h3><p>Current plan <strong>' + baseline +
    '</strong></p><p>With changes <strong>' + trial + '</strong></p></article>';
}

export function renderCashStressProjection(){
  const root = document.getElementById("cashStressProjection");
  if(!root) return;
  if(!hasChanges()){ root.innerHTML = ""; return; }
  const comparison = stressComparison();
  const scenario = currentScenario();
  const baseline = computeNetWorthSeries(scenario, 20, { realTerms: true });
  const trial = computeNetWorthSeries(scenario, 20, { realTerms: true, monthlyCashAdjustments: comparison.monthlyCashAdjustments });
  root.innerHTML = impactPanel("Cash-flow what-if · Net worth",
    '<p>Estimates in today’s dollars, based on your current household scenario.</p>' +
    [5, 10, 20].map(year => compareValue("In " + year + " years", money(baseline[year].y), money(trial[year].y))).join(""), comparison);
}

export function renderCashStressRetirement(){
  const root = document.getElementById("cashStressRetirement");
  if(!root) return;
  if(!hasChanges()){ root.innerHTML = ""; return; }
  const comparison = stressComparison();
  const { currentAge, retireAge } = fireSettings();
  let details = '<p>Set your current age to estimate the retirement impact.</p>';
  if(currentAge != null){
    const scenario = currentScenario();
    const firstYearCashAdjustment = comparison.monthlyCashAdjustments.reduce((sum, value) => sum + value, 0);
    const base = { scenario }, trial = { scenario, firstYearCashAdjustment };
    const showAge = age => age == null ? "Beyond the age-75 test" : String(age);
    details = compareValue("Earliest workable retirement age", showAge(earliestWorkableRetirementAge(base)), showAge(earliestWorkableRetirementAge(trial)));
    if(retireAge != null && retireAge >= currentAge){
      const before = simulateRetirementAt(retireAge, base), after = simulateRetirementAt(retireAge, trial);
      const runway = run => run.bridgeSurvives ? "Covered" : "Falls short";
      details += compareValue("Accessible money at age " + retireAge, money(before.accessibleAtRetire), money(after.accessibleAtRetire)) +
        (before.bridgeYears ? compareValue("Cash bridge until super access", runway(before), runway(after)) : "") +
        compareValue("Super at age " + retireAge, money(before.superAtRetire), money(after.superAtRetire));
    } else {
      details += '<p>Set a retirement age to compare accessible money and super at that age.</p>';
    }
    details += '<p>The first-year cash change applies to accessible money. A take-home change alone does not change estimated super contributions.</p>';
  }
  root.innerHTML = impactPanel("Cash-flow what-if · Retirement and super", details, comparison);
}

function redrawStress(){
  redraw(["cashStress", "cashStressProjection", "cashStressRetirement"]);
}

export function openSavedCashWhatIf(id){
  const row = state.cashWhatIfs?.find(item => item.id === id);
  if(!row) return false;
  const { months } = monthlyCashFlowForecast(12);
  Object.assign(draft, {
    rateRise: row.rateRise, incomeChange: row.incomeChange, expense: row.expense, monthlyImprovement: row.monthlyImprovement,
    incomeStart: key(months[row.incomeStart]), expenseMonth: key(months[row.expenseMonth])
  });
  openedId = row.id;
  redrawStress();
  return true;
}

export function wireCashStress(){
  const root = document.getElementById("cashStress");
  onStateReplaced(() => {
    Object.assign(draft, defaults);
    openedId = "";
    comparedIds = [];
  });
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-compare-saved-what-ifs]")) return;
    event.preventDefault();
    const fields = new FormData(event.target);
    comparedIds = [String(fields.get("first")), String(fields.get("second"))];
    redrawStress();
    root.querySelector("#savedWhatIfComparison [role=region]")?.focus({ preventScroll: true });
  });
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-save-cash-what-if]")) return;
    event.preventDefault();
    if(!hasChanges()) return;
    const name = String(new FormData(event.target).get("name") || "").trim();
    const { controls } = stressComparison();
    const { rateRise, incomeChange, incomeStart, expense, expenseMonth, monthlyImprovement } = controls;
    if(!name || name.length > 60 || !validCashWhatIf(controls)) return;
    const rows = state.cashWhatIfs || [];
    const updating = event.submitter?.value === "update" && rows.some(row => row.id === openedId);
    const id = updating ? openedId : genId("cashwhatif");
    const record = { id, name, rateRise, incomeChange, incomeStart, expense, expenseMonth, monthlyImprovement };
    if(storeCashWhatIfs(updating ? rows.map(row => row.id === id ? record : row) : [record, ...rows])){
      openedId = id;
      redrawStress();
      showToast(updating ? "What-if updated" : "What-if saved");
    }
  });
  root?.addEventListener("click", async event => {
    const open = event.target.closest("[data-open-cash-what-if]");
    const remove = event.target.closest("[data-remove-cash-what-if]");
    if(!open && !remove) return;
    const id = open?.dataset.openCashWhatIf || remove?.dataset.removeCashWhatIf;
    const row = state.cashWhatIfs?.find(item => item.id === id);
    if(!row) return;
    if(open){
      openSavedCashWhatIf(id);
      root.querySelector("#cashStressTitle")?.focus();
      return;
    }
    if(await confirmDialog('Delete the saved what-if “' + row.name + '”?', { title: "Delete what-if", accept: "Delete", danger: true }) &&
      storeCashWhatIfs(state.cashWhatIfs.filter(item => item.id !== id))){
      if(openedId === id) openedId = "";
      redrawStress();
      root.querySelector("#cashStressTitle")?.focus();
      showToast("What-if deleted");
    }
  });
  root?.addEventListener("submit", event => {
    if(!event.target.matches("[data-cash-stress]")) return;
    event.preventDefault();
    const data = new FormData(event.target);
    const rateRise = Number(data.get("rateRise")), incomeChange = Number(data.get("incomeChange")), expense = Number(data.get("expense"));
    const monthlyImprovement = Number(data.get("monthlyImprovement"));
    if(![rateRise, incomeChange, expense, monthlyImprovement].every(Number.isFinite) ||
      rateRise < 0 || rateRise > 10 || expense < 0 || monthlyImprovement < 0) return;
    Object.assign(draft, { rateRise, incomeChange, expense, incomeStart: data.get("incomeStart"), expenseMonth: data.get("expenseMonth"), monthlyImprovement });
    redrawStress();
  });
  root?.addEventListener("click", event => {
    const action = event.target.closest("[data-cash-response]")?.dataset.cashResponse;
    if(!action) return;
    const { inputs, controls, trial, months } = stressComparison();
    const responses = cashStressResponses(inputs, controls, trial);
    if(!responses) return;
    if(action === "delay" && responses.delay) draft.expenseMonth = key(months[responses.delay.month]);
    if(action === "save") draft.monthlyImprovement = responses.monthlyImprovement;
    redrawStress();
    root.querySelector("#cashStressTitle")?.focus();
  });
  root?.addEventListener("reset", event => {
    if(!event.target.matches("[data-cash-stress]")) return;
    event.preventDefault();
    Object.assign(draft, defaults);
    openedId = "";
    redrawStress();
  });
}
