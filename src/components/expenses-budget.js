// ---------------- The Budget page itself: the grouped list, the plan, the group-by toggle, and a line's scenario overrides. Split out of components/expenses.js (item 272). ----------------
import { shiftMonth } from "../lib/calendar.js";
import { keepUi } from "../lib/keepui.js";
import { periodsOf, resolveSharedAmount } from "../calc/ledger.js";
import { scenarioTotals, currentScenario, savingsBreakdown } from "../calc/engine.js";
import { emergencyFund } from "../calc/emergency.js";
import { dashboardRiskSignals, dashboardRiskSignalsHtml, savingsBreakdownHtml } from "./dashboard.js";
import { scenarioIncomeRows } from "../calc/tax.js";
import { fmtCurrency0, fmtDate, fmtCurrency2, localDateStr } from "../lib/format.js";
import { budgetPlanHtml } from "./cashflow.js";
import { budgetTransactions } from "../calc/eventsplits.js";
import { state, commit } from "../state.js";
import { UNCATEGORISED } from "../constants.js";
import { tidyMarkerHtml, tidyLinkHtml, currentStrays, tidyStraysForLineHtml } from "./tidy.js";
import { strayCountByLine } from "../calc/tidy.js";
import { escapeAttr } from "../lib/html.js";
import { targetById, propertyTargets } from "../calc/propertymoney.js";
import { receiptsFieldHtml } from "./receipts.js";
import { trapSheetRoot } from "../lib/sheetfocus.js";
import { modernPlainRowHtml } from "../lib/ledger-table.js";
import { categoryIconHtml } from "../lib/caticons.js";
import { emptyStateHtml } from "../lib/empty.js";
import { showToast } from "../lib/toast.js";
import { allBudgetGroupsCollapsed, allBudgetLines, classificationSwatchClass, computeSharedGroups, groupLabel, groupNameHtml, isBudgetGroupCollapsed, linePropertyChipHtml, linePropertyFieldHtml, lineStatus, lineView, modernSharedRowOpen, patchSharedGroupTotals, sharedCompositionBarHtml, sortedCategories } from "./expenses-lines.js";
import { categoryChartHtml, flexSummaryHtml } from "./expenses-categories.js";
import { renderPropertyExpensesSummary } from "./expenses-bills.js";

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
  var groups = computeSharedGroups(undefined, { date:localDateStr(), includeBuying:false }).map(function(g){ return { label: groupLabel(g.key), monthly: g.monthly }; });
  var grouped = groups.reduce(function(sum, g){ return sum + g.monthly; }, 0);
  var other = totals.expensesMonthly - grouped;
  el.innerHTML = budgetPlanHtml({ income: income, groups: groups, other: Math.abs(other) > 0.005 ? other : 0, net: totals.netMonthly, summary: true });
  var netEl = document.getElementById("budgetPlanNet");
  // A normal month, as the header and Home say it (v3.139.0).
  var normalNet = totals.regularNetMonthly != null ? totals.regularNetMonthly : totals.netMonthly;
  if(netEl){ netEl.textContent = (normalNet < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(normalNet)) + "/mo"; netEl.className = normalNet < 0 ? "neg" : ""; }
  var scEl = document.getElementById("budgetPlanScenario");
  if(scEl) scEl.textContent = scen;
  const details = document.getElementById("savingsBreakdownBody");
  if(details?.closest("details")?.open){
    const missing = !state.income.length && !state.shared.length;
    const risks = dashboardRiskSignals(totals, emergencyFund({ scenario: scen }), missing);
    details.innerHTML = savingsBreakdownHtml(savingsBreakdown(scen), scen) + dashboardRiskSignalsHtml(risks);
  }
}

