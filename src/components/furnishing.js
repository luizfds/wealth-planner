import { state, commit, genId } from "../state.js";
import { escapeAttr } from "../lib/html.js";
import { fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { accountForecast, forecastAccountOptions, supportsDailyForecast } from "../calc/dailyforecast.js";
import { compareProjectPaymentDates, projectPaymentOptions } from "../calc/liquidity.js";
import { liquidityInputs } from "./dashboard.js";
import { furnishingDecision } from "../calc/furnishing.js";
import { availableEventBudgets, eventItem, projectSpent } from "../calc/projects.js";
import { eventBudgetTransactions, hasSharedActivity } from "../calc/eventsplits.js";
import { fieldHtml, switchHtml } from "../lib/field.js";
import { showToast } from "../lib/toast.js";

import { addTrip, updateTrip } from "../calc/trips.js";
import { budgetLineItems, budgetLineOptgroupsHtml, transactionAccount } from "./expenses-lines.js";

var editing = null;
var money = function(n){ return fmtCurrency2.format(n); };
function options(rows, selected){
  return rows.map(function(row){
    return '<option value="' + escapeAttr(row.id) + '"' + (row.id === selected ? ' selected' : '') + '>' + escapeAttr(row.name) + '</option>';
  }).join("");
}
export function projectOptions(selected){
  return '<option value="">No event budget</option>' + options(availableEventBudgets(state, selected), selected);
}
function field(key, label, value, type, extra){
  return '<label class="field-label">' + label + '<input class="field-control" name="' + key + '" type="' + type + '" ' + extra +
    ' value="' + escapeAttr(value == null ? "" : value) + '"></label>';
}
function editor(p){
  var links = (state.purchases || []).concat(state.properties || []).map(function(b){ return { id: b.id, name: b.what }; });
  if(p.purchaseId && !links.some(function(b){ return b.id === p.purchaseId; })) links.push({ id: p.purchaseId, name: p.propertyName || "Linked property" });
  var sharingInUse = p.id && hasSharedActivity(state, p.id);
  return '<form class="trip-form" data-furnishing><h2 class="section-title">' + (p.id ? "Edit budget" : "Add budget") + '</h2><div class="trip-form-grid">' +
    field("name", "Event name", p.name, "text", "required") +
    field("budget","Budget ($, optional)",p.budget,"number",'min="0" step="0.01"') +
    (p.id && !p.lineId ? '<p>Paid from savings</p>' : '<label class="field-label">Paid from<select class="field-control" name="lineId">' + (p.id ? "" : '<option value="">Savings</option>') +
      // MO-24: when the trip's budget line was deleted, no option is selected and the browser
      // silently defaults to the first line — saving re-files the trip there. Keep the stored
      // line as an explicit (visibly deleted) option, so saving without touching the select
      // keeps the trip where it was instead of moving it.
      (p.id && p.lineId && !budgetLineItems().some(function(l){ return l.id === p.lineId; }) ? '<option value="' + escapeAttr(p.lineId) + '" selected>— Deleted budget line —</option>' : '') +
      budgetLineOptgroupsHtml(p.lineId || "") + '</select></label>') +
    '</div>' + switchHtml({ id:"eventSplitWithFriends", label:"Split with friends", checked:p.splitWithFriends === true,
      sub:sharingInUse ? "This event has saved splits or repayments." : "Add people, share purchases and track repayments.",
      attrs:sharingInUse ? { disabled:"disabled" } : undefined }) +
    '<details><summary>Dates and property</summary><div class="trip-form-grid">' +
    field("from","Starts",p.from,"date","") + field("to","Ends",p.to,"date","") +
    '<label class="field-label">Linked property<select class="field-control" name="purchaseId"><option value="">None</option>' + options(links, p.purchaseId) + '</select></label>' +
    field("month","Forecast month for the rest",p.month,"month","") + '</div></details><details data-savings-only' + (p.lineId ? " hidden" : "") + '><summary>Earlier spending</summary>' +
    field("spent","Already spent outside linked transactions ($)",p.spent,"number",'min="0" step="0.01"') +
    '</details><button class="btn" type="submit">Save budget</button> <button class="btn" type="button" data-project-cancel>Cancel</button></form>';
}
function read(form){
  var data = Object.fromEntries(new FormData(form));
  ["budget","spent"].forEach(function(k){ data[k] = data[k] === "" ? null : Number(data[k]); });
  data.name = data.name.trim();
  return data;
}
export function eventEditorHtml(event){ return editing === event.id ? editor(event) : ""; }

const ONE_OFF = "one-off";
function oneOffSelected(form){ return form.elements.paymentItem.value === ONE_OFF; }
function optionalAmount(input){ return input.value === "" ? null : Number(input.value); }
function paymentChoices(event){ return projectPaymentOptions(event, eventBudgetTransactions(state, event)); }

function manualEstimate(event, amount, cash, buffer){
  if(cash == null || buffer == null) return "Enter expected cash and a buffer for a quick estimate.";
  if(![cash, buffer, amount ?? 0].every(value => Number.isFinite(Number(value))) || buffer < 0 || amount < 0){
    return "Enter a valid cash figure, a buffer and a payment amount.";
  }
  const decision = furnishingDecision(event.budget, projectSpent(event, eventBudgetTransactions(state, event)), cash, buffer, amount || 0);
  const available = money(decision.available) + " available above your buffer" +
    (decision.remaining == null ? "." : " and within the event budget.");
  if(amount == null) return available;
  const atBuffer = decision.bufferMargin === 0 ? "at your buffer" :
    money(Math.abs(decision.bufferMargin)) + (decision.bufferMargin < 0 ? " below" : " above") + " your buffer";
  return available + " Cash after payment " + money(decision.after) + " · " + atBuffer + "." +
    (decision.budgetMargin < 0 ? " " + money(-decision.budgetMargin) + " over the event budget." : "");
}

export function paymentEstimateHtml(event){
  const choices = paymentChoices(event);
  const manual = event.price != null || choices.length === 0;
  const base = "payment-" + event.id + "-";
  const optionList = choices.map(choice => ({ value:choice.id, label:choice.name + " · " + money(choice.amount) }));
  optionList.push({ value:ONE_OFF, label:"Enter a one-off amount" });
  const amount = manual ? event.price : choices[0]?.amount;
  const settlement = (state.purchases || []).find(row => row.id === event.purchaseId)?.settlementDate;
  return '<details id="' + escapeAttr(base + "tool") + '"><summary>Plan a payment</summary><form class="event-payment-form" data-compare-payment="' + escapeAttr(event.id) + '">' +
    fieldHtml({ id:base + "payment", label:"Payment", type:"select", options:optionList,
      value:manual ? ONE_OFF : choices[0]?.id, attrs:{ name:"paymentItem" } }) +
    '<div class="trip-form-grid" data-one-off-fields' + (manual ? "" : " hidden") + '>' +
    fieldHtml({ id:base + "amount", label:"Payment amount ($)", type:"number", value:event.price, disabled:!manual,
      attrs:{ name:"paymentAmount", min:"0", step:"0.01", inputmode:"decimal" } }) +
    fieldHtml({ id:base + "account", label:"Pay from (optional)", type:"select", options:forecastAccountOptions(state), disabled:!manual,
      attrs:{ name:"fundingAccount" } }) + '</div>' +
    '<p class="trip-note" data-one-off-note' + (manual ? "" : " hidden") + '>Uses event budget without a payment date first. Any extra is added to the forecast comparison.</p>' +
    (settlement ? '<p class="trip-note">Linked settlement on ' + escapeAttr(fmtDate(settlement, {year:true})) + '.</p>' : '') +
    '<div class="trip-form-grid">' +
    fieldHtml({ id:base + "first-date", label:"First payment date", type:"date", value:localDateStr(), required:true, attrs:{ name:"firstDate" } }) +
    fieldHtml({ id:base + "second-date", label:"Second payment date", type:"date", required:true, attrs:{ name:"secondDate" } }) + '</div>' +
    '<div class="app-dialog-actions"><button class="btn btn-sm btn-primary" type="submit">Compare dates</button></div>' +
    '<div data-payment-comparison aria-live="polite"></div>' +
    '<details id="' + escapeAttr(base + "estimate") + '"' + (event.cash != null ? " open" : "") + '><summary>Quick cash estimate</summary>' +
    '<div class="trip-form-grid">' +
    fieldHtml({ id:base + "cash", label:"Expected cash after settlement before this payment ($)", type:"number", value:event.cash,
      attrs:{ name:"manualCash", step:"0.01", inputmode:"decimal" } }) +
    fieldHtml({ id:base + "buffer", label:"Cash buffer to keep ($)", type:"number", value:event.buffer,
      attrs:{ name:"cashBuffer", min:"0", step:"0.01", inputmode:"decimal" } }) + '</div>' +
    '<p class="trip-note">This estimate uses your cash figure. The buffer also applies to the date comparison.</p>' +
    '<p class="trip-note" data-payment-estimate role="status">' + escapeAttr(manualEstimate(event, amount, event.cash, event.buffer)) + '</p>' +
    '<button type="button" class="btn btn-sm" data-payment-save>Save estimate inputs</button></details></form></details>';
}

function updatePaymentForm(form){
  const manual = oneOffSelected(form);
  form.querySelector("[data-one-off-fields]").hidden = !manual;
  form.querySelector("[data-one-off-note]").hidden = !manual;
  form.elements.paymentAmount.disabled = !manual;
  form.elements.fundingAccount.disabled = !manual;
  form.querySelector("[data-payment-comparison]").replaceChildren();
  const event = state.projects.find(row => row.id === form.dataset.comparePayment);
  if(!event) return;
  const amount = manual ? optionalAmount(form.elements.paymentAmount) :
    paymentChoices(event).find(choice => choice.id === form.elements.paymentItem.value)?.amount;
  form.querySelector("[data-payment-estimate]").textContent = manualEstimate(event, amount,
    optionalAmount(form.elements.manualCash), optionalAmount(form.elements.cashBuffer));
}

function showPaymentComparison(form){
  const result = form.querySelector("[data-payment-comparison]");
  const manual = oneOffSelected(form);
  const amount = optionalAmount(form.elements.paymentAmount);
  if(manual && !(amount > 0)){ result.textContent = "Enter a payment amount above zero."; form.elements.paymentAmount.focus(); return; }
  const project = state.projects.find(row => row.id === form.dataset.comparePayment);
  const months = monthlyCashFlowForecast(12).months;
  const inputs = liquidityInputs(months, 0);
  if(inputs.startCash == null){ result.textContent = "Record a cash or offset balance to compare these dates."; return; }
  const dates = [form.elements.firstDate.value, form.elements.secondDate.value];
  const itemId = form.elements.paymentItem.value;
  const fundingId = manual ? form.elements.fundingAccount.value : eventItem(project, itemId)?.paymentAccountId;
  const comparison = compareProjectPaymentDates(inputs, project?.id, itemId, dates, manual ? { amount, accountId:fundingId } : null);
  if(!comparison){ result.textContent = "Choose two dates from today within the 12-month forecast."; return; }
  const reserve = optionalAmount(form.elements.cashBuffer) ?? inputs.reserveTarget;
  const account = fundingId && (state.accounts || []).find(row => row.id === fundingId && supportsDailyForecast(row));
  const sameMonth = dates[0].slice(0,7) === dates[1].slice(0,7);
  const missing = [...new Set(comparison.flatMap(row => row.missing))];
  result.innerHTML = (sameMonth ? '<p class="trip-note">Both dates fall in the same forecast month. Month-end cash is the same.</p>' : "") +
    '<div class="trip-form-grid">' + comparison.map(row => {
      const when = row.lowest.now ? "today" : fmtDate(row.lowest.year + "-" + String(row.lowest.month).padStart(2,"0") + "-01", {year:true}).slice(2);
      const buffer = reserve > 0 ? '<small>' + (row.lowest.balance < reserve
        ? money(reserve - row.lowest.balance) + " below the " + money(reserve) + " buffer"
        : "At or above the " + money(reserve) + " buffer") + '</small>' : "";
      const accountView = account ? accountForecast({ ...state, projects: state.projects.map(item => item === project ? row.project : item) }, account, inputs.today, 90, { accountOf: transactionAccount }) : null;
      const day = accountView?.points.find(point => point.date === row.date);
      const daily = day ? '<br>' + escapeAttr(account.name) + ' on payment day ' + money(day.balance) +
        '<br>Lowest in that account ' + money(accountView.lowest.balance) : account ?
        '<br><small>Daily forecast needs a recorded balance and a date within 90 days.</small>' : '';
      const tone = row.lowest.balance < 0 || (day && accountView.lowest.balance < 0) ? " is-bad" : row.lowest.balance < reserve ? " is-warn" : "";
      return '<div class="event-share-balance event-payment-result' + tone + '"><div><b>' + escapeAttr(fmtDate(row.date, {year:true})) + '</b><br>Month-end cash ' + money(row.atPayment) +
        '<br>Lowest cash ' + money(row.lowest.balance) + ' · ' + escapeAttr(when) + (buffer ? '<br>' + buffer : '') + daily + '</div></div>';
    }).join("") + '</div>' + (missing.length ? '<ul class="trip-note">' + missing.map(note => '<li>' + escapeAttr(note) + '</li>').join("") + '</ul>' : "");
}

export function eventBudgetsHeadingHtml(){
  return '<div class="event-heading"><h2 class="section-title">Event budgets</h2>' +
    (editing === "new" ? '' : '<button class="btn" data-project-edit="new">+ Add budget</button>') +
    '</div>' + (editing === "new" ? editor({}) : '');
}
export function wireFurnishing(body, redraw){
  body.addEventListener("click", function(e){
    var savePayment = e.target.closest("[data-payment-save]");
    if(savePayment){
      const form = savePayment.form;
      const project = state.projects.find(row => row.id === form.dataset.comparePayment);
      if(!project || ![form.elements.cashBuffer, form.elements.manualCash, form.elements.paymentAmount].every(input => input.reportValidity())) return;
      project.cash = optionalAmount(form.elements.manualCash);
      project.buffer = optionalAmount(form.elements.cashBuffer);
      if(oneOffSelected(form)) project.price = optionalAmount(form.elements.paymentAmount);
      commit(["projects"]);
      showToast("Payment estimate inputs saved");
      return;
    }
    var edit = e.target.closest("[data-project-edit]");
    if(!edit && !e.target.closest("[data-project-cancel]")) return;
    editing = edit ? edit.dataset.projectEdit : null;
    redraw();
    var target = body.querySelector("[data-furnishing] input") || body.querySelector("[data-project-edit]");
    if(target) target.focus();
  });
  body.addEventListener("input", function(e){
    const payment = e.target.closest("[data-compare-payment]");
    if(payment) updatePaymentForm(payment);
    const form = e.target.closest("[data-furnishing]");
    if(form) form.elements.to.setCustomValidity("");
  });
  body.addEventListener("change", function(e){
    if(e.target.matches("[data-furnishing] [name=lineId]")) e.target.form.querySelector("[data-savings-only]").hidden = !!e.target.value;
  });
  body.addEventListener("submit", function(e){
    const comparison = e.target.closest("[data-compare-payment]");
    if(comparison){ e.preventDefault(); showPaymentComparison(comparison); return; }
    var form = e.target.closest("[data-furnishing]");
    if(!form) return;
    e.preventDefault();
    var values = read(form);
    if(!values.name || !form.reportValidity()) return;
    if(values.from && values.to && values.to < values.from){
      form.elements.to.setCustomValidity("End date must follow the start date."); form.elements.to.reportValidity(); return;
    }
    values.splitWithFriends = form.querySelector("#eventSplitWithFriends").checked || hasSharedActivity(state, editing);
    // MO-25: route by where the thing being edited actually lives, not by whether a line is
    // set — a line-less trip edited here used to fall through to the projects branch below,
    // which created a phantom savings event and left the trip itself unedited.
    var existingTrip = editing !== "new" && (state.trips || []).some(function(t){ return t.id === editing; });
    if(values.lineId || existingTrip){
      var event = editing === "new" ? addTrip(state, values, function(){ return genId("trip"); }) : updateTrip(state, editing, values);
      event.purchaseId = values.purchaseId;
      editing = null;
      commit(["trips"]);
      return;
    }
    var projects = state.projects;
    var proj = projects.find(function(p){ return p.id === editing; });
    if(!proj){ proj = { id: genId("project") }; projects.push(proj); }
    var link = (state.purchases || []).concat(state.properties || []).find(function(p){ return p.id === values.purchaseId; });
    values.propertyName = link ? link.what : values.purchaseId ? proj.propertyName : "";
    Object.assign(proj, values);
    editing = null;
    commit(["projects"]);
  });
}
