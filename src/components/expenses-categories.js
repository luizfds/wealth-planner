// ---------------- Categories: the "where does it go" rollup, the flex summary and the spending chart. Split out of components/expenses.js (item 272). ----------------
import { escapeAttr, figureAttrs, segLabel } from "../lib/html.js";
import { categoryIconHtml, iconSvg, categoryColorClass } from "../lib/caticons.js";
import { state, commit } from "../state.js";
import { categoryLook, CATEGORY_COLORS, CATEGORY_ICONS, dropBlankCategories } from "../calc/categorylook.js";
import { showUndoToast } from "../lib/toast.js";
import { clearRuleCategory, replaceRules } from "../calc/import-rules.js";
import { UNCATEGORISED } from "../constants.js";
import { periodsOf, resolveSharedAmount, selectedMonth, monthPhrase } from "../calc/ledger.js";
import { currentScenario } from "../calc/engine.js";
import { fmtCurrency0, fmtPercent1 } from "../lib/format.js";
import { FLEX_LABELS, flexMonth, flexTotals } from "../calc/flexbudget.js";
import { allBudgetLines, budgetLineItems, everyCategorisableArray, transactionCategory } from "./expenses-lines.js";
import { showAllFoldHtml } from "./glancefold.js";

// ---------------- Accounts: named money sources, used to group transactions into a credit card's statement cycle ----------------
// ---------------- Categories: the "where does it go" rollup ----------------
// A second, orthogonal axis to `classification` (Needs/Wants/Savings). Classification answers
// "is this discretionary?" and groups the Budget list; a category answers "where does it go?" and
// only ever *reports* — it never regroups the list, because two competing groupings on one page
// would be harder to read than either alone.
//
// Stored as the name on the line, not an id, matching how `account` works: renaming retargets
// every referencing row (renameCategoryEverywhere below), which keeps CSV exports and hand-edited
// files naming the category rather than a silent orphaning — same contract as renameAccountEverywhere below.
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
// is open lives here, by name, so a re-render after a pick keeps it open.

// v3.157.0 (item 187): the category's colour and icon — its badge opens a choice of both. Which one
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
  // V4 declutter: the first categories lead, the rest fold — unless a blank
  // new category is being named, which must stay in the open.
  var cap = state.categories.length > 10 && !state.categories.some(function(c){ return !c; });
  container.innerHTML = '<div class="m-rows">' +
    (cap ? state.categories.slice(0, 8) : state.categories).map(categoryRowHtml).join("") + '</div>' +
    (cap ? showAllFoldHtml('<div class="m-rows">' + state.categories.slice(8).map(function(name, i){
      return categoryRowHtml(name, i + 8); }).join("") + '</div>', state.categories.length, 8) : '');
}

export function addCategory(){
  // ST-4: a blank is unsaved UI, not a category — it is only committed once a name is typed
  // (the rename handler persists). Committing here put the blank in the saved household and
  // in any backup taken before anything was typed, and two taps made two indistinguishable
  // blanks. pruneBlankCategories() drops leftovers when the tab is left.
  state.categories.push("");
  renderCategories();
}

// Drops categories that were added but never named, when the tab is left (ST-4). Only
// whitespace-only names go — a named category is never touched — and nothing is committed
// when there is nothing to drop.
export function pruneBlankCategories(){
  if(dropBlankCategories(state.categories)) commit(["categories"]);
}

export function deleteCategory(idx){
  var removed = state.categories[idx];
  if(removed == null) return;
  var orphaned = everyCategorisableArray().reduce(function(acc, items){
    return acc.concat(items.filter(function(item){ return (item.category || "") === removed; }));
  }, []);
  var removedLook = state.categoryLooks && state.categoryLooks[removed];
  // ST-1: the rules filing under this category, snapshotted so Undo can put them back.
  var rulesBefore = (state.importRules || []).map(function(r){ return Object.assign({}, r); });
  state.categories.splice(idx, 1);
  orphaned.forEach(function(item){ item.category = ""; });
  if(removedLook) delete state.categoryLooks[removed];
  clearRuleCategory(state.importRules, removed);
  renderCategories();
  commit(["categories", "categoryLooks", "shared", "home", "properties", "transactions", "importRules"]);
  showUndoToast('Deleted "' + (removed || "category") + '"' + (orphaned.length ? " — " + orphaned.length + " line" + (orphaned.length === 1 ? "" : "s") + " uncategorised" : ""), function(){
    state.categories.splice(Math.min(idx, state.categories.length), 0, removed);
    // ST-7: only put the category back on lines that are still uncategorised — a line given a
    // new category since the delete keeps the deliberate edit instead of being overwritten.
    restoreOrphanedCategories(orphaned, removed);
    if(removedLook) state.categoryLooks[removed] = removedLook;
    replaceRules(state.importRules, rulesBefore);
    renderCategories();
    commit(["categories", "categoryLooks", "shared", "home", "properties", "transactions", "importRules"]);
  });
}

// Only the lines still without a category get the deleted one back (ST-7) — exported so a
// test can pin it without driving the toast.
export function restoreOrphanedCategories(orphaned, removed){
  (orphaned || []).forEach(function(item){ if(!(item.category || "").trim()) item.category = removed; });
}
// Budget tab, this month's real spend on Spending — so one function serves both charts.

// Every category that currently carries something, plus an "Uncategorised" bucket when anything
// is left over. valueFor is what to total per budget line — the planned monthly figure on the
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
// category, each able to roll what it doesn't spend into next month.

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
export function flexSummaryHtml(){
  var scenario = currentScenario();
  var lines = allBudgetLines().map(function(l){ return { item: l.item, monthly: periodsOf(resolveSharedAmount(l.item, scenario), l.item.freq).monthly }; });
  if(!lines.length) return "";
  var ym = selectedMonth();
  var t = flexTotals(lines, ym);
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
// about whether rent counts.