function mortgageBudgetLineHtml(item){
  const start = item.startDate ? new Intl.DateTimeFormat("en-AU", { month:"short", year:"numeric", timeZone:"UTC" })
    .format(new Date(item.startDate)) : "";
  const detail = item.buying ? start ? "Estimated from " + start + " · Buying" : "Set a settlement date in Buying" :
    start ? "From " + start + " · Property loan" : "From Property loan";
  const record = (item.buying ? "buying-" : "property-card-") + item.propertyId;
  return '<div class="m-row computed" data-budget-mortgage="' + escapeAttr(item.id) + '"><div class="m-row-summary">' +
    '<div class="budget-mortgage-source"><button type="button" class="link-btn m-row-name" data-go="properties" data-go-record="' +
    escapeAttr(record) + '">' + escapeAttr(item.what) + '</button><div class="m-row-sub">' + escapeAttr(detail) + '</div></div>' +
    '<span class="m-row-amt">' + (item.amount == null ? "Rate needed" : fmtCurrency0.format(item.amount) + "/mo") + '</span></div></div>';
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
    ? categoryChartHtml(groups.filter(g => !g.inactive).map(function(g){ return { key: g.key, monthly: g.monthly }; }), "/mo")
    : sharedCompositionBarHtml(groups);
  // "+ Add expense" on a card presets whichever group it sits under, on whichever axis is showing
  // — sharedcat: for a category, shared: for a classification. The Uncategorised card presets
  // nothing, since it isn't a category you can put something into.
  var addPrefix = byCategory ? "sharedcat:" : "shared:";
  // Budget → Tidy up: how many of each line's purchases look misfiled, worked out once for every row.
  var strayList = currentStrays(), strayN = strayCountByLine(strayList);
  // November 2026: Needs a look / Spent this month / All, biggest first or A–Z (lineView). The group's own total stays its
  // whole plan whatever's shown; scheduled and ended lines show only under All, in their own cards.
  var budgetRows = budgetTransactions(state);
  var scen = currentScenario(), status = {}, counts = { look: 0, spent: 0, all: 0 };
  var monthlyOf = function(item){ return periodsOf(resolveSharedAmount(item, scen), item.freq).monthly; };
  groups.forEach(function(g){ g.members.forEach(function(line){
    var st = lineStatus(line.item, strayN, budgetRows);
    status[line.section + ":" + line.idx] = st;
    if(g.inactive) return;
    counts.all++; if(st.look) counts.look++; if(st.any) counts.spent++;
  }); });
  var filter = lineView.filter;
  var shown = groups.map(function(g){
    var members = g.members.filter(function(line){
      var st = status[line.section + ":" + line.idx];
      return filter === "all" || (!g.inactive && (filter === "look" ? st.look : st.any));
    });
    if(lineView.sort === "big") members = members.slice().sort(function(a, b){ return monthlyOf(b.item) - monthlyOf(a.item) || String(a.item.what || "").localeCompare(String(b.item.what || "")); });
    return Object.assign({}, g, { members: members });
  }).filter(function(g){ return filter === "all" || g.members.length; });
  var chip = function(key, label, n){ return '<button type="button" class="bl-chip' + (filter === key ? " is-on" : "") + '" data-line-filter="' + key + '" aria-pressed="' + (filter === key) + '">' + label + ' <span>' + n + '</span></button>'; };
  var seg = function(key, label){ return '<button type="button" class="seg-option' + (lineView.sort === key ? " active" : "") + '" data-line-sort="' + key + '" aria-pressed="' + (lineView.sort === key) + '">' + label + '</button>'; };
  var barHtml = '<div class="bl-bar"><div class="bl-chips" role="group" aria-label="Show lines">' + chip("look", "Needs a look", counts.look) + chip("spent", "Spent this month", counts.spent) + chip("all", "All", counts.all) + '</div>' +
    // The follow-up review: Adjust the plan is its own fold under the lines — no second way in from here.
    '<div class="seg-control bl-sort" role="group" aria-label="Order">' + seg("big", "Biggest") + seg("az", "A–Z") + '</div></div>';
  const month=localDateStr().slice(0,7);
  const totals=new Map();
  for(const tx of state.transactions){
    if(!tx.linkedExpenseId || tx.project || !tx.date) continue;
    const key=tx.linkedExpenseId+"|"+tx.date.slice(0,7);
    totals.set(key,(totals.get(key)||0)+Number(tx.amount));
  }
  const health=groups.filter(g=>!g.inactive).flatMap(g=>g.members).flatMap(({item})=>{
    if(!item.id || item.freq!=="Monthly" || item.computed || item.irregular) return [];
    const plan=monthlyOf(item);
    const values=Array.from({length:6},(_,i)=>totals.get(item.id+"|"+shiftMonth(month,-i-1)) || 0);
    const count=values.filter(n=>n>plan+2).length;
    if(!(plan>0) || !count) return [];
    const kind=count>=4?"Recurring overrun":values[0]>plan && values[0]>values[1] && values[1]===values[2] && values[1]>0?"Possible price rise":"Occasional overrun";
    return [{item,count,kind,avg:values.reduce((a,b)=>a+b,0)/6}];
  }).sort((a,b)=>b.count-a.count);
  if(health.length) barHtml+='<details class="work-fold"><summary>Budget patterns · last 6 complete months</summary>'+
    '<p class="work-note">Compared with today’s plan. Months without logged spending count as zero.</p>'+
    health.map(({item,count,kind,avg})=>'<button type="button" class="link-btn work-row" data-detail="line" data-detail-id="'+escapeAttr(item.id)+'"><span>'+
      escapeAttr(item.what)+'<small>'+escapeAttr(kind)+' · '+count+' of 6</small></span><b>'+fmtCurrency0.format(avg)+'/mo</b></button>').join("")+'</details>';
  barHtml+='<label class="work-filter">Search all budget lines<input type="search" class="field-control" id="findBudgetLine" data-find-line placeholder="Name, category or account"></label><div data-line-results hidden></div>';
  container.oninput=e=>{
    if(!e.target.matches("[data-find-line]")) return;
    const query=e.target.value.trim().toLowerCase();
    const output=container.querySelector("[data-line-results]");
    output.hidden=!query;
    if(!query){ output.textContent=""; return; }
    const matches=groups.flatMap(g=>g.members).filter(({item})=>item.id && !item.mortgageBudget &&
      query.split(/\s+/).every(part=>[item.what,item.category,item.account].join(" ").toLowerCase().includes(part)));
    output.innerHTML=matches.map(({item})=>'<div class="budget-match"><button type="button" class="work-row link-btn" data-detail="line" data-detail-id="'+
      escapeAttr(item.id)+'"><span>'+escapeAttr(item.what || "Line")+'</span><b>'+fmtCurrency2.format(monthlyOf(item))+'/mo</b></button>' +
      (item.computed ? '' : '<button type="button" class="btn btn-sm" data-edit-match="'+escapeAttr(item.id)+'" aria-label="Edit '+escapeAttr(item.what || "line")+'">Edit</button>')+'</div>').join("") ||
      '<p class="work-note">No matching budget lines</p>';
  };
  if(!shown.length){
    container.innerHTML = compositionHtml + barHtml + emptyStateHtml(filter === "look" ? "Nothing needs a look — every line is on track this month." : "Nothing spent on a line yet this month.", { attrs: { "data-line-filter": "all" }, label: "Show all lines" });
    renderPropertyExpensesSummary();
    return;
  }
  container.innerHTML = compositionHtml + barHtml + '<div class="m-people">' + shown.map(function(g, gi){
    var initial = (g.key === "N/A" || g.key === UNCATEGORISED) ? "–" : groupLabel(g.key).charAt(0);
    // Category avatars take the same cycling palette as the chart, so a card and its slice are
    // the same colour; classification keeps its fixed named swatches.
    var avatarClass = g.inactive ? "m-avatar-neutral" : byFlex ? "m-avatar-" + ({ fixed: "needs", flex: "wants", nonmonthly: "savings" }[g.key])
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
      (propX ? '<span class="pm-icon' + (propX.kind === "investment" ? " is-ip" : "") + '" aria-hidden="true">⌂</span>' : byCategory && !g.inactive && g.key !== UNCATEGORISED ? categoryIconHtml(g.key) : '<span class="m-avatar ' + avatarClass + '">' + escapeAttr(initial) + '</span>') +
      // The follow-up review: "Essentials · every month" cut off at a phone's width — the how-often is a line under it.
      '<div class="m-card-name">' + groupNameHtml(groupLabel(g.key)) + '</div>' +
      '<div class="m-card-total">' + (g.inactive ? String(g.members.length) : fmtCurrency0.format(g.monthly) + '<span>/mo</span>') + '</div></div>' +
      // Each row renders under its own source section, so a housing line's edits, deletes and
      // logs land in state.home[scenario] while a shared line's land in state.shared — no
      // special-casing anywhere downstream, since every handler already keys off data-section.
      '<div class="m-rows">' + g.members.map(function(line){ return line.item.mortgageBudget ? mortgageBudgetLineHtml(line.item) : modernPlainRowHtml(line.item, line.idx, line.section, modernSharedRowOpen, {fieldScope:"budget", amountHelp:"A negative amount reduces planned spending. It does not log a refund.", showClass:true, showDone:true, categories: sortedCategories(), activeScenario: currentScenario(), extraSubLine: (status[line.section + ":" + line.idx] || lineStatus(line.item)).html + tidyMarkerHtml(line.item.id, strayN) + (byProperty ? '' : linePropertyChipHtml(line.item)), leadFieldsHtml: line.item.computed ? '' : tidyStraysForLineHtml(line.item.id, strayList), extraFieldsHtml: line.item.id ? linePropertyFieldHtml(line.item, line.section) + '<div class="m-edit-field span3"><span class="field-label">Receipts</span>' + receiptsFieldHtml("line:" + line.item.id, line.item.receipts, { label: "Attach a receipt or invoice" }) + '</div>' + (line.item.computed ? '' : tidyLinkHtml(line.item.id)) : ''}); }).join("") + '</div>' +
      (g.inactive ? '' : '<button type="button" class="m-add-row" data-add="' + escapeAttr(addValue) + '">+ Add expense</button>') +
    '</div>';
  }).join("") + '</div>';
  renderPropertyExpensesSummary(); // item 247: the loan repayments, under the lines
  // v3.172.0 (item 207): no "Vary" here — a line's amount in a scenario is set in that scenario.
}
// renderers (which would otherwise need to special-case every other section that reuses them).

