import { payPerUsePrice, supportsExpectedSpend, usageBasisText } from "../calc/expectedspend.js";
import { FREQS, CLASSES, MONTH_NAMES, DEDUCTION_LABELS, classWord } from "../constants.js";
import { monthAnchorDate, periodsOf, RESERVE_YEAR_BASES, resolveSharedAmount } from "../calc/ledger.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, localDateStr, fmtDate } from "./format.js";
import { escapeAttr } from "./html.js";
import { fieldHtml, pillsHtml } from "./field.js";

// Stable ids include the surface: the same property cost is editable from Budget and Property.
// Keep the existing grid/conditional wrappers; fieldHtml owns the label, control, help and error.
// Actions can describe the same field help without maintaining a second copy of its id formula.
export function ledgerFieldId(item, section, idx, surface, name){
  var key = encodeURIComponent((surface || "ledger") + ":" + (section || "income") + ":" + (item.id == null ? idx : item.id));
  return "ledger-" + key + "-" + name;
}
// November 2026 (the owner's chosen form style): every row editor's field is a floating-label box, and an amount of
// money is a money box ("1,250.50" — read with its separators by lib/validate.js).
var MONEY_FIELDS = { "f-amount": 1, "f-expectedspend": 1, "a-amount": 1, "v-purchaseprice": 1, "f-potstart": 1 };
export function ledgerFields(item, section, idx, surface){
  var prefix = ledgerFieldId(item, section, idx, surface, "");
  return function(name, label, options, layout){
    layout = layout || {};
    var o = Object.assign({}, options, { id: prefix + name, label: label, className: name, box: true });
    if(MONEY_FIELDS[name] && o.type === "number"){ o.type = "money"; if(o.attrs){ o.attrs = Object.assign({}, o.attrs); delete o.attrs.step; delete o.attrs.min; } }
    return '<div class="m-edit-field' + (layout.className ? " " + escapeAttr(layout.className) : "") + (options && options.type === "date" ? " ledger-date-field" : "") + '"' + (layout.hidden ? " hidden" : "") + ">" +
      fieldHtml(o) + "</div>";
  };
}
function choices(values){ return values.map(function(value){ return { value: value, label: value }; }); }

function todayStr(){ return localDateStr(); }

// The date input + button every "Log"-able row shows together — defaults to today but can be
// backdated (e.g. a payslip that landed last week). The date lives in a sibling input rather
// than a prompt/modal so it fits this app's established inline-editing style; the click handler
// reads it directly off the row rather than threading it through here.
//
// "Log" here always means the same thing: snapshot this row's own current Amount into
// item.history under a date, which is what the value-tracking rows (assets, debts, income,
// property income/expenses) need. Shared expenses used to reuse this control for something
// materially different — recording an actual, editable spend amount against a planned budget
// line — which is now the quick-log sheet's job (expenses.js), where amount comes first and the
// budget line is picked from chips instead of being fixed by whichever row you happened to open.
export function logControlsHtml(section, idx, item){
  // #261: no title tooltip — it said what the field already shows (today's date) and its name says.
  return '<input type="date" class="log-date field-control" value="' + todayStr() + '" aria-label="Date to log this amount under">' +
    '<button type="button" class="asset-log-btn" data-log="' + escapeAttr(section) + ':' + idx + '"' +
      ' title="Record the amount above under the date to the left">Record change</button>';
}

// Shared by every "Log"-able row (assets, properties, debts, income, shared expenses) — a small
// up/down note showing the change since the previous logged snapshot. Empty string (not a
// placeholder) when there's fewer than two snapshots yet, so callers can splice it in without an
// extra "nothing logged" wrapper cluttering rows nobody has logged.
export function historyTrendHtml(item){
  var hist = item.history;
  if(!hist || hist.length < 2) return "";
  var last = hist[hist.length - 1], prev = hist[hist.length - 2];
  var delta = last.value - prev.value;
  var pct = prev.value ? (delta / Math.abs(prev.value)) : 0;
  var cls = delta > 0 ? "up" : (delta < 0 ? "down" : "");
  var arrow = delta > 0 ? "▲" : (delta < 0 ? "▼" : "–");
  return '<div class="asset-trend ' + cls + '">' + arrow + ' ' + fmtCurrency0.format(Math.abs(delta)) +
    ' (' + fmtPercent1.format(Math.abs(pct)) + ') since ' + escapeAttr(fmtDate(prev.date)) + '</div>';
}

