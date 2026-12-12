import { purchaseRepaymentEstimate, settlementCommitments } from "../calc/liquidity.js";
// ---------------- Budget lines: the data the Budget list, the pickers and the transaction rows share — groups, line status, optgroups, a transaction's line and account, the spreadsheet import, and the rename-everywhere helpers. Split out of components/expenses.js (item 272). ----------------
import { state, genId } from "../state.js";
import { ipProperties, mortgageBudgetStart } from "../calc/property.js";
import { targetById, propertyTargets } from "../calc/propertymoney.js";
import { escapeAttr, segLabel } from "../lib/html.js";
import { fmtDate, fmtCurrency0, fmtPercent1, localDateStr, fmtCurrency2 } from "../lib/format.js";
import { UNCATEGORISED, CLASSES, FREQS, classWord } from "../constants.js";
import { hasEnded } from "../lib/ledger-table.js";
import { flexKindOf, FLEX_KINDS, FLEX_LABELS } from "../calc/flexbudget.js";
import { currentScenario } from "../calc/engine.js";
import { budgetLineSources } from "../calc/budgetsplit.js";
import { sumFieldForScenario, monthAnchorDate, budgetCycleFor, reserveCycleFor, transactionsInRange, TX_CLASSES } from "../calc/ledger.js";
import { parseCsv } from "../lib/backup.js";
import { parseAmount, csvUnclosedQuote, detectCsvDelimiter } from "../calc/importparse.js";
import { budgetTransactions } from "../calc/eventsplits.js";
import { renameCategoryLook } from "../calc/categorylook.js";
import { renameAccount } from "../calc/accountlinks.js";
import { retargetRuleCategory } from "../calc/import-rules.js";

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
export function linePropertyChipHtml(item){
  var key = propertyKeyOf(item), x = key !== NO_PROPERTY && targetById(state, key);
  return x ? ' <span class="pm-chip' + (x.kind === "investment" ? " is-ip" : "") + '"><span aria-hidden="true">⌂ </span>' + escapeAttr(x.name) + '</span>' : '';
}

export function linePropertyFieldHtml(item, section){
  var targets = propertyTargets(state);
  if(section !== "shared" || item.computed || !targets.length) return '';
  var chip = function(id, label){ var on = (item.propertyId || "") === id; return '<button type="button" class="bl-chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-line-property="' + escapeAttr(id) + '" data-line-property-for="' + escapeAttr(item.id) + '">' + label + '</button>'; };
  var x = item.propertyId && targetById(state, item.propertyId);
  return '<div class="m-edit-field span3"><span class="field-label" id="lineprop-' + escapeAttr(item.id) + '">For a property</span><div class="bl-chips" role="group" aria-labelledby="lineprop-' + escapeAttr(item.id) + '">' + chip("", "None") +
    targets.map(function(t){ return chip(t.id, '<span aria-hidden="true">⌂ </span>' + escapeAttr(t.name) + ' · ' + (t.kind === "investment" ? "investment" : t.kind === "purchase" ? "buying" : "home")); }).join("") + '</div>' +
    '<p class="field-help">' + (x && x.kind === "investment" ? "The property's: claimable on its tax schedule, and on its Money tab." : x ? "Still household spending — it says which home, and shows on its Money tab." + (x.kind === "purchase" && x.purchase.settlementDate && !item.startDate ? " Starts at settlement? Set its start date to " + escapeAttr(fmtDate(x.purchase.settlementDate, { year: true })) + "." : "") : "A home's rates or insurance stay household spending and wear its chip; an investment's line is the property's, claimable.") + '</p></div>';
}

function budgetGroupKeyOf(item, axis, date){
  if(date && item.startDate && item.startDate > date) return SCHEDULED;
  if(date && item.endDate && item.endDate < date) return ENDED;
  if(axis === "property") return propertyKeyOf(item);
  // v3.164.0 (item 194): the flexible view — Fixed bills / Flexible / Non-monthly (calc/flexbudget.js).
  if(axis === "flex") return flexKindOf(item);
  if(axis === "category") return (item.category || "").trim() || UNCATEGORISED;
  // An ended line is in no total; it waits in a folded card of its own at the end, not among the lines still running.
  if(!date && hasEnded(item)) return ENDED;
  // November 2026 (calc/budgetsplit.js): a set-aside Essential or Lifestyle line is a pot, in a card of its own.
  if(item.irregular && (item.classification === "Needs" || item.classification === "Wants")) return SET_ASIDE;
  return item.classification || "N/A";
}

