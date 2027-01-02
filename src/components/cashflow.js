import { eventBudget } from "../calc/projects.js";
import { iconSvg } from "../lib/caticons.js";
import { stackBarHtml } from "../lib/bars.js";
import { budgetPlanData } from "../calc/budgetplan.js";
import { state } from "../state.js";
import { filterChoices } from "../calc/cashflowlist.js";
import { incomeTargets } from "../calc/received.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { listToolbarHtml, listActionsHtml } from "../lib/listtoolbar.js";
import { usualCardSource } from "../calc/bills.js";
import { emptyFilter, filterActive, effectiveFilter, viewMatching, describeFilter } from "../calc/txviews.js";

// ---------------- Cash flow → Spending: the unified list's controls (v3.59.0) ----------------
// components/expenses-transactions.js renders the list (its spending rows are the editable ones it always had);
// this owns what sits around them — the filters, the in/transfer rows, the bulk-edit bar, the
// transfer form and the split editor — and the session state each needs.
// v3.168.0: trip, an amount range and dates too, and the lot can be saved as a view (calc/txviews.js).
export var txFilters = emptyFilter();
export var txViewForm = { open: false };
export var txSelect = { on: false, picked: {} };
export var transferForm = { open: false };
export var splitEditing = { idx: null, parts: [] };
export function resetTxFilters(){ Object.assign(txFilters, emptyFilter()); txViewForm.open = false; }
export function txFiltersActive(){ return filterActive(txFilters); }
// The filters as the list applies them — a trip becomes its dates.
export function currentTxFilter(){ return effectiveFilter(txFilters); }

function selectHtml(key, label, values, current, labelOf){
  return '<label class="cf-filter"><span>' + label + '</span><select class="field-control" data-cf-filter="' + key + '" aria-label="Filter by ' + label.toLowerCase() + '">' +
    '<option value="">All</option>' + values.map(function(v){ return '<option value="' + escapeAttr(v) + '"' + (v === current ? " selected" : "") + '>' + escapeAttr(labelOf ? labelOf(v) : v) + '</option>'; }).join("") +
    (current && values.indexOf(current) === -1 ? '<option value="' + escapeAttr(current) + '" selected>' + escapeAttr(labelOf ? labelOf(current) : current) + '</option>' : '') + '</select></label>';
}
// A filter value's label: a budget line's or income target's name rather than its id.
export function lineLabeler(lines){
  var names = {};
  (lines || []).forEach(function(l){ if(l.id) names[l.id] = l.what || "Budget line"; });
  incomeTargets().forEach(function(t){ names[t.key] = t.label; });
  return function(id){ return names[id] || id; };
}