// Only state.shared rows get a "vary by scenario" action — income/home/property rows use the
// same generic rowHtml()/modernPlainRowHtml() but have no scenarioOverrides concept, so this is
// a post-render DOM patch scoped to #sharedGroups rather than a change to those shared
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
// anything else by construction rather than by a check someone can forget.

// The two lists whose rows can carry a per-scenario override. Kept as an explicit map rather than
// reusing app.js's getArrayForSection() — that one routes across every section in the app,
// including housing and property rows, and those *can't* vary by scenario (housing rows already
// belong to one scenario; property costs are global). Naming the two here makes the panel refuse
var OVERRIDE_SECTIONS = {
  shared: function(){ return state.shared; },
  income: function(){ return state.income; }
};

function overrideItemAt(section, idx){
  var get = OVERRIDE_SECTIONS[section];
  var arr = get && get();
  return arr ? arr[idx] : null;
}
// living as a plain exported var here, mutated from app.js's event handlers.

// Session-only (not persisted) — which row (if any) has its per-scenario override panel open,
// as {section, idx}; mirrors homeBlockCollapsed/modernSharedRowOpen's pattern of session UI state
export var scenarioOverrideOpen = null;
var overrideSheetRelease = null;
var overrideOpener = null;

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
    '<div class="scen-override-panel" role="dialog" aria-modal="true" aria-label="Vary &quot;' + escapeAttr(item.what) + '&quot; by scenario">' +
      '<div class="scen-override-head"><h4>Vary "' + escapeAttr(item.what) + '" by scenario</h4>' +
        '<button type="button" class="icon-btn" data-override-close aria-label="Close">✕</button></div>' +
      '<p class="scen-override-note">' + (section === "income" ? "Default" : "Shared") + ' amount (used by any scenario without its own value below): <b>' + baseLabel + '</b></p>' +
      incomeNote +
      '<div class="scen-override-rows">' + rows + '</div>' +
    '</div>' +
  '</div>';
}