export var SET_ASIDE = "SetAside";
const ENDED = "budget:ended", SCHEDULED = "budget:scheduled";

var TYPE_ORDER = ["Needs", "Wants", SET_ASIDE, "Savings", "N/A"];
// into them. The charts sort by size instead, because a chart is read, not edited.

// Group order is the *stable* one — CLASSES order, or the user's own category list — not biggest
// first. This is a list you edit: ordering it by amount would make cards jump around as you type
function sharedGroupOrder(axis, groups){
  if(axis === "property"){
    // Homes (and one being bought) first, then investments.
    var props = propertyTargets(state).sort(function(a, b){ return (a.home === b.home ? 0 : a.home ? -1 : 1); }).map(function(x){ return x.id; });
    return props.concat(NO_PROPERTY);
  }
  if(axis === "flex") return FLEX_KINDS;
  if(axis !== "category") return TYPE_ORDER;
  // Alphabetical rather than state.categories order. That array is insertion order — the sequence
  // categories happened to be created in, which carries no meaning for a reader and drifts further
  // from useful every time one is added. The Needs/Wants/Savings/N/A sequence above is left alone
  // on purpose: that one *is* meaningful (needs before wants), and alphabetising it would open the
  // list with "N/A".
  var order = state.categories.filter(function(name){ return groups.has(name); })
    .sort(function(a, b){ return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true }); });
  // Uncategorised last: it's the leftovers, and putting it first would make an unstarted budget
  // look like one giant unnamed group standing in front of the real ones.
  if(groups.has(UNCATEGORISED)) order.push(UNCATEGORISED);
  return order;
}
// Flat list of { item, section, idx } across every source, in display order.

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
export function allBudgetLines(){
  var lines = [];
  budgetLineSources(state, currentScenario()).forEach(function(source){
    source.items.forEach(function(item, idx){ lines.push({ item: item, section: source.section, idx: idx }); });
  });
  return lines;
}

function scheduledMortgageLines(){
  return settlementCommitments(state, localDateStr()).flatMap((commitment, idx) => {
    if(!(commitment.figures.borrowed > 0)) return [];
    const amount = purchaseRepaymentEstimate(commitment);
    // MO-20: this row is the mortgage on the purchase actually in progress — it is not the
    // active scenario's purchase config, and hiding it in Renting would hide a real commitment
    // while scoping it to the config would quote a different purchase's figure (the demo's
    // in-progress 2 Sample Rd is $3,490.53/mo; "Buy a house" config implies ~$5,575). So it
    // stays in every scenario and says so: the purchase in progress, from its settlement date.
    return [{ idx, section: "buying-mortgages", item: {
      id: "buying-mortgage:" + commitment.purchase.id, what: commitment.name + " mortgage",
      amount, freq: "Monthly", propertyId: commitment.purchase.id, computed: true, mortgageBudget: true,
      buying: true, startDate: mortgageBudgetStart(commitment.date),
      computedNote: "auto: the purchase in progress — from settlement " + fmtDate(commitment.date, { year: true }) + ". It applies whatever the scenario; a scenario's own purchase config is a separate what-if."
    } }];
  });
}

