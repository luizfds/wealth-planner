import { reviewPayments } from "./eventreview.js";
import { eventSharingHtml, eventSharingSummaries, eventSettlementQueueHtml } from "./eventsplits.js";
import { eventBudgetTransactions, hasSharedActivity } from "../calc/eventsplits.js";
import { eventItemsHtml, keepEventItemEditors } from "./eventitems.js";
import { eventBudgetsHeadingHtml, eventEditorHtml, paymentEstimateHtml } from "./furnishing.js";
import { eventBudgetItems, projectSpent } from "../calc/projects.js";
import { state } from "../state.js";
import { escapeAttr } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { keepUi } from "../lib/keepui.js";
import { periodsOf, reserveYearWindowFor } from "../calc/ledger.js";
import { tripRefilePlan, tripSpend, tripStatus, tripLeft, tripPending, tripLineSplit } from "../calc/trips.js";
import { budgetLineItems } from "./expenses-lines.js";

// ---------------- Money → Trips (November 2026; a fold under Transactions since v3.78.0) ----------------
//
// Each trip with its own budget, carved out of the line it's paid from; every purchase on its days asked about
// (calc/trips.js). The page: the line's year shared between its trips, the trips still to come (away first), past
// trips folded, and a form to plan one. A trip's purchases to confirm open in place under it.

// Lines a trip never takes over: housing (every scenario's home block) and a property's costs —
// paid wherever you are, and never what a trip cost.
export function tripProtectedLineIds(){
  var ids = {};
  Object.keys(state.home || {}).forEach(function(k){ (state.home[k] || []).forEach(function(r){ if(r.id) ids[r.id] = true; }); });
  (state.properties || []).forEach(function(p){ (p.expenses || []).forEach(function(e){ if(e.id) ids[e.id] = true; }); });
  return ids;
}
export function tripPlan(trip){ return tripRefilePlan(trip, state.transactions, budgetLineItems(), tripProtectedLineIds()); }
// The purchases on a trip's days still to answer.
export function tripToConfirm(trip){ return tripPending(trip, state.transactions, budgetLineItems(), tripProtectedLineIds()); }

// Session only: which trip is being edited ("new" for the plan form's own), and whose purchases are open to confirm.
export var tripsUi = { editing: "", confirming: "" };

var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function whenText(t, today){
  if(!t.from) return t.month ? MONTHS[Number(t.month.slice(5, 7)) - 1] + " " + t.month.slice(0, 4) + " · dates to set" : "Dates to set";
  var range = t.from === (t.to || t.from) ? fmtDate(t.from) : fmtDate(t.from) + " – " + fmtDate(t.to);
  var st = tripStatus(t, today);
  if(st === "coming"){
    var days = Math.round((Date.parse(t.from) - Date.parse(today)) / 86400000);
    return range + " · in " + days + " day" + (days === 1 ? "" : "s");
  }
  if(st === "away"){
    var day = Math.round((Date.parse(today) - Date.parse(t.from)) / 86400000) + 1, of = Math.round((Date.parse(t.to || t.from) - Date.parse(t.from)) / 86400000) + 1;
    return range + " · day " + day + " of " + of;
  }
  return range;
}
var STATUS = { planning: "Planning", coming: "Coming up", away: "In progress", past: "Done" };
export function defaultTripLine(){
  var l = budgetLineItems().find(function(x){ return /^trips?$|travel|holiday/i.test(x.what || ""); });
  return l ? l.id : "";
}