export function openScenarioOverridePanel(section, idx, opener){
  scenarioOverrideOpen = { section: section, idx: idx };
  overrideOpener = opener || null;
  renderScenarioOverridePanel();
  var root = document.getElementById("scenarioOverrideRoot");
  if(root && root.children.length && !overrideSheetRelease) overrideSheetRelease = trapSheetRoot(root);
}

export function closeScenarioOverridePanel(){
  scenarioOverrideOpen = null;
  var root = document.getElementById("scenarioOverrideRoot");
  var focusInside = !!(root && root.contains(document.activeElement));
  if(overrideSheetRelease){ overrideSheetRelease(); overrideSheetRelease = null; }
  if(root) root.innerHTML = "";
  // Escape returns focus to the button that opened the panel; a backdrop click already
  // put focus where the click landed.
  if(focusInside && overrideOpener && overrideOpener.isConnected) overrideOpener.focus({ preventScroll: true });
  overrideOpener = null;
}

export function renderScenarioOverridePanel(){
  var root = document.getElementById("scenarioOverrideRoot");
  if(!root) return;
  var open = scenarioOverrideOpen;
  if(!open || !overrideItemAt(open.section, open.idx)){
    closeScenarioOverridePanel();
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
// $4.5k went. So it's listed here as a read-only group of its own, one row per loan, and counted in the total.

// Persisted rather than session-only (see state.js) — so this both writes and re-renders.
export function setBudgetGroupBy(value){
  state.budgetGroupBy = value === "category" || value === "flex" || value === "property" ? value : "type";
  renderSharedGroups();
  renderBudgetGroupByToggle();
  commit(["budgetGroupBy"]);
}
// card at once and the toggle it sits next to is the other control that reshapes the whole list.

// Rendered beside the Group-by toggle rather than in the card footer, because it acts on every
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
