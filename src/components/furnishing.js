import { state, commit, genId } from "../state.js";
import { escapeAttr } from "../lib/html.js";
import { fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { accountForecast, supportsDailyForecast } from "../calc/dailyforecast.js";
import { compareProjectPaymentDates, projectPaymentOptions, projectWithPaymentDate } from "../calc/liquidity.js";
import { liquidityInputs } from "./dashboard.js";
import { furnishingDecision } from "../calc/furnishing.js";
import { availableEventBudgets, eventItem, projectSpent } from "../calc/projects.js";
import { eventBudgetTransactions, hasSharedActivity } from "../calc/eventsplits.js";
import { switchHtml } from "../lib/field.js";

import { addTrip, updateTrip } from "../calc/trips.js";
import { budgetLineOptgroupsHtml, transactionAccount } from "./expenses.js";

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
    (p.id && !p.lineId ? '<p>Paid from savings</p>' : '<label class="field-label">Paid from<select class="field-control" name="lineId">' + (p.id ? "" : '<option value="">Savings</option>') + budgetLineOptgroupsHtml(p.lineId || "") + '</select></label>') +
    '</div>' + switchHtml({ id:"eventSplitWithFriends", label:"Split with friends", checked:p.splitWithFriends === true,
      sub:sharingInUse ? "This event has saved splits or repayments." : "Add people, share purchases and track repayments.",
      attrs:sharingInUse ? { disabled:"disabled" } : undefined }) +
    '<details><summary>Dates and property</summary><div class="trip-form-grid">' +
    field("from","Starts",p.from,"date","") + field("to","Ends",p.to,"date","") +
    '<label class="field-label">Linked property<select class="field-control" name="purchaseId"><option value="">None</option>' + options(links, p.purchaseId) + '</select></label>' +
    field("month","Forecast month for the rest",p.month,"month","") + '</div></details><details data-savings-only' + (p.lineId ? " hidden" : "") + '><summary>Spending and purchase estimate</summary><div class="trip-form-grid">' +
    field("spent","Already spent outside linked transactions ($)",p.spent,"number",'min="0" step="0.01"') +
    field("cash","Expected cash after settlement before this purchase ($)",p.cash,"number",'step="0.01"') +
    field("buffer","Cash buffer to keep ($)",p.buffer,"number",'min="0" step="0.01"') +
    field("price","Try a purchase ($)",p.price,"number",'min="0" step="0.01"') +
    '</div><p role="status"></p></details><button class="btn" type="submit">Save budget</button> <button class="btn" type="button" data-project-cancel>Cancel</button></form>';
}
function decision(p){
  if(p.cash == null || p.buffer == null || p.budget == null) return "";
  var d = furnishingDecision(p.budget, projectSpent(p,eventBudgetTransactions(state, p)), p.cash,p.buffer,p.price || 0);
  return money(d.available) + " available before settlement." + (p.price == null ? "" : " Cash after buying: " + money(d.after) + ", " +
    money(Math.abs(d.bufferMargin)) + (d.bufferMargin < 0 ? " below" : " above") + " your buffer.");
}
function read(form){
  var data = Object.fromEntries(new FormData(form));
  ["budget","spent","cash","buffer","price"].forEach(function(k){ data[k] = data[k] === "" ? null : Number(data[k]); });
  data.name = data.name.trim();
  return data;
}
export function eventEditorHtml(event){ return editing === event.id ? editor(event) : ""; }