// #306: Search, Filters and tools share the list header. Type, scope and saved views live
// with the other filters; applied filters remain visible when the panel is closed.
export var txFilterPanel = { open: false, search: false };
var FILTER_KEYS = [["account"], ["merchant"], ["category"], ["line"], ["person"], ["trip"], ["min"], ["max"], ["from"], ["to"]];
function tripName(id){ var t = (state.trips || []).concat(state.projects || []).find(function(x){ return x.id === id; }); return t ? t.name || "Event budget" : "A deleted event budget"; }
function inputHtml(key, label, type, value, extra){
  return '<label class="cf-filter"><span>' + label + '</span><input class="field-control" type="' + type + '" data-cf-filter="' + key + '" value="' + escapeAttr(value || "") + '" aria-label="Filter: ' + label.toLowerCase() + '"' + (extra || '') + '></label>';
}
// The saved views as chips over the list; the one you're on is marked. With filters set that aren't a
// view yet, "Save view" names them; on a view, it can be deleted.
export function viewsBarHtml(){
  var views = state.txViews || [];
  var on = viewMatching(views, txFilters);
  var active = filterActive(txFilters);
  if(!views.length && !active) return "";
  var chips = views.map(function(v){
    var cur = on && on.id === v.id;
    return '<button type="button" class="cf-view' + (cur ? " active" : "") + '" aria-pressed="' + !!cur + '" data-cf-view="' + escapeAttr(v.id) + '">' + escapeAttr(v.name) + '</button>';
  }).join("");
  var tail = txViewForm.open
    ? '<span class="cf-view-form"><input class="field-control" type="text" data-cf-view-name maxlength="40" placeholder="Name this view" aria-label="Name for this view">' +
        '<button type="button" class="btn btn-sm" data-cf-view-confirm>Save</button><button type="button" class="btn btn-sm btn-ghost" data-cf-view-cancel>Cancel</button></span>'
    : on ? '<button type="button" class="btn btn-sm btn-danger" data-cf-view-del="' + escapeAttr(on.id) + '">Delete view</button>'
    : active ? '<button type="button" class="btn btn-sm btn-ghost" data-cf-view-save>Save view</button>' : '';
  return '<div class="cf-views" role="group" aria-label="Saved views">' + (views.length ? '<span class="cf-views-k">Views</span>' : '') + chips + tail + '</div>';
}
// November 2026: the period in one row of chips over the list — what the budget's lines took, one-offs (on no line),
// money only moved between your own accounts (not spending — a card repayment), money in — each a filter. Always in
// sight, not inside Filters; one row that scrolls sideways on a phone, so the list still starts in the top half.
// s: calc/cashflowlist.js periodSummary over the period's entries.
var KINDS = [["all", "All", null], ["budget", "On your budget", "budget"], ["property", "Property", "property"], ["oneoff", "One-offs", "oneoff"], ["transfer", "Moved, not spent", "moved"], ["in", "Money in", "in"]];
export function kindChipsHtml(s){
  s = s || { counts: {} };
  var counts = s.counts || {};
  // Property only when there is some: most households have none, and the row should stay one row.
  return '<div class="cf-kinds" role="group" aria-label="Show" tabindex="-1">' + KINDS.filter(function(k){ return k[0] !== "property" || counts.property || txFilters.direction === "property"; }).map(function(k){
    var on = txFilters.direction === k[0];
    var fig = k[2] ? fmtCurrency0.format(s[k[2]] || 0) : String(counts.all || 0);
    return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + (k[0] === "transfer" ? " is-moved" : "") + '" aria-pressed="' + on + '" data-cf-dir="' + k[0] + '">' + k[1] + ' <span>' + fig + '</span></button>';
  }).join("") + '</div>';
}
export function filterBarHtml(entries, lines, options){
  var opts = options || {};
  var ch = filterChoices(entries);
  var labelOf = lineLabeler(lines);
  var on = FILTER_KEYS.filter(function(k){ return txFilters[k[0]]; });
  var chips = on.length ? on.map(function(k){
    var d = describeFilter(k[0], txFilters[k[0]], { lineName: labelOf, tripName: tripName, date: fmtDate });
    return '<button type="button" class="cf-chip" data-cf-chip-clear="' + k[0] + '" aria-label="' + escapeAttr("Remove filter " + d.text) + '">' + (k[0] === "trip" ? iconSvg("calendar",15) + " " : escapeAttr(d.label + d.sep)) + '<b>' + escapeAttr(d.value) + '</b> <span aria-hidden="true">✕</span></button>';
  }).join("") : '';
  if(opts.scopeActive) chips += '<button type="button" class="cf-chip" data-tx-range="month">' + escapeAttr(opts.scopeLabel) + ' ✕</button>';
  if(chips) chips = '<div class="cf-chips">' + chips + '</div>';
  var count = on.length + (opts.scopeActive ? 1 : 0);
  var controls = '<button type="button" class="btn btn-sm btn-ghost record-search-toggle" data-cf-search aria-label="Search transactions" aria-expanded="' + (txFilterPanel.search || !!txFilters.text) + '" aria-controls="cfSearchRow"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg></button>' +
    '<button type="button" class="btn btn-sm btn-ghost cf-more-btn" data-cf-panel aria-expanded="' + txFilterPanel.open + '" aria-controls="cfFilterRow">Filters' + (count ? ' (' + count + ')' : '') + '</button>' +
    listActionsHtml('Transaction tools', '<button type="button" class="btn btn-sm btn-ghost" data-cf-select aria-pressed="' + txSelect.on + '">' + (txSelect.on ? 'Done selecting' : 'Select transactions') + '</button><button type="button" class="btn btn-sm btn-ghost" data-cf-transfer>+ Transfer</button><button type="button" class="btn btn-sm btn-ghost" data-cf-import>Import a statement</button>' + txViewToggleHtml());
  return '<div class="cf-filters">' +
    listToolbarHtml(opts.dateLabel || 'Transactions', opts.total || fmtCurrency0.format(0), controls, 'totalTransactionsAmount', { totalLabel: 'Spending' }) +
    '<div id="cfSearchRow" class="record-search-row"' + (txFilterPanel.search || txFilters.text ? '' : ' hidden') + '><input type="search" class="field-control cf-search-input" data-cf-filter="text" value="' + escapeAttr(txFilters.text) + '" placeholder="Merchant, amount, date or account" aria-label="Search transactions"></div>' +
    (txFilterPanel.open ? '<div class="record-filter-panel" id="cfFilterRow">' +
      '<div class="record-filter-heading"><b>Filters</b><button type="button" class="btn btn-sm" data-cf-panel>Done</button></div>' +
      '<div class="record-filter-choices">' + (opts.scopeHtml || '') + '</div>' +
      viewsBarHtml() + '<div class="cf-filter-row">' +
      selectHtml("account", "Account", ch.accounts, txFilters.account) +
      selectHtml("category", "Category", ch.categories, txFilters.category) +
      selectHtml("line", "Line", ch.lines, txFilters.line, labelOf) +
      (ch.people.length ? selectHtml("person", "Person", ch.people, txFilters.person) : '') +
      // A trip filters by its dates, so one still being planned (no dates yet) isn't offered.
      ((state.trips || []).concat(state.projects || []).length ? selectHtml("trip", "Event budget", (state.trips || []).concat(state.projects || []).map(function(t){ return t.id; }), txFilters.trip, tripName) : '') +
      inputHtml("min", "Amount from", "number", txFilters.min, ' min="0" step="0.01" inputmode="decimal"') +
      inputHtml("max", "Amount up to", "number", txFilters.max, ' min="0" step="0.01" inputmode="decimal"') +
      inputHtml("from", "Date from", "date", txFilters.from) +
      inputHtml("to", "Date to", "date", txFilters.to) +
    '</div></div>' : '') + (opts.kinds && !txSelect.on && !txFiltersActive() ?
      '<div class="transaction-quick">'+opts.kinds+'<button type="button" class="btn btn-sm" data-cf-select>Select</button></div>' :
      opts.kinds || '') + chips +
    (txFiltersActive() || opts.scopeActive ? '<button type="button" class="btn btn-sm btn-ghost" data-cf-clear>Clear filters</button>' : '') +
    (txSelect.on ? '<button type="button" class="btn btn-sm" data-cf-select>Done selecting</button>' : txFiltersActive() ? '<button type="button" class="btn btn-sm btn-ghost" data-cf-select>Bulk edit results</button>' : '') +
  '</div>';
}

// The totals line, and under it what came in as one bar (pictures before words): what went out, then what's left. Both
// are named with their figures in the line just above, so it has no legend — the list stays in the top half (the
// records-before-tools rule; a legend by category pushed the first record past it).
export function totalsLineHtml(t, count, entries){
  var parts = [{ label: "Out", value: t.out, tone: "in" }];
  if(t.net > 0 && t.in > 0) parts.push({ label: "Left", value: t.net, tone: "good" });
  var bar = entries && t.in > 0 ? stackBarHtml(parts, { label: "Money in this period", total: Math.max(t.in, t.out), legend: false }) : "";
  return '<p class="cf-totals"><span>In <b class="in">' + fmtCurrency0.format(t.in) + '</b></span><span>Out <b>' + fmtCurrency0.format(t.out) + '</b></span>' +
    '<span>Net <b class="' + (t.net >= 0 ? "in" : "out") + '">' + (t.net < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(t.net)) + '</b></span><span class="cf-count">' + count + ' entr' + (count === 1 ? "y" : "ies") + '</span></p>' + bar;
}