export function computeSharedGroups(axis = state.budgetGroupBy, { date = monthAnchorDate(), forPicker = false, includeBuying = true } = {}){
  const scenario = currentScenario();
  const groups = new Map();
  for(const line of allBudgetLines()){
    const key = budgetGroupKeyOf(line.item, axis, forPicker ? null : date);
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  if(!forPicker && includeBuying){
    const mortgages = scheduledMortgageLines();
    if(mortgages.length) groups.set(SCHEDULED, (groups.get(SCHEDULED) || []).concat(mortgages));
  }
  return [...sharedGroupOrder(axis, groups), SCHEDULED, ENDED].filter(key => groups.has(key)).map(function(key){
    // Alphabetical within the group. These arrive in the order they were created, which after a
    // year of adding lines is no order at all — a Subscriptions group of eleven rows takes real
    // scanning to find "Spotify". Sorting by *name* is safe in a way sorting by amount is not
    // (see sharedGroupOrder): a card only moves when you rename it, not while you type into it.
    // localeCompare so "Café" sorts next to "Cafe" rather than after "Z", and numeric:true so
    // "Car 2" comes before "Car 10" instead of after it.
    var members = groups.get(key).sort(function(a, b){
      return String(a.item.what || "").localeCompare(String(b.item.what || ""), undefined, { sensitivity: "base", numeric: true });
    });
    var items = members.map(function(line){ return line.item; });
    // Scenario-resolved, like scenarioTotals() and computeNetWorthSeries(). Raw amounts left the
    // Expenses page quoting a different household cost than the Dashboard for the very same
    // scenario, by the size of every override.
    return { key, members, items, inactive:key === SCHEDULED || key === ENDED,
      monthly:key === ENDED || key === SCHEDULED ? 0 : sumFieldForScenario(items, scenario, "monthly", date) };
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
    if(totalEl && group) totalEl.innerHTML = group.inactive ? String(group.members.length) : fmtCurrency0.format(group.monthly) + "<span>/mo</span>";
  });
  var compWrap = document.querySelector("[data-shared-comp-bar]");
  if(compWrap){
    var freshComp = sharedCompositionBarHtml(groups);
    if(freshComp) compWrap.outerHTML = freshComp;
  }
}
// Matching is case/order-insensitive on header names so a reordered or re-cased copy still works.

// ---------------- Import expenses from a spreadsheet ----------------
// Mirrors exportExpensesCsv()'s own column headers (lib/backup.js) rather than trying to auto-map
// an arbitrary spreadsheet's layout — there's no backend/LLM here to guess a mapping reliably, so
// the dependable path is "download our template (or a past export), fill it in, import it back".
var EXPENSES_IMPORT_HEADERS = ["what", "classification", "category", "amount", "frequency", "account", "source"];

function matchExpensesImportHeader(headerRow){
  var colOf = {};
  headerRow.forEach(function(h, i){
    var key = (h || "").trim().toLowerCase();
    if(EXPENSES_IMPORT_HEADERS.indexOf(key) !== -1 && colOf[key] === undefined) colOf[key] = i;
  });
  return colOf;
}
// message in the preview.

// Pure parse+validate — doesn't touch state. The caller renders this as a preview and only calls
// the person confirms the review (components/rowimport.js, calc/rowimport.js).
// What/Amount are required to make sense of a row at all; Classification/Frequency fall back to
// the same default "+Add expense" uses rather than rejecting the row, so a spreadsheet that left
// them blank still imports cleanly. headerOk is false when the file doesn't even have recognizable
// What/Amount columns — a different failure mode than "every row had a problem", worth its own
export function parseExpensesImportCsv(text){
  // A European export separates with ";" (and keeps the comma as its decimal point) —
  // read with the file's own delimiter, detected here (roadmap item 269).
  var delimiter = detectCsvDelimiter(text);
  var rows = parseCsv(text, delimiter);
  // An unclosed quote swallows the rest of the file into one field: the last row is
  // the incomplete fragment, not a data row, so it is dropped rather than read as one.
  var unclosedQuote = csvUnclosedQuote(text);
  if(unclosedQuote && rows.length > 1) rows = rows.slice(0, -1);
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
    // Amounts are read by the shared parser (roadmap item 268): a decimal comma is a
    // decimal point ("12,50" is 12.50, not 1,250), an accounting negative in parentheses
    // is negative, and a number the parser cannot read cleanly ("12.3.4") is flagged
    // here instead of saving a wrong number — the row is left out, with the reason.
    var parsedAmount = parseAmount(amountRaw);
    if(parsedAmount && parsedAmount.error){ errors.push({ row: rowNum, reason: parsedAmount.error }); return; }
    if(!amountRaw || parsedAmount == null){ errors.push({ row: rowNum, reason: 'Amount "' + amountRaw + '" isn\'t a number' }); return; }
    var amount = parsedAmount.value;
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
  // An unclosed quote swallows the rest of the file, so the rows after it never arrive:
  // say so, rather than letting the import look complete with rows missing. The fragment
  // was the row after the last one read, so that is the row the error points at.
  if(unclosedQuote) errors.push({ row: rows.length + 1, reason: "The file ends inside a quoted cell — a missing closing quote swallowed the rest of the file" });
  return { valid: valid, errors: errors, headerOk: true, delimiter: delimiter };
}
// track, and the palette would repeat and misleadingly reuse a color between unrelated items.

// Needs/Wants/Savings already carry fixed colors everywhere else in the app (the Dashboard's
// 50/30/20 bar) — reusing them here instead of the Income page's rotating series-color palette
// ties an expense card back to the same visual language a user already knows, and sidesteps the
// problem a rotating palette would have with 8-10 items in one Needs group: too many colors to
export function classificationSwatchClass(cls){
  if(cls === "Needs") return "needs";
  if(cls === "Wants") return "wants";
  if(cls === "Savings") return "savings";
  if(cls === SET_ASIDE) return "setaside";
  if(cls === ENDED) return "na";
  return "na";
}
// November 2026: Essentials and Lifestyle (stored Needs/Wants), each every month, then the set-aside pots.

// v3.105.0: "N/A" is the stored value, not a heading — it reads as missing data. "Other", as in Your month, planned.
export function groupNameHtml(label){
  var i = String(label).indexOf(" · ");
  return i === -1 ? escapeAttr(label) : escapeAttr(label.slice(0, i)) + '<small class="m-card-sub">' + escapeAttr(label.slice(i + 3)) + '</small>';
}

var TYPE_LABELS = { Needs: "Essentials · every month", Wants: "Lifestyle · every month", SetAside: "Set aside", Savings: "Savings", "N/A": "Other", [SCHEDULED]: "Scheduled lines", [ENDED]: "Ended lines" };

export function groupLabel(key){
  if(key === NO_PROPERTY) return "Not for a property";
  var x = state.budgetGroupBy === "property" && targetById(state, key);
  if(x) return x.name + " · " + (x.kind === "investment" ? "investment" : x.kind === "purchase" ? (x.home ? "your home, buying" : "investment, buying") : "your home");
  return FLEX_LABELS[key] || TYPE_LABELS[key] || key;
}

export function sharedCompositionBarHtml(groups){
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
// in what order, "big" (biggest plan first) or "az". A convenience of this device: kept in its localStorage, never in state.

// November 2026: which lines show — "look" (over, nearly over or misfiled), "spent" (anything this month) or "all" — and
function readPref(key, allowed, fallback){ try { var v = localStorage.getItem(key); return allowed.indexOf(v) !== -1 ? v : fallback; } catch(e){ return fallback; } }

export var lineView = { filter: readPref("wealthPlanner.budgetLineFilter", ["look", "spent", "all"], "look"), sort: readPref("wealthPlanner.budgetLineSort", ["big", "az"], "big") };

export function setLineView(key, value){
  lineView[key] = value;
  try { localStorage.setItem(key === "filter" ? "wealthPlanner.budgetLineFilter" : "wealthPlanner.budgetLineSort", value); } catch(e){}
}
// three that mattered.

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
// has never been seen by any migration.

// A group is collapsed unless it has been explicitly opened. Reading "absent means collapsed"
// rather than seeding every name on migration is what makes this work across the Type/Category
// toggle — the two axes have entirely different group names, and a category created next month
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
// caller can skip the scroll rather than scrolling to nothing.

// Opens whichever group card contains this budget line, so something arriving from outside the page
// (cross-page search) can land on a row rather than on a closed card that happens to contain it.
// Returns false when the line isn't in the list at all — an income row, a deleted line — so the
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

// How many budget-line chips to show before "More…" — enough to cover the handful of lines a
// household actually logs against week to week (which is what the recency ordering surfaces),
export var QUICK_LOG_CHIP_COUNT = 8;
// two-letter query costs more trust than the odd saved keystroke is worth.

// Budget lines ordered by how recently something was logged against them, most recent first,
// then everything never logged against in their existing order. Recency (rather than
// alphabetical or biggest-budget-first) is what puts groceries and petrol under the thumb, since
function lastLoggedByExpense(){
  var lastByExpense = {};
  (state.transactions || []).forEach(function(t){
    if(!t.linkedExpenseId) return;
    var d = t.date || "";
    if(!lastByExpense[t.linkedExpenseId] || d > lastByExpense[t.linkedExpenseId]) lastByExpense[t.linkedExpenseId] = d;
  });
  return lastByExpense;
}

export function quickLogChipOrder(date = localDateStr(), selected = null){
  var lastByExpense = lastLoggedByExpense();
  return loggableBudgetLineItems()
    .filter(item=>item.id === selected || ((!item.startDate || item.startDate <= date) && (!isTidyArchive(item) || item.endDate >= date)))
    .map(function(item, i){ return { item: item, i: i, last: lastByExpense[item.id] || "" }; })
    .sort(function(a, b){
      if(a.last !== b.last) return a.last > b.last ? -1 : 1;
      return a.i - b.i;
    })
    .map(function(x){ return x.item; });
}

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
  return computeSharedGroups(anyCategorised ? "category" : "type", { forPicker:true })
    .map(function(g){ return { key: g.key, items: g.items.filter(function(item){ return loggable[item.id]; }) }; })
    .filter(function(g){ return g.items.length; });
}
// still shows exactly one thing.

// The handful of lines logged against most recently, repeated above the groups. Same reasoning as
// the quick-log chips' recency ordering: the lines you log most often are by definition the ones
// you logged most recently, so this is the everyday spend sitting at the top of the list instead
// of being hunted for under "G". Listing an option twice is legal and the label is identical
// either way — only one of the two copies ever carries `selected` (see below), so the select
function recentlyUsedLines(){
  var lastByExpense = lastLoggedByExpense();
  return quickLogChipOrder()
    .filter(function(item){ return lastByExpense[item.id]; })
    .slice(0, RECENT_LINE_COUNT);
}
// holds it for that draw only), not per row: each row's recently-used lines scanned every transaction.

// v3.298: the same for every row of a list — worked out once per draw of the transaction list (drawTransactions
var optgroupBase = null;

function optgroupBaseNow(){
  if(optgroupBase) return optgroupBase;
  var groups = loggableGroups();
  var total = groups.reduce(function(n, g){ return n + g.items.length; }, 0);
  return { groups: groups, total: total, recent: total > QUICK_LOG_CHIP_COUNT ? recentlyUsedLines() : [] };
}

export function withOptgroupBase(fn){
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
    return '<option value="' + escapeAttr(item.id) + '"' + (sel ? " selected" : "") + '>' + escapeAttr(budgetLineChoiceLabel(item)) + '</option>';
  }
  var html = "";
  // Below the chip cap the whole list fits on one screen, and a "Recently used" group repeating
  // half of a six-line budget is noise rather than a shortcut.
  if(total > QUICK_LOG_CHIP_COUNT){
    var recent = base.recent;
    if(recent.length > 1) html += '<optgroup label="Recently used">' + recent.map(optionHtml).join("") + '</optgroup>';
  }
  html += groups.map(function(g){
    return '<optgroup label="' + escapeAttr(g.key) + '">' + g.items.map(optionHtml).join("") + '</optgroup>';
  }).join("");
  if(selectedId && !seenSelected){
    const selected = loggableBudgetLineItems().find(item=>item.id===selectedId);
    if(selected) html += '<optgroup label="Current selection">' + optionHtml(selected) + '</optgroup>';
  }
  return html;
}

