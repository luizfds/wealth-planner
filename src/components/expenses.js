import { budgetTransactions, eventBudgetTransactions, householdShare, sharedPurchaseFor } from "../calc/eventsplits.js";
import { renderSubscriptions } from "./subscriptions.js";
import { state, commit, genId } from "../state.js";
import { CLASSES, FREQS, UNCATEGORISED, classWord } from "../constants.js";
import { TX_CLASSES, sumFieldForScenario, resolveSharedAmount, periodsOf, budgetCycleFor, reserveCycleFor, transactionDisplayName, transactionsInMonth, transactionsInRange, plannedToDateByCategory, refundableTransactions, householdYearWindow, householdYearToDate, householdYearProgress, householdYearBasis, HOUSEHOLD_YEAR_BASES, selectedMonth, monthPhrase, selectedYearWindow } from "../calc/ledger.js";
import { recentMerchants } from "../calc/merchants.js";
import { tidyMarkerHtml, tidyLinkHtml, currentStrays, tidyStraysForLineHtml } from "./tidy.js";
import { strayCountByLine } from "../calc/tidy.js";
import { loanRepaymentMonthly, ipProperties } from "../calc/property.js";
import { scenarioTotals, currentScenario } from "../calc/engine.js";
import { budgetLineSources } from "../calc/budgetsplit.js";
import { billsForMonth, billsToConfirm } from "../calc/bills.js";
import { autoPaysForMonth, autoPayLineIds } from "../calc/autopay.js";
import { setRowAccount } from "../calc/accounts.js";
import { renameAccount } from "../calc/accountlinks.js";
import { scenarioIncomeRows } from "../calc/tax.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent0, fmtPercent1, localDateStr, fmtDate } from "../lib/format.js";
import { tripOn, tripTakes, tripLeft, tripSpend, answerTrip } from "../calc/trips.js";
import { tripProtectedLineIds } from "./trips.js";
import { spendingTrends, monthKeyLabel } from "../calc/trends.js";
import { figureAttrs, escapeAttr, segLabel } from "../lib/html.js";
import { renderAccountsPage } from "./accounts.js";
import { cashflowEntries, filterEntries, entryTotals, periodSummary } from "../calc/cashflowlist.js";
import { propertyCache, isPropertyMoney, propertyTargets, targetById, spendingTransactions } from "../calc/propertymoney.js";
import { txForHtml, propertySubHtml, propertyNoteHtml, propertyAsideHtml } from "./propertymoney.js";
import { purchaseCardFigures } from "./buying.js";
import { hasOwnDates } from "../calc/txviews.js";
import { keepUi } from "../lib/keepui.js";
import { receiptsFieldHtml, txOwnerKey } from "./receipts.js";
import { txGrid, txGridHtml, budgetPlanHtml, billsCalendarHtml, txFilters, txSelect, transferForm, splitEditing, currentTxFilter, filterBarHtml, dayHeaderHtml, totalsLineHtml, inRowHtml, transferRowHtml, selectBoxHtml, bulkBarHtml, transferFormHtml, splitEditorHtml, kindChipsHtml, txFiltersActive } from "./cashflow.js";
import { modernPlainRowHtml, modernRowSummaryHtml, modernRowEditHtml, modernRowShellHtml, optionsHtml, hasEnded } from "../lib/ledger-table.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { parseCsv } from "../lib/backup.js";
import { categoryLook, renameCategoryLook, CATEGORY_COLORS, CATEGORY_ICONS } from "../calc/categorylook.js";
import { FLEX_KINDS, FLEX_LABELS, flexKindOf, flexMonth, flexTotals } from "../calc/flexbudget.js";
import { categoryIconHtml, categoryColorClass, iconSvg } from "../lib/caticons.js";
import { emptyStateHtml } from "../lib/empty.js";

// Which axis the Budget list is grouped by, and the value a given line sits under on it. The two
// axes are deliberately different in kind: classification is a fixed four-value scale every line
// has, category an open user-defined set most lines may not have yet — hence the "Uncategorised"
// bucket, which has no equivalent on the type axis (there, "N/A" is a real choice).
// `axis` is optional and defaults to whatever the Budget tab is currently grouped by. It's a
// parameter at all because the budget-line *pickers* want the category axis regardless of that
// toggle (see loggableGroups) — a dropdown grouped Needs/Wants is two headings over forty
// options, which is the scrolling problem the grouping was meant to solve.
// November 2026: grouped by property — the property a line is for (an investment's own lines, or line.propertyId).
var NO_PROPERTY = "NoProperty";
function propertyKeyOf(item){
  if(item.propertyId && targetById(state, item.propertyId)) return item.propertyId;
  var ip = ipProperties().find(function(p){ return (p.expenses || []).indexOf(item) !== -1; });
  return ip ? ip.id : NO_PROPERTY;
}
// November 2026: the property a line is for — its chip on the row, and "For a property" in its editor (household lines).
function linePropertyChipHtml(item){
  var key = propertyKeyOf(item), x = key !== NO_PROPERTY && targetById(state, key);
  return x ? ' <span class="pm-chip' + (x.kind === "investment" ? " is-ip" : "") + '"><span aria-hidden="true">⌂ </span>' + escapeAttr(x.name) + '</span>' : '';
}
function linePropertyFieldHtml(item, section){
  var targets = propertyTargets(state);
  if(section !== "shared" || item.computed || !targets.length) return '';
  var chip = function(id, label){ var on = (item.propertyId || "") === id; return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-line-property="' + escapeAttr(id) + '" data-line-property-for="' + escapeAttr(item.id) + '">' + label + '</button>'; };
  var x = item.propertyId && targetById(state, item.propertyId);
  return '<div class="m-edit-field span3"><span class="field-label" id="lineprop-' + escapeAttr(item.id) + '">For a property</span><div class="bl-chips" role="group" aria-labelledby="lineprop-' + escapeAttr(item.id) + '">' + chip("", "None") +
    targets.map(function(t){ return chip(t.id, '<span aria-hidden="true">⌂ </span>' + escapeAttr(t.name) + ' · ' + (t.kind === "investment" ? "investment" : t.kind === "purchase" ? "buying" : "home")); }).join("") + '</div>' +
    '<p class="field-help">' + (x && x.kind === "investment" ? "The property's: claimable on its tax schedule, and on its Money tab." : x ? "Still household spending — it says which home, and shows on its Money tab." + (x.kind === "purchase" && x.purchase.settlementDate && !item.startDate ? " Starts at settlement? Set its start date to " + escapeAttr(fmtDate(x.purchase.settlementDate, { year: true })) + "." : "") : "A home's rates or insurance stay household spending and wear its chip; an investment's line is the property's, claimable.") + '</p></div>';
}
function budgetGroupKeyOf(item, axis){
  axis = axis || state.budgetGroupBy;
  if(axis === "property") return hasEnded(item) ? ENDED : propertyKeyOf(item);
  // v3.164.0 (item 194): the flexible view — Fixed bills / Flexible / Non-monthly (calc/flexbudget.js).
  if(axis === "flex") return flexKindOf(item);
  if(axis === "category") return (item.category || "").trim() || UNCATEGORISED;
  // An ended line is in no total; it waits in a folded card of its own at the end, not among the lines still running.
  if(hasEnded(item)) return ENDED;
  // November 2026 (calc/budgetsplit.js): a set-aside Essential or Lifestyle line is a pot, in a card of its own.
  if(item.irregular && (item.classification === "Needs" || item.classification === "Wants")) return SET_ASIDE;
  return item.classification || "N/A";
}
var SET_ASIDE = "SetAside", ENDED = "Ended";
var TYPE_ORDER = ["Needs", "Wants", SET_ASIDE, "Savings", "N/A", ENDED];
// Group order is the *stable* one — CLASSES order, or the user's own category list — not biggest
// first. This is a list you edit: ordering it by amount would make cards jump around as you type
// into them. The charts sort by size instead, because a chart is read, not edited.
function sharedGroupOrder(axis){
  var lineItems = allBudgetLines().map(function(line){ return line.item; });
  if((axis || state.budgetGroupBy) === "property"){
    var usedP = {};
    lineItems.forEach(function(item){ usedP[budgetGroupKeyOf(item, "property")] = true; });
    // Homes (and one being bought) first, then investments, then the rest of the household, then what's ended.
    var props = propertyTargets(state).sort(function(a, b){ return (a.home === b.home ? 0 : a.home ? -1 : 1); }).map(function(x){ return x.id; });
    return props.filter(function(id){ return usedP[id]; }).concat(usedP[NO_PROPERTY] ? [NO_PROPERTY] : [], usedP[ENDED] ? [ENDED] : []);
  }
  if((axis || state.budgetGroupBy) === "flex"){
    return FLEX_KINDS.filter(function(k){ return lineItems.some(function(item){ return flexKindOf(item) === k; }); });
  }
  if((axis || state.budgetGroupBy) !== "category"){
    return TYPE_ORDER.filter(function(key){
      return lineItems.some(function(item){ return budgetGroupKeyOf(item, "type") === key; });
    });
  }
  var used = {};
  lineItems.forEach(function(item){ used[budgetGroupKeyOf(item, axis)] = true; });
  // Alphabetical rather than state.categories order. That array is insertion order — the sequence
  // categories happened to be created in, which carries no meaning for a reader and drifts further
  // from useful every time one is added. The Needs/Wants/Savings/N/A sequence above is left alone
  // on purpose: that one *is* meaningful (needs before wants), and alphabetising it would open the
  // list with "N/A".
  var order = state.categories.filter(function(name){ return used[name]; })
    .sort(function(a, b){ return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true }); });
  // Uncategorised last: it's the leftovers, and putting it first would make an unstarted budget
  // look like one giant unnamed group standing in front of the real ones.
  if(used[UNCATEGORISED]) order.push(UNCATEGORISED);
  return order;
}

// Every budget line the Budget tab lists, each tagged with the array it actually lives in.
//
// Housing used to be invisible here: state.home is keyed by scenario, because scenarios were once
// this app's organising principle and housing was the thing being compared rather than a cost you
// budget for. That left the single largest household expense — rent, or a mortgage plus rates and
// insurance — out of the budget, its category rollups and its charts entirely.
//
// It isn't merged into state.shared, because scenarios differ by *row set*, not just amount:
// Council Rates and Home Insurance exist only if you buy. scenarioOverrides varies an amount on a
// row that exists everywhere, so a merge would need either $0 placeholder rows cluttering the
// everyday budget or a new "doesn't apply here" concept. Instead the active scenario's housing is
// listed alongside shared as first-class lines, carrying their own section so every existing
// handler (edit, delete, log, scenario override) routes to the right array unchanged. Scenarios
// keep their own blocks for comparison; this is just where you look at the one you live in.
//
// Investment-property costs join for the same reason and on the same terms. They were a read-only
// mirror here for a long time, on the grounds that they're already counted separately in every
// total — true of the *arithmetic*, but the point of this page isn't arithmetic: strata, rates and
// landlord insurance are bills that get paid, get logged against and belong in a category rollup
// like every other bill. They stay in p.expenses (the Properties tab is still where a property is
// managed as a whole) and are listed here through their own "propexp:<id>" section, so editing one
// from the Budget tab writes to exactly the same row the Properties tab shows.
//
// Loan repayments are deliberately not lines: they're derived from balance/rate/term rather than
// budgeted, so there's nothing to edit and nothing to fall behind on logging. They keep their own
// summary card below the list instead.
// Flat list of { item, section, idx } across every source, in display order.
function allBudgetLines(){
  var lines = [];
  budgetLineSources(state, currentScenario()).forEach(function(source){
    source.items.forEach(function(item, idx){ lines.push({ item: item, section: source.section, idx: idx }); });
  });
  return lines;
}
function computeSharedGroups(axis){
  var lines = allBudgetLines();
  return sharedGroupOrder(axis).map(function(key){
    // Alphabetical within the group. These arrive in the order they were created, which after a
    // year of adding lines is no order at all — a Subscriptions group of eleven rows takes real
    // scanning to find "Spotify". Sorting by *name* is safe in a way sorting by amount is not
    // (see sharedGroupOrder): a card only moves when you rename it, not while you type into it.
    // localeCompare so "Café" sorts next to "Cafe" rather than after "Z", and numeric:true so
    // "Car 2" comes before "Car 10" instead of after it.
    var members = lines.filter(function(line){ return budgetGroupKeyOf(line.item, axis) === key; })
      .sort(function(a, b){
        return String(a.item.what || "").localeCompare(String(b.item.what || ""), undefined, { sensitivity: "base", numeric: true });
      });
    var items = members.map(function(line){ return line.item; });
    // Scenario-resolved, like scenarioTotals() and computeNetWorthSeries(). Raw amounts left the
    // Expenses page quoting a different household cost than the Dashboard for the very same
    // scenario, by the size of every override.
    return { key: key, members: members, items: items, monthly: sumFieldForScenario(items, currentScenario(), "monthly") };
  });
}

export function patchSharedGroupTotals(){
  var groups = computeSharedGroups();
  // Matched by card name, not by position. Recategorising a row can create or empty a whole group,
  // so the freshly-computed list and the cards still on screen can differ in length and order —
  // writing totals by index then puts Rent's $2,780 under "Groceries". A card whose group no
  // longer exists is simply left alone until the next full render moves its rows.
  var byKey = {};
  groups.forEach(function(g){ byKey[g.key] = g; });
  document.querySelectorAll("#sharedGroups .m-card").forEach(function(card){
    var head = card.querySelector("[data-budget-group-toggle]");
    var group = head && byKey[head.getAttribute("data-budget-group-toggle")];
    var totalEl = card.querySelector(".m-card-total");
    if(totalEl && group) totalEl.innerHTML = fmtCurrency0.format(group.monthly) + "<span>/mo</span>";
  });
  var compWrap = document.querySelector("[data-shared-comp-bar]");
  if(compWrap){
    var freshComp = sharedCompositionBarHtml(groups);
    if(freshComp) compWrap.outerHTML = freshComp;
  }
}


// ---------------- Import expenses from a spreadsheet ----------------
// Mirrors exportExpensesCsv()'s own column headers (lib/backup.js) rather than trying to auto-map
// an arbitrary spreadsheet's layout — there's no backend/LLM here to guess a mapping reliably, so
// the dependable path is "download our template (or a past export), fill it in, import it back".
// Matching is case/order-insensitive on header names so a reordered or re-cased copy still works.
var EXPENSES_IMPORT_HEADERS = ["what", "classification", "category", "amount", "frequency", "account", "source"];
function matchExpensesImportHeader(headerRow){
  var colOf = {};
  headerRow.forEach(function(h, i){
    var key = (h || "").trim().toLowerCase();
    if(EXPENSES_IMPORT_HEADERS.indexOf(key) !== -1 && colOf[key] === undefined) colOf[key] = i;
  });
  return colOf;
}
// Pure parse+validate — doesn't touch state. The caller renders this as a preview and only calls
// the person confirms the review (components/rowimport.js, calc/rowimport.js).
// What/Amount are required to make sense of a row at all; Classification/Frequency fall back to
// the same default "+Add expense" uses rather than rejecting the row, so a spreadsheet that left
// them blank still imports cleanly. headerOk is false when the file doesn't even have recognizable
// What/Amount columns — a different failure mode than "every row had a problem", worth its own
// message in the preview.
export function parseExpensesImportCsv(text){
  var rows = parseCsv(text);
  if(!rows.length) return { valid: [], errors: [], headerOk: false };
  var colOf = matchExpensesImportHeader(rows[0]);
  if(colOf.what === undefined || colOf.amount === undefined) return { valid: [], errors: [], headerOk: false };
  var valid = [], errors = [];
  rows.slice(1).forEach(function(cells, i){
    var rowNum = i + 2; // header row + 1-based display
    var what = (cells[colOf.what] || "").trim();
    var amountRaw = (cells[colOf.amount] || "").trim();
    if(!what && !amountRaw && cells.every(function(c){ return !c || !c.trim(); })) return; // fully blank row
    if(!what){ errors.push({ row: rowNum, reason: 'Missing "What"' }); return; }
    var amount = parseFloat(amountRaw.replace(/[^0-9.-]/g, ""));
    if(!amountRaw || isNaN(amount)){ errors.push({ row: rowNum, reason: 'Amount "' + amountRaw + '" isn\'t a number' }); return; }
    var classRaw = colOf.classification !== undefined ? (cells[colOf.classification] || "").trim() : "";
    var classMatch = CLASSES.find(function(c){ return c.toLowerCase() === classRaw.toLowerCase(); });
    var freqRaw = colOf.frequency !== undefined ? (cells[colOf.frequency] || "").trim() : "";
    var freqMatch = FREQS.find(function(f){ return f.toLowerCase() === freqRaw.toLowerCase(); });
    var account = colOf.account !== undefined ? (cells[colOf.account] || "").trim() : "";
    // Free text rather than matched against state.categories: an import is usually how a category
    // set arrives in the first place, and migrateState's seed-from-usage pass registers whatever
    // comes in, so rejecting an unknown name here would be rejecting the point of the column.
    var category = colOf.category !== undefined ? (cells[colOf.category] || "").trim() : "";
    // Where the row belongs: "Housing" (the active scenario's block), the name of an investment
    // property (that property's costs), or anything else — including a blank cell or a file
    // predating the column — meaning a shared expense, which is what every import did before this
    // existed. "Housing" wins over a property that happens to be called that, so the keyword can
    // never stop working; matched case-insensitively so a hand-typed column still lands right.
    var sourceRaw = colOf.source !== undefined ? (cells[colOf.source] || "").trim() : "";
    var ipMatch = sourceRaw && ipProperties().find(function(p){ return (p.what || "").trim().toLowerCase() === sourceRaw.toLowerCase(); });
    var source = sourceRaw.toLowerCase() === "housing" ? "Housing" : (ipMatch ? ipMatch.what : "Shared");
    var propertyId = (source !== "Housing" && ipMatch) ? ipMatch.id : null;
    valid.push({ what: what, classification: classMatch || "Needs", category: category, amount: amount, freq: freqMatch || "Monthly", account: account, source: source, propertyId: propertyId });
  });
  return { valid: valid, errors: errors, headerOk: true };
}
// Needs/Wants/Savings already carry fixed colors everywhere else in the app (the Dashboard's
// 50/30/20 bar) — reusing them here instead of the Income page's rotating series-color palette
// ties an expense card back to the same visual language a user already knows, and sidesteps the
// problem a rotating palette would have with 8-10 items in one Needs group: too many colors to
// track, and the palette would repeat and misleadingly reuse a color between unrelated items.
function classificationSwatchClass(cls){
  if(cls === "Needs") return "needs";
  if(cls === "Wants") return "wants";
  if(cls === "Savings") return "savings";
  if(cls === SET_ASIDE) return "setaside";
  if(cls === ENDED) return "na";
  return "na";
}

// v3.105.0: "N/A" is the stored value, not a heading — it reads as missing data. "Other", as in Your month, planned.
// November 2026: Essentials and Lifestyle (stored Needs/Wants), each every month, then the set-aside pots.
function groupNameHtml(label){
  var i = String(label).indexOf(" · ");
  return i === -1 ? escapeAttr(label) : escapeAttr(label.slice(0, i)) + '<small class="m-card-sub">' + escapeAttr(label.slice(i + 3)) + '</small>';
}
var TYPE_LABELS = { Needs: "Essentials · every month", Wants: "Lifestyle · every month", SetAside: "Set aside", Savings: "Savings", "N/A": "Other", Ended: "Ended · in no total" };
export function groupLabel(key){
  if(key === NO_PROPERTY) return "Not for a property";
  var x = state.budgetGroupBy === "property" && targetById(state, key);
  if(x) return x.name + " · " + (x.kind === "investment" ? "investment" : x.kind === "purchase" ? (x.home ? "your home, buying" : "investment, buying") : "your home");
  return FLEX_LABELS[key] || TYPE_LABELS[key] || key;
}

function sharedCompositionBarHtml(groups){
  // A $0 group has no slice and no business in the legend.
  groups = groups.filter(function(g){ return g.monthly > 0.5; });
  var total = groups.reduce(function(s, g){ return s + g.monthly; }, 0);
  if(total <= 0 || groups.length < 2) return "";
  var segs = groups.map(function(g){
    var pct = g.monthly / total;
    return '<div class="rule-seg ' + classificationSwatchClass(g.key) + '" style="width:' + (pct * 100) + '%" title="' + escapeAttr(groupLabel(g.key)) + ': ' + fmtCurrency0.format(g.monthly) + '/mo (' + fmtPercent1.format(pct) + ')">' + (pct > 0.1 ? segLabel(fmtPercent1.format(pct)) : "") + '</div>';
  }).join("");
  var legend = groups.map(function(g){
    return '<div class="rule-legend-item"><span class="rule-swatch ' + classificationSwatchClass(g.key) + '"></span>' + escapeAttr(groupLabel(g.key)) + ' <b>' + fmtCurrency0.format(g.monthly) + '</b></div>';
  }).join("");
  return '<div data-shared-comp-bar><div class="rule-bar">' + segs + '</div><div class="rule-legend" style="margin-bottom:16px">' + legend + '</div></div>';
}