// The fields behind every row's timing (see state.js's
// applyTimingDefaults() and calc/ledger.js's resolvedDueMonth()) — shared by the generic Modern
// row (modernPlainRowHtml below) and Income's own bespoke Modern row (income.js), so the two
// surfaces can never drift apart on what these fields mean or how they're labeled. "Auto" (blank)
// lets a less-than-monthly item's due month be inferred from the last time it was logged instead
// of set explicitly.
export function timingFieldsHtml(item, section, idx, surface, o){
  var field = ledgerFields(item, section, idx, surface);
  // On the Budget the switch is "When it's spent", beside Essential or lifestyle (modernPlainRowHtml).
  return (o && o.noIrregular ? '' : '<div class="m-edit-field span2"><label class="m-checkbox-field"><input type="checkbox" class="f-irregular"' + (item.irregular ? " checked" : "") +
      '> No fixed timing (irregular) — a lumpy spend like Extras or property maintenance, budgeted as a smoothed reserve instead of expected every period</label></div>') +
    field("f-duemonth", "Due month", { type:"select", value:item.dueMonth || "", options:[{value:"",label:"Auto"}].concat(MONTH_NAMES.map(function(m,i){return {value:i+1,label:m};})), help:"For bills paid less often than monthly. Auto uses the last logged payment." }) +
    field("f-dueday", "Due day", { type:"number", value:item.dueDay || "", placeholder:"1", attrs:{min:1,max:31,step:1}, help:"Day of the month it is due. Used with Due month for the bills calendar until a payment is logged." }) +
    startDateFieldHtml(item, field) + endDateFieldHtml(item, field) +
    // Property costs already belong to their rental schedule; a personal claim would count twice.
    (String(section || "").indexOf("propexp:") === 0 ? "" : deductionFieldsHtml(item, field)) +
    reserveYearFieldHtml(item, field);
}
// An optional last date a row applies. Blank — the default, and what every row created before
// this existed carries — means "runs forever", which is what the projection assumed for
// everything until now. Childcare that finishes in two years and a car loan with eighteen
// payments left were both being projected out to the horizon; this is the field that lets the
// model stop counting them (calc/ledger.js's isActiveInYear, honoured by computeNetWorthSeries).
//
// Deliberately a plain date rather than a "months remaining" count: a count goes stale the day
// after you type it, and this file is edited months apart.
// The other end (v3.32.0). A cost or income that begins later — a new subscription from January,
// childcare from next term — shouldn't count from today in every total, the projection and the
// cash-flow forecast; and a year's figures count it from the day it starts.
function startDateFieldHtml(item, field){
  return field("f-startdate", "Starts (optional)", {type:"date",value:item.startDate || "",help:"Leave blank if already running. Totals, projections and the year's figures count this line from this date."});
}
function endDateFieldHtml(item, field){
  return field("f-enddate", "Ends (optional)", {type:"date",value:item.endDate || "",help:"Leave blank if it runs indefinitely. Projections stop counting this line after this date."});
}