function isTidyArchive(item){ return !!item.endDate && typeof item.budgetReplacement === "string"; }

export function budgetLineChoiceLabel(item){
  return isTidyArchive(item) ? (item.what || "") + " · ended " + fmtDate(item.endDate,{year:true}) : item.what;
}
// that one is edited in place, and re-sorting it would move the row out from under the caret.

// The categories offered when *picking* one, alphabetical — state.categories is insertion order,
// which carries no meaning for a reader and drifts further from useful with every category added
// (same reasoning as sharedGroupOrder's). Not used for the management list on the Accounts page:
export function sortedCategories(){
  return (state.categories || []).slice().sort(function(a, b){
    return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
  });
}

export function transactionCategoryOptionsHtml(category, lineCategory){
  const categories = sortedCategories();
  if(category && !categories.includes(category)) categories.push(category);
  return '<option value="">' + escapeAttr(lineCategory ? "Use budget category · " + lineCategory : "No category") + '</option>' +
    categories.map(name => '<option value="' + escapeAttr(name) + '"' + (name === category ? ' selected' : '') + '>' + escapeAttr(name) + '</option>').join("");
}

export function transactionLinkOptionsHtml(selectedId, selectEmpty = true){
  return '<option value=""' + (!selectedId && selectEmpty ? " selected" : "") + '>— One-off (not linked) —</option>' +
    budgetLineOptgroupsHtml(selectedId);
}
// missing name is what makes "the name survives a delete" true rather than merely intended.