var BIN = '<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10"/></svg>';
// v3.138.0: the list reads by day — a header per date, so the rows under it needn't repeat it.
// "Today" and "Yesterday" by name; the year only when it isn't this one.
export function dayHeaderHtml(date, today){
  today = today || localDateStr();
  var y = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  var d = new Date(date + "T00:00:00");
  var label = date === today ? "Today" : date === y ? "Yesterday" :
    d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" }).replace(",", "");
  return '<h3 class="cf-day">' + escapeAttr(label) + '</h3>';
}
export function inRowHtml(e){
  return '<div class="m-row cf-row cf-in"><div class="m-row-summary cf-row-summary">' +
    '<span class="cf-kind in" aria-hidden="true">↓</span>' +
    '<div class="cf-row-main"><div class="m-row-name">' + escapeAttr(e.label) + '</div><div class="m-row-sub">' + (e.account ? escapeAttr(e.account) + ' · ' : '') + 'money in</div></div>' +
    '<div class="m-row-amt cf-amt in">+' + fmtCurrency2.format(e.amount) + '</div>' +
    '<button type="button" class="btn btn-danger btn-sm cf-row-del" data-cf-del-in="' + escapeAttr(e.ref) + '" aria-label="Delete this money-in record" title="Delete">' + BIN + '</button></div></div>';
}
export function transferRowHtml(e){
  if(e.repayment){
    var event = eventBudget(state, e.project);
    return '<div class="m-row cf-row cf-transfer"><div class="m-row-summary cf-row-summary">' +
      '<span class="cf-kind transfer" aria-hidden="true">⇄</span><div class="cf-row-main"><div class="m-row-name">' +
      escapeAttr(e.label) + '</div><div class="m-row-sub">' + escapeAttr(e.account || e.toAccount) +
      ' <span class="event-tag">' + escapeAttr(event ? event.name + " · Repayment" : "Event repayment") + '</span></div></div>' +
      '<div class="m-row-amt cf-amt">' + (e.repaymentOut ? "−" : "+") + fmtCurrency2.format(e.amount) + '</div></div></div>';
  }
  return '<div class="m-row cf-row cf-transfer"><div class="m-row-summary cf-row-summary">' +
    '<span class="cf-kind transfer" aria-hidden="true">⇄</span>' +
    '<div class="cf-row-main"><div class="m-row-name">' + escapeAttr(e.label) + '</div><div class="m-row-sub">' + escapeAttr(e.account || "?") + ' → ' + escapeAttr(e.toAccount || "?") + ' · <span class="cf-moved">moved, not spent</span></div></div>' +
    '<div class="m-row-amt cf-amt">' + fmtCurrency2.format(e.amount) + '</div>' +
    '<button type="button" class="btn btn-danger btn-sm cf-row-del" data-cf-del-transfer="' + escapeAttr(e.ref) + '" aria-label="Delete this transfer" title="Delete">' + BIN + '</button></div></div>';
}
// A checkbox in front of a spending row while selecting.
export function selectBoxHtml(idx){
  return '<label class="cf-pick"><input type="checkbox" data-cf-pick="' + idx + '"' + (txSelect.picked[idx] ? " checked" : "") + ' aria-label="Select this transaction"></label>';
}

export function bulkBarHtml(lineOptionsHtml, accountOptionsHtml, eventOptionsHtml = ""){
  var n = Object.keys(txSelect.picked).filter(function(k){ return txSelect.picked[k]; }).length;
  return '<div class="cf-bulk" role="region" aria-label="Edit selected transactions"><b>' + n + ' selected</b>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-cf-pick-all>Select all shown</button>' +
    '<label class="cf-filter"><span>Budget line</span><select class="field-control" data-cf-bulk="line"' + (n ? "" : " disabled") + '><option value="__keep">— keep —</option>' + lineOptionsHtml + '</select></label>' +
    (eventOptionsHtml ? '<label class="cf-filter"><span id="cfBulkEventLabel">Event budget</span><select class="field-control" aria-labelledby="cfBulkEventLabel" data-cf-bulk="event"' + (n ? "" : " disabled") + '><option value="__keep">— keep —</option>' + eventOptionsHtml + '</select></label>' : '') +
    '<label class="cf-filter"><span>Account</span><select class="field-control" data-cf-bulk="account"' + (n ? "" : " disabled") + '><option value="__keep">— keep —</option>' + accountOptionsHtml + '</select></label>' +
    '<label class="cf-filter"><span>Counts as</span><select class="field-control" data-cf-bulk="class"' + (n ? "" : " disabled") + '><option value="__keep">— keep —</option><option value="">As its line</option><option value="Needs">Essential</option><option value="Wants">Lifestyle</option></select></label>' +
    '<button type="button" class="btn btn-sm btn-primary" data-cf-bulk-apply' + (n ? "" : " disabled") + '>Apply</button>' +
    '<button type="button" class="btn btn-sm btn-danger cf-danger" data-cf-bulk-delete' + (n ? "" : " disabled") + '>Delete</button></div>' +
    (n ? '<button type="button" class="btn btn-sm selection-return" data-edit-picked>Edit ' + n + ' selected ↑</button>' : '');
}

// transferForm.preset (v3.141.0): { from, to, amount, what } to open it filled in — "Pay a card".
// v3.144.0: the accounts grouped by kind, so an offset and the loan it sits against — which often
// share most of a name — can't be mistaken for each other in one long list.
var TF_GROUPS = [["Everyday & savings", { everyday: 1, savings: 1 }], ["Offsets", { offset: 1 }], ["Credit cards", { credit: 1 }], ["Loans", { loan: 1 }]];
export function transferAccountOptionsHtml(accounts, sel){
  var opt = function(a){ return '<option value="' + escapeAttr(a.name) + '"' + (a.name === sel ? " selected" : "") + '>' + escapeAttr(a.name) + '</option>'; };
  var list = accounts || [], used = {};
  var html = TF_GROUPS.map(function(g){
    var rows = list.filter(function(a){ return g[1][a.type]; });
    rows.forEach(function(a){ used[a.name] = 1; });
    return rows.length ? '<optgroup label="' + g[0] + '">' + rows.map(opt).join("") + '</optgroup>' : "";
  }).join("");
  var rest = list.filter(function(a){ return !used[a.name]; });
  return html + (rest.length ? '<optgroup label="Other">' + rest.map(opt).join("") + '</optgroup>' : "");
}
// A word under the form when a card repayment's From looks wrong: a loan or another card (it reads
// as borrowing more), or not the account the card is paid from by direct debit.
export function transferHint(from, to, accounts, transfers){
  var byName = {}; (accounts || []).forEach(function(a){ byName[a.name] = a; });
  var f = byName[from], t = byName[to];
  if(!f || !t || t.type !== "credit" || from === to) return "";
  var usual = usualCardSource(t, accounts, transfers);
  var tail = usual && usual !== from ? " " + to + " is usually paid from " + usual + "." : "";
  if(f.type === "loan") return "That's a loan — paying the card from it adds to what's owed on the loan." + tail;
  if(f.type === "credit") return "That's another card — paying one card with another just moves the debt." + tail;
  if(t.autoPayFrom && t.autoPayFrom !== from) return to + " is paid by direct debit from " + t.autoPayFrom + ".";
  return "";
}