// Work-related deduction fields. Two, not one: the flag alone would claim 100% of a phone bill or
// a car, which is almost never the honest answer, and a share field is what stops people keeping a
// second set of numbers in a spreadsheet somewhere.
//
// The person select only appears with more than one person to choose between — in a single-income
// household an unattributed row already belongs to the only person, and asking would be noise.
// See calc/tax.js's deductionRows() for why an ambiguous row is deliberately claimed by nobody.
function deductionFieldsHtml(item, field){
  var people = deductionPeopleProvider ? deductionPeopleProvider() : [];
  var props = deductionPropertiesProvider ? deductionPropertiesProvider() : [];
  var onProperty = !!item.claimProperty;
  var current = onProperty ? "property:" + item.claimProperty : (item.deductiblePerson || "");
  var ownerOptions = people.length > 1 || !people.length ? [{value:"",label:"— Not set —"}] : [];
  ownerOptions = ownerOptions.concat(choices(people));
  if(props.length) ownerOptions.push({label:"Investment property",options:props.map(function(p){ return {value:"property:"+p.id,label:p.what || "Property"}; })});
  if(onProperty && !props.some(function(p){ return p.id===item.claimProperty; })) ownerOptions.push({value:current,label:"(deleted property)"});
  return '<div class="m-edit-field span2"><label class="m-checkbox-field"><input type="checkbox" class="f-deductible"' + (item.deductible ? " checked" : "") +
      '> Tax deduction — claimable on a tax return</label></div>' +
    field("f-deductpct", "Claimable %", {type:"number", value:item.deductiblePct == null ? 100 : item.deductiblePct, attrs:{min:0,max:100,step:5}, help:"Only the work-related share is claimable. A phone bill or a car is rarely 100%."}, {className:"f-deduct-extra",hidden:!item.deductible}) +
    (people.length > 1 || props.length ? field("f-deductperson", "Claimed by", {type:"select",value:current,options:ownerOptions,help:"Choose a person or an investment property's rental schedule (split by ownership). In a household with more than one income, Not set is claimed by nobody."}, {className:"f-deduct-extra",hidden:!item.deductible}) : "") +
    rentLineFieldHtml(item,field,{className:"f-deduct-extra f-claim-prop",hidden:!(item.deductible && onProperty)}) +
    field("f-deductlabel", "Return label", {type:"select",value:item.deductionLabel || "D5",options:DEDUCTION_LABELS.map(function(d){return {value:d.code,label:d.label};}),help:"Where this goes on the return. The tax card totals claims by label, as myTax does."}, {className:"f-deduct-extra f-claim-person",hidden:!(item.deductible && !onProperty)}) +
    field("f-deductfrom", "Claim from", {type:"date",value:item.deductibleFrom || "",help:"First day this was claimable. Leave blank if claimable before this tax year began."}, {className:"f-deduct-extra",hidden:!item.deductible}) +
    field("f-deductuntil", "Claim until", {type:"date",value:item.deductibleUntil || "",help:"Last claimable day if the claim stopped while the expense continued. The tax year counts only the claim's dates."}, {className:"f-deduct-extra",hidden:!item.deductible});
}
// Same registration shape as calc/tax.js's deductible-items provider, and for the same reason: the
// person list comes from calc/tax.js's getTaxPeople(), and lib/ deliberately imports no calc module.
var deductionPeopleProvider = null;
export function setDeductionPeopleProvider(fn){ deductionPeopleProvider = fn; }
// Investment properties a line can be claimed against, and the rental schedule's lines — same
// provider pattern (v3.45.0): calc/property.js and calc/taxyear.js own them.
var deductionPropertiesProvider = null;
export function setDeductionPropertiesProvider(fn){ deductionPropertiesProvider = fn; }
var rentLinesProvider = null;
export function setRentLinesProvider(fn){ rentLinesProvider = fn; }
function rentLineFieldHtml(item, field, layout){
  var rl = rentLinesProvider ? rentLinesProvider() : null;
  if(!rl) return "";
  return field("f-rentline", "Rental schedule line", {type:"select",value:rl.lineFor(item),options:rl.lines.map(function(l){return {value:l.key,label:l.label};}),help:"Which rental schedule line this goes on in Tax → Returns. Defaults to a guess from the name."},layout);
}