function confirmListHtml(t, pending, lineName){
  if(!pending.length) return '<p class="ledger-note">Every purchase on these days is answered.</p>';
  return '<div class="trip-confirm" data-trip-confirm-list="' + escapeAttr(t.id) + '">' +
    '<p class="ledger-note">Part of ' + escapeAttr(t.name) + '? "Yes" files it to ' + escapeAttr(lineName[t.lineId] || "the trip's line") + ' and counts it to the trip; "No" leaves it where it is. Bills, rent and property costs aren\'t asked about.</p>' +
    '<ul class="trip-confirm-list">' + pending.map(function(x){
      var label = x.what || lineName[x.linkedExpenseId] || x.category || "A purchase";
      return '<li class="trip-confirm-row"><span class="trip-confirm-what"><b>' + escapeAttr(label) + '</b><small>' + escapeAttr(fmtDate(x.date)) + ' · ' + escapeAttr(lineName[x.linkedExpenseId] || x.category || "no line") + '</small></span>' +
        '<b class="trip-confirm-amt">' + fmtCurrency2.format(Number(x.amount) || 0) + '</b>' +
        '<span class="trip-confirm-acts" role="group" aria-label="' + escapeAttr("Part of " + t.name + ": " + label) + '">' +
          '<button type="button" class="btn btn-sm" data-trip-yes="' + escapeAttr(t.id) + '" data-trip-tx="' + escapeAttr(x.id) + '">Yes, this event</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-trip-no="' + escapeAttr(t.id) + '" data-trip-tx="' + escapeAttr(x.id) + '">No</button>' +
        '</span></li>';
    }).join("") + '</ul>' +
    '<div class="trip-actions"><button type="button" class="btn btn-sm" data-trip-all="' + escapeAttr(t.id) + '">All ' + pending.length + ' belong here</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-trip-confirm="' + escapeAttr(t.id) + '">Done</button></div>' +
  '</div>';
}