export function transferFormHtml(today){
  today = today || localDateStr();
  var pre = transferForm.preset || {};
  var accts = function(sel){ return transferAccountOptionsHtml(state.accounts, sel); };
  var hint = pre.from && pre.to ? transferHint(pre.from, pre.to, state.accounts, state.transfers) : "";
  return '<div class="cf-transfer-form" role="group" aria-label="New transfer"><b>Move money between your accounts</b>' +
    '<p class="ledger-note" style="margin:0">Not spending — paying off a card, topping up savings or an offset. It doesn\'t count in any budget total.</p>' +
    '<div class="cf-tf-grid">' +
      '<label class="cf-filter"><span>From</span><select class="field-control" data-tf="from">' + accts(pre.from) + '</select></label>' +
      '<label class="cf-filter"><span>To</span><select class="field-control" data-tf="to">' + accts(pre.to) + '</select></label>' +
      '<label class="cf-filter"><span>Amount $</span><input class="field-control" type="number" step="0.01" min="0" data-tf="amount" aria-label="Transfer amount" value="' + (pre.amount > 0 ? pre.amount : "") + '"></label>' +
      '<label class="cf-filter"><span>Date</span><input class="field-control" type="date" data-tf="date" value="' + today + '"></label>' +
      '<label class="cf-filter cf-tf-wide"><span>Note <small>(optional)</small></span><input class="field-control" type="text" data-tf="what" placeholder="e.g. Card repayment" value="' + escapeAttr(pre.what || "") + '"></label>' +
    '</div>' +
    '<p class="cf-tf-hint" data-tf-hint' + (hint ? '' : ' hidden') + '>' + escapeAttr(hint) + '</p>' +
    '<label class="cf-tf-check"><input type="checkbox" data-tf="balances" checked> Also move the two balances (where each account has one)</label>' +
    '<div class="cf-tf-actions"><button type="button" class="btn btn-sm btn-primary" data-tf-save>Save transfer</button><button type="button" class="btn btn-sm btn-ghost" data-tf-cancel>Cancel</button></div></div>';
}

// The split editor under a spending row: one line per part, and what's left to place.
export function splitEditorHtml(t, idx, lineOptionsFor){
  var total = Number(t.amount) || 0;
  var parts = splitEditing.parts;
  var placed = parts.reduce(function(s, p){ return s + (Number(p.amount) || 0); }, 0);
  var left = Math.round((total - placed) * 100) / 100;
  return '<div class="cf-split" data-cf-split-for="' + idx + '"><b>Split ' + fmtCurrency2.format(total) + ' across budget lines</b>' +
    parts.map(function(p, i){
      return '<div class="cf-split-row"><select class="field-control" data-cf-split-line="' + i + '" aria-label="Part ' + (i + 1) + ' budget line">' + lineOptionsFor(p.linkedExpenseId) + '</select>' +
        '<input class="field-control" type="number" step="0.01" data-cf-split-amt="' + i + '" value="' + (p.amount !== "" && p.amount != null ? p.amount : "") + '" aria-label="Part ' + (i + 1) + ' amount">' +
        (parts.length > 2 ? '<button type="button" class="btn btn-danger btn-sm" data-cf-split-del="' + i + '" aria-label="Remove part ' + (i + 1) + '">✕</button>' : '<span></span>') + '</div>';
    }).join("") +
    '<div class="planning-actions"><button type="button" class="btn btn-sm" data-split-even>Split equally</button>'+
      (parts.length===2?'<label>First part (%)<input class="field-control" type="number" min=".01" max="99.99" step=".01" data-first-percent value="50"></label><button type="button" class="btn btn-sm" data-split-percent>Apply percentage</button>':"")+'</div>'+
    '<div class="cf-split-foot"><button type="button" class="btn btn-sm btn-ghost" data-cf-split-add>+ Part</button>' +
      '<span class="cf-split-left' + (Math.abs(left) >= 0.01 ? " warn" : "") + '">' + (Math.abs(left) < 0.01 ? "All placed" : fmtCurrency2.format(Math.abs(left)) + (left > 0 ? " left to place" : " too much")) + '</span>' +
      '<button type="button" class="btn btn-sm btn-primary" data-cf-split-save' + (Math.abs(left) >= 0.01 ? " disabled" : "") + '>Save split</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-cf-split-cancel>Cancel</button></div></div>';
}

// ---------------- Cash flow → Budget: the month, planned (v3.59.0) ----------------
// Income and spending used to be planned on two different pages, and the only place they met was a
// single "monthly cash" figure in the header. This lays the plan out as one statement: each income
// line in, each spending group out, with what's left running down the right — so "where does the
// surplus go" is answered line by line. opts: { income: [{label, monthly}], groups: [{label, monthly}],
// other: number (costs not in a group, e.g. investment loan repayments), net: number }.
export function budgetPlanHtml(opts){
  var data = budgetPlanData(opts);
  var signed = function(v){ return (v < 0 ? "−" : "+") + fmtCurrency0.format(Math.abs(v)); };
  var rows = function(list, cls){ return list.map(function(r){
    return '<div class="bp-row ' + (cls || '') + '"><span>' + escapeAttr(r.label) + '</span><b>' + signed(r.amount) + '</b><em class="' + (r.balance < 0 ? 'neg' : '') + '">' + (r.balance < 0 ? '−' : '') + fmtCurrency0.format(Math.abs(r.balance)) + '</em></div>';
  }).join(''); };
  var head = '<div class="bp-head"><span></span><span>Per month</span><span>Running balance</span></div>';
  var note = '<p class="bp-explain">Running balance means the balance after each item is included. Each income row adds to the previous one; spending takes it away.</p>';
  var total = function(label, v){ return '<div class="bp-row bp-total"><span>' + label + '</span><b></b><em class="' + (v < 0 ? 'neg' : 'pos') + '">' + (v < 0 ? '−' : '') + fmtCurrency0.format(Math.abs(v)) + '</em></div>'; };
  var annualLabel = 'Once a year, averaged over twelve months';
  if(opts.summary){
    var metric = function(label, value){ return '<div><span>' + label + '</span><b>' + (value < 0 ? '−' : '') + fmtCurrency0.format(Math.abs(value)) + '</b></div>'; };
    var fold = function(label, amount, list, cls){ return '<details class="bp-fold" data-bp-section="' + escapeAttr(label) + '"><summary><span>' + label + '</span><b>' + signed(amount) + '</b></summary>' + head + rows(list,cls) + '</details>'; };
    // Where money in goes, as one bar (the owner: pictures before words): each kind of spending, then what's left.
    var where = stackBarHtml(data.out.map(function(r){ return { label: r.label, value: -r.amount }; })
      .concat(data.normal > 0 ? [{ label: "Left over", value: data.normal, tone: "good" }] : []),
      { label: "Where a normal month's money in goes", total: Math.max(data.moneyIn, data.moneyOut) });
    return '<div class="bp-overview" aria-label="A normal month">' + metric('Money in',data.moneyIn) + metric('Money out',data.moneyOut) + metric('Left over',data.normal) + '</div>' +
      where +
      '<p class="bp-explain help">A normal month, after tax. Open a section for the figures and running balance.</p>' +
      fold('Money in',data.moneyIn,data.income,'in') + fold('Money out',-data.moneyOut,data.out,'') +
      (data.annual.length ? fold(annualLabel,data.average-data.normal,data.annual,'in') + '<p class="bp-average"><span class="home-chip">Across the year <b>' + signed(data.average) + '/mo</b></span> <span class="help">Including annual income and tax adjustments. These amounts do not arrive every month.</span></p>' : '') +
      note.replace('class="bp-explain"', 'class="bp-explain help"');
  }
  var html = note + head + '<div class="bp-sec">Money in</div>' + rows(data.income,'in') + '<div class="bp-sec">Money out</div>' + rows(data.out,'');
  if(!data.annual.length) return html + total('Left over each month',data.average);
  return html + total('Left over in a normal month',data.normal) + '<div class="bp-sec">' + annualLabel + '</div>' + rows(data.annual,'in') + total('Left over a month across the year',data.average);
}