// Only shown once "no fixed timing" is ticked, because that's the only case it changes anything:
// a reserve line is the one thing compared against a whole year rather than a billing cycle, so
// this is where "which year?" becomes a real question. Hidden rather than absent so ticking the
// box can reveal it without re-rendering the row out from under an open editor.
var RESERVE_YEAR_LABELS = [
  ["calendar", "Calendar year (Jan–Dec)"],
  ["financial", "Financial year (Jul–Jun)"],
  ["rolling12", "Rolling 12 months"]
];
function reserveYearFieldHtml(item, field){
  var current = RESERVE_YEAR_BASES.indexOf(item.reserveYear) !== -1 ? item.reserveYear : "";
  return field("f-reserveyear", "Budget year", {type:"select",value:current,options:[{value:"",label:"Follow my year (Settings → Preferences)"}].concat(RESERVE_YEAR_LABELS.map(function(pair){return {value:pair[0],label:pair[1]};})),help:"Which twelve months this reserve is measured over on Spending. A financial-year budget need not reset on 1 January."}, {className:"f-reserveyear-field",hidden:!item.irregular});
}

// The collapsed-row counterpart to the Ends field: a row with an end date looks identical to a
// perpetual one in the list, which matters because the projection now treats them very
// differently. Past tense once the date has gone by, since a row that has already ended is still
// in the list contributing to every "per month" figure on the page — that's the case worth
// noticing.
export function hasEnded(item, date = todayStr()){
  return !!(item && item.endDate && item.endDate < date);
}
export function endDateNoteHtml(item, date = todayStr()){
  if(!item) return "";
  // A line that hasn't started yet says so — it's in the list but in none of the totals.
  if(item.startDate && item.startDate > date){
    return '<span class="row-end-note">Starts ' + escapeAttr(fmtDate(item.startDate)) + (item.endDate ? ", ends " + escapeAttr(fmtDate(item.endDate)) : "") + '</span>';
  }
  if(!item.endDate) return "";
  var ended = hasEnded(item, date);
  return '<span class="row-end-note' + (ended ? " ended" : "") + '">' +
    (ended ? "Ended " : "Ends ") + escapeAttr(fmtDate(item.endDate)) + '</span>';
}

// A row whose amount differs in some scenario looks identical to one that doesn't, and the list
// it sits in shows the *default* amount — so without this the Income page can read $11,500 while
// the scenario you're actually looking at uses half that, with nothing on screen to say so.
//
// Names the active scenario's own figure when it has one, since that's the number the Dashboard
// and Projections are using right now; falls back to a plain "varies" when the active scenario
// happens to be the one on the default.
export function scenarioVaryNoteHtml(item, activeScenario){
  var overrides = item && item.scenarioOverrides;
  if(!overrides) return "";
  var names = Object.keys(overrides).filter(function(k){ return overrides[k] != null; });
  if(!names.length) return "";
  var here = overrides[activeScenario];
  // Which figure the pill names flipped in v2.87.0, along with the row's headline. The row now
  // shows what the ACTIVE scenario pays, so the pill's job is to name the default it's overriding
  // — naming the scenario figure as well would just print the same number twice.
  var text = here != null
    ? "default " + fmtCurrency2.format(item.amount)
    : "Varies in " + (names.length === 1 ? names[0] : names.length + " scenarios");
  return '<span class="row-vary-note" title="' + escapeAttr(
    "This row's amount differs by scenario. The figure shown is what " + (activeScenario || "the active scenario") +
    " pays; the default applies to any scenario without its own value.") +
    '">⇄ ' + escapeAttr(text) + '</span>';
}

export function optionsHtml(list, value){
  return list.map(function(o){ return '<option value="' + o + '"' + (o === value ? " selected" : "") + '>' + o + '</option>'; }).join("");
}

// ---------------- Generic collapsible-row shell ----------------
// The part of a modern-mode row that's truly generic — the open/closed wrapper, its
// data-section/data-index (what every row-level delegated handler keys off: delete,
// wireModernRowToggle, the field-input listeners), and the [data-row-toggle] summary button —
// split out from modernPlainRowHtml below so a row shape that doesn't fit "amount + frequency"
// (e.g. Transactions' date/description/link fields in expenses.js) can reuse the same shell
// without reimplementing the toggle/expand plumbing. Three small pieces, composed by the caller:
// modernRowSummaryHtml (the collapsed bar), modernRowEditHtml (the expand panel), and
// modernRowShellHtml (the wrapper that ties them to open/closed state).