// Because deleteAccount() leaves the name on the rows that referenced it, a transaction can name an
// account that is no longer in state.accounts. A <select> whose value matches none of its options
// does not stay empty — the browser shows the *first* option, so the row would silently read
// "— No account —" and the next edit to any other field would save that lie over a real fact.
// (The ledger rows' own account fields are free-text inputs with a datalist, so they never had
// this problem; this select is the only place that did.) Keeping an explicit option for the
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
// this instance's actual spend differs from it.

// What the Review-expenses flow's logCurrentReviewCard() delegates to (the quick-log sheet builds
// its own transaction inline, since it also has to handle the unlinked One-off case).
// Deliberately leaves item.amount/freq untouched: the planned budget doesn't move just because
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
// set it twice) — mirrors resolveSharedAmount()'s override-then-fallback shape.

// A transaction's own account wins if set; otherwise falls back to its linked expense's account
// (e.g. a transaction linked to "Netflix" inherits Netflix's account without the user having to
export function transactionAccount(t){
  var direct = (t.account || "").trim();
  if(direct) return direct;
  if(t.linkedExpenseId){
    var item = budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
    if(item && item.account) return item.account;
  }
  return "";
}
// line to inherit from can still carry its own.

// A transaction's own category wins if set; otherwise it inherits from its linked budget line —
// the same override-then-fallback shape as transactionAccount() above. Categorising a budget line
// therefore retroactively categorises everything ever logged against it, while a one-off with no
export function transactionCategory(t){
  var direct = (t.category || "").trim();
  if(direct) return direct;
  if(t.linkedExpenseId){
    var linkedItem = budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
    if(linkedItem && (linkedItem.category || "").trim()) return linkedItem.category.trim();
  }
  return "";
}
// nothing to say: no link was made, or the original it pointed at has since been deleted.