// ---------------- Cash flow → Bills (v3.60.0) ----------------
// The selected month as a calendar (Monday first), each day with its bills — ticked when paid,
// red when past and unpaid — and the same list underneath, which is what a phone mostly reads.
var CAL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// November 2026: what's still to pay first; the list or the calendar (with a key), one at a time; a card's bills one
// folded row. Spending budgets left (they're Budget's), and Stopped? asks in the Budget inbox (calc/tidyinbox.js).
export var billsView = { view: "list" };
export function billsCalendarHtml(data, ym, today, opts){
  opts = opts || {};
  today = today || localDateStr();
  var view = (opts.view || billsView.view) === "calendar" ? "calendar" : "list";
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  var mon = CAL_MONTHS[m - 1];
  function short(iso){ return Number(iso.slice(8, 10)) + ' ' + CAL_MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3); }
  function st(b){ return b.paid ? "paid" : b.dismissed ? "dismissed" : b.overdue ? "overdue" : ""; }
  const partial = b => !b.paid && b.paidAmount > 0;
  const dueAmount = b => b.remaining ?? b.amount;
  const billFigure = b => b.paid ? b.paidAmount ?? b.amount : dueAmount(b);
  const billMoney = n => (Number.isInteger(n) ? fmtCurrency0 : fmtCurrency2).format(n);
  var pays = data.cardPayments || [];
  var payOn = {};
  pays.forEach(function(p){ (payOn[p.date] = payOn[p.date] || []).push(p); });
  // v3.196.0: automatic payments between your own accounts — paid once confirmed (or a transfer matches).
  var autos = data.autoPays || [], autoOn = {};
  function apSt(p){ return p.status === "paid" ? "paid" : p.status === "due" ? "overdue" : p.status === "skipped" ? "skipped" : ""; }
  autos.forEach(function(p){ (autoOn[p.date] = autoOn[p.date] || []).push(p); });
  var first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
  var lead = (first.getDay() + 6) % 7;
  var cells = [];
  for(var i = 0; i < lead; i++) cells.push('<div class="bc-cell is-blank" aria-hidden="true"></div>');
  for(var d = 1; d <= daysIn; d++){
    var key = ym + "-" + String(d).padStart(2, "0");
    // The card repayment first: it's the money actually leaving the bank that day.
    var chips = (payOn[key] || []).map(function(p){ return { what: p.card + " payment", amount: p.amount, cls: "card-pay " + st(p), title: p.card + " payment " + fmtCurrency0.format(p.amount) + (p.confirmed ? " — confirmed statement" : "") + (p.assumed ? " — paid by direct debit from " + p.autoPayFrom + " (not logged)" : p.paid ? " — paid" : p.logged > 0 ? " — part-paid, " + fmtCurrency0.format(p.logged) + " logged" : p.overdue ? " — not logged yet" : p.autoPayFrom ? " — by direct debit from " + p.autoPayFrom : "") }; })
      .concat((autoOn[key] || []).map(function(p){ return { what: p.what, amount: p.amount, cls: "auto-pay " + apSt(p), title: p.what + " " + fmtCurrency0.format(p.amount) + " — automatic, " + p.from + " → " + p.to + (p.status === "paid" ? " — paid" : p.status === "skipped" ? " — skipped" : p.status === "due" ? " — not confirmed yet" : "") }; }))
      .concat((data.days[key] || []).map(function(b){ return { what: b.what, amount: billFigure(b), cls: (b.card ? "on-card " : "") + (b.agent ? "by-agent " : "") + st(b), title: b.what + " " + billMoney(billFigure(b)) + (b.card ? " on the " + b.card + (b.payOn ? ", paid with the " + short(b.payOn) + " repayment" : "") : "") + (b.agent ? " — paid by " + b.agent + " from the rent" : "") + (b.paid ? " — paid" : b.dismissed ? " — reminder dismissed" : partial(b) ? " still due" : b.overdue ? " — not logged yet" : "") }; }));
    cells.push('<div class="bc-cell' + (key === today ? " is-today" : "") + (chips.length ? " has-bills" : "") + '"><span class="bc-day">' + d + '</span>' +
      chips.slice(0, 3).map(function(c){ return '<span class="bc-bill ' + c.cls.trim() + '" title="' + escapeAttr(c.title) + '">' + escapeAttr(c.what) + '</span>'; }).join("") +
      (chips.length > 3 ? '<span class="bc-more">+' + (chips.length - 3) + '</span>' : '') +
      (chips.length ? '<span class="bc-dots" aria-hidden="true">' + chips.map(function(c){ return '<i class="' + c.cls.trim() + '"></i>'; }).join("") + '</span>' : '') + '</div>');
  }
  var head = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(function(n){ return '<div class="bc-head">' + n + '</div>'; }).join("");
  var all = [];
  Object.keys(data.days).sort().forEach(function(k){ data.days[k].forEach(function(b){ all.push(b); }); });
  // `pay`: a bill paid from your own account, available to review.
  // `extra`: any further action button HTML for the row (MO-11/MO-12).
  function row(date, name, sub, st, amount, pay, extra){
    return '<li class="' + st + '"><span class="bc-list-date">' + short(date) + '</span><span class="bc-list-name">' + name + (sub ? '<small>' + sub + '</small>' : '') + '</span>' +
      '<span class="bc-list-state">' + (st === "paid" ? "paid ✓" : st === "dismissed" ? "dismissed" : st === "part-paid" || (pay && partial(pay)) ? "part-paid" : st === "overdue" ? "not logged" : date === today ? "today" : "due") + '</span><b>' + billMoney(amount) + '</b>' +
      (pay && st !== "paid" && st !== "dismissed" ? '<button type="button" class="bc-list-paid" data-review-bill="' +
        escapeAttr(pay.id + ":" + date) + '" aria-label="Review ' + escapeAttr(pay.what) + '">Review</button>' : '') +
      // MO-29: an overdue occurrence can be dismissed here, not only from the Catch-up panel
      // the bell opens — same key (line id + due date) the calendar already dismisses on.
      (pay && st === "overdue" ? '<button type="button" class="bc-list-dismiss" data-bill-dismiss="' + escapeAttr(pay.id + ":" + date) + '" aria-label="Dismiss ' + escapeAttr(pay.what) + ' for ' + escapeAttr(date) + '">Dismiss</button>' : '') + (extra || '') + '</li>';
  }
  // A computed mortgage is a bank debit: it shows on its day, but with no Review button — there
  // is no transaction to log against a computed line (T-4).
  var direct = all.filter(function(b){ return !b.card && !b.agent; }).map(function(b){
    return { date:b.date, html:row(b.date, escapeAttr(b.what), b.computed ? "Taken by the bank" :
      partial(b) ? billMoney(b.paidAmount) + " paid so far" : "", st(b), billFigure(b), b.id && !b.computed ? b : null) };
  })
    .concat(pays.map(function(p){
      var parts = [];
      if(p.split){
        if(p.split.bills) parts.push(fmtCurrency0.format(p.split.bills) + ' bills');
        if(p.split.spending) parts.push(fmtCurrency0.format(p.split.spending) + ' everyday spending');
        if(p.split.other) parts.push(fmtCurrency0.format(p.split.other) + ' other');
      }
      var sub = p.confirmed ? 'Confirmed from statement' + (p.from ? ' · from ' + escapeAttr(p.from) : ' · confirm the paying account') +
        (p.logged > 0 && !p.paid ? ' · ' + fmtCurrency0.format(p.logged) + ' already logged' : '') : (p.matchedStatement ? 'Matches imported statement · ' : 'Everything charged ') + short(p.cycle.start) + ' – ' + short(p.cycle.end) + (p.paid ? '' : p.open ? ', so far' : '') + (parts.length ? ': ' + parts.join(' · ') : '') +
        // MO-7: a part-paid repayment says so — what was logged, and that the bold figure beside
        // it is what is still owed, not the whole statement.
        (p.logged > 0 && !p.paid ? ' · ' + fmtCurrency0.format(p.logged) + ' already logged' : '');
      // MO-7: part-paid is its own state — neither "paid ✓" nor "not logged".
      var pstate = p.paid ? st(p) : (p.logged > 0 ? "part-paid" : st(p));
      // MO-12: an unpaid repayment — full or part — gets a way to log it: the transfer form,
      // pre-filled with the card, the amount still owed and where it usually comes from.
      var logBtn = (!p.paid && p.amount > 0) ? '<button type="button" class="bc-list-paid" data-log-card-repayment="' + escapeAttr(p.card) + '" data-repay-amount="' + escapeAttr(String(p.amount)) + '" data-repay-date="' + escapeAttr(p.date) + '" data-repay-from="' + escapeAttr(p.from || "") + '" aria-label="Log ' + escapeAttr(p.card) + ' repayment">Log repayment</button>' : "";
      return { date: p.date, html: row(p.date, '<span class="bc-card-tag">Card</span>' + escapeAttr(p.card) + ' payment', sub, pstate, p.amount, null, logBtn) };
    }))
    .concat(autos.map(function(p){
      var stt = apSt(p) === "overdue" ? "confirm" : apSt(p);
      // MO-11: a "to confirm" auto-pay gets its Confirm button here, not only in the bell — it
      // opens the same confirmation dialog the notification action does.
      var confirmBtn = p.status === "due" ? '<button type="button" class="bc-list-paid" data-ap-confirm="' + escapeAttr(p.id) + '" data-ap-date="' + escapeAttr(p.date) + '" aria-label="Confirm ' + escapeAttr(p.what) + '">Confirm</button>' : "";
      return { date: p.date, html: '<li class="' + stt + '"><span class="bc-list-date">' + short(p.date) + '</span><span class="bc-list-name"><span class="bc-card-tag">Auto</span>' + escapeAttr(p.what) + '<small>' + escapeAttr(p.from) + ' → ' + escapeAttr(p.to) + '</small></span>' +
        '<span class="bc-list-state">' + (p.status === "paid" ? "paid ✓" : p.status === "skipped" ? "skipped" : p.status === "due" ? "to confirm" : p.date === today ? "today" : "due") + '</span><b>' + fmtCurrency0.format(p.amount) + '</b>' + confirmBtn + '</li>' };
    }))
    .sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  var onCard = all.filter(function(b){ return b.card; });
  var cardsUsed = onCard.map(function(b){ return b.card; }).filter(function(c, i, arr){ return arr.indexOf(c) === i; });
  var list = '';
  if(direct.length) list += '<h3 class="bc-sec">From your accounts</h3><ul class="bc-list">' + direct.map(function(x){ return x.html; }).join("") + '</ul>';
  // MO-8: which cards have charges but no repayment day — their bills are not "paid with the
  // card" by any repayment, so the fold must not say so.
  var noPayDay = {};
  (data.cardsNoPayDay || []).forEach(function(c){ noPayDay[c.card] = c.charges; });
  cardsUsed.forEach(function(c){
    var bills = onCard.filter(function(b){ return b.card === c; });
    var sum = bills.reduce(function(s, b){ return s + b.amount; }, 0);
    var paidN = bills.filter(function(b){ return b.paid; }).length, toCome = bills.filter(function(b){ return !b.paid && !b.dismissed; });
    var toComeSum = toCome.reduce(function(s, b){ return s + dueAmount(b); }, 0);
    list += '<details class="bc-card-fold"><summary><span class="bc-card-fold-k"><b>On the ' + escapeAttr(c) + ' · ' + bills.length + ' bill' + (bills.length === 1 ? '' : 's') + '</b>' +
      '<small>' + (paidN ? paidN + ' charged' : 'none charged yet') + (toCome.length ? ' · ' + toCome.length + ' still to come, ' + fmtCurrency0.format(toComeSum) : '') + (noPayDay[c] ? ' — no repayment day set' : ' — paid with the card') + '</small></span><b class="bc-card-fold-v">' + fmtCurrency0.format(sum) + '</b></summary>' +
      '<ul class="bc-list is-card">' + toCome.concat(bills.filter(function(b){ return b.paid || b.dismissed; })).map(function(b){
        return row(b.date, escapeAttr(b.what), partial(b) ? billMoney(b.paidAmount) + " paid so far" :
          b.payOn ? 'with the ' + short(b.payOn) + ' payment' : '', st(b), billFigure(b), partial(b) ? b : null);
      }).join("") + '</ul></details>';
  });
  // v3.101.0: what the property manager pays out of the rent — on the statement, not a debit.
  var byAgent = all.filter(function(b){ return b.agent; });
  if(byAgent.length){
    var agentSum = byAgent.reduce(function(s, b){ return s + b.amount; }, 0);
    list += '<h3 class="bc-sec">Paid by the property manager <span>' + fmtCurrency0.format(agentSum) + ' — taken out of the rent, so nothing leaves your accounts</span></h3><ul class="bc-list is-agent">' +
      byAgent.map(function(b){
        return '<li class="' + (b.paid ? "paid" : "") + '"><span class="bc-list-date">' + short(b.date) + '</span><span class="bc-list-name">' + escapeAttr(b.what) + '<small>' + escapeAttr(b.agent) + '</small></span>' +
          '<span class="bc-list-state">' + (b.paid ? "paid ✓" : "from rent") + '</span><b>' + fmtCurrency0.format(b.amount) + '</b></li>';
      }).join("") + '</ul>';
  }
  if(!list) list = '<p class="ledger-note" style="margin:8px 0 0">No dated bills in ' + mon + '. A bill gets a day once a payment has been logged against its budget line.</p>';
  var undated = data.undated.length ? '<details class="bc-undated"><summary>' + data.undated.length + ' regular line' + (data.undated.length === 1 ? "" : "s") + ' with no payment logged yet, so no day</summary><p class="ledger-note" style="margin:4px 0">' +
    data.undated.map(function(u){ return escapeAttr(u.what); }).join(", ") + '</p></details>' : '';
  var kinds = (data.kinds || []).length ? '<details class="bc-kinds" data-level="advanced"><summary>Bill or spending budget? Change how a line is treated</summary><p class="ledger-note" style="margin:4px 0 6px">Worked out from what\'s logged: about one payment a period is a bill; many purchases of varying size is a spending budget.</p><ul>' +
    data.kinds.map(function(k){
      return '<li><span>' + escapeAttr(k.what) + '</span><select class="bc-kind field-control" data-bc-kind="' + escapeAttr(k.id) + '" aria-label="' + escapeAttr(k.what) + ' — bill or spending budget">' +
        '<option value=""' + (!k.setting ? ' selected' : '') + '>Auto (' + (k.auto === "spending" ? "spending" : "bill") + ')</option>' +
        '<option value="bill"' + (k.setting === "bill" ? ' selected' : '') + '>Bill</option>' +
        '<option value="spending"' + (k.setting === "spending" ? ' selected' : '') + '>Spending budget</option></select></li>';
    }).join("") + '</ul></details>' : '';
  // What's still to leave your accounts this month: unpaid bills from them, unpaid card payments, automatic payments
  // not yet confirmed. Paid is said beside it.
  var direct2 = all.filter(function(b){ return !b.card && !b.agent; });
  var left = direct2.filter(function(b){ return !b.paid; }).map(dueAmount)
    .concat(pays.filter(function(p){ return !p.paid; }).map(function(p){ return p.amount; }))
    .concat(autos.filter(function(p){ return p.status !== "paid" && p.status !== "skipped"; }).map(function(p){ return p.amount; }));
  var leftSum = left.reduce(function(s, v){ return s + v; }, 0);
  // MO-7: a part-paid card payment has already had money leave the account — its logged
  // amount counts as paid so far, or the hero would say "$150 paid" when $690 went out.
  // A paid card payment's amount is its transfer, counted once; an unpaid one counts its logged.
  var paidSum = direct2.reduce(function(s, b){ return s + (b.paidAmount ?? (b.paid ? b.amount : 0)); }, 0) +
    pays.reduce(function(s, p){ return s + (p.paid ? p.amount : (Number(p.logged) || 0)); }, 0) +
    autos.filter(function(p){ return p.status === "paid"; }).reduce(function(s, p){ return s + p.amount; }, 0);
  // Round 3, board H: what's due in the next 14 days, when the month shown is this one.
  var soonEnd = new Date(Date.parse(today + "T00:00:00Z") + 14 * 86400000).toISOString().slice(0, 10);
  var soon = ym === today.slice(0, 7) ? direct2.filter(function(b){ return !b.paid; }).map(function(b){ return { date: b.date, amount: dueAmount(b) }; })
    .concat(pays.filter(function(p){ return !p.paid; }).map(function(p){ return { date: p.date, amount: p.amount }; }))
    .concat(autos.filter(function(p){ return p.status !== "paid" && p.status !== "skipped"; }).map(function(p){ return { date: p.date, amount: p.amount }; }))
    .filter(function(x){ return x.date >= today && x.date <= soonEnd; }) : [];
  var soonSum = soon.reduce(function(s, x){ return s + x.amount; }, 0);
  var hero = '<div class="bc-hero"><span class="bc-hero-k">Still to pay in ' + mon + '</span><b class="bc-hero-v">' + billMoney(Math.round(leftSum * 100) / 100) + '</b>' +
    '<span class="bc-hero-sub">' + (left.length ? left.length + ' payment' + (left.length === 1 ? '' : 's') : 'nothing left') + (paidSum > 0 ? ' · ' + billMoney(Math.round(paidSum * 100) / 100) + ' paid so far' : '') + '</span>' +
    (soon.length ? '<span class="bc-hero-soon"><b>' + billMoney(Math.round(soonSum * 100) / 100) + '</b> due in the next 14 days · ' + soon.length + ' payment' + (soon.length === 1 ? '' : 's') + '</span>' : '') + '</div>';
  var seg = function(key, label){ return '<button type="button" class="seg-option' + (view === key ? ' active' : '') + '" aria-pressed="' + (view === key) + '" data-bills-view="' + key + '">' + label + '</button>'; };
  var switcher = '<div class="seg-control bc-views" role="group" aria-label="Show bills as">' + seg("list", "List") + seg("calendar", "Calendar") + '</div>';
  var legend = '<ul class="bc-key" aria-label="Key"><li><i class="bc-key-due"></i>due</li><li><i class="bc-key-paid"></i>paid</li><li><i class="bc-key-overdue"></i>not logged yet</li><li><i class="bc-key-card"></i>card payment</li>' +
    (onCard.length ? '<li><i class="bc-key-oncard"></i>charged to a card</li>' : '') + (autos.length ? '<li><i class="bc-key-auto"></i>automatic</li>' : '') + '</ul>';
  var body = view === "calendar"
    ? '<div class="bc-grid" role="group" aria-label="Bills in ' + mon + '">' + head + cells.join("") + '</div>' + legend + '<p class="ledger-note" style="margin:6px 0 0">Switch to List to see each bill\'s amount and review unpaid bills.</p>'
    : list;
  // MO-8: a card with charges but no repayment day has no repayment row and nothing scheduled
  // to pay it — say so plainly, with the way to fix it, instead of a $0 hero and a fold that
  // claims the bills are "paid with the card".
  var noDayPrompt = (data.cardsNoPayDay || []).length ? '<div class="bc-nopayday" role="note">' +
    (data.cardsNoPayDay || []).map(function(c){
      return '<p><b>' + escapeAttr(c.card) + '</b> has ' + fmtCurrency0.format(c.charges) + ' charged in ' + mon + ' with no repayment day set — nothing will pay it off. <button type="button" class="link-btn" data-goto-accounts>Set a repayment day in Accounts</button></p>';
    }).join("") + '</div>' : "";
  return hero + noDayPrompt + switcher + body + undated + kinds;
}