// The collapsed bar: an optional color dot, a name + any sub-lines, a trailing amount, and
// (unless computed) the expand chevron. `name` is escaped here since it's always plain text;
// `subLines` entries are taken as pre-built HTML (falsy entries are dropped) since a sub-line can
// itself carry markup (e.g. historyTrendHtml's colored up/down note) — escape the plain-text ones
// yourself before passing them in, same as everywhere else in this codebase.
export function modernRowSummaryHtml(opts){
  opts = opts || {};
  var tag = opts.disclosure ? "summary" : "div";
  var text = opts.disclosure ? "span" : "div";
  var dot = (!opts.computed && opts.colorIdx != null) ? '<span class="m-row-dot series-color-' + opts.colorIdx + '" aria-hidden="true"></span>' : "";
  // v3.157.0: or a leading badge (a category's icon) in its place.
  if(opts.leadHtml) dot = opts.leadHtml;
  var subs = (opts.subLines || []).filter(Boolean).map(function(s){ return '<' + text + ' class="m-row-sub">' + s + '</' + text + '>'; }).join("");
  return '<' + tag + ' class="m-row-summary"' + (opts.disclosure ? '' : opts.computed ? ' style="cursor:default"' : ' role="button" tabindex="0" data-row-toggle') + '>' +
    dot +
    '<' + text + ' style="flex:1 1 auto; min-width:0">' +
      '<' + text + ' class="m-row-name"' + (opts.nameTitle ? ' title="' + escapeAttr(opts.nameTitle) + '"' : '') + '>' + escapeAttr(opts.name || "") + '</' + text + '>' +
      subs +
    '</' + text + '>' +
    '<span class="m-row-amt' + (opts.ended ? " row-amt-ended" : "") + '" data-computed="amt">' + (opts.amountHtml || "") + '</span>' +
    (opts.computed || opts.disclosure ? "" : '<span class="m-row-chev" aria-hidden="true">✕</span>') +
  '</' + tag + '>';
}
// The expand panel: caller-built .m-edit-field HTML dropped into the standard field grid, an
// optional collapsed "more options" block below it (own HTML, own <details> — not wrapped in the
// field grid, matching income.js's bespoke row so the two never look different), and an actions
// row (normally just the row's own Delete button) — all wrapped in the grid-template-rows
// animation container every expandable row shares (see ledger.css's .m-row-edit/-inner/-pad).
export function modernRowEditHtml(fieldsHtml, actionsHtml, moreOptionsHtml){
  return '<div class="m-row-edit"><div class="m-row-edit-inner"><div class="m-row-edit-pad">' +
    '<div class="m-edit-grid">' + fieldsHtml + '</div>' +
    (moreOptionsHtml || "") +
    '<div class="m-edit-actions">' + actionsHtml + '</div>' +
  '</div></div></div>';
}
// Ties a summary + edit panel to open/closed state and gives the row its data-section/data-index.
// A computed row renders the summary only — there's nothing to edit, so no edit panel, no toggle.
// data-section/data-index locate a row inside the array it was rendered from, which is what every
// edit handler needs. data-line-id is the other question — "where on the page is *this* record" —
// and is what lets something outside the list (cross-page search) find a row without knowing which
// array or which group it ended up in. Emitted only when the item carries an id, so nothing changes
// for the arrays whose rows are positional.
function lineIdAttr(lineId){
  return lineId ? ' data-line-id="' + escapeAttr(lineId) + '"' : "";
}
// v3.108.0: a closed row's edit form isn't in the page — not laid out, focusable or found by querySelectorAll —
// and openModernRow() builds it with materializeRowEdit() before the row opens; a row rendered open gets it inline.
// It was kept in a <template>, which still builds every element of every form, inert: on Cash flow with a real
// household that was ~50,000 of the page's ~78,000 nodes (each form's dropdowns run to hundreds), memory a phone's
// tab can be killed for. Now it's kept as text, in a script element that's never run (its type isn't JavaScript),
// and parsed only when its row opens. Text people typed is already escaped in the form, so it can't close the element.
export function rowEditSlot(isOpen, editHtml){
  if(!editHtml) return "";
  return isOpen ? editHtml : '<script type="text/x-row-edit" class="m-row-edit-tpl">' + editHtml.replace(/<\/(script)/gi, "<\\/$1") + '</script>';
}
export function materializeRowEdit(row){
  var t = row && row.querySelector(":scope > script.m-row-edit-tpl");
  if(!t) return;
  t.insertAdjacentHTML("afterend", t.textContent);
  t.remove();
}
// A closed row's form, as markup to change and put back (rows.js renames a placeholder in it).
export function editRowEditSource(row, change){
  var t = row && row.querySelector(":scope > script.m-row-edit-tpl");
  if(!t) return false;
  var tpl = document.createElement("template");
  tpl.innerHTML = t.textContent;
  change(tpl.content);
  t.textContent = tpl.innerHTML;
  return true;
}