export function paymentEstimateHtml(event){
  var estimate = decision(event);
  const choices = projectPaymentOptions(event, eventBudgetTransactions(state, event));
  const comparison = choices.length ? '<details><summary>Compare payment dates</summary><form data-compare-payment="' + escapeAttr(event.id) + '">' +
    '<p class="trip-note">Compares month-end cash, including settlement. Assign a payment account to also compare its daily balance.</p>' +
    '<label class="field-label">Payment<select class="field-control" name="paymentItem">' + options(choices.map(choice =>
      ({ id:choice.id, name:choice.name + " · " + money(choice.amount) })), choices[0].id) + '</select></label>' +
    '<div class="trip-form-grid">' + field("firstDate", "First payment date", localDateStr(), "date", "required") +
    field("secondDate", "Second payment date", "", "date", "required") + '</div>' +
    '<div class="app-dialog-actions"><button class="btn btn-sm btn-primary" type="submit">Compare dates</button></div>' +
    '<div data-payment-comparison aria-live="polite"></div></form></details>' : "";
  return (estimate ? '<details><summary>Can I buy this now?</summary><p class="trip-note">' + estimate + '</p></details>' : "") + comparison;
}

function showPaymentComparison(form){
  const result = form.querySelector("[data-payment-comparison]");
  const project = state.projects.find(row => row.id === form.dataset.comparePayment);
  const months = monthlyCashFlowForecast(12).months;
  const inputs = liquidityInputs(months, 0);
  if(inputs.startCash == null){ result.textContent = "Record a cash or offset balance to compare these dates."; return; }
  const dates = [form.elements.firstDate.value, form.elements.secondDate.value];
  const comparison = compareProjectPaymentDates(inputs, project?.id, form.elements.paymentItem.value, dates);
  if(!comparison){ result.textContent = "Choose two dates from today within the 12-month forecast."; return; }
  const reserve = project.buffer ?? inputs.reserveTarget;
  const itemId = form.elements.paymentItem.value;
  const fundingId = eventItem(project, itemId)?.paymentAccountId;
  const account = fundingId && (state.accounts || []).find(row => row.id === fundingId && supportsDailyForecast(row));
  const sameMonth = dates[0].slice(0,7) === dates[1].slice(0,7);
  const missing = [...new Set(comparison.flatMap(row => row.missing))];
  result.innerHTML = (sameMonth ? '<p class="trip-note">Both dates fall in the same forecast month. Month-end cash is the same.</p>' : "") +
    '<div class="trip-form-grid">' + comparison.map(row => {
      const when = row.lowest.now ? "today" : fmtDate(row.lowest.year + "-" + String(row.lowest.month).padStart(2,"0") + "-01", {year:true}).slice(2);
      const buffer = reserve > 0 ? '<small>' + (row.lowest.balance < reserve
        ? money(reserve - row.lowest.balance) + " below the " + money(reserve) + " buffer"
        : "At or above the " + money(reserve) + " buffer") + '</small>' : "";
      const accountView = account ? accountForecast({ ...state, projects: state.projects.map(item => item === project ?
        projectWithPaymentDate(item, itemId, row.date) : item) }, account, inputs.today, 90, { accountOf: transactionAccount }) : null;
      const day = accountView?.points.find(point => point.date === row.date);
      const daily = day ? '<br>' + escapeAttr(account.name) + ' on payment day ' + money(day.balance) +
        '<br>Lowest in that account ' + money(accountView.lowest.balance) : account ?
        '<br><small>Daily forecast needs a recorded balance and a date within 90 days.</small>' : '';
      return '<div class="event-share-balance"><div><b>' + escapeAttr(fmtDate(row.date, {year:true})) + '</b><br>Month-end cash ' + money(row.atPayment) +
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
    var edit = e.target.closest("[data-project-edit]");
    if(!edit && !e.target.closest("[data-project-cancel]")) return;
    editing = edit ? edit.dataset.projectEdit : null;
    redraw();
    var target = body.querySelector("[data-furnishing] input") || body.querySelector("[data-project-edit]");
    if(target) target.focus();
  });
  body.addEventListener("input", function(e){
    e.target.closest("[data-compare-payment]")?.querySelector("[data-payment-comparison]").replaceChildren();
    var form = e.target.closest("[data-furnishing]");
    if(form) form.elements.to.setCustomValidity("");
    if(form) form.querySelector('[role="status"]').textContent = decision(Object.assign(read(form), {id:editing}));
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
    if(values.lineId){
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