// ---------------- The transaction table (v3.117.0) ----------------
// On a wide screen the list can be a table: every spending row's date, description, line, account and
// amount editable in place, Tab across and on; money in and transfers listed read-only beside them; a
// row at the top to type a new one and press Enter. The cells carry the same tx-* classes and
// data-tx-index as the row's own form, so the handlers that already save those save these.
export var txGrid = { on: false };
try { txGrid.on = typeof localStorage !== "undefined" && localStorage.getItem("wealthPlanner.txGrid") === "1"; } catch(e){}
export function setTxGrid(on){ txGrid.on = !!on; try { localStorage.setItem("wealthPlanner.txGrid", on ? "1" : "0"); } catch(e){} }
export function txViewToggleHtml(){
  return '<div class="seg tx-view-toggle" role="group" aria-label="Show transactions as">' +
    '<button type="button" class="seg-option' + (txGrid.on ? '' : ' active') + '" data-tx-view="list" aria-pressed="' + !txGrid.on + '">List</button>' +
    '<button type="button" class="seg-option' + (txGrid.on ? ' active' : '') + '" data-tx-view="table" aria-pressed="' + txGrid.on + '">Table</button></div>';
}
// entries: cashflowEntries rows; opts: { transactions, lineOptions(id), accountOptions(name), today, picking }
export function txGridHtml(entries, opts){
  var esc = escapeAttr;
  var head = '<thead><tr>' + (opts.picking ? '<th class="txg-pick"></th>' : '') + '<th>Date</th><th>Description</th><th>Line or property</th><th>Account</th><th class="num">Amount</th></tr></thead>';
  var newRow = '<tr class="txg-new">' + (opts.picking ? '<td></td>' : '') +
    '<td><input type="date" class="txg-new-date field-control field-compact" value="' + esc(opts.today) + '" aria-label="New transaction date"></td>' +
    '<td><input type="text" class="txg-new-what field-control field-compact" placeholder="New: what was it?" aria-label="New transaction description"></td>' +
    '<td><select class="txg-new-link field-control field-compact" aria-label="New transaction budget line">' + opts.lineOptions(null) + '</select></td>' +
    '<td><select class="txg-new-account field-control field-compact" aria-label="New transaction account">' + opts.accountOptions("") + '</select></td>' +
    '<td class="num"><input type="number" step="0.01" class="txg-new-amount field-control field-compact" placeholder="0.00" aria-label="New transaction amount" title="Enter to add"></td></tr>';
  var rows = entries.map(function(e){
    const split = opts.splitRow?.(e);
    if(split) return '<tr><td colspan="' + (opts.picking ? 6 : 5) + '">' + split + '</td></tr>';
    if(e.kind !== "out"){
      var sign = e.repayment ? (e.repaymentOut ? "−" : "+") : e.kind === "in" ? "+" : "";
      return '<tr class="txg-ro txg-' + e.kind + '">' + (opts.picking ? '<td></td>' : '') + '<td>' + esc(fmtDate(e.date)) + '</td><td>' + esc(e.label) + '</td><td class="muted">' + (e.repayment ? esc(eventBudget(state, e.project)?.name || "Event") + " · repayment" : e.kind === "in" ? "money in" : "transfer") + '</td>' +
        '<td class="muted">' + esc(e.kind === "transfer" && !e.repayment ? (e.account || "?") + " → " + (e.toAccount || "?") : (e.account || e.toAccount || "")) + '</td><td class="num">' + sign + fmtCurrency2.format(e.amount) + '</td></tr>';
    }
    var t = opts.transactions[e.ref], i = e.ref;
    return '<tr class="txg-row" data-index="' + i + '">' +
      (opts.picking ? '<td class="txg-pick">' + selectBoxHtml(i) + '</td>' : '') +
      '<td><input type="date" class="tx-date field-control field-compact" data-tx-index="' + i + '" value="' + esc(t.date || "") + '" aria-label="Date"></td>' +
      '<td><input type="text" class="tx-what field-control field-compact" data-tx-index="' + i + '" value="' + esc(t.what || "") + '" placeholder="' + esc(e.label) + '" aria-label="Description"></td>' +
      // November 2026: a property's money shows which property and what for — linked from its row's What it's for.
      (opts.propertySub && t.forProperty ? '<td class="txg-prop">' + opts.propertySub(t) + '</td>' :
      '<td><select class="tx-link field-control field-compact" data-tx-index="' + i + '" aria-label="Budget line">' + opts.lineOptions(t.linkedExpenseId) + '</select></td>') +
      '<td><select class="tx-account field-control field-compact" data-tx-index="' + i + '" aria-label="Account">' + opts.accountOptions(t.account || "") + '</select></td>' +
      '<td class="num"><input type="number" step="0.01" class="tx-amount field-control field-compact" data-tx-index="' + i + '" value="' + (Number(t.amount) || 0) + '" aria-label="Amount"></td></tr>';
  }).join("");
  return '<div class="txg-wrap"><table class="tx-grid">' + head + '<tbody>' + newRow + rows + '</tbody></table></div>';
}