// extraClass lets a caller add its own marker class (e.g. Transactions' "tx-row") alongside "m-row".
export function modernRowShellHtml(section, idx, openState, summaryHtml, editHtml, opts){
  opts = opts || {};
  var extra = (opts.extraClass ? " " + opts.extraClass : "") + (opts.primary ? " m-row-primary" : "");
  if(opts.computed){
    return '<div class="m-row computed' + extra + '"' + lineIdAttr(opts.lineId) + ' data-section="' + escapeAttr(section) + '" data-index="' + idx + '">' + summaryHtml + '</div>';
  }
  var isOpen = !!openState[section + ":" + idx];
  return '<div class="m-row' + (isOpen ? " open" : "") + extra + '"' + lineIdAttr(opts.lineId) + ' data-section="' + escapeAttr(section) + '" data-index="' + idx + '">' + summaryHtml +
    (opts.accessoryHtml || "") + rowEditSlot(isOpen, editHtml) + '</div>';
}

// Generic "name + amount, expands to a small field grid" row — used everywhere a ledger-table
// row is just What/[Classification]/Amount/Frequency/[Account] with no person-tax machinery
// (that's what makes Income's row special enough to need its own function). section is the
// data-section/data-del prefix (e.g. "shared", "propinc:<id>", "propexp:<id>") and also scopes
// the openState key, so the same in-memory map can safely track rows from several entities
// (every property's income and expenses) without index collisions. openState is passed in by the
// caller (not module-level here) so each page owns and exports its own open/closed map.
export function modernPlainRowHtml(item, idx, section, openState, opts){
  opts = opts || {};
  const date = opts.fieldScope === "budget" ? monthAnchorDate() : todayStr();
  var isComputed = !!item.computed;
  // The row's headline figure is what THIS scenario pays, so the list adds up to the card total
  // above it (which is scenario-resolved). The edit panel's Amount field still edits the default —
  // the "⇄" pill below names it, and the Vary dialog says so in as many words.
  var monthly = periodsOf(resolveSharedAmount(item, opts.activeScenario), item.freq).monthly;
  var trendHtml = (opts.showLog && !isComputed) ? historyTrendHtml(item) : "";
  var summary = modernRowSummaryHtml({
    computed: isComputed,
    colorIdx: opts.colorIdx,
    name: item.what,
    // extraSubLine is caller-built HTML (already escaped by the caller, same contract as every
    // other subLines entry) — Expenses uses it for each budget line's own spent-this-month
    // progress bar, so the planned figure and what's actually gone against it read together in
    // the list rather than in a second, parallel list further down the page.
    subLines: [isComputed && item.computedNote ? escapeAttr(item.computedNote) : "", trendHtml,
      endDateNoteHtml(item, date), scenarioVaryNoteHtml(item, opts.activeScenario), opts.extraSubLine || ""],
    // An ended row is no longer in any total (sumField skips it), so its amount is struck through
    // rather than silently reading as money still going out. The row stays in the list — you have
    // to be able to see it to extend or delete it.
    ended: hasEnded(item, date),
    amountHtml: fmtCurrency2.format(monthly) + "/mo"
  });
  if(isComputed){
    return modernRowShellHtml(section, idx, openState, summary, "", { computed: true, lineId: item.id });
  }
  // With a Classification field, Account gets its own full-width row below (matches Expenses);
  // without one, there's room for Amount/Frequency/Account to share a single row instead.
  var field = ledgerFields(item, section, idx, opts.fieldScope);
  // November 2026: Essential or Lifestyle (stored Needs/Wants, calc/budgetsplit.js) — and, on the Budget, every month or
  // set aside, which used to be "No fixed timing" under More options. A set-aside line is a pot and says what it holds.
  // Round 1, board 2: on the Budget, the two questions are answer cards, each with what it means under it.
  var cardsId = ledgerFieldId(item, section, idx, opts.fieldScope, "");
  var CLASS_SUBS = { Needs: "Can't go without", Wants: "Chosen, could cut", Savings: "Put by for later", "N/A": "Not spending" };
  var classField = !opts.showClass ? "" : opts.fieldScope === "budget"
    ? '<div class="m-edit-field span3">' + pillsHtml({ id: cardsId + "f-class", name: cardsId + "f-class", label: "Is it essential?", className: "f-class", cards: true, value: item.classification || "Needs",
        lead: "Essential means you'd still pay it if money got tight — a roof, food, power, getting to work, health, the pet's food and vet.",
        options: CLASSES.map(function(c){ return { value: c, label: classWord(c), sub: CLASS_SUBS[c] }; }) }) + '</div>'
    : field("f-class", "Essential or lifestyle", {type:"select",value:item.classification || "Needs",options:CLASSES.map(function(c){ return { value: c, label: classWord(c) }; })});
  var spendField = opts.fieldScope === "budget" && opts.showClass ? '<div class="m-edit-field span3">' + pillsHtml({ id: cardsId + "f-irregular", name: cardsId + "f-irregular", label: "What are you planning for?", className: "f-irregular", cards: true,
      value: item.irregular ? "setaside" : "monthly",
      options: [{ value: "monthly", label: "Spending budget", sub: "For bills or day-to-day spending. You can set a separate amount you expect to use." },
        { value: "setaside", label: "Set aside", sub: "Lumpy — " + fmtCurrency0.format(monthly) + " a month goes into a pot, and spending comes out of it. Judged over the year, never against this month." }] }) + '</div>' +
    field("f-potstart", "In the pot today", {type:"number",value:item.potFrom ? item.potStart : "",placeholder:"0",
      help: item.potFrom ? "Said on " + fmtDate(item.potFrom, { year: true }) + "." : "What's already put by for it. Blank starts it empty at the start of its budget year."}, {hidden:!item.irregular, className:"f-potstart-field"}) : "";
  // Round 1, board 2: where the line shows, in one sentence — this month's figure, or its pot.
  if(spendField){
    var kindWord = classWord(item.classification || "Needs");
    spendField += '<p class="m-edit-field span3 field-help where-it-shows"><b>Where it shows:</b> ' + (item.irregular
      ? 'Set aside · ' + escapeAttr(kindWord) + ' — in its own pot, not in this month\'s ' + escapeAttr(kindWord) + ' figure. On Plan, scenarios still count ' + fmtCurrency0.format(monthly) + ' a month.'
      : 'Every month · ' + escapeAttr(kindWord) + ' — counts in this month\'s ' + escapeAttr(kindWord) + ' figure.') + '</p>';
  }
  var categoryField = opts.categories ? field("f-category", "Category", {type:"select",value:item.category || "",options:[{value:"",label:"— None —"}].concat(choices(opts.categories)),help:"Groups this line in spending charts. Manage categories in Settings → Categories."}) : "";
  var accountField = field("f-account", "Account", {value:item.account || "",attrs:{list:"acctSuggestions"}}, {className:opts.showClass ? "span3" : ""});
  var logField = opts.showLog ? '<div class="m-edit-field span2"><span class="field-label">Record a change</span>' + logControlsHtml(section, idx, item) + '</div>' : "";
  var rentLineField = String(section || "").indexOf("propexp:") === 0 && rentLinesProvider ? rentLineFieldHtml(item,field) : "";
  var planningFields =
    field("f-amount", spendField ? "Budget amount" : "Amount", {type:"number",value:item.amount,attrs:{step:"0.01"},help:opts.amountHelp || ""}) +
    field("f-freq", "Frequency", {type:"select",value:item.freq,options:choices(FREQS)}) +
    (spendField ? field("f-expectedspend", "Expected spend (optional)", {type:"number",value:item.expectedSpend ?? "",attrs:{step:"0.01"},
      help:"Use the same frequency as the budget amount. Leave blank to forecast the full budget."},
      {hidden:!supportsExpectedSpend(item), className:"f-expectedspend-field span3"}) : "");
  const price = spendField ? payPerUsePrice(item) : null;
  const unit = item.pipCost?.kind === "pack" ? "pack" : "visit";
  const usage = price == null ? "" : '<details class="m-edit-field span3 f-usage-estimate"' +
    (supportsExpectedSpend(item) ? '' : ' hidden') + '><summary>Estimate from ' + unit + 's</summary>' +
    '<p class="field-help">Pip remembers ' + fmtCurrency2.format(price) + ' per ' + unit +
    '. Enter how many you expect in one budget period. You can use a fraction for an average.</p>' +
    field("f-usagequantity", "Expected " + unit + "s per budget period", { type:"number", value:item.usageBasis?.quantity ?? (item.usageOnce?.month === localDateStr().slice(0, 7) ? item.usageOnce.quantity : ""), attrs:{ min:"0", step:"any" } }) +
    '<button class="btn btn-sm" type="button" data-apply-usage="ongoing">Use as expected spend</button>' +
    (["Weekly","Fortnightly","Monthly"].includes(item.freq) ? '<button class="btn btn-sm" type="button" data-apply-usage="once">Apply to one period this month</button>' : '') +
    '</details>';
  var fieldsHtml = (opts.leadFieldsHtml || "") +
    field("f-what", "Item name", {value:item.what || ""}, {className:"span3"}) +
    (spendField ? spendField + planningFields + usage + '<p class="field-help span3" data-usage-basis' + (usageBasisText(item) ? '' : ' hidden') + '>' + escapeAttr(usageBasisText(item)) + '</p>' + classField + categoryField : classField + categoryField + planningFields) +
    accountField + rentLineField + logField + (opts.extraFieldsHtml || "");
  var flexField = opts.showClass ? field("f-flexkind", "Counts as", {type:"select",value:item.flexKind || "",options:[["","Worked out"],["fixed","Fixed bill"],["flex","Flexible"],["nonmonthly","Non-monthly"]].map(function(o){return {value:o[0],label:o[1]};}),help:"Where this line sits when Budget is grouped Flexible."}) : "";
  var moreOptionsHtml = '<details class="row-more-options"><summary>More options</summary><div class="m-edit-grid" style="margin-top:8px">' + flexField + timingFieldsHtml(item, section, idx, opts.fieldScope, { noIrregular: !!spendField }) + '</div></details>';
  // A visible "Done" (opts.showDone) — every field here already saves itself as you type, same as
  // any other row in the app, but on a full-screen mobile row editor there's otherwise nothing
  // that reads as "I'm finished, put this away" except the ✕ in the header, which reads more like
  // discard than save. Opt-in per caller rather than always-on, since a row that lives inside a
  // panel the user is already scanning doesn't need the extra button.
  // data-row-toggle re-uses wireModernRowToggle's existing "tap anything so-marked closes an open
  // row" handling — no separate click wiring needed for this to actually close the row.
  var doneButtonHtml = opts.showDone ? '<button type="button" class="btn btn-primary btn-sm" data-row-toggle>Done</button>' : '';
  var actionsHtml = doneButtonHtml + '<button type="button" class="btn btn-danger btn-sm row-del" data-del="' + escapeAttr(section) + ':' + idx + '">Delete</button>';
  var edit = modernRowEditHtml(fieldsHtml, actionsHtml, moreOptionsHtml);
  return modernRowShellHtml(section, idx, openState, summary, edit, { primary: opts.primaryId && item.id === opts.primaryId, lineId: item.id });
}