// Session-only (not persisted) — mirrors modernIncomeRowOpen for the Expenses page's rows.
export var modernSharedRowOpen = {};
// November 2026: which lines show — "look" (over, nearly over or misfiled), "spent" (anything this month) or "all" — and
// in what order, "big" (biggest plan first) or "az". A convenience of this device: kept in its localStorage, never in state.
function readPref(key, allowed, fallback){ try { var v = localStorage.getItem(key); return allowed.indexOf(v) !== -1 ? v : fallback; } catch(e){ return fallback; } }
export var lineView = { filter: readPref("wealthPlanner.budgetLineFilter", ["look", "spent", "all"], "look"), sort: readPref("wealthPlanner.budgetLineSort", ["big", "az"], "big") };
export function setLineView(key, value){
  lineView[key] = value;
  try { localStorage.setItem(key === "filter" ? "wealthPlanner.budgetLineFilter" : "wealthPlanner.budgetLineSort", value); } catch(e){}
}

// Each budget line's own "how's this one going" line: a thin bar plus "$120 of $200 this month".
// This is what makes the Budget tab worth opening on any day other than set-up day — the planned
// figure on its own never changes, so a list of planned figures is a list you stop reading.
//
// Compared over the window the line is actually billed in (budgetCycleFor), not a calendar month:
// a $230 quarterly bill is smoothed to $76.67/mo everywhere else in the app, which is right for
// cash flow but wrong here — it made a payment that was exactly on plan render as 3x over in the
// month it landed. Now it reads "$230 of $230 this quarter" and stays green for the whole cycle.
//
// An irregular line gets a bar too, measured over its reserve year instead of a billing cycle —
// see reserveCycleFor. It used to be skipped outright, on the grounds that it has no cycle to
// compare against, which is true and was the wrong conclusion: 7 of this household's 34 lines then
// had a silent gap where every other row has a bar, with the comparison available only in the
// "Irregular / reserve budgets" panel further down and nothing on the row saying so. "No monthly
// comparison is honest" does not mean no comparison is.
// A line this month (or its pot's year) in words: { target, spent, over, close, any, look, html }. `look` is what the
// "Needs a look" filter shows: over its plan, nearly there with days to go, or a purchase that looks misfiled on it.
// November 2026: words first, and a bar only once something's been spent — 38 bars reading "$0 of $201" buried the
// three that mattered.
export function lineStatus(item, strays, transactions = budgetTransactions(state)){
  if(item.computed) return { target: 0, spent: 0, over: false, close: false, any: false, look: false, html: "" };
  // item.amount, not resolveSharedAmount(): the row's own headline "/mo" figure right next to this
  // is the un-overridden amount, as is the Actual vs. planned panel's, so reading the scenario
  // override here would make the two numbers on the same row disagree whenever one is set.
  var cycle = item.irregular ? reserveCycleFor(item) : budgetCycleFor(item, state.transactions);
  var target = Math.round(cycle.target * 100) / 100;
  var spent = Math.round(spentInCycle(item, cycle, transactions) * 100) / 100;
  var over = target > 0 && spent - target > 0.5;
  var close = !over && target > 0 && spent >= target * 0.85 && spent < target - 0.5 && !item.irregular;
  var misfiled = !!(strays && strays[item.id]);
  var when = cycle.label && cycle.label !== "this month" ? " " + cycle.label : " this month";
  var html = "";
  if(target > 0 || spent){
    var words = spent <= 0 ? "nothing yet" + when
      : fmtCurrency0.format(spent) + " of " + fmtCurrency0.format(target) + when + (over ? " · " + fmtCurrency0.format(spent - target) + " over" : target - spent <= 0.5 && target > 0 ? " · on plan" : target > 0 ? " · " + fmtCurrency0.format(target - spent) + " left" : "");
    html = '<div class="budget-progress' + (spent <= 0 ? " is-quiet" : "") + '">' +
      (spent > 0 ? '<div class="budget-progress-track"><div class="budget-progress-fill' + (over ? " over" : close ? " close" : "") + '" style="width:' + (target > 0 ? Math.min(100, spent / target * 100) : 100) + '%"></div></div>' : '') +
      '<span class="budget-progress-text' + (over ? " over" : close ? " close" : "") + '">' + escapeAttr(words) + '</span></div>';
  }
  return { target: target, spent: spent, over: over, close: close, any: spent > 0.5, look: over || close || misfiled, html: html };
}
// What's been logged against this line inside its current billing window.
function spentInCycle(item, cycle, transactions){
  return transactionsInRange(transactions, cycle.start, cycle.end)
    .reduce(function(sum, t){ return t.linkedExpenseId === item.id ? sum + (Number(t.amount) || 0) : sum; }, 0);
}
// A group is collapsed unless it has been explicitly opened. Reading "absent means collapsed"
// rather than seeding every name on migration is what makes this work across the Type/Category
// toggle — the two axes have entirely different group names, and a category created next month
// has never been seen by any migration.
export function isBudgetGroupCollapsed(key){
  var map = state.budgetGroupsCollapsed || {};
  return map[key] !== false;
}
export function toggleBudgetGroup(key){
  if(!state.budgetGroupsCollapsed) state.budgetGroupsCollapsed = {};
  state.budgetGroupsCollapsed[key] = !isBudgetGroupCollapsed(key);
}
export function setAllBudgetGroupsCollapsed(collapsed){
  if(!state.budgetGroupsCollapsed) state.budgetGroupsCollapsed = {};
  computeSharedGroups().forEach(function(g){ state.budgetGroupsCollapsed[g.key] = collapsed ? true : false; });
}
export function allBudgetGroupsCollapsed(){
  return computeSharedGroups().every(function(g){ return isBudgetGroupCollapsed(g.key); });
}
// Opens whichever group card contains this budget line, so something arriving from outside the page
// (cross-page search) can land on a row rather than on a closed card that happens to contain it.
// Returns false when the line isn't in the list at all — an income row, a deleted line — so the
// caller can skip the scroll rather than scrolling to nothing.
export function revealBudgetLine(lineId){
  if(!lineId) return false;
  var group = computeSharedGroups().find(function(g){
    return g.members.some(function(m){ return m.item && m.item.id === lineId; });
  });
  if(!group) return false;
  if(!state.budgetGroupsCollapsed) state.budgetGroupsCollapsed = {};
  state.budgetGroupsCollapsed[group.key] = false;
  // Arriving at one line (search, a Details page's Edit) shows the whole list — Needs a look may not hold it. For this
  // visit only: the remembered choice stays as it was.
  lineView.filter = "all";
  return true;
}
// Cash flow → Bills (v3.60.0) — calc/bills.js, laid out by components/cashflow.js.
export function renderBillsCalendar(){
  var el = typeof document !== "undefined" && document.getElementById("billsCalendar");
  if(!el) return;
  var ym = selectedMonth();
  // v3.196.0: an automatic payment shows on its days, in place of a Budget line it stands for.
  var apLines = autoPayLineIds(state), today = localDateStr();
  var data = billsForMonth(loggableBudgetLineItems().filter(function(i){ return !apLines[i.id]; }), state.transactions, ym, today, { accounts: state.accounts, transfers: state.transfers });
  data.autoPays = autoPaysForMonth(state, ym, today).filter(function(p){ return p.status !== "before"; });
  el.innerHTML = billsCalendarHtml(data, ym);
  renderSubscriptions(); // v3.179.0 (item 205)
}
// "Your month, planned" (v3.59.0) — components/cashflow.js budgetPlanHtml.
export function renderBudgetPlan(){ return keepUi(drawBudgetPlan); }
function drawBudgetPlan(){
  var el = typeof document !== "undefined" && document.getElementById("budgetPlanBody");
  if(!el) return;
  var scen = currentScenario();
  var totals = scenarioTotals(scen);
  // v3.149.0: pay that ends within the year (its own row since v3.148.0) says until when. Only
  // today's month or earlier can be picked, and a row stops being counted once it's ended, so the
  // month it leaves the plan is the month it stops being paid.
  var income = scenarioIncomeRows({ scenario: scen }).map(function(r){
    return { label: (r.what || "Income") + (r.endDate ? " — until " + fmtDate(r.endDate) : ""), monthly: periodsOf(Number(r.amount) || 0, r.freq).monthly, oneOff: !!r.oneOff };
  });
  var groups = computeSharedGroups().map(function(g){ return { label: groupLabel(g.key), monthly: g.monthly }; });
  var grouped = groups.reduce(function(sum, g){ return sum + g.monthly; }, 0);
  var other = totals.expensesMonthly - grouped;
  el.innerHTML = budgetPlanHtml({ income: income, groups: groups, other: Math.abs(other) > 0.005 ? other : 0, net: totals.netMonthly, summary: true });
  var netEl = document.getElementById("budgetPlanNet");
  // A normal month, as the header and Home say it (v3.139.0).
  var normalNet = totals.regularNetMonthly != null ? totals.regularNetMonthly : totals.netMonthly;
  if(netEl){ netEl.textContent = (normalNet < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(normalNet)) + "/mo"; netEl.className = normalNet < 0 ? "neg" : ""; }
  var scEl = document.getElementById("budgetPlanScenario");
  if(scEl) scEl.textContent = scen;
}
export function renderSharedGroups(){
  renderBudgetPlan();
  var container = document.getElementById("sharedGroups");
  if(!container) return;
  var groups = computeSharedGroups();
  patchSharedGroupTotals();
  var byCategory = state.budgetGroupBy === "category";
  // One bar, and it always splits the money the same way the cards below it do. This is what the
  // toggle really buys: the alternative was showing both splits at once, and two stacked
  // percentage-labelled bars compete for a single glance instead of answering one question each.
  var byFlex = state.budgetGroupBy === "flex", byProperty = state.budgetGroupBy === "property";
  var compositionHtml = byProperty ? "" : byFlex ? flexSummaryHtml()
    : byCategory
    ? categoryChartHtml(groups.map(function(g){ return { key: g.key, monthly: g.monthly }; }), "/mo")
    : sharedCompositionBarHtml(groups);
  // "+ Add expense" on a card presets whichever group it sits under, on whichever axis is showing
  // — sharedcat: for a category, shared: for a classification. The Uncategorised card presets
  // nothing, since it isn't a category you can put something into.
  var addPrefix = byCategory ? "sharedcat:" : "shared:";
  // Budget → Tidy up: how many of each line's purchases look misfiled, worked out once for every row.
  var strayList = currentStrays(), strayN = strayCountByLine(strayList);
  // November 2026: Needs a look / Spent this month / All, biggest first or A–Z (lineView). The group's own total stays its
  // whole plan whatever's shown; an ended line shows only under All, in its folded card.
  var budgetRows = budgetTransactions(state);
  var scen = currentScenario(), status = {}, counts = { look: 0, spent: 0, all: 0 };
  var monthlyOf = function(item){ return periodsOf(resolveSharedAmount(item, scen), item.freq).monthly; };
  groups.forEach(function(g){ g.members.forEach(function(line){
    var st = lineStatus(line.item, strayN, budgetRows);
    status[line.section + ":" + line.idx] = st;
    if(g.key === ENDED) return;
    counts.all++; if(st.look) counts.look++; if(st.any) counts.spent++;
  }); });
  var filter = lineView.filter;
  var shown = groups.map(function(g){
    var members = g.members.filter(function(line){
      var st = status[line.section + ":" + line.idx];
      return filter === "all" || (g.key !== ENDED && (filter === "look" ? st.look : st.any));
    });
    if(lineView.sort === "big") members = members.slice().sort(function(a, b){ return monthlyOf(b.item) - monthlyOf(a.item) || String(a.item.what || "").localeCompare(String(b.item.what || "")); });
    return Object.assign({}, g, { members: members });
  }).filter(function(g){ return filter === "all" || g.members.length; });
  var chip = function(key, label, n){ return '<button type="button" class="bl-chip' + (filter === key ? " is-on" : "") + '" data-line-filter="' + key + '" aria-pressed="' + (filter === key) + '">' + label + ' <span>' + n + '</span></button>'; };
  var seg = function(key, label){ return '<button type="button" class="seg-option' + (lineView.sort === key ? " active" : "") + '" data-line-sort="' + key + '" aria-pressed="' + (lineView.sort === key) + '">' + label + '</button>'; };
  var barHtml = '<div class="bl-bar"><div class="bl-chips" role="group" aria-label="Show lines">' + chip("look", "Needs a look", counts.look) + chip("spent", "Spent this month", counts.spent) + chip("all", "All", counts.all) + '</div>' +
    // The follow-up review: Adjust the plan is its own fold under the lines — no second way in from here.
    '<div class="seg-control bl-sort" role="group" aria-label="Order">' + seg("big", "Biggest") + seg("az", "A–Z") + '</div></div>';
  if(!shown.length){
    container.innerHTML = compositionHtml + barHtml + emptyStateHtml(filter === "look" ? "Nothing needs a look — every line is on track this month." : "Nothing spent on a line yet this month.", { attrs: { "data-line-filter": "all" }, label: "Show all lines" });
    renderPropertyExpensesSummary();
    return;
  }
  container.innerHTML = compositionHtml + barHtml + '<div class="m-people">' + shown.map(function(g, gi){
    var initial = (g.key === "N/A" || g.key === UNCATEGORISED) ? "–" : groupLabel(g.key).charAt(0);
    // Category avatars take the same cycling palette as the chart, so a card and its slice are
    // the same colour; classification keeps its fixed named swatches.
    var avatarClass = byFlex ? "m-avatar-" + ({ fixed: "needs", flex: "wants", nonmonthly: "savings" }[g.key])
      : byCategory
      ? (g.key === UNCATEGORISED ? "m-avatar-neutral" : "m-avatar-series series-color-" + (gi % 8))
      : "m-avatar-" + classificationSwatchClass(g.key);
    var addValue = byFlex || byProperty || (byCategory && g.key === UNCATEGORISED) ? "shared" : addPrefix + g.key;
    var propX = byProperty && targetById(state, g.key);
    // Collapsed by default (see migrateState). A 37-line budget is 4,023px of rows on a 390px
    // screen — you cannot reach Groceries without scrolling past thirty other things. Collapsed,
    // the same budget is seven headers that each still state their own monthly total, so the shape
    // of the spending is legible at a glance and the detail is one tap away. Same call, and the
    // same reasoning, as defaulting a property card's sections closed.
    // A filtered list is short and is the point — its cards are open.
    var collapsed = filter === "all" ? isBudgetGroupCollapsed(g.key) : false;
    return '<div class="m-card' + (collapsed ? " is-collapsed" : "") + '">' +
      '<div class="m-card-head" data-budget-group-toggle="' + escapeAttr(g.key) + '" role="button" tabindex="0" aria-expanded="' + (!collapsed) + '">' +
      '<span class="icon-btn m-card-caret" aria-hidden="true"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg></span>' +
      // v3.157.0: grouped by category, a card wears the category's icon.
      (propX ? '<span class="pm-icon' + (propX.kind === "investment" ? " is-ip" : "") + '" aria-hidden="true">⌂</span>' : byCategory && g.key !== UNCATEGORISED ? categoryIconHtml(g.key) : '<span class="m-avatar ' + avatarClass + '">' + escapeAttr(initial) + '</span>') +
      // The follow-up review: "Essentials · every month" cut off at a phone's width — the how-often is a line under it.
      '<div class="m-card-name">' + groupNameHtml(groupLabel(g.key)) + '</div>' +
      '<div class="m-card-total">' + fmtCurrency0.format(g.monthly) + '<span>/mo</span></div></div>' +
      // Each row renders under its own source section, so a housing line's edits, deletes and
      // logs land in state.home[scenario] while a shared line's land in state.shared — no
      // special-casing anywhere downstream, since every handler already keys off data-section.
      '<div class="m-rows">' + g.members.map(function(line){ return modernPlainRowHtml(line.item, line.idx, line.section, modernSharedRowOpen, {fieldScope:"budget", amountHelp:"A negative amount reduces planned spending. It does not log a refund.", showClass:true, showDone:true, categories: sortedCategories(), activeScenario: currentScenario(), extraSubLine: (status[line.section + ":" + line.idx] || lineStatus(line.item)).html + tidyMarkerHtml(line.item.id, strayN) + (byProperty ? '' : linePropertyChipHtml(line.item)), leadFieldsHtml: line.item.computed ? '' : tidyStraysForLineHtml(line.item.id, strayList), extraFieldsHtml: line.item.id ? linePropertyFieldHtml(line.item, line.section) + '<div class="m-edit-field span3"><span class="field-label">Receipts</span>' + receiptsFieldHtml("line:" + line.item.id, line.item.receipts, { label: "Attach a receipt or invoice" }) + '</div>' + (line.item.computed ? '' : tidyLinkHtml(line.item.id)) : ''}); }).join("") + '</div>' +
      (g.key === ENDED ? '' : '<button type="button" class="m-add-row" data-add="' + escapeAttr(addValue) + '">+ Add expense</button>') +
    '</div>';
  }).join("") + '</div>';
  renderPropertyExpensesSummary(); // item 247: the loan repayments, under the lines
  // v3.172.0 (item 207): no "Vary" here — a line's amount in a scenario is set in that scenario.
}

// Only state.shared rows get a "vary by scenario" action — income/home/property rows use the
// same generic rowHtml()/modernPlainRowHtml() but have no scenarioOverrides concept, so this is
// a post-render DOM patch scoped to #sharedGroups rather than a change to those shared
// renderers (which would otherwise need to special-case every other section that reuses them).
export function injectScenarioOverrideButtons(containerId, section){
  containerId = containerId || "sharedGroups";
  section = section || "shared";
  document.querySelectorAll('#' + containerId + ' [data-section="' + section + '"]').forEach(function(rowEl){
    var idx = rowEl.getAttribute("data-index");
    var item = overrideItemAt(section, Number(idx));
    // A computed row's amount isn't the user's to set in the first place (a synced home-loan
    // repayment, a person's synthetic net income), so "vary it by scenario" is meaningless there.
    // On Income that's most of what's in the list, so this matters more than it did on shared.
    if(!item || item.computed || item.syntheticNetFor) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-ghost btn-sm";
    btn.setAttribute("data-vary-scenario", idx);
    btn.setAttribute("data-vary-section", section);
    var hasOverrides = !!(item && item.scenarioOverrides && Object.keys(item.scenarioOverrides).length);
    var varyLabel = hasOverrides ? "Varies by scenario — click to edit" : "Set a different amount for one or more scenarios";
    btn.title = varyLabel;
    btn.setAttribute("aria-label", varyLabel);
    // Always carries visible text, not just the icon — "⇄" alone doesn't read as "differs by
    // scenario" the way ✎/✕ read as edit/delete; those stay icon-only elsewhere since they're
    // an established enough convention not to need it (see PROJECT_KNOWLEDGE.md's UX audit note).
    btn.textContent = hasOverrides ? "⇄ Varies" : "⇄ Vary";
    var actionsHost = rowEl.querySelector(".m-edit-actions") || rowEl.querySelector("td:last-child");
    if(actionsHost) actionsHost.insertBefore(btn, actionsHost.firstChild);
  });
}

// The two lists whose rows can carry a per-scenario override. Kept as an explicit map rather than
// reusing app.js's getArrayForSection() — that one routes across every section in the app,
// including housing and property rows, and those *can't* vary by scenario (housing rows already
// belong to one scenario; property costs are global). Naming the two here makes the panel refuse
// anything else by construction rather than by a check someone can forget.
var OVERRIDE_SECTIONS = {
  shared: function(){ return state.shared; },
  income: function(){ return state.income; }
};
function overrideItemAt(section, idx){
  var get = OVERRIDE_SECTIONS[section];
  var arr = get && get();
  return arr ? arr[idx] : null;
}

// Session-only (not persisted) — which row (if any) has its per-scenario override panel open,
// as {section, idx}; mirrors homeBlockCollapsed/modernSharedRowOpen's pattern of session UI state
// living as a plain exported var here, mutated from app.js's event handlers.
export var scenarioOverrideOpen = null;