// What a refund undoes, read live from the original transaction it points at (via `refundOf`)
// rather than a snapshot taken at log time — so if the original's own date or amount is later
// corrected, this label stays honest instead of quietly going stale. Null whenever there's
function refundTargetLabel(t){
  if(!t || !t.refundOf) return null;
  var original = state.transactions.find(function(x){ return x.id === t.refundOf; });
  if(!original) return null;
  return "refund of " + (original.date || "—") + "'s " + fmtCurrency2.format(Number(original.amount) || 0);
}
// (see the tx-what/tx-link/tx-account cases) instead of waiting for a full renderTransactions().

// Summary sub-line for a collapsed row — what it's linked to (or "One-off"), its resolved
// account, and (for a refund picked from quickLogRefundChipsHtml's list) which purchase it
// undoes, so the closed row already answers "what is this" without expanding it.
// Exported so app.js's live-input handlers can re-derive it to patch an open row's header text
export function transactionSummaryText(t){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  var acct = transactionAccount(t);
  // v3.138.0: no date — the list is grouped under a header per day.
  var bits = [linked ? linked.what : t.project ? "Paid from savings" : "One-off"];
  if(t.category && t.category !== linked?.category) bits.push(t.category);
  if(acct) bits.push(acct);
  var refundLabel = refundTargetLabel(t);
  if(refundLabel) bits.push(refundLabel);
  return bits.map(escapeAttr).join(" · ");
}
// refinement of an already-complete entry rather than a blank required box.

// The Description placeholder doubles as the "you don't have to fill this in" hint: for a linked
// transaction it shows the name it will be listed under if left blank, so the field reads as a
export function transactionDescriptionPlaceholder(t){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  return linked && linked.what ? linked.what : "Optional note";
}