function eventMoney(amount){
  return (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
}

function eventFiguresHtml(left, items){
  const planned = items.planned / 100;
  const after = Math.round(left.left * 100 - items.planned) / 100;
  const over = left.budget > 0 && after < 0;
  const label = !left.budget ? "No budget set" : (over ? "Over budget" : "Left in budget") + (planned ? " after planned items" : "");
  const spentWidth = Math.max(0, Math.min(100, left.spent / left.budget * 100));
  const plannedWidth = Math.min(100 - spentWidth, planned / left.budget * 100);
  return '<div class="event-figures' + (over ? ' is-over' : '') + '">' +
    (left.budget ? '<div class="event-balance"><strong>' + eventMoney(Math.abs(after)) + '</strong><span>' + label + '</span></div>' :
      '<p class="event-figure-note">' + label + '</p>') +
    (left.budget ? '<div class="event-progress" aria-hidden="true"><span style="width:' + spentWidth + '%"></span><span style="width:' + plannedWidth + '%"></span></div>' : '') +
    '<dl class="event-breakdown"><div><dt>Spent</dt><dd>' + eventMoney(left.spent) + '</dd></div>' +
    '<div><dt>Still planned</dt><dd>' + eventMoney(planned) + '</dd></div>' +
    (left.budget ? '<div><dt>Budget</dt><dd>' + eventMoney(left.budget) + '</dd></div>' : '') + '</dl>' +
    (left.budget && planned ? '<p class="event-figure-note">' + eventMoney(Math.abs(left.left)) + (left.left < 0 ? ' already over budget' : ' left before planned items') + '</p>' : '') +
    (left.perDay != null && after >= 0 ? '<p class="event-figure-note">' + eventMoney(Math.floor(after / left.daysLeft)) +
      ' a day for ' + left.daysLeft + ' day' + (left.daysLeft === 1 ? '' : 's') + (planned ? ' after planned items' : '') + '</p>' : '') + '</div>';
}

function storeSummary(items){
  const stores=new Map();
  for(const row of [...items.open,...items.covered]){
    const name=row.item.store?.trim();
    if(!name) continue;
    const key=name.toLowerCase();
    if(!stores.has(key)) stores.set(key,{name,paid:0,left:0,deliveries:[]});
    const group=stores.get(key);
    group.paid+=row.paid;
    if(!["wishlist","cancelled"].includes(row.item.stage)) group.left+=row.remaining;
    if(row.item.deliveryDate && !row.item.delivered) group.deliveries.push(row.item.deliveryDate);
  }
  if(!stores.size) return "";
  return '<details class="work-fold"><summary>Stores · '+stores.size+'</summary>'+
    [...stores.values()].map(group=>'<div class="work-row"><span>'+escapeAttr(group.name)+
      (group.deliveries.length?'<small>Next delivery · '+escapeAttr(fmtDate(group.deliveries.sort()[0],{year:true}))+'</small>':'')+
      '</span><b>'+eventMoney(group.paid/100)+' paid<small>'+eventMoney(group.left/100)+' left</small></b></div>').join("")+
    '<small>Items with a store only. Remaining amounts exclude wishlist items.</small></details>';
}

function shoppingList(event,items){
  if(event.archived || !event.items?.length) return "";
  const groups=new Map();
  for(const row of [...items.open,...items.covered]){
    if(row.item.stage==="cancelled") continue;
    const name=row.item.store?.trim() || "Store not set";
    const key=name.toLowerCase();
    if(!groups.has(key)) groups.set(key,{name,rows:[]});
    groups.get(key).rows.push(row);
  }
  if(!groups.size) return "";
  const buttons=[["all","All"],["pay","To pay"],["delivery","Delivery"],["wishlist","Wishlist"]];
  return '<div class="shop-view" hidden><div class="shop-filters" role="group" aria-label="Shopping list filters">'+
    buttons.map(([key,label])=>'<button type="button" class="btn btn-sm" data-shop-filter="'+key+'" aria-pressed="'+(key==="all")+'">'+label+'</button>').join("")+
    '</div><p class="work-note" role="status" data-shop-status></p>'+
    [...groups.values()].map(g=>'<section><h4>'+escapeAttr(g.name)+'</h4>'+g.rows.map(({item,paid,remaining})=>{
      const wish=item.stage==="wishlist";
      const delivery=item.deliveryDate && !item.delivered;
      const pay=remaining>0 && !wish;
      const status=wish?"Wishlist":pay?(paid>0?"Deposit paid":item.stage==="committed"?"Ordered":"Planned"):"Covered";
      const itemId=escapeAttr(item.id);
      return '<div class="shop-row" data-shop-tags="'+[wish?"wishlist":"",pay?"pay":"",delivery?"delivery":""].join(" ")+'">'+
        '<button type="button" class="link-btn" data-shop-edit="'+itemId+'">'+escapeAttr(item.name || "Item")+
        '<small>'+status+(paid?' · '+eventMoney(paid/100)+' paid':'')+
        (delivery?' · Delivery '+escapeAttr(fmtDate(item.deliveryDate,{year:true})):item.delivered?' · Delivered':'')+'</small></button>'+
        (pay?'<button type="button" class="btn btn-sm" data-book-trip="'+escapeAttr(event.id)+'" data-book-item="'+itemId+'">Log payment<small>'+
          eventMoney(remaining/100)+' left</small></button>':wish?'<b>'+eventMoney(remaining/100)+'</b>':'')+'</div>';
    }).join("")+'</section>').join("")+'</div>';
}

function eventCardHtml(event, today, lineName, fromSavings, sharing){
  var status = tripStatus(event, today);
  var transactions = eventBudgetTransactions(state, event);
  var spent = fromSavings ? Math.round(projectSpent(event, transactions) * 100) / 100 : tripSpend(event, transactions);
  var left = tripLeft(event, spent, today);
  const items = eventBudgetItems(event,transactions,spent);
  if(fromSavings) left.perDay = null;
  var funding = fromSavings ? "savings" : lineName[event.lineId] || "a missing budget line";
  var timing = fromSavings ? [event.from && fmtDate(event.from), event.to && event.to !== event.from && fmtDate(event.to)].filter(Boolean).join(" – ") : whenText(event, today);
  var metadata = ['Paid from ' + funding, timing, event.propertyName].filter(Boolean).join(' · ');
  var pending = !fromSavings && status !== "planning" ? tripToConfirm(event) : [];
  var open = !event.archived && !fromSavings && tripsUi.confirming === event.id;
  var id = escapeAttr(event.id), name = escapeAttr(event.name);
  var timingSpend = !fromSavings && event.from
    ? '<p class="trip-note">Before event · ' + fmtCurrency0.format(tripSpend(event, transactions.filter(function(tx){ return tx.date < event.from; }))) +
      ' · During event · ' + fmtCurrency0.format(tripSpend(event, transactions.filter(function(tx){ return tx.date >= event.from && tx.date <= (event.to || event.from); }))) + '</p>'
    : '';
  const shop=shoppingList(event,items);
  return '<li id="event-budget-' + id + '" tabindex="-1" class="trip-row event-budget-card is-' + status + '" data-event-id="' + id + '"' + (fromSavings ? '' : ' data-trip-id="' + id + '"') + '>' +
    '<div class="trip-head"><div class="trip-main"><h3 class="section-title">' + name + '</h3><span>' + escapeAttr(metadata) + '</span></div>' +
    '<span class="trip-status is-' + status + '">' + (event.archived ? "Archived" : STATUS[status]) + '</span></div>' +
    eventFiguresHtml(left,items) +
    '<div class="event-budget-actions">' +
      (event.archived ? '' : '<button type="button" class="btn btn-sm" data-book-trip="' + id + '">Log purchase</button>') +
      '<button type="button" class="btn btn-sm btn-ghost" data-project-edit="' + id + '">Edit budget<span class="visually-hidden"> for ' + name + '</span></button></div>' +
    (shop?'<div class="shop-nav"><button class="btn btn-sm" type="button" data-shop-toggle aria-expanded="false">Shopping list</button>'+
      (event.items.length?'<button class="link-btn" type="button" data-shop-add>+ Add planned item</button>':'')+'</div><template data-shop-template>'+shop+'</template>':'')+
    eventEditorHtml(event) +
    (pending.length ? '<button type="button" class="btn btn-sm trip-confirm-btn" data-trip-confirm="' + id + '" aria-expanded="' + open + '">' + pending.length + ' purchase' + (pending.length === 1 ? '' : 's') + ' on these days to confirm</button>' : '') +
    (open ? confirmListHtml(event, pending, lineName) : '') +
    reviewPayments(event) + storeSummary(items) + eventItemsHtml(event,items,today) +
    '<div class="event-spending-links">' +
      '<button type="button" class="btn btn-sm btn-ghost" data-sv data-sv-trip="' + id + '">Its transactions</button>' +
      (items.unassigned > 0 && (items.open.length || items.covered.length) ? '<small>' + eventMoney(items.unassigned / 100) + ' general spending · included above</small>' : '') + '</div>' + timingSpend +
    (fromSavings && !event.archived ? paymentEstimateHtml(event) : '') + eventSharingHtml(event, sharing) +
    '<div class="event-budget-actions event-manage">' +
      '<button type="button" class="btn btn-sm btn-ghost" data-event-archive="' + id + '">' +
        (event.archived ? 'Restore' : 'Archive') + '<span class="visually-hidden"> ' + name + '</span></button>' +
      (fromSavings || hasSharedActivity(state, event.id) ? '' : '<button type="button" class="btn btn-sm btn-danger" data-trip-del="' + id + '">Remove<span class="visually-hidden"> ' + name + '</span></button>') +
    '</div></li>';
}

// The line's year shared between its trips: one bar, a segment a trip, and what no trip has yet.
function splitHtml(lineId, lineName){
  var line = budgetLineItems().find(function(l){ return l.id === lineId; });
  if(!line) return "";
  var yearly = periodsOf(Number(line.amount) || 0, line.freq).yearly;
  var win = reserveYearWindowFor(line);
  var label = win.label === "this year" ? "Calendar " + win.start.slice(0,4) : win.label;
  var s = tripLineSplit(state.trips, lineId, yearly, win.start, win.end);
  if(!s.trips.length && !(yearly > 0)) return "";
  var segs = s.trips.filter(function(t){ return t.budget > 0; }).map(function(t, i){
    return '<span class="trip-split-seg tone-' + (i % 4) + '" style="flex:' + t.budget + '" title="' + escapeAttr(t.name + " · " + fmtCurrency0.format(t.budget)) + '"></span>';
  }).join("") + (s.unallocated > 0 ? '<span class="trip-split-seg is-free" style="flex:' + s.unallocated + '"></span>' : "");
  return '<div class="trip-split">' +
    '<div class="trip-split-head"><b>' + escapeAttr(lineName[lineId] || "Trips") + '</b><span>' + fmtCurrency0.format(s.yearly) + ' a year · ' + escapeAttr(label) + '</span></div>' +
    (segs ? '<div class="trip-split-bar" role="img" aria-label="' + escapeAttr(fmtCurrency0.format(s.given) + " given to " + s.trips.length + " trips of " + fmtCurrency0.format(s.yearly)) + '">' + segs + '</div>' : '') +
    '<p class="ledger-note">' + (s.trips.length ? 'Split across ' + s.trips.length + ' event' + (s.trips.length === 1 ? '' : 's') + ': ' + fmtCurrency0.format(s.given) + ' · ' : '') +
      (s.unallocated >= 0 ? '<b>' + fmtCurrency0.format(s.unallocated) + ' available for other events</b>' : '<b class="is-over">' + fmtCurrency0.format(-s.unallocated) + ' more than the line has</b> — raise it on Budget, or trim a trip') + '</p>' +
    '<button type="button" class="link-btn work-link" data-go="settings/preferences" data-go-record="yearBasisControl">Change household year</button>' +
  '</div>';
}

export function tripsCardHtml(today){
  today = today || localDateStr();
  var lineName = {};
  budgetLineItems().forEach(function(l){ lineName[l.id] = l.what; });
  var allTrips = state.trips || [];
  var trips = allTrips.filter(t => !t.archived);
  var order = { away: 0, coming: 1, planning: 2, past: 3 };
  trips.sort(function(a, b){
    var sa = tripStatus(a, today), sb = tripStatus(b, today);
    if(sa !== sb) return order[sa] - order[sb];
    var da = a.from || (a.month ? a.month + "-01" : "9999"), db = b.from || (b.month ? b.month + "-01" : "9999");
    return sa === "past" ? (da < db ? 1 : -1) : (da < db ? -1 : da > db ? 1 : 0);
  });
  var now = trips.filter(function(t){ return tripStatus(t, today) !== "past"; });
  var past = trips.filter(function(t){ return tripStatus(t, today) === "past"; });
  var lines = [];
  allTrips.forEach(function(t){ if(t.lineId && lines.indexOf(t.lineId) === -1) lines.push(t.lineId); });
  if(!lines.length && defaultTripLine()) lines.push(defaultTripLine());
  var pastSpent = past.reduce(function(s, t){ return s + tripSpend(t, eventBudgetTransactions(state, t)); }, 0);
  var allProjects = state.projects || [];
  var projects = allProjects.filter(event => !event.archived);
  var events = allProjects.concat(allTrips);
  var archived = events.filter(event => event.archived);
  var sharing = eventSharingSummaries(events);
  return eventBudgetsHeadingHtml() + eventSettlementQueueHtml(events, sharing) +
    (!now.length && !past.length && !projects.length ? '<p class="ledger-note">Add a budget for an event you’re saving or spending for.</p>' : '') +
    '<ul class="trip-list">' + projects.map(function(event){ return eventCardHtml(event, today, lineName, true, sharing.get(event.id)); }).join("") +
    now.map(function(event){ return eventCardHtml(event, today, lineName, false, sharing.get(event.id)); }).join("") + '</ul>' +
    (allTrips.length ? lines.map(line => splitHtml(line,lineName)).join("") : '') +
    (past.length ? '<details class="trip-past"><summary><b>Past events</b><span>' + past.length + ' · ' + fmtCurrency0.format(pastSpent) + ' spent</span></summary><ul class="trip-list">' + past.map(function(t){ return eventCardHtml(t,today,lineName,false,sharing.get(t.id)); }).join("") + '</ul></details>' : '') +
    (archived.length ? '<details class="trip-past" data-archived-events><summary><b>Archived events</b><span>' + archived.length +
      '</span></summary><ul class="trip-list">' + archived.map(event => eventCardHtml(event, today, lineName, !event.lineId, sharing.get(event.id))).join("") + '</ul></details>' : '');

}

export function renderTrips(){ return keepUi(drawTrips); }
function drawTrips(){
  var el = typeof document !== "undefined" && document.getElementById("tripsBody");
  if(!el) return;
  keepEventItemEditors(el, () => { el.innerHTML = tripsCardHtml(); });

}