function scenarioOverridePanelHtml(section, idx){
  var item = overrideItemAt(section, idx);
  if(!item) return "";
  var baseLabel = fmtCurrency2.format(item.amount) + " " + item.freq;
  // Income needs a sentence expenses don't: on a Gross row the number being varied is pre-tax, and
  // the consequence people expect ("so my take-home drops by the same amount") is wrong — tax,
  // Medicare and super all move with it.
  var isGross = section === "income" && item.incomeType === "Gross";
  var incomeNote = section !== "income" ? "" :
    '<p class="scen-override-note">' + (isGross
      ? "This is a <b>pre-tax</b> amount, so each scenario's tax, Medicare levy and employer super are worked out again from the figure you set here — take-home won't move by the same amount you do."
      : "This amount is already after tax, so it carries straight into each scenario's savings.") +
    '</p>';
  var rows = state.scenarios.map(function(name){
    var isBaseline = name === state.baselineScenario;
    var hasOverride = !!(item.scenarioOverrides && item.scenarioOverrides[name] != null);
    var value = resolveSharedAmount(item, name);
    return '<div class="scen-override-row">' +
      '<span class="scen-override-name">' + escapeAttr(name) +
        (isBaseline ? ' <span class="home-baseline-badge">Current situation</span>' : '') + '</span>' +
      '<input type="number" step="0.01" min="0" class="scen-override-input field-control" data-override-scenario="' + escapeAttr(name) + '" value="' + value + '" aria-label="Amount for ' + escapeAttr(name) + '">' +
      (hasOverride ? '<button type="button" class="btn btn-ghost btn-sm" data-override-reset="' + escapeAttr(name) + '" title="Use the shared amount instead" aria-label="Use the shared amount instead for ' + escapeAttr(name) + '">↺ Reset</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-override-use-everywhere="' + escapeAttr(name) + '" title="Set this amount for every scenario, including Current situation">Use everywhere</button>' +
    '</div>';
  }).join("");
  return '<div class="scen-override-backdrop" data-override-backdrop data-override-section="' + escapeAttr(section) + '" data-override-idx="' + idx + '">' +
    '<div class="scen-override-panel" role="dialog" aria-label="Vary &quot;' + escapeAttr(item.what) + '&quot; by scenario">' +
      '<div class="scen-override-head"><h4>Vary "' + escapeAttr(item.what) + '" by scenario</h4>' +
        '<button type="button" class="icon-btn" data-override-close aria-label="Close">✕</button></div>' +
      '<p class="scen-override-note">' + (section === "income" ? "Default" : "Shared") + ' amount (used by any scenario without its own value below): <b>' + baseLabel + '</b></p>' +
      incomeNote +
      '<div class="scen-override-rows">' + rows + '</div>' +
    '</div>' +
  '</div>';
}

export function openScenarioOverridePanel(section, idx){
  scenarioOverrideOpen = { section: section, idx: idx };
  renderScenarioOverridePanel();
}
export function closeScenarioOverridePanel(){
  scenarioOverrideOpen = null;
  var root = document.getElementById("scenarioOverrideRoot");
  if(root) root.innerHTML = "";
}
export function renderScenarioOverridePanel(){
  var root = document.getElementById("scenarioOverrideRoot");
  if(!root) return;
  var open = scenarioOverrideOpen;
  if(!open || !overrideItemAt(open.section, open.idx)){
    scenarioOverrideOpen = null;
    root.innerHTML = "";
    return;
  }
  root.innerHTML = scenarioOverridePanelHtml(open.section, open.idx);
}

export function setScenarioOverride(section, idx, scenarioName, amount){
  var item = overrideItemAt(section, idx);
  if(!item) return;
  if(!item.scenarioOverrides) item.scenarioOverrides = {};
  item.scenarioOverrides[scenarioName] = amount;
}
export function resetScenarioOverride(section, idx, scenarioName){
  var item = overrideItemAt(section, idx);
  if(!item || !item.scenarioOverrides) return;
  delete item.scenarioOverrides[scenarioName];
}
export function copyScenarioAmountToAll(section, idx, scenarioName){
  var item = overrideItemAt(section, idx);
  if(!item) return;
  var value = resolveSharedAmount(item, scenarioName);
  item.amount = value;
  item.scenarioOverrides = {};
  showToast('Set "' + item.what + '" to ' + fmtCurrency2.format(value) + ' for every scenario');
}

// Investment loan repayments, in the Budget list (item 247). Each property's other costs are real budget lines (see
// budgetLineSources); a repayment isn't — it's worked out from the loan's balance, rate, term and repayment type,
// so there's nothing to edit and nothing to log against, and it stays out of budgetLineItems() (bills, catch-up,
// the CSV, the Income statement's lines). But it is money that goes out every month, and the Budget total left it
// out while Home's savings took it off: a household read "Budget $12k" and "Income $22k" and couldn't find where
// $4.5k went. So it's listed here as a read-only group of its own, one row per loan, and counted in the total.
function loanRows(){
  var out = [];
  ipProperties().forEach(function(p){
    (p.loans || []).forEach(function(l){
      var m = loanRepaymentMonthly(l);
      if(m > 0.005) out.push({ property: p, loan: l, monthly: m });
    });
  });
  return out;
}
export function investmentLoanRepaymentsMonthly(){
  return loanRows().reduce(function(s, r){ return s + r.monthly; }, 0);
}
// The Budget's "Monthly total": every budget line, as the scenario has it, and the investment loan repayments.
export function budgetMonthlyTotal(){
  return sumFieldForScenario(budgetLineItems(), currentScenario(), "monthly") + investmentLoanRepaymentsMonthly();
}
export function propertyLoansGroupHtml(rows){
  if(!rows.length) return "";
  var total = rows.reduce(function(s, r){ return s + r.monthly; }, 0);
  return '<div class="m-people budget-loans"><div class="m-card" data-budget-loans>' +
    '<div class="m-card-head" style="cursor:default">' +
      '<span class="m-avatar m-avatar-neutral" aria-hidden="true">–</span>' +
      '<div class="m-card-name">Investment loan repayments<small class="m-card-sub">worked out from each loan — edit in Accounts → Property</small></div>' +
      '<div class="m-card-total">' + fmtCurrency0.format(total) + '<span>/mo</span></div></div>' +
    '<div class="m-rows">' + rows.map(function(r){
      return '<div class="m-row computed"><div class="m-row-summary" style="cursor:default">' +
        '<div style="flex:1 1 auto; min-width:0">' +
          '<div class="m-row-name">' + escapeAttr(r.loan.what || ((r.property.what || "Property") + " — loan")) + '</div>' +
        '</div>' +
        '<span class="m-row-amt">' + fmtCurrency0.format(r.monthly) + '/mo</span>' +
      '</div></div>';
    }).join("") + '</div></div></div>';
}
export function renderPropertyExpensesSummary(){
  var wrap = document.getElementById("propertyExpensesModern");
  if(!wrap) return;
  wrap.innerHTML = propertyLoansGroupHtml(loanRows());
  var totalEl = document.getElementById("totalSharedMonthly");
  if(totalEl) totalEl.textContent = fmtCurrency0.format(budgetMonthlyTotal());
}

// ---------------- Review expenses: one-at-a-time swipe/confirm flow ----------------
// Session-only (not persisted) — which state.shared indices are queued for review and how far
// through the queue the user has gotten. null when the review flow is closed. A snapshot of
// indices taken at open time (not re-derived live), so deleting/reordering rows elsewhere while
// a review is somehow still open can't shift what "next" points at mid-review.
// queue holds budget-line *ids*, not indices. It used to hold positions in state.shared, which
// made the flow structurally incapable of covering housing (a different array) and quietly wrong
// if a row was added or deleted mid-review. Every budget line carries a stable id now, so the
// queue resolves through budgetLineItems() and works across every source without an index model.
export var expenseReview = null;

// A shared expense's amount/freq is purely the planned budget — logging against it (below,
// and the row's own Log button) records a transaction instead, so "when was this last paid" now
// lives on state.transactions[], not a field on the budget line itself. lastTransactionDateFor()
// reads that back out.
//
// v3.113.0: Catch up is the bills that have fallen due and not been logged (calc/bills.js
// billsToConfirm), each with its expected date and amount, confirmed together — not every line
// overdue against its own frequency one card at a time, which put the weekly groceries in the same
// queue as the electricity bill and asked for an amount and a date each time. A bill on a card or
// paid by the property manager comes in with its statement, so it isn't offered. When a statement
// later brings the same payment in, the import flags the hand-logged one (item 113).
function billsDue(){
  return billsToConfirm(loggableBudgetLineItems(currentScenario()), state.transactions, localDateStr(), { accounts: state.accounts, transfers: state.transfers });
}
// #415: bills to confirm are a To do (lib/notifications.js, action "catchup"), on the page's line and in the bell — not
// a button in the header, which wrapped it to two rows and said the same thing a second time.
export function openExpenseReview(){
  var due = billsDue();
  if(!due.length){ showToast("Nothing to confirm — every bill that's fallen due has been logged."); return; }
  expenseReview = { bills: due.map(function(b, i){ return Object.assign({ key: i, checked: true }, b); }), confirmed: null };
  renderExpenseReviewPanel();
}
// "Paid" on one bill (Today's Bills card, Money → Bills): the same panel for just that bill, with where it was paid
// from — logging a property's council rates was a hunt through Log spend's line picker (the owner, November 2026).
export function openBillPaid(lineId, due, amount){
  var item = budgetLineItems(currentScenario()).find(function(i){ return i.id === lineId; });
  if(!item){ showToast("That bill's budget line isn't there any more."); return false; }
  // Dated today — "Paid" is tapped as it's paid (the date is there to change); `due` says which payment it is. Paid from
  // where it was paid from last time, else the line's own account, else the everyday account.
  var last = state.transactions.filter(function(t){ return t.linkedExpenseId === item.id && t.account; }).sort(function(a, b){ return a.date < b.date ? 1 : -1; })[0];
  var everyday = (state.accounts || []).find(function(a){ return a && a.type === "everyday"; });
  var from = (last && last.account) || item.account || (everyday ? everyday.name : "");
  expenseReview = { single: true, account: from, bills: [{ key: 0, checked: true, id: item.id, what: item.what, due: due || localDateStr(), paidOn: localDateStr(), amount: Number(amount) || Number(item.amount) || 0 }], confirmed: null };
  renderExpenseReviewPanel();
  return true;
}
export function isSingleBillReview(){ return !!(expenseReview && expenseReview.single); }
export function singleBillName(){ var b = expenseReview && expenseReview.bills[0]; return b ? (b.what || "Bill") : ""; }
export function closeExpenseReview(){
  expenseReview = null;
  var root = document.getElementById("expenseReviewRoot");
  if(root) root.innerHTML = "";
}
// Logs the ticked bills at the amounts and dates in the panel. values: [{ key, checked, amount, date }].
// Returns how many were logged. Caller refreshes and persists. Never touches a line's planned amount.
export function confirmReviewBills(values){
  if(!expenseReview) return 0;
  var items = budgetLineItems(currentScenario());
  var n = 0;
  (values || []).forEach(function(v){
    var b = expenseReview.bills.find(function(x){ return x.key === v.key; });
    var item = b && items.find(function(i){ return i.id === b.id; });
    if(!b || !item || !v.checked) return;
    var amount = Number(v.amount);
    var t = logExpenseTransaction(item, amount > 0 ? amount : b.amount, v.date || b.due);
    if(v.account != null) t.account = v.account;
    n++;
  });
  expenseReview.confirmed = n;
  return n;
}
// One label per control: wrapping date and amount inside the checkbox label both confused
// activation and let the general phone checkbox-label rule override the row's grid.
export function expenseReviewRowsHtml(bills, items){
  return bills.map(function(b){
    var item = items.find(function(i){ return i.id === b.id; }) || {};
    var name = b.what || "Unnamed bill", due = fmtDate(b.due, { year: true });
    var context = [item.category, item.account].filter(Boolean).join(" · ");
    var generic = !b.what || /^(spending|bill|expense)$/i.test(b.what.trim());
    var identity = name + " due " + due;
    return '<div class="bc-confirm-row" data-confirm-key="' + escapeAttr(b.key) + '">' +
      '<label class="bc-confirm-toggle"><input type="checkbox" class="bc-confirm-check"' + (b.checked ? ' checked' : '') + ' aria-label="Confirm ' + escapeAttr(identity) + '">' +
        '<span class="bc-confirm-name">' + escapeAttr(name) + '<small>Due ' + escapeAttr(due) + (b.estimated ? ' · expected' : '') + '</small>' +
        (context ? '<small>' + escapeAttr(context) + '</small>' : '') +
        (generic ? '<small>This is the name saved in Budget. Rename that line to identify the bill.</small>' : '') + '</span></label>' +
      '<label class="bc-confirm-date-field"><span>Date paid</span><input type="date" class="bc-confirm-date field-control" value="' + escapeAttr(b.paidOn || b.due) + '" aria-label="Date paid for ' + escapeAttr(identity) + '"></label>' +
      '<label class="bc-confirm-amount-field"><span>Amount paid</span><span class="bc-confirm-amt"><span aria-hidden="true">$</span><input type="number" step="0.01" min="0" class="bc-confirm-amount field-control" value="' + b.amount + '" aria-label="Amount paid for ' + escapeAttr(identity) + '"></span></label>' +
    '</div>';
  }).join("");
}
export function renderExpenseReviewPanel(){
  var root = document.getElementById("expenseReviewRoot");
  if(!root) return;
  if(!expenseReview){ root.innerHTML = ""; return; }
  var head = function(title){ return '<div class="review-head"><h2>' + title + '</h2><button type="button" class="icon-btn" data-review-close aria-label="Close">✕</button></div>'; };
  if(expenseReview.confirmed != null){
    root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel" role="dialog" aria-label="Bills confirmed">' + head("Done") +
      '<p class="review-complete-note">Logged ' + expenseReview.confirmed + ' bill' + (expenseReview.confirmed === 1 ? '' : 's') + '. When a statement brings the same payment in, the import points out the one logged here.</p>' +
      '<button type="button" class="btn btn-sm" data-review-close>Close</button></div></div>';
    return;
  }
  var bills = expenseReview.bills;
  var rows = expenseReviewRowsHtml(bills, budgetLineItems(currentScenario()));
  if(expenseReview.single){
    var one = bills[0];
    root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel" role="dialog" aria-label="Log a payment">' + head("Log a payment") +
      '<div class="bc-confirm-list is-single">' + rows + '</div>' +
      '<label class="bc-confirm-account"><span>Paid from</span><select class="field-control" data-review-account aria-label="Paid from, for ' + escapeAttr(one.what || "this bill") + '">' + transactionAccountOptionsHtml(expenseReview.account) + '</select></label>' +
      '<div class="review-actions"><button type="button" class="btn btn-primary" data-review-confirm>Save</button></div></div></div>';
    return;
  }
  var repeated = bills.some(function(b, index){ return bills.findIndex(function(other){ return other.id === b.id; }) !== index; });
  root.innerHTML = '<div class="review-backdrop" data-review-backdrop><div class="review-panel review-panel-wide" role="dialog" aria-label="Bills to confirm">' +
    head(bills.length + " bill payment" + (bills.length === 1 ? "" : "s") + " to confirm") +
    '<p class="review-hint" style="margin:0 0 10px">Fallen due and not logged yet, at the amount planned. Change an amount or date if it was different; untick any that wasn\'t paid.</p>' +
    (repeated ? '<p class="review-hint">Some bills have more than one unpaid due date. Each row confirms one payment.</p>' : '') +
    '<div class="bc-confirm-list">' + rows + '</div>' +
    '<div class="review-actions"><button type="button" class="btn btn-primary" data-review-confirm>Confirm ' + bills.filter(function(b){ return b.checked; }).length + '</button></div>' +
  '</div></div>';
}

// ---------------- Quick log: the one-tap "I just spent money" sheet ----------------
// The everyday path into state.transactions[], and the reason the budget lines above are worth
// keeping current: logging spend has to be faster than not logging it, or the actual-vs-planned
// picture quietly stops being true. So this is deliberately not the transaction row's full form
// (link / description / amount / date / account, five fields, all optional-looking) — it's
// amount, then which budget line, then Log. Everything else is either inferred (account comes
// from the budget line, date defaults to today) or genuinely optional and tucked away.
//
// Session-only, like every other overlay's state here: which line is picked and whether the date
// row has been expanded. The amount and note are read straight off the DOM at submit time rather
// than mirrored into here on every keystroke — re-rendering the sheet mid-typing would blow away
// focus and the caret position in the field the user is actually using.
export var quickLog = null;
// How many budget-line chips to show before "More…" — enough to cover the handful of lines a
// household actually logs against week to week (which is what the recency ordering surfaces),
// without turning the sheet into a scrolling list of every budget line.
var QUICK_LOG_CHIP_COUNT = 8;
// Folded for matching: lower-cased and accent-stripped, so "cafe" finds "Café" and the search
// never depends on the user reproducing punctuation they can't see. Deliberately a plain
// substring test rather than fuzzy matching — this list is dozens of items, not thousands, so
// substring always finds it, and a fuzzy match that returns something unexpected on a
// two-letter query costs more trust than the odd saved keystroke is worth.
function foldForFilter(s){
  var v = String(s == null ? "" : s);
  if(v.normalize) v = v.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return v.toLowerCase();
}
// Everything ever typed into a transaction's description, grouped by the line it was logged
// against. This is what makes the search survive the gap between how a budget is *named* and how
// spending is *remembered*: the line is called "Rideshare & Taxi", the thing in your head is
// "uber", and no amount of care naming budget lines closes that on its own. Once an Uber has
// been logged against that line, its own history answers for it.
function loggedTermsByExpense(){
  var terms = {};
  (state.transactions || []).forEach(function(t){
    if(!t.linkedExpenseId || !t.what) return;
    var folded = foldForFilter(t.what);
    if(!terms[t.linkedExpenseId]) terms[t.linkedExpenseId] = [];
    if(terms[t.linkedExpenseId].indexOf(folded) === -1) terms[t.linkedExpenseId].push(folded);
  });
  return terms;
}
// Matched against the category and type as well as the name, because "what was it for" is often
// remembered as the bucket rather than the line: typing "sub" should surface every subscription,
// not just a line with "sub" in its name. `loggedTerms` (optional) adds that line's own logged
// descriptions to the haystack — see loggedTermsByExpense.
export function lineMatchesFilter(item, needle, loggedTerms){
  var q = foldForFilter(needle).trim();
  if(!q) return true;
  var hay = foldForFilter(item.what) + " " + foldForFilter(item.category || "") + " " + foldForFilter(item.classification || "");
  if(loggedTerms && loggedTerms[item.id]) hay += " " + loggedTerms[item.id].join(" ");
  return hay.indexOf(q) !== -1;
}

// Budget lines ordered by how recently something was logged against them, most recent first,
// then everything never logged against in their existing order. Recency (rather than
// alphabetical or biggest-budget-first) is what puts groceries and petrol under the thumb, since
// the lines you log most often are by definition the ones you logged most recently.
function lastLoggedByExpense(){
  var lastByExpense = {};
  (state.transactions || []).forEach(function(t){
    if(!t.linkedExpenseId) return;
    var d = t.date || "";
    if(!lastByExpense[t.linkedExpenseId] || d > lastByExpense[t.linkedExpenseId]) lastByExpense[t.linkedExpenseId] = d;
  });
  return lastByExpense;
}
export function quickLogChipOrder(){
  var lastByExpense = lastLoggedByExpense();
  return loggableBudgetLineItems()
    .map(function(item, i){ return { item: item, i: i, last: lastByExpense[item.id] || "" }; })
    .sort(function(a, b){
      if(a.last !== b.last) return a.last > b.last ? -1 : 1;
      return a.i - b.i;
    })
    .map(function(x){ return x.item; });
}
export function openQuickLog(projectId, itemId){
  quickLog = { projectId: typeof projectId === "string" ? projectId : null, linkedId: null, dateOpen: false, showAllChips: false, chipFilter: "", sign: 1, refundOf: null, tripYes: true };
  var event = eventBudget(state, quickLog.projectId);
  var item = eventItem(event, itemId);
  if(item) quickLog.eventItemId = item.id;
  renderQuickLogSheet();
  if(item){
    var amount = Math.round(item.budget * 100) - (itemSpending(event, eventBudgetTransactions(state, event)).get(item.id) || 0);
    var input = document.getElementById("quickLogAmount");
    if(input && amount > 0){
      input.value = String(amount / 100);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.select();
    }
  }
}
export function closeQuickLog(){
  quickLog = null;
  var root = document.getElementById("quickLogRoot");
  if(root) root.innerHTML = "";
}
// Picking a chip only ever changes which line is selected — the sheet is patched in place
// (see app.js) rather than re-rendered, so an amount already typed survives changing your mind
// about what it was for.
export function setQuickLogLink(id){
  if(!quickLog) return;
  quickLog.linkedId = id || null;
  // The refund-candidate list (see refundableTransactions) is scoped to whichever line is picked
  // — changing lines invalidates it, so a stale selection can't survive onto a different line's
  // history and silently misattribute the refund.
  quickLog.refundOf = null;
}
// ---------------- On a trip's days: part of the trip? (November 2026) ----------------
// A spend dated inside a trip asks whether it's the trip's — "Yes" (the default) files it to the trip's line and counts
// it to the trip; "No" leaves the line as picked and remembers the answer. Not asked for a refund, a bill or a
// protected line (rent, a property's costs) — calc/trips.js tripTakes.
export function quickLogTrip(dateStr){
  if(!quickLog || quickLog.sign < 0) return null;
  var trip = tripOn(dateStr || localDateStr(), state.trips);
  if(!trip || !trip.lineId || !budgetLineItems().some(function(l){ return l.id === trip.lineId; })) return null;
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  if(item && item.id !== trip.lineId && !tripTakes(item, tripProtectedLineIds())) return null;
  return trip;
}
import { availableEventBudgets, fileProject, projectSpent, eventBudget, eventItem, itemSpending, sharedEventForTransaction } from "../calc/projects.js";
import { eventItemOptions } from "./eventitems.js";
import { projectOptions } from "./furnishing.js";
export function quickLogTripHtml(dateStr){
  if(!(state.trips || []).length && !(state.projects || []).length) return "";
  var suggested = quickLogTrip(dateStr);
  if(quickLog.projectId !== null || !suggested || quickLog.linkedId) return "";
  return '<div class="qlog-trip"><b>Part of ' + escapeAttr(suggested.name) + '?</b><div class="qlog-trip-acts">' +
    '<button type="button" class="btn btn-sm" data-event-answer="' + escapeAttr(suggested.id) + '">Yes, this event</button>' +
    '<button type="button" class="btn btn-sm" data-event-answer="">No, everyday</button></div><small>' + escapeAttr(eventFundingHint(suggested.id,dateStr)) + '</small></div>';
}
function eventFundingHint(id,dateStr){
  var lineEvent = (state.trips || []).find(function(t){ return t.id === id; });
  var line = lineEvent && budgetLineItems().find(function(l){ return l.id === lineEvent.lineId; });
  var event = lineEvent || (state.projects || []).find(function(p){ return p.id === id; });
  var hint = "";
  if(event){
    var transactions = eventBudgetTransactions(state, event);
    var spent = lineEvent ? tripSpend(event,transactions) : projectSpent(event,transactions);
    var left = tripLeft(event, spent, dateStr || localDateStr());
    hint = (line ? 'Files to ' + line.what : 'Paid from savings') +
      (left.budget > 0 ? ' · ' + fmtCurrency0.format(Math.abs(left.left)) + (left.over ? ' over' : ' left of ' + fmtCurrency0.format(left.budget)) : '') +
      (left.perDay != null ? ' · ' + fmtCurrency0.format(left.perDay) + ' a day for ' + left.daysLeft + ' days' : '');
  }
  return hint;
}
export function setQuickLogShowAllChips(value){
  if(!quickLog) return;
  quickLog.showAllChips = !!value;
  renderQuickLogSheet();
}
// Patched in place rather than re-rendered, for the same reason picking a chip is: a re-render
// on every keystroke would rip the search field out from under the caret. Only the chip area is
// rewritten — the input itself sits outside it and is never touched.
export function setQuickLogChipFilter(value){
  if(!quickLog) return;
  quickLog.chipFilter = value || "";
  var area = document.querySelector("[data-qlog-chip-area]");
  if(area) area.outerHTML = quickLogChipsHtml();
}
// Spend or refund. This exists because a phone cannot type a minus sign: `inputmode="decimal"`
// gets the decimal keypad, which on both Android and iOS has no "-" key at all, and pasting one
// in fails for its own reasons (see parseAmountInput). A refund is an ordinary transaction with a
// negative amount — every sum downstream already reads `s + (Number(t.amount) || 0)` rather than
// clamping — so the only thing missing was a way to say so with a thumb.
//
// The toggle, not the field, owns the sign: the amount typed is always read as a magnitude and
// signed from here. Typing "-" on a keyboard that has one flips the toggle instead (see app.js),
// so the two can never disagree about what is being recorded.
export function setQuickLogSign(sign){
  if(!quickLog) return;
  quickLog.sign = sign < 0 ? -1 : 1;
  // "Which purchase does this undo" only means anything in Refund mode — dropping back to Spend
  // and leaving a selection behind would tag an ordinary spend as refunding something.
  if(quickLog.sign > 0) quickLog.refundOf = null;
  renderQuickLogSheet();
}
// Which past purchase (if any) this refund is undoing — see refundableTransactions() and the
// `refundOf` field it feeds. A pointer only, never a commitment: tapping the same chip again
// clears it, same as changing your mind about the sign or the line, because a mis-tap has to be
// one tap to undo. Patched in place by app.js like every other chip here, so an amount already
// typed survives the click.
export function setQuickLogRefundOf(id){
  if(!quickLog) return;
  quickLog.refundOf = (quickLog.refundOf && quickLog.refundOf === id) ? null : (id || null);
}
export function setQuickLogDateOpen(value){
  if(!quickLog) return;
  quickLog.dateOpen = !!value;
  renderQuickLogSheet();
}
// The reassurance line under the chips: what this line is budgeted at and how much of that has
// already gone this month. It's the whole reason to pick a line before logging rather than
// after — you find out you're at $120 of $200 *while* deciding, not on a report later.
export function quickLogContextText(item){
  if(quickLog && quickLog.projectId) return eventFundingHint(quickLog.projectId, quickLog.date);
  if(quickLog && quickLog.sign < 0){
    return item
      ? "Recorded as a refund — it comes back off what you've spent on this line."
      : "Recorded as a refund on a one-off — it comes back off the month's total.";
  }
  if(!item) return "One-off spend — not counted against any budget line.";
  var spent = transactionsInMonth(budgetTransactions(state), selectedMonth()).reduce(function(sum, t){ return t.linkedExpenseId === item.id ? sum + (Number(t.amount) || 0) : sum; }, 0);
  var planned = resolveSharedAmount(item, currentScenario());
  var monthlyPlanned = periodsOf(planned, item.freq).monthly;
  return fmtCurrency0.format(spent) + " of " + fmtCurrency0.format(monthlyPlanned) + " logged " + monthPhrase(selectedMonth());
}
// Records the sheet's contents as a transaction. Mirrors logExpenseTransaction()'s contract —
// the planned budget line is never touched, and the description stays empty unless the user
// actually typed one (see transactionDisplayName). Returns the transaction so the caller can
// name it in a confirmation toast.
export function submitQuickLog(amount, note, dateStr, category, draft){
  if(!quickLog) return null;
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  var t = {
    id: genId("t"),
    date: dateStr || localDateStr(),
    // Magnitude from the field, sign from the toggle — see setQuickLogSign.
    amount: Math.abs(Number(amount) || 0) * (quickLog.sign < 0 ? -1 : 1),
    what: (note || "").trim(),
    linkedExpenseId: item ? item.id : null,
    account: item && item.account ? item.account : "",
    // Only ever set for a one-off — a linked transaction resolves its category through the link
    // (transactionCategory), so storing a copy here would go stale the moment the line is recategorised.
    category: item ? "" : (category || "")
  };
  // Which purchase this undoes, if the user picked one from quickLogRefundChipsHtml's list —
  // display/traceability only (see transactionSummaryText), never required, so guarded on Refund
  // mode rather than trusted to have been cleared by every path that could get here.
  if(quickLog.sign < 0 && quickLog.refundOf) t.refundOf = quickLog.refundOf;
  var trip = quickLogTrip(t.date);
  var sharedEvent = sharedEventForTransaction(state, t);
  var eventId = sharedEvent?.id || quickLog.projectId;
  if(trip && !eventId) answerTrip(t, trip, false);
  if(eventId && fileProject(state, t, eventId)){
    var original = sharedEvent && state.transactions.find(row => row.id === t.refundOf);
    var itemId = original?.eventItemId || quickLog.eventItemId;
    var plannedItem = eventItem(eventBudget(state, eventId), itemId);
    if(plannedItem){
      t.eventItemId = itemId;
      var paymentAccount = !sharedEvent && (state.accounts || []).find(row => row.id === plannedItem.paymentAccountId);
      if(paymentAccount) setRowAccount(t, "account", paymentAccount.id);
    }
  }
  if(!draft) state.transactions.push(t);
  return t;
}
// Shown only when nothing is linked: a transaction against a budget line already takes that
// line's category, so offering a second one would invite them to disagree. A one-off has nothing
// to inherit from, and without this every one-off would land in Uncategorised forever.

// Tap-to-fill chips for the places you have recently spent on this line.
//
// Two jobs, and the second is the one that matters. The obvious one is speed: "Doordash" is eight
// taps on a phone keyboard and this is one. The quieter one is *consistency* — typed by hand, the
// same merchant arrives as "Fern café", "Fern Cafe" and "fern cafe", and while merchantGroupKey()
// folds those back together, every spelling it has to fold is a guess it might get wrong. A chip
// reuses the exact string, so there is nothing to fold.
//
// Scoped to the chosen budget line, because the useful chips under "Eating Out" are the places you
// eat. With no line chosen yet (a one-off), it falls back to whatever is most recent overall.
function quickLogMerchantChipsHtml(item){
  var recents = recentMerchants(state.transactions, item ? item.id : null, 5);
  if(!recents.length) return "";
  return '<div class="qlog-merchants" role="group" aria-label="Recent places">' +
    recents.map(function(name){
      return '<button type="button" class="qlog-merchant-chip" data-qlog-merchant="' + escapeAttr(name) + '" title="' + escapeAttr(name) + '">' + escapeAttr(name) + '</button>';
    }).join("") +
  '</div>';
}

// Refunding which purchase? Tap-to-fill chips over the recent positive-amount transactions on the
// chosen line, shown only once the sheet is in Refund mode and a line is picked — see
// refundableTransactions() for why a one-off gets no list at all. Exported (like
// budgetLineOptgroupsHtml) so render-smoke can pin it without a DOM.
//
// A tap prefills the amount with what was actually paid (app.js) rather than leaving it to be
// remembered, and tags the new transaction with `refundOf` so transactionSummaryText can show
// what it undoes later. That link is never required to match the typed amount — a partial refund
// or a hand-adjusted figure is still a real refund against a real purchase.
export function quickLogRefundChipsHtml(item){
  if(!quickLog || quickLog.sign >= 0 || !item) return "";
  var candidates = refundableTransactions(state.transactions, item.id, 5);
  if(!candidates.length) return "";
  return '<div class="qlog-section-label">Refunding which purchase?</div>' +
    '<div class="qlog-chips qlog-refund-chips" role="group" aria-label="Recent purchases on this line">' +
      candidates.map(function(t){
        var on = quickLog.refundOf === t.id;
        var label = (t.date ? fmtDate(t.date) : "—") + " · " + fmtCurrency2.format(Number(t.amount) || 0);
        return '<button type="button" class="qlog-chip qlog-refund-chip' + (on ? " is-selected" : "") + '" data-qlog-refund-of="' + escapeAttr(t.id) + '"' +
          ' aria-pressed="' + (on ? "true" : "false") + '">' + escapeAttr(label) + '</button>';
      }).join("") +
    '</div>';
}
function quickLogCategoryHtml(item){
  if(item || !state.categories.length) return "";
  return '<div class="qlog-cat-row"><label class="qlog-cat-label" for="quickLogCategory">Category</label>' +
    '<select id="quickLogCategory" class="qlog-cat field-control" aria-label="Category (optional)">' +
      '<option value="">— None —</option>' + optionsHtml(sortedCategories(), "") +
    '</select></div>';
}
// Shown only once there are more lines than fit under the chip cap — below that every line is
// already on screen and a search box would be a field to tab past for nothing. Rendered outside
// the chip area so filtering can rewrite the chips without touching the input (see
// setQuickLogChipFilter).
function quickLogSearchHtml(){
  if(!(state.projects || []).length && !(state.trips || []).length && quickLogChipOrder().length <= QUICK_LOG_CHIP_COUNT) return "";
  return '<input type="search" id="quickLogSearch" class="qlog-search" value="' + escapeAttr(quickLog.chipFilter || "") + '"' +
    ' placeholder="Search budget lines or events…" aria-label="Search budget lines or events" autocomplete="off">';
}
function quickLogChipHtml(item){
  var selected = quickLog.linkedId === item.id;
  return '<button type="button" class="qlog-chip' + (selected ? " is-selected" : "") + '" data-qlog-chip="' + escapeAttr(item.id) + '"' +
    ' aria-pressed="' + (selected ? "true" : "false") + '">' + escapeAttr(item.what) + '</button>';
}
// The sign toggle sits under the amount rather than beside it: at 390px the amount field is the
// full width of the sheet, and two pills squeezed in next to it would shrink the one thing this
// sheet is built around. Two explicit words beat a "±" symbol here — "Refund" is what the user
// is looking for when a pair of shoes goes back, and a sign glyph is not something anyone scans
// for.
function quickLogAmountRowHtml(){
  var refund = quickLog.sign < 0;
  return '<div class="qlog-amount-row">' +
      '<span class="qlog-currency" aria-hidden="true">' + (refund ? "−$" : "$") + '</span>' +
      '<input type="number" step="0.01" inputmode="decimal" id="quickLogAmount" class="qlog-amount" placeholder="0.00" aria-label="Amount' + (refund ? " refunded" : " spent") + '">' +
    '</div>' +
    '<div class="qlog-sign" role="group" aria-label="Spend or refund">' +
      [[1, "Spend"], [-1, "Refund"]].map(function(pair){
        var on = (refund ? -1 : 1) === pair[0];
        return '<button type="button" class="qlog-sign-option' + (on ? " is-selected" : "") + '"' +
          ' data-qlog-sign="' + pair[0] + '" aria-pressed="' + (on ? "true" : "false") + '">' + pair[1] + '</button>';
      }).join("") +
    '</div>';
}
function quickLogChipsHtml(){
  var ordered = quickLogChipOrder();
  var filter = (quickLog.chipFilter || "").trim();
  var hasMore = ordered.length > QUICK_LOG_CHIP_COUNT;
  var events = availableEventBudgets(state, quickLog.projectId);
  var today = quickLog.date || localDateStr();
  var recent = new Map();
  (state.transactions || []).forEach(function(t){
    var id = t.project || t.trip;
    if(id && t.date > (recent.get(id) || "")) recent.set(id,t.date);
  });
  var eligible = events.filter(function(e){ return !e.to || e.to >= today || recent.has(e.id); })
    .sort(function(a,b){ return (recent.get(b.id) || "").localeCompare(recent.get(a.id) || ""); }).slice(0,2);
  var visible = events.filter(function(e){
    return e.id === quickLog.projectId || (filter ? e.name.toLowerCase().includes(filter.toLowerCase()) : quickLog.showAllChips || eligible.includes(e));
  });
  hasMore = hasMore || visible.length < events.length;
  var matched = 0;
  var shown;
  if(filter){
    // No cap while filtering: the whole point of typing is to cut the list down, and a "More…"
    // on top of a search result would be a second hurdle in front of the thing already found.
    // The current selection stays in the list even when it doesn't match, so narrowing the
    // search can never make what you already picked silently vanish off the sheet.
    var loggedTerms = loggedTermsByExpense();
    shown = ordered.filter(function(item){
      if(lineMatchesFilter(item, filter, loggedTerms)){ matched++; return true; }
      return item.id === quickLog.linkedId;
    });
  } else {
    shown = (quickLog.showAllChips || !hasMore) ? ordered : ordered.slice(0, QUICK_LOG_CHIP_COUNT);
  }
  var chips = shown.map(quickLogChipHtml).join("");
  // "One-off" sits last, not first: it's the fallback for spend with no budget line, and putting
  // it under the thumb ahead of the real lines would make the easy path the one that doesn't
  // actually feed actual-vs-planned. It survives filtering — it's the answer to "nothing here
  // matches what I just bought", which is exactly when a search comes up empty.
  chips += visible.map(function(e){
    var on = quickLog.projectId === e.id;
    return '<button type="button" class="qlog-chip' + (on ? ' is-selected' : '') + '" data-event-chip="' + escapeAttr(e.id) + '" aria-pressed="' + on + '" aria-label="Event budget: ' + escapeAttr(e.name) + '">' + iconSvg("calendar",15) + ' ' + escapeAttr(e.name) + '</button>';
  }).join("");
  var oneOffSelected = !quickLog.linkedId && !quickLog.projectId;
  chips += '<button type="button" class="qlog-chip qlog-chip-oneoff' + (oneOffSelected ? " is-selected" : "") + '" data-qlog-chip=""' +
    ' aria-pressed="' + (oneOffSelected ? "true" : "false") + '">One-off</button>';
  if(!filter && hasMore && !quickLog.showAllChips){
    chips += '<button type="button" class="qlog-chip qlog-chip-more" data-qlog-more>More…</button>';
  }
  var note = (filter && !matched && !visible.length)
    ? '<p class="qlog-no-match">No budget line or event matches “' + escapeAttr(filter) + '” — log it as a one-off, or clear the search.</p>'
    : "";
  return '<div class="qlog-chip-area" data-qlog-chip-area>' + note + '<div class="qlog-chips">' + chips + '</div></div>';
}
function quickLogDateRowHtml(){
  var today = quickLog.date || localDateStr();
  if(quickLog.dateOpen){
    return '<div class="qlog-date-row"><label class="qlog-date-label" for="quickLogDate">Date</label>' +
      '<input type="date" id="quickLogDate" class="qlog-date field-control" value="' + escapeAttr(today) + '" aria-label="Date to log this under"></div>';
  }
  // Collapsed by default and showing what it will use, so the overwhelmingly common case (I spent
  // this today) needs no interaction at all, while backdating is still one tap away.
  return '<div class="qlog-date-row"><button type="button" class="qlog-date-toggle" data-qlog-date-open>' +
    'Today · ' + escapeAttr(today) + ' <span class="qlog-date-change">Change</span></button></div>';
}
export function renderQuickLogSheet(){
  var root = document.getElementById("quickLogRoot");
  if(!root) return;
  if(!quickLog){ root.innerHTML = ""; return; }
  if(!state.shared.length && !(state.projects || []).length && !(state.trips || []).length){
    // Nothing to log against yet — the sheet would be all "One-off", which teaches the wrong
    // model of what this page is for. Point at the budget instead.
    root.innerHTML = '<div class="review-backdrop" data-qlog-backdrop>' +
      '<div class="review-panel qlog-panel" role="dialog" aria-label="Log spend">' +
        '<div class="review-head"><h4>Log spend</h4><button type="button" class="icon-btn" data-qlog-close aria-label="Close">✕</button></div>' +
        '<p class="qlog-empty">Add a budget line above first — then logging what you actually spend against it is a couple of taps.</p>' +
        '<button type="button" class="btn btn-sm" data-qlog-close>Close</button>' +
      '</div></div>';
    return;
  }
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  var event = eventBudget(state, quickLog.projectId);
  var canShare = event?.splitWithFriends === true && quickLog.sign > 0;
  root.innerHTML = '<div class="review-backdrop" data-qlog-backdrop>' +
    // The heading follows the toggle. It is the first thing read on the way back to the sheet and
    // the last thing read on the way out of it, and a sheet titled "Log spend" over a button that
    // says "Log refund" is exactly the kind of small disagreement that makes someone stop and
    // check whether the app understood them.
    '<div class="review-panel qlog-panel" role="dialog" aria-label="' + (quickLog.sign < 0 ? "Log refund" : "Log spend") + '">' +
      '<div class="review-head"><h4>' + (quickLog.sign < 0 ? "Log refund" : "Log spend") + '</h4>' +
      '<button type="button" class="icon-btn" data-qlog-close aria-label="Close">✕</button></div>' +
      quickLogAmountRowHtml() +
      '<div class="qlog-section-label">What was it for?</div>' +
      quickLogSearchHtml() +
      quickLogChipsHtml() +
      '<p class="qlog-context">' + escapeAttr(quickLogContextText(item)) + '</p>' +
      (event && event.items && event.items.length ? '<div class="qlog-item"><label>Item <span class="label-optional">(optional)</span><select id="quickLogItem" class="field-control">' + eventItemOptions(event, quickLog.eventItemId) + '</select></label><small id="quickLogItemHint" aria-live="polite"></small></div>' : '') +
      (canShare ? '<label class="qlog-share-toggle" data-level="advanced"><input type="checkbox" id="quickLogShare"' +
        (quickLog.share ? ' checked' : '') + '> Split with friends</label>' : '') +
      quickLogRefundChipsHtml(item) +
      '<input type="text" id="quickLogNote" class="qlog-note field-control" placeholder="' + escapeAttr(item ? "Note (optional)" : "What was it? (optional)") + '" aria-label="Note (optional)">' +
      quickLogMerchantChipsHtml(item) +
      quickLogCategoryHtml(item) +
      quickLogDateRowHtml() +
      '<div id="quickLogTrip">' + quickLogTripHtml(quickLog.date) + '</div>' +
      '<button type="button" class="btn review-log-btn qlog-submit' + (quickLog.sign < 0 ? " is-refund" : "") + '" data-qlog-submit>' +
        (quickLog.sign < 0 ? "Log refund" : canShare && quickLog.share ? "Continue to split" : "Log spend") + '</button>' +
      // The follow-up review: the page had a second button for this beside + Log spend; it's the sheet's way further.
      '<button type="button" class="link-btn qlog-full" data-tx-add-full>Every field — account, link, description →</button>' +
    '</div></div>';
  var amountInput = document.getElementById("quickLogAmount");
  // Focus lands on the amount every time the sheet re-renders (a chip page change, expanding the
  // date row) — the amount is always the next thing to type, and re-rendering would otherwise
  // silently drop focus to the body. Preserved across those re-renders by the caller reading the
  // old value back in (see app.js's quick-log click handler).
  if(amountInput) amountInput.focus();
}

// ---------------- Transactions: real dated spend, separate from the planned budget ----------------
// Deliberately not built on ledger-table.js's machinery — a transaction has a different shape
// (date/description/amount/link, no freq/period math) and, like debts, is simple enough that a
// small bespoke renderer beats fighting the generic row's amount+frequency assumptions.
// Session-only (not persisted) — collapsed to the most recent TRANSACTIONS_RECENT_COUNT by
// default so a real transaction history doesn't turn the Expenses page into a mile-long scroll;
// "Show all" flips this for the rest of the session, same lifetime as the shares filter/sort.
export var transactionsShowAll = false;
// Persisted rather than session-only (see state.js) — so this both writes and re-renders.
export function setBudgetGroupBy(value){
  state.budgetGroupBy = value === "category" || value === "flex" || value === "property" ? value : "type";
  renderSharedGroups();
  renderBudgetGroupByToggle();
  commit(["budgetGroupBy"]);
}
// Rendered beside the Group-by toggle rather than in the card footer, because it acts on every
// card at once and the toggle it sits next to is the other control that reshapes the whole list.
export function budgetCollapseAllHtml(){
  var all = allBudgetGroupsCollapsed();
  return '<button type="button" class="btn btn-ghost btn-sm" id="budgetCollapseAllBtn">' +
    (all ? "Expand all" : "Collapse all") + '</button>';
}
export function renderBudgetGroupByToggle(){
  var el = document.getElementById("budgetGroupBy");
  if(!el) return;
  // Hidden until there's a second way to slice the money: with no categories defined, "Group by"
  // offers a choice between one real grouping and a single "Uncategorised" pile.
  var anyCategorised = state.shared.some(function(item){ return (item.category || "").trim(); });
  var flexAvailable = allBudgetLines().length > 0;
  // Expand/Collapse all applies whether or not there's a second axis to group by, so this row is
  // shown whenever there is more than one card to act on — the Group-by half is what's conditional,
  // not the row itself.
  var groupCount = computeSharedGroups().length;
  // Grouping and Collapse all are for the whole list; a filtered one (Needs a look, Spent) is short and open.
  el.hidden = (!anyCategorised && !flexAvailable) || lineView.filter !== "all";
  if(el.hidden) return;
  el.innerHTML = (anyCategorised || groupCount > 0
    ? '<span class="groupby-label">Group by</span>' +
      (anyCategorised ? [["type", "Essentials & Lifestyle"], ["category", "Category"], ["flex", "Flexible"]] : [["type", "Essentials & Lifestyle"], ["flex", "Flexible"]])
        .concat(propertyTargets(state).length ? [["property", "Property"]] : []).map(function(pair){
        var on = (state.budgetGroupBy === "category" || state.budgetGroupBy === "flex" || state.budgetGroupBy === "property" ? state.budgetGroupBy : "type") === pair[0];
        return '<button type="button" class="groupby-option' + (on ? " is-selected" : "") + '"' +
          ' data-budget-groupby="' + pair[0] + '" aria-pressed="' + (on ? "true" : "false") + '">' + pair[1] + '</button>';
      }).join("")
    : "") +
    (groupCount > 1 ? '<span class="groupby-break" aria-hidden="true"></span>' + budgetCollapseAllHtml() : "");
}
export function setTransactionsShowAll(value){
  transactionsShowAll = value;
  renderTransactions();
}
// The recent list leaves room for the import and spending tools below it.
var TRANSACTIONS_RECENT_COUNT = 10;
var PHONE_TRANSACTIONS_RECENT_COUNT = 5;
// Modern-mode open/closed state per row, same lifetime/shape as modernSharedRowOpen etc. — keyed
// "tx:<idx>" (idx is the transaction's real state.transactions[] position, stable across a
// resort) so an in-progress edit stays open across the rebuild a date edit triggers.
export var modernTransactionRowOpen = {};
// ---------------- Picking a budget line out of a long list ----------------
//
// Three places ask "which budget line is this?" — the transaction row's Linked-to select, the
// bank-import screen's per-merchant select, and the quick-log sheet's chips. A household a year
// in has forty-odd lines, and the two selects used to list every one of them flat, in *creation*
// order, which after a year is no order at all: finding "Spotify" meant reading the whole list.
//
// So the selects take the Budget tab's own shape — the same axis the user grouped it by (Type or
// Category), alphabetical within each group, via the very function that builds those cards. The
// dropdown then matches the list they were just looking at, and <optgroup> gives a native select
// (which on a phone is a full-screen wheel) headings to move between instead of one long run.
var RECENT_LINE_COUNT = 5;
function loggableGroups(){
  var loggable = {};
  loggableBudgetLineItems().forEach(function(item){ loggable[item.id] = true; });
  // Category, not the Budget tab's current axis. Grouping a picker by Needs/Wants puts two
  // headings in front of forty options and leaves the run under "Wants" as long as the flat list
  // was; grouping by category turns the same list into sixteen groups of three, which is the
  // whole point. Falls back to the type axis only when nothing is categorised, where category
  // would be one "Uncategorised" heading over everything.
  var anyCategorised = allBudgetLines().some(function(line){ return (line.item.category || "").trim(); });
  return computeSharedGroups(anyCategorised ? "category" : "type")
    .map(function(g){ return { key: g.key, items: g.items.filter(function(item){ return loggable[item.id]; }) }; })
    .filter(function(g){ return g.items.length; });
}
// The handful of lines logged against most recently, repeated above the groups. Same reasoning as
// the quick-log chips' recency ordering: the lines you log most often are by definition the ones
// you logged most recently, so this is the everyday spend sitting at the top of the list instead
// of being hunted for under "G". Listing an option twice is legal and the label is identical
// either way — only one of the two copies ever carries `selected` (see below), so the select
// still shows exactly one thing.
function recentlyUsedLines(){
  var lastByExpense = lastLoggedByExpense();
  return quickLogChipOrder()
    .filter(function(item){ return lastByExpense[item.id]; })
    .slice(0, RECENT_LINE_COUNT);
}
// v3.298: the same for every row of a list — worked out once per draw of the transaction list (drawTransactions
// holds it for that draw only), not per row: each row's recently-used lines scanned every transaction.
var optgroupBase = null;
function optgroupBaseNow(){
  if(optgroupBase) return optgroupBase;
  var groups = loggableGroups();
  var total = groups.reduce(function(n, g){ return n + g.items.length; }, 0);
  return { groups: groups, total: total, recent: total > QUICK_LOG_CHIP_COUNT ? recentlyUsedLines() : [] };
}
function withOptgroupBase(fn){
  optgroupBase = null; optgroupBase = optgroupBaseNow();
  try { return fn(); } finally { optgroupBase = null; }
}
export function budgetLineOptgroupsHtml(selectedId){
  var base = optgroupBaseNow();
  var groups = base.groups;
  var total = base.total;
  var seenSelected = false;
  function optionHtml(item){
    // First copy wins the `selected` attribute. Marking both would leave the browser to pick, and
    // a select with two selected options is a different kind of bug in every engine.
    var sel = !seenSelected && item.id === selectedId;
    if(sel) seenSelected = true;
    return '<option value="' + escapeAttr(item.id) + '"' + (sel ? " selected" : "") + '>' + escapeAttr(item.what) + '</option>';
  }
  var html = "";
  // Below the chip cap the whole list fits on one screen, and a "Recently used" group repeating
  // half of a six-line budget is noise rather than a shortcut.
  if(total > QUICK_LOG_CHIP_COUNT){
    var recent = base.recent;
    if(recent.length > 1) html += '<optgroup label="Recently used">' + recent.map(optionHtml).join("") + '</optgroup>';
  }
  return html + groups.map(function(g){
    return '<optgroup label="' + escapeAttr(g.key) + '">' + g.items.map(optionHtml).join("") + '</optgroup>';
  }).join("");
}
// The categories offered when *picking* one, alphabetical — state.categories is insertion order,
// which carries no meaning for a reader and drifts further from useful with every category added
// (same reasoning as sharedGroupOrder's). Not used for the management list on the Accounts page:
// that one is edited in place, and re-sorting it would move the row out from under the caret.
export function sortedCategories(){
  return (state.categories || []).slice().sort(function(a, b){
    return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
  });
}
function transactionLinkOptionsHtml(selectedId, selectEmpty = true){
  return '<option value=""' + (!selectedId && selectEmpty ? " selected" : "") + '>— One-off (not linked) —</option>' +
    budgetLineOptgroupsHtml(selectedId);
}
// Because deleteAccount() leaves the name on the rows that referenced it, a transaction can name an
// account that is no longer in state.accounts. A <select> whose value matches none of its options
// does not stay empty — the browser shows the *first* option, so the row would silently read
// "— No account —" and the next edit to any other field would save that lie over a real fact.
// (The ledger rows' own account fields are free-text inputs with a datalist, so they never had
// this problem; this select is the only place that did.) Keeping an explicit option for the
// missing name is what makes "the name survives a delete" true rather than merely intended.
export function transactionAccountOptionsHtml(selected, selectEmpty = true){
  var options = '<option value=""' + (!selected && selectEmpty ? " selected" : "") + '>— No account —</option>';
  var known = false;
  options += state.accounts.map(function(a){
    if(a.name === selected) known = true;
    return '<option value="' + escapeAttr(a.name) + '"' + (a.name === selected ? " selected" : "") + '>' + escapeAttr(a.name) + (a.type === "credit" ? " (card)" : a.type === "agent" ? " (agent)" : "") + '</option>';
  }).join("");
  if(selected && !known){
    options += '<option value="' + escapeAttr(selected) + '" selected>' + escapeAttr(selected) + ' (deleted)</option>';
  }
  return options;
}
// What the Review-expenses flow's logCurrentReviewCard() delegates to (the quick-log sheet builds
// its own transaction inline, since it also has to handle the unlinked One-off case).
// Deliberately leaves item.amount/freq untouched: the planned budget doesn't move just because
// this instance's actual spend differs from it.
export function logExpenseTransaction(item, amount, dateStr){
  // what stays empty on purpose: a linked transaction already shows its budget line's name
  // through transactionDisplayName(), so copying it in would just be a stale duplicate the
  // moment the budget line is renamed. The description field is there for the times the extra
  // detail actually matters ("Miscellaneous" → "new kettle"), not as a required label.
  var t = {
    id: genId("t"),
    date: dateStr || localDateStr(),
    amount: Number(amount) || 0,
    what: "",
    linkedExpenseId: item.id,
    account: item.account || ""
  };
  state.transactions.push(t);
  return t;
}
// A transaction's own account wins if set; otherwise falls back to its linked expense's account
// (e.g. a transaction linked to "Netflix" inherits Netflix's account without the user having to
// set it twice) — mirrors resolveSharedAmount()'s override-then-fallback shape.
export function transactionAccount(t){
  var direct = (t.account || "").trim();
  if(direct) return direct;
  if(t.linkedExpenseId){
    var item = budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
    if(item && item.account) return item.account;
  }
  return "";
}
// A transaction's own category wins if set; otherwise it inherits from its linked budget line —
// the same override-then-fallback shape as transactionAccount() above. Categorising a budget line
// therefore retroactively categorises everything ever logged against it, while a one-off with no
// line to inherit from can still carry its own.
export function transactionCategory(t){
  var direct = (t.category || "").trim();
  if(direct) return direct;
  if(t.linkedExpenseId){
    var linkedItem = budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
    if(linkedItem && (linkedItem.category || "").trim()) return linkedItem.category.trim();
  }
  return "";
}
// What a refund undoes, read live from the original transaction it points at (via `refundOf`)
// rather than a snapshot taken at log time — so if the original's own date or amount is later
// corrected, this label stays honest instead of quietly going stale. Null whenever there's
// nothing to say: no link was made, or the original it pointed at has since been deleted.
function refundTargetLabel(t){
  if(!t || !t.refundOf) return null;
  var original = state.transactions.find(function(x){ return x.id === t.refundOf; });
  if(!original) return null;
  return "refund of " + (original.date || "—") + "'s " + fmtCurrency2.format(Number(original.amount) || 0);
}
// Summary sub-line for a collapsed row — what it's linked to (or "One-off"), its resolved
// account, and (for a refund picked from quickLogRefundChipsHtml's list) which purchase it
// undoes, so the closed row already answers "what is this" without expanding it.
// Exported so app.js's live-input handlers can re-derive it to patch an open row's header text
// (see the tx-what/tx-link/tx-account cases) instead of waiting for a full renderTransactions().
export function transactionSummaryText(t){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  var acct = transactionAccount(t);
  // v3.138.0: no date — the list is grouped under a header per day.
  var bits = [linked ? linked.what : t.project ? "Paid from savings" : "One-off"];
  if(acct) bits.push(acct);
  var refundLabel = refundTargetLabel(t);
  if(refundLabel) bits.push(refundLabel);
  return bits.map(escapeAttr).join(" · ");
}
// The Description placeholder doubles as the "you don't have to fill this in" hint: for a linked
// transaction it shows the name it will be listed under if left blank, so the field reads as a
// refinement of an already-complete entry rather than a blank required box.
function transactionDescriptionPlaceholder(t){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  return linked && linked.what ? linked.what : "Optional note";
}
function txClassSelectHtml(t, idx){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  var lineCls = linked && linked.classification && linked.classification !== "N/A" ? linked.classification : "";
  var own = TX_CLASSES.indexOf(t.classification) !== -1 ? t.classification : "";
  return '<select class="tx-class field-control" data-tx-index="' + idx + '" aria-label="Counts as Essential or Lifestyle">' +
    '<option value=""' + (own ? '' : ' selected') + '>As its line' + (lineCls ? ' (' + escapeAttr(classWord(lineCls)) + ')' : '') + '</option>' +
    TX_CLASSES.map(function(c){ return '<option value="' + c + '"' + (own === c ? ' selected' : '') + '>' + classWord(c) + '</option>'; }).join("") + '</select>';
}
// One property lookup per list draw, not per row (calc/propertymoney.js propertyCache).
var propCache = { at: null, cache: null };
function propertyCacheFor(){ if(propCache.at !== state.transactions){ propCache.at = state.transactions; propCache.cache = propertyCache(state); } return propCache.cache; }
export function resetPropertyCache(){ propCache.at = null; }
function transactionRowHtml(t, idx){
  var dateInput = '<input type="date" class="tx-date field-control" data-tx-index="' + idx + '" value="' + escapeAttr(t.date || "") + '" aria-label="Date">';
  var whatInput = '<input type="text" class="tx-what field-control" data-tx-index="' + idx + '" value="' + escapeAttr(t.what || "") + '" placeholder="' + escapeAttr(transactionDescriptionPlaceholder(t)) + '" aria-label="Description (optional)" title="Optional — only worth filling in when the budget line\'s own name doesn\'t say enough (e.g. what the Miscellaneous spend actually was)">';
  // No min="0": a refund is a real transaction with a negative amount, and every sum downstream
  // already reads `s + (Number(t.amount) || 0)` rather than clamping.
  // The −/+ button is not decoration: a phone's numeric keypad has no minus key, so without it a
  // refund cannot be entered on the surface this app is mostly used from. It flips the sign of
  // whatever is in the field, which is also the only way to *undo* a refund with a thumb.
  var amountInput = '<div class="tx-amount-wrap">' +
    '<input type="number" step="0.01" class="tx-amount field-control" data-tx-index="' + idx + '" value="' + t.amount + '" aria-label="Amount (negative for a refund)">' +
    '<button type="button" class="tx-sign" data-tx-sign="' + idx + '" aria-label="' +
      (Number(t.amount) < 0 ? "Currently a refund — make it a spend" : "Make this a refund") + '"' +
      ' title="Switch between spend and refund">' + (Number(t.amount) < 0 ? "+" : "−") + '</button>' +
  '</div>';
  var linkSelect = '<select class="tx-link field-control" data-tx-index="' + idx + '" aria-label="Linked expense" title="Pick a budget line to log this transaction against — fills in its description and amount for you, or leave it as One-off for spend that has no matching budget line">' + transactionLinkOptionsHtml(t.linkedExpenseId) + '</select>';
  var acctSelect = '<select class="tx-account field-control" data-tx-index="' + idx + '" aria-label="Account">' + transactionAccountOptionsHtml(t.account || "") + '</select>';
  var eventId = t.project || t.trip;
  var event = eventId && (state.projects || []).concat(state.trips || []).find(function(b){ return b.id === eventId; });
  var plannedItem = eventItem(event, t.eventItemId);
  var share = sharedPurchaseFor(state, t);
  var propSub = propertySubHtml(t, state, propertyCacheFor());
  var summary = modernRowSummaryHtml({
    leadHtml: propSub ? '<span class="pm-icon' + (/is-ip/.test(propSub) ? ' is-ip' : '') + '" aria-hidden="true">⌂</span>' : categoryIconHtml(transactionCategory(t)),
    name: transactionDisplayName(t, state.shared),
    // v3.111.0: the bank's own text, when the name shown is a cleaned-up version of it.
    nameTitle: (t.what || "").trim() && transactionDisplayName(t, state.shared) !== t.what.trim() ? t.what.trim() : "",
    // November 2026: a property's money says which property and what for (calc/propertymoney.js).
    subLines: [propSub ? propSub + (transactionAccount(t) ? ' · ' + escapeAttr(transactionAccount(t)) : '') : transactionSummaryText(t), event ? '<span class="event-tag"><span class="visually-hidden">Event budget: </span>' + iconSvg("calendar",14) + ' ' + escapeAttr(event.name) + (plannedItem ? ' · ' + escapeAttr(plannedItem.name) : '') + '</span>' : ""],
    // November 2026: spending on no line says so beside its amount — it's kept out of the budget's figures.
    amountHtml: fmtCurrency2.format(Number(t.amount) || 0) + (share ? '<small class="cf-tag">Your share ' +
      fmtCurrency2.format(householdShare(t.amount, share.shares) / 100) + '</small>' : '') + (t.linkedExpenseId || propSub || event ? '' : '<small class="cf-tag">one-off</small>')
  });
  // "Linked to" leads (not Description) and autoFocus (see openNewRowModal) lands there for a
  // freshly-added transaction — picking a budget line first, before typing anything, mirrors the
  // quick-log sheet's chips and keeps this form from opening on a blank Description with no
  // obvious way to connect the transaction to a budget line at all. This is the deliberate
  // long-form path ("Add with full details"); the sheet is the everyday one.
  var fieldsHtml =
    // November 2026: What it's for — a budget line, a property (and which of its costs or lines), or a one-off.
    txForHtml(t, idx, linkSelect, state) +
    '<label class="m-edit-field">Event budget<select class="tx-project field-control" data-tx-index="' + idx + '">' + projectOptions(t.project || t.trip) + '</select></label>' +
    '<label class="m-edit-field tx-item-field"' + (event && event.items && event.items.length ? "" : " hidden") + '>Item (optional)<select class="tx-event-item field-control" data-tx-index="' + idx + '">' + eventItemOptions(event, t.eventItemId) + '</select></label>' +
    '<div class="m-edit-field span3"><label>Description <span class="label-optional">(optional)</span></label>' + whatInput + '</div>' +
    '<div class="m-edit-field"><label>Amount</label>' + amountInput + '</div>' +
    '<div class="m-edit-field"><label>Date</label>' + dateInput + '</div>' +
    '<div class="m-edit-field"><label>Account</label>' + acctSelect + '</div>' +
    // Budget → Tidy up: Essential or Lifestyle on this purchase, whatever its line is (the dog's toys on an Essential line).
    '<div class="m-edit-field"><label>Counts as</label>' + txClassSelectHtml(t, idx) + '</div>' +
    // v3.170.0 (item 201): the receipt — a photo or PDF, kept on this device and in the backup.
    '<div class="m-edit-field span3"><label>Receipt</label>' + receiptsFieldHtml(txOwnerKey(t, idx), t.receipts) + '</div>';
  // See modernPlainRowHtml's identical doneButtonHtml for why: every field here already
  // auto-saves as you type, but a transaction reads as a deliberate, dated action, not a setting
  // you tweak, so it gets an explicit confirm button the generic rows don't. data-row-toggle
  // re-uses wireModernRowToggle's existing "tap anything so-marked closes an open row" handling.
  var actionsHtml =
    '<button type="button" class="btn btn-primary btn-sm" data-row-toggle>Done</button>' +
    // v3.59.0: one bank line paid for several things → that many transactions; or merge them back.
    (t.splitGroup
      ? '<button type="button" class="btn btn-ghost btn-sm" data-tx-unsplit="' + escapeAttr(t.splitGroup) + '">Merge split</button>'
      : '<button type="button" class="btn btn-ghost btn-sm" data-tx-split="' + idx + '">Split</button>') +
    (event?.splitWithFriends === true && t.id && !t.splitGroup && !t.forProperty && t.amount > 0 ? '<button type="button" class="btn btn-ghost btn-sm" data-level="advanced" data-sharing-tx="' +
      escapeAttr(t.id) + '">' + (share ? "Edit shared split" : "Split with friends") + '</button>' : '') +
    '<button type="button" class="btn btn-danger btn-sm row-del" data-tx-del="' + idx + '">Delete</button>';
  var edit = modernRowEditHtml(fieldsHtml, actionsHtml);
  return modernRowShellHtml("tx", idx, modernTransactionRowOpen, summary, edit, { extraClass: "tx-row" + (t.splitGroup ? " is-split" : "") });
}
// Which slice of history the Transactions list shows. Session-only, matching the Shares picker it
// shares a definition with: a time window is a thing you look through, not a setting you configure,
// and one that persisted would have you wondering next week why half your spending is missing.
// Since v3.55.0 the window is the header's period rather than its own 1M/3M/6M picker: "Month" is
// the selected month, "Year" the selected year, "All" everything.
export var TX_SCOPES = [{ key: "month", label: "Month" }, { key: "year", label: "Year" }, { key: "all", label: "All" }];
export var transactionsRange = "month";
export function transactionScopeWindow(scope, todayStr){
  if(scope === "all") return null;
  if(scope === "year"){ var w = selectedYearWindow(todayStr); return { start: w.start, end: w.end, label: w.label }; }
  var ym = selectedMonth(todayStr), y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return { start: ym + "-01", end: ym + "-" + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0"), label: fmtDate(ym + "-01", {year:true}).replace(/^1 /, "") };
}
// The visible list heading states its effective window, including dated filter/trip overrides.
export function transactionDatesLabel(scope, filter, today){
  if(filter && filter.trip && !filter.from && !filter.to) return 'All dates';
  if(filter && (filter.from || filter.to)){
    if(filter.from && filter.to) return fmtDate(filter.from, {year:true}) + ' – ' + fmtDate(filter.to, {year:true});
    return filter.from ? 'From ' + fmtDate(filter.from, {year:true}) : 'Through ' + fmtDate(filter.to, {year:true});
  }
  var win = transactionScopeWindow(scope, today);
  return win ? win.label : 'All dates';
}
export function transactionScopeControlHtml(scope){
  return '<div class="cf-list-dates"><span class="cf-own-dates">List dates</span><div class="seg-control time-range-control" id="transactionsRange" role="group" aria-label="Spending list dates" aria-describedby="txScopeHelp">' +
    TX_SCOPES.map(function(r){
      var on = scope === r.key;
      return '<button type="button" class="seg-option' + (on ? " active" : "") + '" aria-pressed="' + on + '" data-tx-range="' + r.key + '">' + r.label + '</button>';
    }).join("") + '</div><span class="field-help" id="txScopeHelp">Month and Year use the selected period. All shows every date.</span></div>';
}
export function setTransactionsRange(value){
  transactionsRange = TX_SCOPES.some(function(r){ return r.key === value; }) ? value : "month";
  transactionsShowAll = false; // a new window is a new list; "show all" was about the old one
  renderTransactions();
}
export function renderTransactions(){ return keepUi(function(){ return withOptgroupBase(drawTransactions); }); }
function drawTransactions(){
  var container = document.getElementById("transactionsTable");
  var totalEl = document.getElementById("totalTransactionsAmount");
  if(!container) return;
  var lines = budgetLineItems();
  resetPropertyCache();
  var pc = propertyCacheFor();
  var all = cashflowEntries({ lines: lines, accountOf: transactionAccount, categoryOf: transactionCategory,
    nameOf: function(t){ return transactionDisplayName(t, state.shared); }, isPropertyMoney: function(t){ return isPropertyMoney(t, state, pc); } });
  var ownDates = hasOwnDates(txFilters);
  var dateLabel = transactionDatesLabel(transactionsRange, ownDates ? currentTxFilter() : null);
  var top = (transferForm.open ? transferFormHtml() : "");
  if(!all.length){
    if(totalEl) totalEl.textContent = fmtCurrency0.format(0);
    container.innerHTML = top + filterBarHtml([], lines, { dateLabel:dateLabel, scopeHtml: ownDates ? '<span class="cf-own-dates">Dates from the filter</span>' : transactionScopeControlHtml(transactionsRange) }) + emptyStateHtml("Nothing logged yet — log what you spend (or import a bank statement), and money received on the Income tab; both show up here, together with transfers between your accounts.", { add: "#quickLogBtn", label: "+ Log spend" });
    return;
  }
  // v3.168.0: a view or filter with its own dates (or a trip) decides the dates, not the header's period.
  var win = ownDates ? null : transactionScopeWindow(transactionsRange);
  var inScope = all.filter(function(e){ return !win || (e.date >= win.start && e.date <= win.end); });
  var shown = filterEntries(inScope, currentTxFilter());
  var totals = entryTotals(shown);
  // November 2026: the period as chips over the list — the budget's lines, one-offs, moved, money in (its own, whatever's
  // filtered), each a filter.
  var period = periodSummary(inScope);
  var filtered = txFiltersActive();
  // The header figure stays what it always was — spending — but now follows the filters too.
  if(totalEl) totalEl.textContent = fmtCurrency0.format(totals.out);
  var controlHtml = filterBarHtml(inScope, lines, { dateLabel:dateLabel, total: fmtCurrency0.format(totals.out), kinds: kindChipsHtml(period), scopeActive: !ownDates && transactionsRange !== 'month', scopeLabel: win ? win.label : 'All dates',
    scopeHtml: ownDates ? '<span class="cf-own-dates">Dates from the filter</span>' : transactionScopeControlHtml(transactionsRange) });
  var bulk = txSelect.on ? bulkBarHtml(transactionLinkOptionsHtml(null, false), transactionAccountOptionsHtml("", false),
    (state.projects?.length || state.trips?.length) ? projectOptions("") : "") : "";
  if(!shown.length){
    container.innerHTML = top + controlHtml + bulk +
      '<p class="ledger-note" style="margin:10px 0 0">' + (inScope.length ? "Nothing matches these filters." : "Nothing logged in " + escapeAttr(win ? win.label : "this window") + ". " +
        all.length + (all.length === 1 ? " entry sits" : " entries sit") + " outside it — choose Year or All in Filters, or another period in the header.") + '</p>';
    return;
  }
  var onPhone = typeof window !== "undefined" && window.innerWidth <= 720;
  var recentCount = onPhone ? PHONE_TRANSACTIONS_RECENT_COUNT : TRANSACTIONS_RECENT_COUNT;
  var hasMore = shown.length > recentCount;
  var visible = (transactionsShowAll || !hasMore) ? shown : shown.slice(0, recentCount);
  // v3.117.0: the table, on a wide screen when chosen.
  if(txGrid.on && (typeof window === "undefined" || window.innerWidth > 720)){
    container.innerHTML = top + controlHtml + bulk + (filtered ? totalsLineHtml(totals, shown.length, shown) : '') +
      txGridHtml(visible, { transactions: state.transactions, lineOptions: transactionLinkOptionsHtml, propertySub: function(t){ return propertySubHtml(t, state, pc); }, accountOptions: transactionAccountOptionsHtml, today: localDateStr(), picking: txSelect.on }) +
      (hasMore ? '<div class="ledger-footer"><button type="button" class="btn btn-sm btn-ghost" data-tx-show-all-toggle="' + (transactionsShowAll ? "0" : "1") + '">' + (transactionsShowAll ? "Show recent only" : "Show all " + shown.length) + '</button></div>' : '');
    return;
  }
  var lastDay = null, today = localDateStr();
  var rows = visible.map(function(e){
    var day = e.date && e.date !== lastDay ? dayHeaderHtml(e.date, today) : "";
    if(e.date) lastDay = e.date;
    return day + entryRowHtml(e);
  }).join("");
  function entryRowHtml(e){
    if(e.kind === "in") return inRowHtml(e);
    if(e.kind === "transfer") return transferRowHtml(e);
    var t = state.transactions[e.ref];
    var row = transactionRowHtml(t, e.ref);
    if(txSelect.on) row = '<div class="cf-row-wrap">' + selectBoxHtml(e.ref) + row + '</div>';
    if(splitEditing.idx === e.ref) row += splitEditorHtml(t, e.ref, function(id){ return transactionLinkOptionsHtml(id); });
    return row;
  }
  var toggleHtml = hasMore
    ? '<div class="ledger-footer"><button type="button" class="btn btn-sm btn-ghost" data-tx-show-all-toggle="' + (transactionsShowAll ? "0" : "1") + '">' +
        (transactionsShowAll ? "Show recent only" : "Show all " + shown.length) +
      '</button></div>'
    : "";
  var propNote = txFilters.direction === "property" ? propertyNoteHtml(shown.filter(function(e){ return e.kind === "out"; }).map(function(e){ return state.transactions[e.ref]; }), state) : '';
  container.innerHTML = top + controlHtml + bulk + propNote + (filtered && !propNote ? totalsLineHtml(totals, shown.length, shown) : '') + '<div class="m-rows">' + rows + '</div>' + toggleHtml;
}
// The entries currently on screen that are spending rows — what "Select all shown" picks.
export function visibleSpendingIndices(){
  var all = cashflowEntries({ lines: budgetLineItems(), accountOf: transactionAccount, categoryOf: transactionCategory });
  var win = hasOwnDates(txFilters) ? null : transactionScopeWindow(transactionsRange);
  return filterEntries(all.filter(function(e){ return !win || (e.date >= win.start && e.date <= win.end); }), currentTxFilter())
    .filter(function(e){ return e.kind === "out"; }).map(function(e){ return e.ref; });
}
export function addTransaction(){
  state.transactions.push({ id: genId("t"), date: localDateStr(), amount: 0, what: "", linkedExpenseId: null, account: "" });
  renderTransactions();
  renderActualVsPlannedPanel();
  commit(["transactions"]);
}
export function deleteTransaction(idx){
  var removed = state.transactions[idx];
  if(!removed) return;
  if(sharedEventForTransaction(state, removed)){ showToast("Remove the shared link in Event budgets before deleting this transaction"); return; }
  state.transactions.splice(idx, 1);
  renderTransactions();
  renderActualVsPlannedPanel();
  commit(["transactions"]);
  showUndoToast("Deleted transaction", function(){
    state.transactions.splice(Math.min(idx, state.transactions.length), 0, removed);
    renderTransactions();
    renderActualVsPlannedPanel();
    commit(["transactions"]);
  });
}

// ---------------- Actual vs. planned: this month's transactions against the budget ----------------
// Reuses the Dashboard's .acct-row layout (name / mid-detail / right-aligned figure) — the shape
// fits, and it keeps this panel visually consistent with the other "reality check" panels rather
// than inventing a new row style for one more three-column list.

// Session-only (not persisted) — which budget rows are expanded to show their own this-month
// transactions, keyed by the shared expense's id ("__unlinked" for the Uncategorized row).
// Mirrors modernSharedRowOpen's lifetime/shape: re-read on every render, reset on reload.
// What these budget lines actually put on this month's bills: every monthly (and sub-monthly) line
// plus only those less-than-monthly lines whose cycle opens this month. This is the denominator a
// single month's real spend can honestly be judged against — the smoothed sum over-states quiet
// months and under-states the month a quarterly bill lands, which is what made an on-plan payment
// read as a budget miss. It does mean the headline moves month to month, which is the point: real
// bills do.
// v3.109.0: long lists show what needs a look first and stop at a handful. entries: [{ over, size }]
// (anything else carried along); over > 0 means past its plan by that much. Over-plan entries come
// first, most over first, then the rest by size. Returns { shown, hidden } — hidden is a count.
export var LIST_CAP = 8;
export var listsShowAll = {};
export function capList(entries, n, showAll){
  var ranked = (entries || []).slice().sort(function(a, b){
    var ao = a.over > 0.5, bo = b.over > 0.5;
    if(ao !== bo) return ao ? -1 : 1;
    return ao ? b.over - a.over : b.size - a.size;
  });
  if(showAll || ranked.length <= n + 2) return { shown: ranked, hidden: 0 };
  return { shown: ranked.slice(0, n), hidden: ranked.length - n };
}
function showAllButtonHtml(key, hidden, open){
  if(open) return '<button type="button" class="btn btn-sm btn-ghost list-all-btn" data-list-all="' + key + '">Show fewer</button>';
  return hidden ? '<button type="button" class="btn btn-sm btn-ghost list-all-btn" data-list-all="' + key + '">Show all (' + hidden + ' more)</button>' : '';
}

// November 2026: Transactions' "Actual vs. planned" list is gone — Budget answers it (what's left, Needs a look, each
// line in words, a line's own sheet). The name stays: every edit that changes spending calls it, and it redraws the
// sections that read the month's transactions.
export function renderActualVsPlannedPanel(){
  renderPropertyAside();
  renderPatternLists();
  renderBillsCalendar();
  renderSpendCategoryChart();
  renderSpendingTrends();
  renderYearSpending();
  showPatternSpan(patternSpan.span);
}
// November 2026: beside Transactions, each property's money at a glance — only when there's a property.
function renderPropertyAside(){
  if(typeof document === "undefined") return;
  var card = document.getElementById("propertyMoneyCard"), body = document.getElementById("propertyMoneyBody");
  if(!card || !body) return;
  var html = propertyAsideHtml(state, localDateStr(), purchaseCardFigures);
  body.innerHTML = html;
  card.hidden = !html;
}
// ---------------- Patterns as one list (round 3, board G) ----------------
// Each category once: its amount for the span, a word against its usual, and its last six months as a small line.
// This month compares the month so far with the same days of earlier months (never a whole one with part of one);
// 6 months is a typical month over the last full ones, with a streak only when the months say so. One-offs (no line)
// are out. The charts that used to be the whole card are folded under each list.
function sparkSvg(values, up){
  var vals = values.length ? values : [0], mx = Math.max.apply(null, vals), mn = Math.min.apply(null, vals), r = (mx - mn) || 1;
  var step = vals.length > 1 ? 60 / (vals.length - 1) : 0;
  var pts = vals.map(function(v, i){ return (2 + i * step).toFixed(1) + "," + (21 - (v - mn) / r * 18).toFixed(1); }).join(" ");
  return '<svg class="pat-spark' + (up ? " is-up" : "") + '" viewBox="0 0 64 24" width="64" height="24" aria-hidden="true"><polyline points="' + pts + '"/></svg>';
}
export function patternsListHtml(span, todayStr){
  var view = spendingTrends(spendingTransactions(state).filter(function(t){ return t && t.linkedExpenseId; }), { months: 6, lookback: 3, minSpend: 0,
    categoryFor: transactionCategory, uncategorisedLabel: UNCATEGORISED, todayStr: todayStr });
  if(view.monthsCovered < 1 || !view.rows.length) return emptyStateHtml("Nothing spent on a budget line yet — log or import spending and each category shows here with its usual.", { add: "#quickLogBtn", label: "+ Log spend" });
  var last = view.months.length - 1, comparing = view.monthsCovered >= 3, by = view.complete ? "" : " by the " + ordinal(view.throughDay);
  var money = function(v){ return fmtCurrency0.format(Math.round(v)); };
  var rows = view.rows.map(function(r){
    var settled = view.complete ? r.values : r.values.slice(0, last);
    var amt, note, warn = false;
    if(span === "six"){
      amt = settled.length ? settled.reduce(function(a, b){ return a + b; }, 0) / settled.length : 0;
      var rising = comparing && r.risingStreak >= 2, falling = comparing && r.fallingStreak >= 2;
      note = rising ? "rising — up " + r.risingStreak + " months running" : falling ? "settling — down " + r.fallingStreak + " months running" : "steady";
      warn = rising;
    } else {
      amt = view.complete ? r.values[last] : r.mtdValues[last];
      var usual = r.trend ? r.trend.average : null;
      if(!comparing || usual == null) note = amt > 0 ? "no usual yet" : "none yet";
      else {
        var d = amt - usual, near = Math.max(30, usual * 0.1);
        note = Math.abs(d) < near ? "about usual" + by : money(Math.abs(d)) + (d > 0 ? " above" : " under") + " usual" + by;
        warn = d > Math.max(60, usual * 0.2);
      }
    }
    return { r: r, amt: amt, note: note, warn: warn };
  });
  var quiet = rows.filter(function(x){ return x.amt < 0.5; }).length;
  rows = rows.filter(function(x){ return x.amt >= 0.5; }).sort(function(a, b){ return b.amt - a.amt; });
  var total = rows.reduce(function(s, x){ return s + x.amt; }, 0);
  var head, vs = "", how;
  if(span === "six"){
    head = "A typical month · last " + (view.complete ? view.months.length : Math.max(1, last)) + " full months";
    how = "The average of those months. The line beside each shows every one of them.";
  } else {
    head = "Spent on your budget · " + (view.complete ? "last month" : "this month so far");
    var tt = view.totalsTrend;
    if(comparing && tt){ var dd = tt.current - tt.average; vs = Math.abs(dd) < Math.max(50, tt.average * 0.05) ? "about usual" + by : money(Math.abs(dd)) + (dd > 0 ? " above" : " under") + " usual" + by; }
    how = view.complete ? "Compared with your usual month." : "A month in progress is compared with your usual by this day of the month — never with a whole month.";
  }
  var list = '<ul class="pat-list">' + rows.map(function(x){
    return '<li class="' + categoryColorClass(x.r.category) + '"><span class="pat-name"><b>' + escapeAttr(x.r.category) + '</b><small' + (x.warn ? ' class="is-warn"' : '') + '>' + escapeAttr(x.note) + '</small></span>' +
      '<b class="pat-amt">' + money(x.amt) + '</b>' + sparkSvg(x.r.values, x.warn) + '</li>';
  }).join("") + '</ul>' + (quiet ? '<p class="pat-quiet">' + quiet + ' more categor' + (quiet === 1 ? 'y' : 'ies') + ' with nothing ' + (span === "six" ? 'in these months' : 'yet' + by) + '.</p>' : '');
  return '<div class="pat-head"><span class="pat-k">' + escapeAttr(head) + '</span><span class="pat-v"><b>' + money(total) + '</b>' + (vs ? '<span class="' + (/above/.test(vs) ? "is-warn" : "") + '">' + escapeAttr(vs) + '</span>' : '') + '</span><p class="pat-how">' + escapeAttr(how) + '</p></div>' +
    '<div class="pat-cols" aria-hidden="true"><span>Category</span><span>' + (span === "six" ? "A month" : "So far") + '</span><span>6 months</span></div>' + list;
}
function renderPatternLists(){
  if(typeof document === "undefined") return;
  [["month", "patternsMonthList"], ["six", "patternsSixList"]].forEach(function(x){ var el = document.getElementById(x[1]); if(el) el.innerHTML = patternsListHtml(x[0]); });
}
// November 2026: Transactions' Patterns — one card, one span at a time. Remembered on this device.
export var patternSpan = { span: "month" };
try { var savedSpan = typeof localStorage !== "undefined" && localStorage.getItem("wealthPlanner.patternSpan"); if(savedSpan === "year" || savedSpan === "six") patternSpan.span = savedSpan; } catch(e){}
export function showPatternSpan(span){
  if(typeof document === "undefined") return;
  var card = document.getElementById("patternsCard");
  if(!card) return;
  var btn = card.querySelector('[data-pattern-span="' + span + '"]');
  // Simple mode puts 6 months away (data-level="advanced"): a remembered span with no button to show it falls back.
  if(!btn || getComputedStyle(btn).display === "none") span = "month";
  if(span !== patternSpan.span){ patternSpan.span = span; try { localStorage.setItem("wealthPlanner.patternSpan", span); } catch(e){} }
  card.querySelectorAll("[data-pattern-span]").forEach(function(b){ var on = b.getAttribute("data-pattern-span") === span; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
  card.querySelectorAll("[data-pattern-pane]").forEach(function(p){ p.hidden = p.getAttribute("data-pattern-pane") !== span; });
  var label = document.getElementById("patternsLabel");
  if(label) label.textContent = span === "year" ? householdYearToDate().displayLabel : span === "six" ? "last 6 months" : monthPhrase(selectedMonth()).replace(/^in /, "");
}


// ---------------- Accounts: named money sources, used to group transactions into a credit card's statement cycle ----------------
// ---------------- Categories: the "where does it go" rollup ----------------
// A second, orthogonal axis to `classification` (Needs/Wants/Savings). Classification answers
// "is this discretionary?" and groups the Budget list; a category answers "where does it go?" and
// only ever *reports* — it never regroups the list, because two competing groupings on one page
// would be harder to read than either alone.
//
// Stored as the name on the line, not an id, matching how `account` works: renaming retargets
// every referencing row (renameCategoryEverywhere below), which keeps CSV exports and hand-edited
// backups readable rather than full of opaque ids.
function categoryRowHtml(name, idx){
  // Counted across every budget line, not just state.shared — housing and investment-property
  // costs carry categories too, and a manager that reported "unused" for a category three of them
  // sit on would be actively misleading about what deleting it costs.
  var usedBy = budgetLineItems().filter(function(item){ return (item.category || "") === name; }).length;
  // #261: each row's delete is named for its category — 15 alike "Delete category"s didn't say which one a delete removes
  // — through aria-labelledby on hidden "Delete" plus the name field, so a rename keeps it right as it's typed. The name
  // field is described by its usage: what a rename retargets.
  var nameInput = '<input type="text" class="cat-mgmt-name" id="cat-name-' + idx + '" data-cat-index="' + idx + '" value="' + escapeAttr(name) + '" placeholder="Category name" aria-label="Category name" aria-describedby="cat-used-' + idx + '">';
  var usage = '<span class="cat-mgmt-count visually-hidden" id="cat-used-' + idx + '">' + (usedBy ? usedBy + (usedBy === 1 ? " line" : " lines") : "unused") + '</span>';
  var delBtn = '<span class="visually-hidden" id="cat-del-' + idx + '-lbl">Delete</span><button type="button" class="btn btn-danger btn-sm row-del cat-mgmt-delete" data-cat-del="' + idx + '" aria-labelledby="cat-del-' + idx + '-lbl cat-name-' + idx + '">✕</button>';
  // #426: folded — the row is its icon, name and use; open, it renames, recolours and deletes. 15 rows of three
  // controls each made this the busiest view in the app for something set up once. A new (blank) category opens.
  var label = '<span class="cat-fold-name">' + (name ? escapeAttr(name) : '<em>New category</em>') + '</span>';
  var usageShort = '<span class="cat-mgmt-count">' + (usedBy ? usedBy + (usedBy === 1 ? " line" : " lines") : "unused") + '</span>';
  return '<details class="m-row acct-mgmt-row cat-fold" data-cat-index="' + idx + '"' + (name ? '' : ' open') + '>' +
    '<summary class="cat-fold-summary">' + categoryIconHtml(name) + label + usageShort + '</summary>' +
    '<div class="m-row-summary cat-fold-body" style="cursor:default;flex-wrap:wrap;gap:8px">' + categoryLookPickerHtml(name, idx) + nameInput + usage + delBtn + '</div>' +
  '</details>';
}
// v3.157.0 (item 187): the category's colour and icon — its badge opens a choice of both. Which one
// is open lives here, by name, so a re-render after a pick keeps it open.
export var categoryLookUi = { open: "" };
export function categoryLookPickerHtml(name, idx){
  if(!name) return '<span class="cat-icon cat-c-9" aria-hidden="true">' + iconSvg("dot") + '</span>';
  var look = categoryLook(name, state.categoryLooks);
  var colors = "";
  for(var c = 0; c < CATEGORY_COLORS; c++){
    colors += '<button type="button" class="cat-swatch cat-c-' + c + (c === look.color ? ' is-on' : '') + '" data-cat-look="' + idx + '" data-cat-color="' + c + '" aria-label="Colour ' + (c + 1) + '" aria-pressed="' + (c === look.color) + '"></button>';
  }
  var icons = CATEGORY_ICONS.map(function(ic){
    return '<button type="button" class="cat-icon-pick cat-c-' + look.color + (ic === look.icon ? ' is-on' : '') + '" data-cat-look="' + idx + '" data-cat-icon="' + ic + '" aria-label="Icon: ' + ic + '" aria-pressed="' + (ic === look.icon) + '">' + iconSvg(ic) + '</button>';
  }).join("");
  return '<details class="cat-look"' + (categoryLookUi.open === name ? ' open' : '') + ' data-cat-look-for="' + escapeAttr(name) + '">' +
    '<summary aria-label="Colour and icon for ' + escapeAttr(name) + '">' + categoryIconHtml(name) + '</summary>' +
    '<div class="cat-look-panel"><div class="cat-look-colors">' + colors + '</div><div class="cat-look-icons">' + icons + '</div>' +
    (look.custom ? '<button type="button" class="link-btn cat-look-reset" data-cat-look="' + idx + '" data-cat-look-reset>Back to the default</button>' : '') +
    '</div></details>';
}
// Sets one of a category's colour or icon (or clears both, with reset).
export function setCategoryLook(idx, field, value){
  var name = state.categories[idx];
  if(!name) return;
  if(!state.categoryLooks) state.categoryLooks = {};
  if(field === "reset"){ delete state.categoryLooks[name]; return; }
  var own = Object.assign({}, state.categoryLooks[name] || {});
  own[field] = field === "color" ? Number(value) : value;
  state.categoryLooks[name] = own;
}
export function renderCategories(){
  var container = document.getElementById("categoriesTable");
  if(!container) return;
  if(!state.categories.length){
    container.innerHTML = '<p class="ledger-note" style="margin:0">No categories yet — add one below to start grouping budget lines for the spending charts.</p>';
    return;
  }
  container.innerHTML = '<div class="m-rows">' + state.categories.map(categoryRowHtml).join("") + '</div>';
}
export function addCategory(){
  state.categories.push("");
  renderCategories();
  commit(["categories"]);
}
// Renaming retargets every budget line pointing at the old name, so a rename is a rename rather
// than a silent orphaning — same contract as renameAccountEverywhere below.
export function renameCategoryEverywhere(oldName, newName){
  if(!oldName || oldName === newName) return;
  // "Everywhere" means every array a budget line can live in — including scenarios you aren't
  // currently in. A rename that skipped them would leave the old name behind on rows the Budget
  // tab shows the moment you switch scenario, and migrateState's seed-from-usage pass would then
  // helpfully re-add the category you just renamed away from.
  everyCategorisableArray().forEach(function(items){
    items.forEach(function(item){ if((item.category || "") === oldName) item.category = newName; });
  });
  // Its colour and icon go with it.
  state.categoryLooks = renameCategoryLook(state.categoryLooks, oldName, newName);
}
// Every array whose rows carry a category, across all scenarios and properties — deliberately
// wider than budgetLineItems() (which is only what the Budget tab currently lists) because
// renaming and deleting a category have to reach rows that aren't on screen right now.
function everyCategorisableArray(){
  var arrays = [state.shared];
  Object.keys(state.home || {}).forEach(function(name){ if(Array.isArray(state.home[name])) arrays.push(state.home[name]); });
  (state.properties || []).forEach(function(p){ if(Array.isArray(p.expenses)) arrays.push(p.expenses); });
  return arrays;
}
// Deleting a category never deletes the budget lines using it — they fall back to uncategorised,
// which the charts report honestly as its own slice. Losing a label should not lose data.
export function deleteCategory(idx){
  var removed = state.categories[idx];
  if(removed == null) return;
  var orphaned = everyCategorisableArray().reduce(function(acc, items){
    return acc.concat(items.filter(function(item){ return (item.category || "") === removed; }));
  }, []);
  var removedLook = state.categoryLooks && state.categoryLooks[removed];
  state.categories.splice(idx, 1);
  orphaned.forEach(function(item){ item.category = ""; });
  if(removedLook) delete state.categoryLooks[removed];
  renderCategories();
  commit(["categories", "categoryLooks", "shared", "home", "properties", "transactions"]);
  showUndoToast('Deleted "' + (removed || "category") + '"' + (orphaned.length ? " — " + orphaned.length + " line" + (orphaned.length === 1 ? "" : "s") + " uncategorised" : ""), function(){
    state.categories.splice(Math.min(idx, state.categories.length), 0, removed);
    orphaned.forEach(function(item){ item.category = removed; });
    if(removedLook) state.categoryLooks[removed] = removedLook;
    renderCategories();
    commit(["categories", "categoryLooks", "shared", "home", "properties", "transactions"]);
  });
}
// Every category that currently carries something, plus an "Uncategorised" bucket when anything
// is left over. valueFor is what to total per budget line — the planned monthly figure on the
// Budget tab, this month's real spend on Spending — so one function serves both charts.
export function categoryTotals(items, valueFor){
  var byName = {};
  var order = [];
  items.forEach(function(item){
    var name = (item.category || "").trim() || UNCATEGORISED;
    var value = valueFor(item);
    if(!value) return;
    if(byName[name] == null){ byName[name] = 0; order.push(name); }
    byName[name] += value;
  });
  // Biggest first: a spending chart is read to find where the money went, and that answer should
  // be the first thing in the legend rather than something to hunt for.
  return order.map(function(name){ return { key: name, monthly: byName[name] }; })
    .sort(function(a, b){ return b.monthly - a.monthly; });
}
// The by-category chart, used twice: planned spend on the Budget tab, real spend this month on
// Spending. Same 100%-stacked bar + legend as sharedCompositionBarHtml above, but coloured from
// the cycling series palette rather than the fixed Needs/Wants/Savings swatches — a category set
// is user-defined and open-ended, so its colours have to come from position rather than name.
//
// Nothing is drawn below two segments: a single full-width bar labelled with the only category
// in play says nothing the total above it doesn't already say.
// barless renders the legend alone. The Budget tab uses it because the composition bar directly
// below already splits the same money by Needs/Wants — two stacked 100% bars, both labelled in
// percentages, compete for the same glance and neither wins. What's genuinely new there is the
// number ("Car $250/mo" across four separate lines), not another bar, so Budget gets the totals
// and Spending — where "where did it actually go" is the whole question — gets the full chart.
// v3.164.0 (item 194): the flexible view's head — the three totals (the same money the cards add up
// to), and the one number to steer by: what's left of the flexible amount this month, category by
// category, each able to roll what it doesn't spend into next month.
export function flexSummaryHtml(){
  var scenario = currentScenario();
  var lines = allBudgetLines().map(function(l){ return { item: l.item, monthly: sumFieldForScenario([l.item], scenario, "monthly") }; });
  if(!lines.length) return "";
  var t = flexTotals(lines);
  var ym = selectedMonth();
  var m = flexMonth(lines, state.transactions, ym, { categoryOf: transactionCategory, rollover: state.rollover || {} });
  var cell = function(k){ return '<div class="flex-tot flex-' + k + '"><span>' + FLEX_LABELS[k] + '</span><b>' + fmtCurrency0.format(t[k]) + '</b><small>/mo</small></div>'; };
  var rows = m.byCategory.map(function(c){
    // Over by less than 50 cents reads "$0 over" — that's on budget.
    var over = c.left < -0.5;
    return '<div class="flex-cat">' + categoryIconHtml(c.category === "Other" ? "" : c.category, { small: true }) +
      '<div class="flex-cat-main"><span class="flex-cat-name">' + escapeAttr(c.category) + '</span>' +
        '<small>' + fmtCurrency0.format(c.spent) + ' of ' + fmtCurrency0.format(c.planned) + (c.rolled ? ' ' + (c.rolled > 0 ? '+ ' : '− ') + fmtCurrency0.format(Math.abs(c.rolled)) + ' rolled over' : '') + '</small>' +
        '<label class="flex-roll" title="Carry what this category doesn\'t spend (or overspends) into next month"><input type="checkbox" data-rollover="' + escapeAttr(c.category) + '"' + (c.rollover ? ' checked' : '') + '> Roll over</label></div>' +
      '<span class="flex-cat-fig' + (over ? ' over' : '') + '">' + (over ? '▲\u00a0' + fmtCurrency0.format(-c.left) + ' over' : fmtCurrency0.format(Math.max(0, c.left)) + ' left') + '</span></div>';
  }).join("");
  return '<div class="flex-summary">' +
    '<div class="flex-tots">' + cell("fixed") + cell("flex") + cell("nonmonthly") + '</div>' +
    '<div class="flex-left"><span>Flexible ' + escapeAttr(monthPhrase(ym)) + '</span><b class="' + (m.left < -0.5 ? "over" : "") + '">' +
      (m.left < -0.5 ? '<span aria-hidden="true">▲ </span>' + fmtCurrency0.format(-m.left) + ' over' : fmtCurrency0.format(Math.max(0, m.left)) + ' left') + '</b>' +
      '<small>' + fmtCurrency0.format(m.spent) + ' spent of ' + fmtCurrency0.format(m.planned) + (m.rolled ? ', ' + (m.rolled > 0 ? '+' : '−') + fmtCurrency0.format(Math.abs(m.rolled)) + ' rolled over' : '') + '</small></div>' +
    (rows ? '<div class="flex-cats">' + rows + '</div>' : '') + '</div>';
}
export function categoryChartHtml(groups, unit, opts){
  opts = opts || {};
  if(groups.length < 2) return "";
  // A category can net negative now that refunds are real transactions — return more than you
  // bought in a month and Clothing is -$40. A proportional bar has no way to draw that: the
  // segment inverts to a negative width and, because the negative shrinks the denominator, every
  // other segment's percentage climbs past its true share and the bar overflows its track. So the
  // bar is built from the positive categories only, and the negatives stay in the legend where a
  // credit reads correctly as a credit.
  var positives = groups.filter(function(g){ return g.monthly > 0; });
  var total = positives.reduce(function(sum, g){ return sum + g.monthly; }, 0);
  if(total <= 0) return "";
  // v3.157.0: each category in its own colour, the same one its rows and cards use.
  var colorOf = {};
  groups.forEach(function(g){ colorOf[g.key] = g.key === UNCATEGORISED ? "cat-c-9" : categoryColorClass(g.key); });
  var segs = positives.map(function(g){
    var pct = g.monthly / total;
    return '<div class="rule-seg cat-seg ' + colorOf[g.key] + '" style="width:' + (pct * 100) + '%"' +
      figureAttrs(g.key + ': ' + fmtCurrency0.format(g.monthly) + unit + ' (' + fmtPercent1.format(pct) + ')') + '>' +
      (pct > 0.12 ? segLabel(fmtPercent1.format(pct)) : "") + '</div>';
  }).join("");
  var legend = groups.map(function(g){
    return '<div class="rule-legend-item' + (g.monthly < 0 ? " is-credit" : "") + '"><span class="rule-swatch cat-seg ' + colorOf[g.key] + '"></span>' +
      escapeAttr(g.key) + ' <b>' + fmtCurrency0.format(g.monthly) + '</b>' +
      (g.monthly < 0 ? ' <span class="cat-credit-tag">net refund</span>' : "") + '</div>';
  }).join("");
  var bar = opts.barless ? "" : '<div class="rule-bar">' + segs + '</div>';
  var refundHelp = groups.some(function(g){ return g.monthly < 0; }) ? '<p class="ledger-note help">A net refund means more came back than went out in that category.</p>' : '';
  return refundHelp + '<div class="cat-chart' + (opts.barless ? " cat-chart-compact" : "") + '">' + bar + '<div class="rule-legend">' + legend + '</div></div>';
}
// Real spend this month per category, resolved through each transaction's linked budget line —
// so categorising a line retroactively categorises everything ever logged against it, and a
// one-off with no link falls into its own bucket rather than being dropped.
// Every budget line the Budget tab lists — shared plus the active scenario's housing. Exported so
// the actual-vs-planned panel totals exactly what the list shows, rather than the two disagreeing
// about whether rent counts.
export function budgetLineItems(scenario){
  return budgetLineSources(state, scenario || currentScenario()).flatMap(function(source){ return source.items; });
}
// The subset you can actually log spend against. A computed line (a synced home-loan repayment, a
// property manager fee worked out from the rent) is a real cost and stays in the list and in the
// totals — but its amount isn't yours to set and there's no bill to fall behind on paying, so
// offering it as a quick-log chip or queuing it under "Catch up on overdue" is asking for a
// confirmation of something the app already knows. Same rows exportExpensesCsv() skips, same
// reason.
export function loggableBudgetLineItems(scenario){
  return budgetLineItems(scenario).filter(function(item){ return !item.computed; });
}
export function renderSpendCategoryChart(){
  var el = document.getElementById("spendCategoryChart");
  if(!el) return;
  var monthTxns = transactionsInMonth(state.transactions);
  var byCategory = {};
  var order = [];
  // November 2026: a purchase on no budget line is a one-off — a home's purchase costs were nearly half a real month's
  // chart. It's left out and said underneath, by category, so the chart shows where the budget's money went.
  var oneOff = {}, oneOffTotal = 0;
  monthTxns.forEach(function(t){
    if(!t.linkedExpenseId){
      var v = Math.round((Number(t.amount) || 0) * 100) / 100;
      if(v){ var c = transactionCategory(t) || "no category"; oneOff[c] = (oneOff[c] || 0) + v; oneOffTotal += v; }
      return;
    }
    var name = transactionCategory(t) || UNCATEGORISED;
    var value = Math.round((Number(t.amount) || 0) * 100) / 100;
    if(!value) return;
    if(byCategory[name] == null){ byCategory[name] = 0; order.push(name); }
    byCategory[name] += value;
  });
  var groups = order.map(function(name){ return { key: name, monthly: byCategory[name] }; })
    .sort(function(a, b){ return b.monthly - a.monthly; });
  var html = categoryChartHtml(groups, "");
  var oneOffNames = Object.keys(oneOff).sort(function(a, b){ return oneOff[b] - oneOff[a]; });
  var note = Math.abs(oneOffTotal) >= 0.5 ? '<p class="ledger-note cat-chart-oneoff">Not in the chart: <b>' + fmtCurrency0.format(oneOffTotal) + '</b> on no budget line (' +
    oneOffNames.slice(0, 3).map(function(c){ return escapeAttr(c) + ' ' + fmtCurrency0.format(oneOff[c]); }).join(", ") + (oneOffNames.length > 3 ? ', and ' + (oneOffNames.length - 3) + ' more' : '') + ').</p>' : '';
  el.innerHTML = html ? '<div class="cat-chart-title" title="Spent by category ' + escapeAttr(monthPhrase(selectedMonth())) + '">By category</div>' + html + note
    : (note ? emptyStateHtml("Nothing spent on a budget line yet " + monthPhrase(selectedMonth()) + ".", { done: true }) + note : "");
  el.hidden = !el.innerHTML;
}
// ---------------- Spending over time ----------------
//
// The one view in this app that compares you against *yourself* rather than against a number you
// typed in. Everything else here answers "am I over budget this month"; this answers "is this
// getting worse", which is the question daily logging is actually paying for.
//
// Built as bar strips rather than the wide category-by-month grid the plan called for. On a 390px
// screen a six-column numeric table is a horizontal scroll you have to work at, and the shape of
// a category over six months is exactly the sort of thing a chart says instantly and a row of
// figures doesn't. The figures are still there, one <details> away, for anyone who wants them.

// How many months of history the strip shows, and how many prior months the average is taken
// over. Six reads well at 390px (six bars, six short labels) and gives the 3-month average three
// clear months of runway behind it.
var TRENDS_MONTHS = 6;
var TRENDS_LOOKBACK = 3;
// Below this, a category's window total isn't worth a row: a $4 line that doubled is a true
// statement and a useless one. Deliberately on the six-month total, not on one month, so a
// genuinely lumpy category (car rego once a year) still keeps its place.
var TRENDS_MIN_SPEND = 50;
// Below this many logged months, the panel shows the bars and the numbers but makes no comparison
// claims — no deltas, no "up N months running".
//
// The reason is a limit no amount of arithmetic gets around: **the app cannot tell "spent more"
// from "logged more thoroughly."** On a test household's data August was logged mostly in its last
// week and September mostly in its first, so even a same-days-of-the-month comparison reported
// "515% more" — a statement about logging habits wearing the clothes of a statement about
// spending. Two points can't distinguish a trend from a difference; three can start to. It also
// matches what this panel exists to be able to say: "groceries have climbed three months running".
var TRENDS_MIN_MONTHS_FOR_COMPARISON = 3;

// "11th", "22nd", "3rd" — used in the like-for-like wording ("$1,500 by the 11th"), which is the
// one phrase that tells the reader the comparison isn't against whole months.
function ordinal(n){
  var rem100 = n % 100;
  if(rem100 >= 11 && rem100 <= 13) return n + "th";
  var suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10];
  return n + (suffix || "th");
}
function trendDeltaHtml(trend, opts){
  opts = opts || {};
  // Nothing spent this month. Distinguished from "new" because they look identical in the data
  // (both have a null trend) and mean opposite things: a category you've just started spending
  // in, versus one that's gone quiet — car rego, six months ago, and nothing since.
  if(opts.current === 0){
    return '<span class="trend-delta flat">none yet</span>';
  }
  if(!trend) return '<span class="trend-delta none">new</span>';
  var cls = trend.direction === "up" ? "up" : (trend.direction === "down" ? "down" : "flat");
  var arrow = trend.direction === "up" ? "▲" : (trend.direction === "down" ? "▼" : "–");
  var label = trend.direction === "flat" ? "level" : fmtPercent0.format(Math.abs(trend.deltaPct));
  // "up" is bad here and "down" is good — this is spending, not net worth. Worth stating, since
  // every other up/down pair in this app (asset trends, capital gain) means the opposite.
  var through = trend.complete ? "" : " by the " + ordinal(trend.throughDay);
  var title = "Spent " + fmtCurrency0.format(trend.current) + through +
    (trend.lookback === 1
      ? " against last month's " + fmtCurrency0.format(trend.average)
      : " against a " + fmtCurrency0.format(trend.average) + " average over the previous " + trend.lookback + " months") +
    through;
  return '<span class="trend-delta ' + cls + '"' + figureAttrs(title) + '>' + arrow + " " + escapeAttr(label) + '</span>' +
    (opts.showBase && trend ? '<span class="trend-base">vs ' + fmtCurrency0.format(trend.average) + ' avg</span>' : "");
}

// One category's six months, as bars scaled to that category's own biggest month. Scaled per-row
// rather than across the whole panel on purpose: this strip is there to show a *shape*, and
// against a household's largest category every other row would be a flat line of nubs.
function trendSparkHtml(row, months, monthProgress){
  var max = Math.max.apply(null, row.values.concat([0]));
  var lastIdx = months.length - 1;
  return '<div class="trend-spark" role="img" aria-label="' + escapeAttr(row.category + " by month: " +
      months.map(function(m, i){ return monthKeyLabel(m, months[lastIdx]) + " " + fmtCurrency0.format(row.values[i]) + (i === lastIdx && monthProgress < 1 ? " so far" : ""); }).join(", ")) + '">' +
    months.map(function(m, i){
      var value = row.values[i];
      // A zero month still gets a visible sliver, so the bar row reads as six months throughout
      // rather than appearing to start late.
      var pct = max > 0 ? Math.max(value > 0 ? 6 : 2, (value / max) * 100) : 2;
      var partial = i === lastIdx && monthProgress < 1;
      // A month that netted negative — refunds outran spending — clamps to the same 2% sliver a
      // month with nothing logged gets, so without its own class the two are indistinguishable and
      // the one that's actually interesting reads as missing data.
      var credit = value < 0;
      return '<div class="trend-bar' + (i === lastIdx ? " current" : "") + (partial ? " partial" : "") + (credit ? " credit" : "") + '"' +
          ' title="' + escapeAttr(monthKeyLabel(m, months[lastIdx]) + " · " + fmtCurrency0.format(value) +
            (partial ? " so far" : "")) + '">' +
        '<div class="trend-bar-track"><div class="trend-bar-fill" style="height:' + pct + '%"></div></div>' +
        '<span class="trend-bar-label">' + escapeAttr(monthKeyLabel(m, months[lastIdx])) + '</span>' +
      '</div>';
    }).join("") +
  '</div>';
}

// The "climbing three months running" callouts — the single sentence this whole section exists to
// be able to say. Only streaks of 2+ qualify: one month up on the last is noise, and saying so
// every month would train people to ignore the line.
function trendAlertsHtml(rows){
  var alerts = [];
  rows.forEach(function(r){
    // November 2026: a streak runs on whole months; this month, so far, can say the opposite ("Housing up 4 months
    // running" beside "Housing ▼56%"). Then the streak isn't claimed — the row's own figure says what's happening.
    var now = r.trend && r.trend.direction;
    if(r.risingStreak >= 2 && now === "down") return;
    if(r.fallingStreak >= 2 && now === "up") return;
    if(r.risingStreak >= 2){
      alerts.push({ cls: "up", text: r.category + " up " + r.risingStreak + " months running" });
    } else if(r.fallingStreak >= 2){
      alerts.push({ cls: "down", text: r.category + " down " + r.fallingStreak + " months running" });
    }
  });
  if(!alerts.length) return "";
  return '<div class="trend-alerts">' + alerts.map(function(a){
    return '<span class="trend-alert ' + a.cls + '">' + escapeAttr(a.text) + '</span>';
  }).join("") + '</div>';
}

export var trendDisplay = { month: "", fullTable: false };
export function trendNumbersTableHtml(view){
  if(!view.months.length) return '';
  var lastIdx = view.months.length - 1;
  var head = "<tr><th scope=\"col\">Category</th>" + view.months.map(function(m){
    return "<th scope=\"col\">" + escapeAttr(monthKeyLabel(m, view.months[lastIdx])) + "</th>";
  }).join("") + "</tr>";
  var body = view.rows.map(function(r){
    return "<tr><td>" + escapeAttr(r.category) + "</td>" + r.values.map(function(v){
      return "<td>" + fmtCurrency0.format(v) + "</td>";
    }).join("") + "</tr>";
  }).join("");
  var totals = "<tr class=\"trend-total-row\"><td>Total</td>" + view.totals.map(function(v){
    return "<td>" + fmtCurrency0.format(v) + "</td>";
  }).join("") + "</tr>";
  var month = view.months.includes(trendDisplay.month) ? trendDisplay.month : view.months[lastIdx];
  var summary = '<div class="trend-month-reading"><label class="rp-entity"><span>Month</span><select class="field-control" data-trend-month>' + view.months.map(function(m,i){ return '<option value="' + escapeAttr(m) + '"' + (m === month ? ' selected' : '') + '>' + escapeAttr(monthKeyLabel(m,view.months[lastIdx]) + (i === lastIdx && !view.complete ? ' (so far)' : '')) + '</option>'; }).join('') + '</select></label>' + view.months.map(function(m,i){
    var rows = view.rows.concat([{category:'Total',values:view.totals}]);
    return '<section class="trend-month" data-trend-summary="' + escapeAttr(m) + '"' + (m === month ? '' : ' hidden') + '><h3>' + escapeAttr(monthKeyLabel(m,view.months[lastIdx]) + (i === lastIdx && !view.complete ? ' · so far' : '')) + '</h3><dl class="trend-month-fields">' + rows.map(function(r,j){ return '<div data-trend-row="' + j + '"' + (j === rows.length - 1 ? ' class="trend-month-total"' : '') + '><dt>' + escapeAttr(r.category) + '</dt><dd>' + fmtCurrency0.format(r.values[i]) + '</dd></div>'; }).join('') + '</dl></section>';
  }).join('') + '</div>';
  return '<div class="trend-number-reading" data-trend-full="' + trendDisplay.fullTable + '"><label class="trend-number-control"><input type="checkbox" data-trend-full-toggle' + (trendDisplay.fullTable ? ' checked' : '') + '> Full table <span class="trend-number-instruction">— scroll horizontally to compare months</span></label>' + summary +
    '<div class="trend-full-table"><div class="table-scroll" role="region" aria-label="Spending by category and month; scroll horizontally to compare months" tabindex="0"><table class="milestone-table trend-table"><thead>' + head +
    '</thead><tbody>' + body + totals + '</tbody></table></div></div></div>';
}

// This panel's gate is a coverage gate, not a calendar one — it needs months that were genuinely
// being logged, not months that have merely elapsed. Which means the fastest way past it isn't
// waiting, it's importing: one bank export of last quarter satisfies it today. Worth saying here,
// because the gate's own wording ("comparisons start at 3 months") reads like a waiting period.
function trendsImportHintText(){
  return ' A bank CSV covering those months gets you there today — <b>Import from your bank</b>, above.';
}
function trendsImportHintHtml(){
  return '<p class="ledger-note" style="margin:8px 0 0">Already have the history at your bank? <b>Import from your bank</b> above takes a statement straight in, and remembers where each shop goes for next time.</p>';
}
export function renderSpendingTrends(){ return keepUi(drawSpendingTrends); }
function drawSpendingTrends(){
  var el = document.getElementById("spendingTrendsPanel");
  if(!el) return;
  // November 2026: one-offs (on no budget line) out, as in the month's chart — a home's purchase costs aren't a "new" category.
  var view = spendingTrends(spendingTransactions(state).filter(function(t){ return t && t.linkedExpenseId; }), {
    months: TRENDS_MONTHS,
    lookback: TRENDS_LOOKBACK,
    minSpend: TRENDS_MIN_SPEND,
    categoryFor: transactionCategory,
    uncategorisedLabel: UNCATEGORISED
  });
  // One logged month is a list, not a trend. Say what's missing rather than drawing a chart of a
  // single bar with a "new" pill against every row. view.monthsCovered is already trimmed to the
  // months that were genuinely being logged, so this also catches "six months of history, five of
  // them empty" — which is what every new user has.
  if(view.monthsCovered < 2){
    el.innerHTML = '<p class="ledger-note section-empty" style="margin:0">Once you have spending logged in two different months, this is where you\'ll see which categories are climbing and which are settling down.' +
      (view.monthsCovered === 1 ? " One month in — keep logging." : "") + '</p>' + trendsImportHintHtml();
    return;
  }
  var lastIdx = view.months.length - 1;
  // "your $X average over the previous 3 months" is wrong when there are only two months of
  // history — there the honest phrasing is "last month", and saying so is what stops the panel
  // from implying a depth of history it doesn't have.
  // Whether this panel is allowed to make comparison claims at all (see the constant's comment).
  var comparing = view.monthsCovered >= TRENDS_MIN_MONTHS_FOR_COMPARISON;
  var sameDays = view.complete ? "" : " by the " + ordinal(view.throughDay);
  var spentSoFar = view.mtdTotals.length ? view.mtdTotals[view.mtdTotals.length - 1] : 0;
  // v3.158.0 (item 188): "your usual $X" — how "usual" is worked out is the sentence's tooltip.
  var baselinePhrase = view.lookback === 1
    ? "last month's " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " by then"
    : "your usual " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " by then";
  var completeBaselinePhrase = view.lookback === 1
    ? "last month's " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0)
    : "your " + fmtCurrency0.format(view.totalsTrend ? view.totalsTrend.average : 0) + " average over the previous " + view.lookback + " months";
  var headline = (comparing && view.totalsTrend)
    ? "<b>" + fmtCurrency0.format(view.totalsTrend.current) + "</b> spent this month" + sameDays + ", " +
      (view.totalsTrend.direction === "flat"
        ? "level with "
        : "<b class=\"trend-word " + view.totalsTrend.direction + "\">" + fmtPercent0.format(Math.abs(view.totalsTrend.deltaPct)) + " " +
          (view.totalsTrend.direction === "up" ? "more" : "less") + "</b> than ") +
      (view.complete ? completeBaselinePhrase : baselinePhrase) + "."
    : "<b>" + fmtCurrency0.format(spentSoFar) + "</b> spent this month" + sameDays + ".";
  // Said once, plainly, instead of quietly omitting the deltas and leaving the reader to wonder.
  var earlyDaysNote = comparing ? "" :
    '<p class="ledger-note trend-partial-note help" style="margin:0 0 10px">' + view.monthsCovered + ' months logged so far. The bars below show what you\'ve recorded; comparisons start at ' +
    TRENDS_MIN_MONTHS_FOR_COMPARISON + ' months, because until then there\'s no way to tell a month you spent more from a month you simply logged more of.' +
    trendsImportHintText() + '</p>';
  // Said plainly whenever the window is shorter than asked for. Without this the panel shows two
  // bars where it normally shows six and leaves the user to work out why.
  var coverageNote = view.monthsCovered < view.monthsRequested
    ? '<p class="ledger-note trend-partial-note" style="margin:0 0 10px">Showing ' + view.monthsCovered + ' months — that\'s as far back as your logging goes. It\'ll fill out to ' + view.monthsRequested + ' as you keep going.</p>'
    : "";

  // v3.109.0: the biggest categories over the window first, capped like the lists above.
  // v3.158.0 (item 188): six small charts before "Show all", not eight.
  var cappedTrend = capList(view.rows.map(function(r){ return { r: r, over: 0, size: r.values.reduce(function(s, v){ return s + (Number(v) || 0); }, 0) }; }), 6, listsShowAll.trend);
  var rowsHtml = cappedTrend.shown.map(function(x){ return x.r; }).map(function(r){
    // November 2026: a category is its colour and icon everywhere — the same as its slice of the donut above.
    return '<div class="trend-row ' + categoryColorClass(r.category) + '">' +
      '<div class="trend-row-head">' +
        '<span class="trend-row-name">' + categoryIconHtml(r.category, { small: true }) + escapeAttr(r.category) + '</span>' +
        // Month-to-date, not the whole-month figure, whenever the month is still running: this
        // number and the delta beside it have to be the same number, and they'd differ for anyone
        // who has logged a bill dated later this month.
        '<span class="trend-row-amt">' +
          fmtCurrency0.format(view.complete ? r.values[lastIdx] : r.mtdValues[lastIdx]) + '</span>' +
        (comparing ? trendDeltaHtml(r.trend, { current: view.complete ? r.values[lastIdx] : r.mtdValues[lastIdx] }) : "") +
      '</div>' +
      trendSparkHtml(r, view.months, view.monthProgress) +
    '</div>';
  }).join("");
  var trendMoreHtml = showAllButtonHtml("trend", cappedTrend.hidden, listsShowAll.trend && view.rows.length > 6 + 2);

  el.innerHTML =
    '<p class="trend-headline">' + headline + '</p>' +
    (comparing ? trendAlertsHtml(view.rows) : "") +
    earlyDaysNote +
    coverageNote +
    (view.complete ? "" : '<p class="ledger-note trend-partial-note help" style="margin:0 0 10px">' + view.throughDay + ' of ' + view.daysInMonth + ' days in, so this month\'s bar is still filling. Every comparison above counts only the same days of earlier months, never a whole one against a part-finished one.</p>') +
    (rowsHtml ? '<div class="trend-rows">' + rowsHtml + '</div>' + trendMoreHtml
              : '<p class="ledger-note" style="margin:0">Nothing logged above ' + fmtCurrency0.format(TRENDS_MIN_SPEND) + ' over the last ' + TRENDS_MONTHS + ' months yet.</p>') +
    (rowsHtml ? '<details class="trend-numbers"><summary>Show the numbers</summary>' + trendNumbersTableHtml(view) + '</details>' : "");
  var picker = el.querySelector('[data-trend-month]');
  trendDisplay.month = picker ? picker.value : '';
}

// ---------------- This year so far ----------------
//
// The one period view that isn't "this month" or "this cycle". A tax return, a yearly review and
// an insurance renewal are all asked in years, and until state.yearBasis existed the app had no
// household year to answer them with — only per-reserve-line ones.
//
// Deliberately year-to-date rather than the whole year: on 11 September an FY is 20% done, and a
// figure that silently covers ten weeks while reading like a year is the same failure mode the
// spending-trends panel exists to avoid. Every figure here is labelled with how much of the year
// it covers, and nothing is ever scaled up to a full year.
export function renderYearSpending(){
  var panel = document.getElementById("yearSpendPanel");
  var labelEl = document.getElementById("yearSpendLabel");
  var win = householdYearToDate();
  if(labelEl) labelEl.textContent = win.displayLabel;
  if(!panel) return;

  var txns = transactionsInRange(state.transactions, win.start, win.end);
  if(!txns.length){
    panel.innerHTML = '<p class="ledger-note section-empty" style="margin:0">Nothing logged in ' + escapeAttr(win.label) +
      ' yet. Spending you log on this tab shows up here, grouped by category.</p>';
    return;
  }
  var byCategory = {};
  var order = [];
  var total = 0;
  var oneOffYear = 0;
  txns.forEach(function(t){
    var amount = Number(t.amount) || 0;
    if(!amount) return;
    // November 2026: one-offs out, as in the month's chart — said underneath.
    if(!t.linkedExpenseId){ oneOffYear += amount; return; }
    var name = transactionCategory(t) || UNCATEGORISED;
    if(byCategory[name] == null){ byCategory[name] = 0; order.push(name); }
    byCategory[name] += amount;
    total += amount;
  });
  var groups = order.map(function(name){ return { key: name, monthly: byCategory[name] }; })
    .sort(function(a, b){ return b.monthly - a.monthly; });

  // What the budget planned for the same stretch of the year (v3.32.0), by the same categories.
  // Only lines you log against — a computed line (synced loan repayment, PM fee) is never logged,
  // so planning it here would read as permanently under-spent.
  var full = householdYearWindow();
  var planned = plannedToDateByCategory(loggableBudgetLineItems(), full.start, full.end, win.end,
    function(item){ return resolveSharedAmount(item, currentScenario()); },
    function(item){ return (item.category || "").trim() || UNCATEGORISED; });
  var plannedTotal = Object.keys(planned).reduce(function(s, k){ return s + planned[k]; }, 0);
  Object.keys(planned).forEach(function(k){ if(byCategory[k] == null && planned[k] >= 1) groups.push({ key: k, monthly: 0 }); });

  var progress = householdYearProgress();
  // The transaction count sits behind the section’s ⓘ beside its year and export explanation.
  var headline = '<p class="ledger-note help">' + txns.length + ' transaction' + (txns.length === 1 ? "" : "s") + ' logged in ' + escapeAttr(win.label) + '.</p><p class="trend-headline"><b>' + fmtCurrency0.format(total) + '</b> spent' +
    (plannedTotal >= 1 ? ' against <b>' + fmtCurrency0.format(plannedTotal) + '</b> planned' : '') +
    (win.complete ? " in " + escapeAttr(win.label) + "." : " so far · " + fmtPercent0.format(progress) + " through the year.") + '</p>';

  // Each bar is spent against planned for that category — the over/under question a year view
  // exists to answer — with the planned amount as the bar's full width and anything over it shown.
  var cappedYear = capList(groups.map(function(g){ return { g: g, size: g.monthly, over: (planned[g.key] || 0) > 0 ? g.monthly - planned[g.key] * 1.005 : 0 }; }), LIST_CAP, listsShowAll.ytd);
  var rows = cappedYear.shown.map(function(x){ return x.g; }).map(function(g){
    var plan = planned[g.key] || 0;
    var share = plan > 0 ? Math.min(1, g.monthly / plan) : (total > 0 ? g.monthly / total : 0);
    var over = plan > 0 && g.monthly > plan * 1.005;
    return '<div class="year-cat-row' + (over ? " over" : "") + '">' +
      '<span class="year-cat-name">' + escapeAttr(g.key) + '</span>' +
      '<span class="year-cat-bar"' + figureAttrs(g.key + ': ' + (plan > 0 ? fmtCurrency0.format(g.monthly) + " of " + fmtCurrency0.format(plan) + " planned so far" : "Not in the budget")) + '><span class="year-cat-fill" style="width:' + (share * 100) + '%"></span></span>' +
      // v3.160.0 (item 190): over plan says so with an arrow too, not only in red.
      '<span class="year-cat-amt">' + (over ? '<span aria-hidden="true">▲ </span><span class="visually-hidden">Over plan: </span>' : '') + fmtCurrency0.format(g.monthly) + '</span>' +
      '<span class="year-cat-pct">' + (plan > 0 ? "of " + fmtCurrency0.format(plan) : "unplanned") + '</span>' +
    '</div>';
  }).join("") + showAllButtonHtml("ytd", cappedYear.hidden, listsShowAll.ytd && groups.length > LIST_CAP + 2);

  // v3.154.0: no stacked category bar here — Actual vs. planned above already draws one; these rows are the year's.
  panel.innerHTML = headline +
    '<div class="year-cat-rows">' + rows + '</div>' +
    (Math.abs(oneOffYear) >= 0.5 ? '<p class="ledger-note cat-chart-oneoff">Not in these figures: <b>' + fmtCurrency0.format(oneOffYear) + '</b> of one-offs, on no budget line.</p>' : '') +
    (plannedTotal >= 1 ? '<p class="ledger-note help" style="margin:6px 0 0">Planned is each budget line\'s share of the year so far, from the day it starts to the day it ends. Bills that come once or twice a year are spread evenly, so one paid early reads as over plan until the year catches up.</p>' : '');
}

// Which twelve months the household counts as a year — rendered here rather than in app.js because
// the label it writes is the same householdYearToDate() the panel above uses.
export function renderYearBasisPreference(){
  var group = document.getElementById("yearBasisControl");
  var basis = householdYearBasis();
  if(group){
    group.querySelectorAll("[data-year-basis]").forEach(function(btn){
      var on = btn.getAttribute("data-year-basis") === basis;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  var win = householdYearToDate();
  var current = document.getElementById("yearBasisCurrent");
  if(current) current.textContent = win.label;
  var note = document.getElementById("yearBasisNote");
  if(note){
    note.textContent = "Right now that's " + win.label + ": " + fmtDate(win.start, { year: true }) + " to " + fmtDate(householdYearWindow().end, { year: true }) +
      (win.complete ? "." : ", and you're " + fmtPercent0.format(householdYearProgress()) + " through it.") +
      " Budget lines marked \"no fixed timing\" follow this unless you give one its own budget year.";
  }
}
export function setYearBasis(basis){
  if(HOUSEHOLD_YEAR_BASES.indexOf(basis) === -1) return;
  state.yearBasis = basis;
  commit(["yearBasis", "shared", "home", "properties"]);
}

// The page itself is components/accounts.js since v3.56.0 (balances, types, grouping).
export function renderAccounts(){ renderAccountsPage(); }
// Every array whose rows carry an `account` name — the account-side twin of
// everyCategorisableArray(), and for the same reason: renaming or deleting an account has to reach
// rows that aren't on screen right now.
//
// The one both account helpers used to miss is **state.home** — one array per scenario, and its
// rows carry accounts exactly like shared expenses do. On a real three-scenario household that was
// 12 housing rows (Rent, Council Rates, Home Insurance, …) silently left pointing at an account
// that had just been renamed out from under them. everyCategorisableArray() already included
// state.home; the account side hand-listed its arrays and simply never did.
//
// state.transactions is in here too. Its rows are a different shape from a ledger item, but the
// field is the same plain string, which is all either caller touches.
function everyAccountBearingArray(){
  // state.incomeLog carries an account too (money received, v3.46.0) — it was missing here until
  // v3.59.0, so a rename left received pay on the old name.
  var arrays = [state.income || [], state.shared || [], state.transactions || [], state.incomeLog || []];
  Object.keys(state.home || {}).forEach(function(name){
    if(Array.isArray(state.home[name])) arrays.push(state.home[name]);
  });
  (state.properties || []).forEach(function(p){
    if(Array.isArray(p.income)) arrays.push(p.income);
    if(Array.isArray(p.expenses)) arrays.push(p.expenses);
  });
  return arrays;
}
// Counts what still names an account — what a delete is about to strand, and what a re-add with
// the same spelling would pick back up.
function rowsNamingAccount(name){
  if(!name) return [];
  return everyAccountBearingArray().reduce(function(acc, items){
    return acc.concat(items.filter(function(row){ return (row.account || "") === name; }));
  }, []);
}
// Deleting an account never deletes what referenced it, and — unlike deleting a category, which
// blanks `item.category` — it deliberately **leaves the name in place**.
//
// The two are not the same kind of link. A category is a label the row owns: drop the label and
// nothing true is lost. An account is a statement of fact about where money actually moved, so
// blanking it destroys information the app cannot recover, and the row would go on claiming
// "no account" long after the mistake. Because the link is by *name*, leaving it costs nothing and
// buys the undo of last resort: re-add an account spelled the same way and all of it re-attaches
// by itself, in a later session, after a reload, long past the undo toast.
//
// Reporting the count is the point, not decoration: on one household this reached 93 rows and
// transactions at once, and took the whole "this bill so far — by statement cycle" panel with it
// (that panel keys off the credit account's own statement day, so with the account gone it renders
// nothing at all). A toast reading only "Deleted account" gave no hint any of that had happened.
//
// The cost of keeping the names is that a row can name an account that no longer exists, and every
// UI that offers accounts has to cope. The free-text `f-account` inputs on ledger rows already do
// (they are plain text with a datalist). The transactions `<select>` is the one that could not:
// see transactionAccountOptionsHtml.
export function deleteAccount(idx){
  var removed = state.accounts[idx];
  if(!removed) return;
  var name = removed.name || "";
  var stranded = rowsNamingAccount(name).length;
  state.accounts.splice(idx, 1);
  renderAccounts();
  renderTransactions();
  renderActualVsPlannedPanel();
  commit(["accounts"]);
  showUndoToast('Deleted "' + (name || "account") + '"' +
    (stranded ? " — " + stranded + " line" + (stranded === 1 ? "" : "s") + " still name it; re-add an account called \"" + name + "\" to relink them" : ""), function(){
    state.accounts.splice(Math.min(idx, state.accounts.length), 0, removed);
    renderAccounts();
    renderTransactions();
    renderActualVsPlannedPanel();
    commit(["accounts"]);
  });
}
// v3.204.0 (item 235b): a rename is the account's record, then every copy of its name on rows linked to
// it by id (calc/accountlinks.js renameAccount) — matched by id, never by name, so a row that only shares
// the old name isn't caught and none linked to it is missed.
export function renameAccountEverywhere(account, newName){
  if(!account || account.name === newName) return;
  renameAccount(state, account, newName);
}