export function txClassSelectHtml(t, idx){
  var linked = t.linkedExpenseId && budgetLineItems().find(function(i){ return i.id === t.linkedExpenseId; });
  var lineCls = linked && linked.classification && linked.classification !== "N/A" ? linked.classification : "";
  var own = TX_CLASSES.indexOf(t.classification) !== -1 ? t.classification : "";
  return '<select class="tx-class field-control" data-tx-index="' + idx + '" aria-label="Counts as Essential or Lifestyle">' +
    '<option value=""' + (own ? '' : ' selected') + '>As its line' + (lineCls ? ' (' + escapeAttr(classWord(lineCls)) + ')' : '') + '</option>' +
    TX_CLASSES.map(function(c){ return '<option value="' + c + '"' + (own === c ? ' selected' : '') + '>' + classWord(c) + '</option>'; }).join("") + '</select>';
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
export function capList(entries, n, showAll){
  var ranked = (entries || []).slice().sort(function(a, b){
    var ao = a.over > 0.5, bo = b.over > 0.5;
    if(ao !== bo) return ao ? -1 : 1;
    return ao ? b.over - a.over : b.size - a.size;
  });
  if(showAll || ranked.length <= n + 2) return { shown: ranked, hidden: 0 };
  return { shown: ranked.slice(0, n), hidden: ranked.length - n };
}
// sections that read the month's transactions.

// Renaming retargets every budget line pointing at the old name, so a rename is a rename rather
export function renameCategoryEverywhere(oldName, newName){
  if(!oldName || oldName === newName) return;
  // "Everywhere" means every array a budget line can live in — including scenarios you aren't
  // currently in. A rename that skipped them would leave the old name behind on rows the Budget
  // tab shows the moment you switch scenario, and migrateState's seed-from-usage pass would then
  // helpfully re-add the category you just renamed away from.
  everyCategorisableArray().forEach(function(items){
    items.forEach(function(item){ if((item.category || "") === oldName) item.category = newName; });
  });
  // And the import rules filing under it (ST-1): a rule's category is a filing target, not a
  // label — renaming the category without retargeting the rule leaves the next import filing
  // under a name no chart or registry knows any more.
  retargetRuleCategory(state.importRules, oldName, newName);
  // Its colour and icon go with it.
  state.categoryLooks = renameCategoryLook(state.categoryLooks, oldName, newName);
}
// renaming and deleting a category have to reach rows that aren't on screen right now.

// Every array whose rows carry a category, across all scenarios and properties — deliberately
// wider than budgetLineItems() (which is only what the Budget tab currently lists) because
export function everyCategorisableArray(){
  var arrays = [state.shared];
  Object.keys(state.home || {}).forEach(function(name){ if(Array.isArray(state.home[name])) arrays.push(state.home[name]); });
  (state.properties || []).forEach(function(p){ if(Array.isArray(p.expenses)) arrays.push(p.expenses); });
  return arrays;
}
// which the charts report honestly as its own slice. Losing a label should not lose data.

// Real spend this month per category, resolved through each transaction's linked budget line —
// so categorising a line retroactively categorises everything ever logged against it, and a
// one-off with no link falls into its own bucket rather than being dropped.
// Every budget line the Budget tab lists — shared plus the active scenario's housing. Exported so
// the actual-vs-planned panel totals exactly what the list shows, rather than the two disagreeing
export function budgetLineItems(scenario){
  return budgetLineSources(state, scenario || currentScenario()).flatMap(function(source){ return source.items; });
}
// Every budget line in the household, in every scenario — wider than budgetLineItems()
// (only the current scenario's housing). Pruning import rules after a delete must use this:
// a rule pointing at another scenario's rent line is live, and pruning against the current
// scenario's list alone would wrongly downgrade it (ST-2).
export function budgetLineItemsEverywhere(){
  var lines = budgetLineItems();
  Object.keys(state.home || {}).forEach(function(name){
    (state.home[name] || []).forEach(function(item){ if(lines.indexOf(item) === -1) lines.push(item); });
  });
  return lines;
}
// reason.

// The subset you can actually log spend against. A computed line (a synced home-loan repayment, a
// property manager fee worked out from the rent) is a real cost and stays in the list and in the
// totals — but its amount isn't yours to set and there's no bill to fall behind on paying, so
// offering it as a quick-log chip or queuing it under "Catch up on overdue" is asking for a
// confirmation of something the app already knows. Same rows exportExpensesCsv() skips, same
export function loggableBudgetLineItems(scenario){
  return budgetLineItems(scenario).filter(function(item){ return !item.computed; });
}
// clear months of runway behind it.

// v3.204.0 (item 235b): a rename is the account's record, then every copy of its name on rows linked to
// it by id (calc/accountlinks.js renameAccount) — matched by id, never by name, so a row that only shares
export function renameAccountEverywhere(account, newName){
  if(!account || account.name === newName) return;
  renameAccount(state, account, newName);
}

// A line claimed against a property shows its rental schedule line; one claimed by a person, its
// return label (v3.45.0). Both are in the DOM; this picks which is visible.
export function syncClaimFields(tr, item){
  tr.querySelectorAll(".f-claim-prop").forEach(function(el){ el.hidden = !(item.deductible && item.claimProperty); });
  tr.querySelectorAll(".f-claim-person").forEach(function(el){ el.hidden = !(item.deductible && !item.claimProperty); });
}
