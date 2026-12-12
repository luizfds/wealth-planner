import { keepUi } from "../lib/keepui.js";
import { draftFieldKey, errorSummaryLiveHtml } from "../lib/error-summary.js";
import { budgetComparisonHtml } from "./budgetcomparison.js";
import { textDialog } from "../lib/dialogs.js";
import { renderProjectionsWhenSeen } from "./projections.js";
import { state, persist, defaultHomeBlock, defaultPurchaseConfig, defaultInvestConfig, deepClone, genId } from "../state.js";
import { renameScenarioChanges, cloneScenarioChanges, deleteScenarioChanges, setLivesElsewhere, homeRowsFromBudget, livesElsewhere, effectiveChanges } from "../calc/scenariochanges.js";
import { renameScenarioModePointer, clearScenarioModeIf } from "../calc/scenariomode.js";
import { scenarioChangesHtml, todaysHomeHtml, todaysHomeMonthly } from "./scenariochanges.js";
import { renderCompare } from "./compare.js";
import { compareScenario } from "../calc/compare.js";
import { draftChanged, renameDraft, discardDraft, DRAFT_PREFIX } from "../calc/scenariodraft.js";
import { PURCHASE_STATE_CODES, STATE_GROWTH_RATES, INVEST_LEG_TYPES } from "../constants.js";
import { recalcPurchase, purchaseCostAmount } from "../calc/property.js";
import { scenarioMonthlyChange } from "../calc/scenariodiff.js";
import { recalcComputedItems, scenarioTotals, currentScenario, computeNetWorthSeries } from "../calc/engine.js";
import { renderLineChart } from "../lib/charts.js";
import { scenarioTimeline, yearText } from "../calc/scenariotimeline.js";
import { scenarioPlanningAge } from "../calc/people.js";
import { buyInvestSummaryHtml, calcFor, calcScenarioHeadHtml } from "./calculators.js";
import { scenarioAccountHtml, renderScenarioAccountChart } from "./scenarioaccount.js";
import { periodsOf, sumField } from "../calc/ledger.js";
import { fmtCurrency0, fmtCurrency2, fmtPercent1, localDateStr } from "../lib/format.js";
import { escapeAttr, slug } from "../lib/html.js";
import { modernPlainRowHtml } from "../lib/ledger-table.js";
import { showToast } from "../lib/toast.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { renderAssets } from "./assets.js";
import { renderCanBuy } from "./canbuy.js";

export function selectScenario(name){
  if(state.activeScenario === name) return;
  state.activeScenario = name;
  persist();
  refreshScenarioDependentViews();
}

function scenarioNameError(value, current){
  var name = value.trim();
  return name !== current && state.scenarios.indexOf(name) !== -1 ? "A scenario with that name already exists." : "";
}

export async function addScenario(){
  var name = (await textDialog('Name the new scenario:', "", {"title":"Add scenario","label":"Scenario name","accept":"Create scenario","required":true,validate:scenarioNameError}));
  if(name === null) return;
  name = name.trim();
  state.scenarios.push(name);
  // v3.173.0 (item 208): a new scenario starts as today — no changes, nothing bought. Its home rows wait,
  // empty, for when it buys a home to live in (the purchase calculator) or moves.
  state.home[name] = defaultHomeBlock();
  state.purchase[name] = defaultPurchaseConfig(0, 20, 6.0, 30, "NSW", false);
  state.invest[name] = defaultInvestConfig();
  state.activeScenario = name;
  persist();
  refreshScenarioDependentViews();
  renderAssets();
  showToast('Added "' + name + '"');
}

// Everything that reads state.activeScenario and therefore goes stale the moment it changes.
//
// The Expenses budget list is the one that bit: budgetLineSources() pulls in
// state.home[activeScenario], so switching scenarios left the list showing the *previous*
// scenario's housing rows — three of them where the new scenario has five — and with them the
// budget total, the category charts and the Actual-vs-Planned panel. That predates per-scenario
// income; income joined it when a row gained a scenario-dependent "⇄ varies" note.
//
// selectScenario() only re-rendered the Dashboard, which was enough back when the active scenario
// changed nothing else on screen. It isn't any more.
// v3.180.1: only what a scenario changes. Budget and Income show the household (v3.172.0), so a
// scenario edit can't change them — redrawing them on every click is what made Plan → Scenarios slow.
// The projection chart redraws when it's on screen, or when Projections is next opened.
// v3.181.0 (item 212): the editor page — its head (Save, Cancel), what the draft comes to against
// today, and its controls. While it's open a change redraws only this page; Save updates the rest.
export function scenarioEditorHeadHtml(){
  var name = editing.name, changed = editing.key !== name && draftChanged(name);
  return '<div class="sc-edit-head"><button type="button" class="link-btn" data-sc-cancel>← Scenarios</button>' +
    // v3.194.0 (item 225): renamed in place.
    '<h2><input class="sc-name inline-name" data-sc-rename-inline value="' + escapeAttr(name || "") + '" aria-label="Scenario name" maxlength="60"></h2>' +
    (editing.key !== name ? '<span class="sc-edit-state' + (changed ? ' is-changed' : '') + '">' + (changed ? "Unsaved changes" : "No changes yet") + '</span>' +
      '<span class="sc-edit-actions"><button type="button" class="btn btn-sm btn-ghost" data-sc-cancel>Cancel</button>' +
      '<button type="button" class="btn btn-sm btn-primary" data-sc-save' + (changed ? '' : ' disabled') + '>Save</button></span>' : '') + '</div>' +
    // v3.188.0 (item 219): on a phone, Save and Cancel sit at the bottom, where a thumb reaches.
    (editing.key !== name ? '<div class="sc-savebar" role="region" aria-label="Save or cancel"><span class="sc-edit-state' + (changed ? ' is-changed' : '') + '">' + (changed ? "Unsaved changes" : "No changes yet") + '</span>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-sc-cancel>Cancel</button><button type="button" class="btn btn-sm btn-primary" data-sc-save' + (changed ? '' : ' disabled') + '>Save</button></div>' : '');
}
// v3.194.0 (item 225): why you're looking at it, and where it lives — under the head, which stays pinned.
export function scenarioEditorSubHtml(){
  var name = editing.name, key = editing.key, elsewhere = key && key !== name && livesElsewhere(key, state);
  if(!name) return "";
  return '<div class="sc-edit-sub"><textarea class="sc-note field-control" data-sc-note rows="1" placeholder="Why you\'re looking at this — a note for later (shows on its card)" aria-label="A note on this scenario">' + escapeAttr((state.scenarioNotes || {})[name] || "") + '</textarea>' +
      (elsewhere ? '<p class="sc-elsewhere">Lives somewhere else — <b>' + fmtCurrency0.format(scenarioHomeMonthly(key)) + '/mo</b> to live there (rent and home costs), instead of today\'s home.</p>' : '') + '</div>';
}
// Item 257: a scenario's month against today's — added, gone, the net, what of a new loan is principal, what isn't
// in the month. Fixed / partly fixed / budgeted, and how often each is really paid.
var KIND_LABEL = { fixed: "fixed", partly: "partly fixed", budgeted: "budgeted" };
var PAID = { Weekly: "weekly", Fortnightly: "fortnightly", Monthly: "monthly", Quarterly: "quarterly", "Half-yearly": "half-yearly", Yearly: "yearly" };
export function scenarioMonthlyChangeHtml(d){
  if(!d || (!d.added.length && !d.gone.length)) return "";
  var money = function(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n)); };
  var row = function(x){
    var paid = PAID[x.freq] || String(x.freq || "").toLowerCase();
    var each = x.freq && x.freq !== "Monthly" && x.each ? " (" + fmtCurrency0.format(x.each) + ")" : "";
    return '<li class="scd-row"><span class="scd-what">' + escapeAttr(x.label) + '<small>' + escapeAttr(paid + each) + '</small></span>' +
      '<span class="scd-kind scd-' + x.kind + '">' + KIND_LABEL[x.kind] + '</span><b>' + money(x.monthly) + '</b></li>';
  };
  var more = d.extraMonthly >= 0;
  return '<section class="sc-diff" id="scDiff" aria-label="What changes each month">' +
    '<div class="scd-head"><h3>What changes each month</h3><small>against ' + escapeAttr(d.against) + '</small></div>' +
    (d.added.length ? '<p class="scd-sec">Added</p><ul class="scd-list">' + d.added.map(row).join("") + '</ul>' : '') +
    (d.gone.length ? '<p class="scd-sec">Gone</p><ul class="scd-list">' + d.gone.map(row).join("") + '</ul>' : '') +
    '<p class="scd-total"><span>' + (more ? "Extra spent each month" : "Less spent each month") + '</span><b class="' + (more ? "down" : "") + '">' + money(Math.abs(d.extraMonthly)) + '</b></p>' +
    '<ul class="scd-notes">' +
      (d.principalMonthly > 0.5 ? '<li>Of the repayment, <b>' + money(d.principalMonthly) + '/mo</b> pays the loan down — that part is yours. What owning costs above what it replaces: <b>' + money(d.costAboveMonthly) + '/mo</b>.</li>' : '') +
      (d.added.some(function(x){ return x.freq && x.freq !== "Monthly" && x.freq !== "Weekly" && x.freq !== "Fortnightly"; }) ? '<li>Bills paid quarterly or yearly land in lumps, not evenly each month.</li>' : '') +
      (d.slowerPaydownMonthly > 0.5 ? '<li>Not in the month: an investment loan pays down about <b>' + money(d.slowerPaydownMonthly) + '/mo</b> slower, with its offset emptied for the deposit.</li>' : '') +
      (d.taxBackMonthly > 0.5 ? '<li>About <b>' + money(d.taxBackMonthly) + '/mo</b> comes back at tax time, on that extra interest.</li>' : '') +
      (d.maintenanceLight ? '<li class="scd-warn">Maintenance of ' + fmtCurrency0.format(d.maintenanceLight.yearly) + ' a year is light for a home this price — ' + fmtCurrency0.format(d.maintenanceLight.floorYearly) + '–' + fmtCurrency0.format(d.maintenanceLight.toYearly) + ' (0.5–1% of its value) is a common rule of thumb.</li>' : '') +
    '</ul></section>';
}
export function scenarioEditorSummaryHtml(){
  var key = editing.key, name = editing.name;
  if(!key || key === name && state.baselineScenario === name) return "";
  var c;
  try { c = compareScenario(key, { baseline: currentScenario() }); } catch(e){ return ""; }
  var base = compareScenario(currentScenario(), { baseline: currentScenario() });
  var signed = function(n){ return (n >= 0 ? "+" : "−") + fmtCurrency0.format(Math.abs(n)); };
  var ten = c.netWorth.find(function(x){ return x.year === 10; }) || c.netWorth[0];
  // v3.191.0 (item 222): what each figure was as saved, once the draft says something different.
  var saved = key !== name && draftChanged(name) ? compareScenario(name, { baseline: currentScenario() }) : null;
  var was = function(now, then){ return saved && Math.round(now) !== Math.round(then) ? '<small class="sc-was">saved: ' + fmtCurrency0.format(then) + '</small>' : ''; };
  var savedTen = saved ? (saved.netWorth.find(function(x){ return x.year === 10; }) || saved.netWorth[0]) : null;
  return '<div class="sc-edit-summary">' +
    '<div><span>A month, after tax</span><b class="' + (c.monthAfterTax < 0 ? "down" : "") + '">' + fmtCurrency0.format(c.monthAfterTax) + '</b><small>' + signed(c.monthAfterTax - base.monthAfterTax) + ' against today</small>' + (saved ? was(c.monthAfterTax, saved.monthAfterTax) : '') + '</div>' +
    '<div><span>Cash at settlement</span><b>' + fmtCurrency0.format(c.upfront) + '</b><small>' + (c.short > 0 ? '<span class="down">' + fmtCurrency0.format(c.short) + ' short</span>' : fmtCurrency0.format(c.available) + ' available') + '</small>' + (saved ? was(c.upfront, saved.upfront) : '') + '</div>' +
    '<div><span>Net worth in ' + ten.year + ' years</span><b>' + fmtCurrency0.format(ten.value) + '</b><small>' + signed(ten.vsBase) + ' against today</small>' + (savedTen ? was(ten.value, savedTen.value) : '') + '</div>' +
    '</div>' +
    // Item 257: what it adds to a month and what goes, against today.
    scenarioMonthlyChangeHtml(scenarioMonthlyChange(key)) +
    budgetComparisonHtml(currentScenario(),key,name) +
    // v3.187.0 (item 218): the rest folds under the figures on a phone (open beside the controls on a desktop).
    '<details class="sc-more"' + (editorUi.moreOpen ? ' open' : '') + ' data-sc-more><summary>The verdict, the chart and an account</summary>' +
    '<p class="sc-edit-verdict">' + escapeAttr(c.verdict) + '</p>' +
    // v3.192.0 (item 223): when each change lands.
    scenarioTimelineHtml(key) +
    // v3.182.0 (item 213): the draft's net worth against today's, redrawn on every change.
    '<div class="dt-chart sc-edit-chart" id="scEditChart"></div>' +
    // v3.185.0 (item 216): laid over an everyday account's next 90 days.
    scenarioAccountHtml(key) + '</details>';
}
export function scenarioTimelineHtml(key){
  var cfg = state.purchase[key], inv = state.invest[key];
  var changes = effectiveChanges(key, state);
  var cashWaits = changes.some(function(c){ return c && c.when === "cash"; });
  var age = scenarioPlanningAge(state);
  var events = scenarioTimeline({ changes: changes, triggers: cashWaits ? computeNetWorthSeries(key, 30).triggers : {}, age: age,
    buying: !!(cfg && cfg.enabled && !(inv && inv.enabled)), investing: !!(inv && inv.enabled), buyMonth: cfg && cfg.buyMonth, today: localDateStr(),
    propertyName: function(id){ var p = (state.properties || []).find(function(x){ return x.id === id; }); return p ? p.what : null; } });
  if(!events.length) return "";
  return '<ol class="sc-timeline" aria-label="When each change happens">' + events.map(function(e){
    return '<li class="' + (e.year == null ? "is-never" : "") + '"><span class="sct-when">' + escapeAttr(yearText(e.year)) + '</span><b>' + escapeAttr(e.label) + '</b>' + (e.why ? '<small>' + escapeAttr(e.why) + '</small>' : '') + '</li>';
  }).join("") + '</ol>';
}
// Session only: whether the results' fold is open (open on a desktop, folded on a phone, until changed).
export var editorUi = { moreOpen: typeof window === "undefined" || !window.matchMedia || !window.matchMedia("(max-width: 880px)").matches };
export function renderScenarioEditorChart(){
  var host = typeof document !== "undefined" && document.getElementById("scEditChart");
  var key = editing.key, base = currentScenario();
  if(!host || !key || key === base) return;
  var horizon = 20, realTerms = state.projection.realTerms !== false;
  var series = [
    { label: "Today", colorClass: "series-color-0", dashed: true, points: computeNetWorthSeries(base, horizon, { realTerms: realTerms }) },
    { label: editing.name, colorClass: "series-color-1", points: computeNetWorthSeries(key, horizon, { realTerms: realTerms }) }
  ];
  // v3.191.0 (item 222): and as saved, once the draft differs.
  if(key !== editing.name && draftChanged(editing.name)) series.splice(1, 0, { label: "As saved", colorClass: "series-color-4", dashed: true, points: computeNetWorthSeries(editing.name, horizon, { realTerms: realTerms }) });
  renderLineChart(host, series, { height: 200, yFormat: function(v){ return fmtCurrency0.format(v); }, xFormat: function(v){ return "Yr " + v; },
    ariaLabel: "Net worth over 20 years: " + editing.name + " against today, in " + (realTerms ? "today's" : "future") + " dollars", alwaysLegend: true });
}
export function renderScenarioEditor(){
  var head = typeof document !== "undefined" && document.getElementById("scenarioEditHead");
  if(!head) return;
  head.innerHTML = scenarioEditorHeadHtml();
  var sub = document.getElementById("scenarioEditSub");
  // The note isn't redrawn while it's being typed in.
  if(sub && !sub.contains(document.activeElement)) sub.innerHTML = scenarioEditorSubHtml();
  var sum = document.getElementById("scenarioEditSummary");
  if(sum){ sum.innerHTML = scenarioEditorSummaryHtml(); renderScenarioEditorChart(); if(editing.key) renderScenarioAccountChart(editing.key); }
}
// #389: just the figures under the editor — the needs target is changed there, and redrawing the editor's own fields
// (its name, its note) for it would take a half-typed word with it.
export function renderScenarioEditorSummary(){
  var sum = typeof document !== "undefined" && document.getElementById("scenarioEditSummary");
  if(!sum) return;
  keepUi(function(){ sum.innerHTML = scenarioEditorSummaryHtml(); renderScenarioEditorChart(); if(editing.key) renderScenarioAccountChart(editing.key); });
}
export function refreshScenarioDependentViews(){
  if(editing.key && editing.key !== editing.name){ renderHomeBody(); renderScenarioEditor(); return; }
  renderCards();
  renderCompare();
  renderDetail();
  renderHomeBody();
  renderProjectionsWhenSeen();
}

// The one place that knows which arrays hold rows carrying scenarioOverrides. Rename and delete
// both walk it, so adding a third such list is one edit rather than two easily-missed ones.
function overridableRows(){
  return state.shared.concat(state.income);
}

export async function renameScenario(oldName){
  var name = (await textDialog("Rename scenario:", oldName, {"title":"Rename scenario","label":"Scenario name","accept":"Rename","required":true,validate:function(value){ return scenarioNameError(value, oldName); }}));
  if(name === null) return;
  renameScenarioTo(oldName, name);
}
// v3.194.0 (item 225): the rename itself, also used in place on a scenario's page. Returns the new name,
// or null when it can't (blank, the same, or taken — said in a toast).
export function renameScenarioTo(oldName, name){
  name = String(name || "").trim();
  if(!name || name === oldName) return null;
  var problem = scenarioNameError(name, oldName);
  if(problem){ showToast(problem); return null; }
  var idx = state.scenarios.indexOf(oldName);
  if(idx === -1) return null;
  state.scenarios[idx] = name;
  state.home[name] = state.home[oldName];
  delete state.home[oldName];
  state.purchase[name] = state.purchase[oldName];
  delete state.purchase[oldName];
  state.invest[name] = state.invest[oldName];
  delete state.invest[oldName];
  if(state.activeScenario === oldName) state.activeScenario = name;
  if(state.baselineScenario === oldName) state.baselineScenario = name;
  renameScenarioModePointer(oldName, name);
  // Every list whose rows can carry a per-scenario override — shared expenses since v1, income
  // since v2.79.0. Miss one and a rename silently orphans its overrides: the map still holds the
  // old key, resolveSharedAmount stops finding it, and the row quietly reverts to its default
  // amount with nothing on screen to say why.
  overridableRows().forEach(function(item){
    if(!item.scenarioOverrides || !(oldName in item.scenarioOverrides)) return;
    item.scenarioOverrides[name] = item.scenarioOverrides[oldName];
    delete item.scenarioOverrides[oldName];
  });
  // v3.172.0: the scenario's own changes (calc/scenariochanges.js) go with its name.
  renameScenarioChanges(oldName, name, state);
  renameDraft(oldName, name);
  if(state.scenarioNotes && oldName in state.scenarioNotes){ state.scenarioNotes[name] = state.scenarioNotes[oldName]; delete state.scenarioNotes[oldName]; }
  if(editing.name === oldName){ editing.name = name; if(editing.key !== oldName) editing.key = DRAFT_PREFIX + name; else editing.key = name; }
  persist();
  refreshScenarioDependentViews();
  renderAssets();
  return name;
}

// A near-identical starting point for a what-if, without rebuilding the purchase calculator,
// the invest leg and every recurring-cost row by hand. "Near-identical" has to include anything
// that currently makes the source scenario behave the way it does — a shared/income row varied
// specifically for it (the "⇄ Vary" override) is as much a part of "how this scenario behaves" as
// its own home-cost rows are, and a clone that silently dropped one would read differently from
// the scenario it was just copied from, which defeats the point of cloning it.
//
// Ids inside the copied home/purchase rows are left exactly as they were (not regenerated):
// state.home is keyed *by scenario name*, so "homeLoanRow" already exists once per scenario by
// design — every scenario already shares that same sentinel id, which is what lets
// patchHomeLoanRowIfSynced() and recalcComputedItems() find it regardless of which scenario they're
// looking at. An id is only ever compared within one scenario's own array, never across scenarios,
// so reusing them in the clone is the correct behaviour, not a collision.
export async function cloneScenario(sourceName){
  if(state.scenarios.indexOf(sourceName) === -1) return;
  var name = (await textDialog('Name for the copy of "' + sourceName + '":', sourceName + " copy", {"title":"Copy scenario","label":"Scenario name","accept":"Create copy","required":true,validate:scenarioNameError}));
  if(name === null) return;
  name = name.trim();
  // Inserted right after the original rather than appended — a clone belongs next to the thing it
  // was copied from, not at the end of a list that may already have several scenarios in it.
  state.scenarios.splice(state.scenarios.indexOf(sourceName) + 1, 0, name);
  state.home[name] = deepClone(state.home[sourceName] || []);
  state.purchase[name] = deepClone(state.purchase[sourceName]);
  state.invest[name] = deepClone(state.invest[sourceName]);
  overridableRows().forEach(function(item){
    if(item.scenarioOverrides && (sourceName in item.scenarioOverrides)){
      item.scenarioOverrides[name] = item.scenarioOverrides[sourceName];
    }
  });
  // A copy of the baseline is a what-if about today's home, so it gets that home as its own rows
  // and lives "elsewhere" from the start — editing its rent must not edit the household's.
  if(sourceName === state.baselineScenario){
    state.home[name] = homeRowsFromBudget(state);
    cloneScenarioChanges(sourceName, name, function(){ return genId("chg"); }, state);
    setLivesElsewhere(name, function(){ return genId("chg"); }, state);
  } else cloneScenarioChanges(sourceName, name, function(){ return genId("chg"); }, state);
  // Matches addScenario()'s own call: a newly-created scenario (cloned or blank) is what the user
  // almost certainly wants to look at and start tweaking next, not whichever was active before.
  state.activeScenario = name;
  persist();
  refreshScenarioDependentViews();
  renderAssets();
  showToast('Cloned "' + sourceName + '" as "' + name + '"');
}

export function deleteScenario(name){
  if(state.scenarios.length <= 1){ showToast("You need at least one scenario"); return; }
  if(name === state.baselineScenario){ showToast('"' + name + '" is your Current situation baseline and can\'t be deleted — rename it instead if you want to reuse the slot.'); return; }
  state.scenarios = state.scenarios.filter(function(s){ return s !== name; });
  delete state.home[name];
  delete state.purchase[name];
  delete state.invest[name];
  overridableRows().forEach(function(item){
    if(item.scenarioOverrides) delete item.scenarioOverrides[name];
  });
  deleteScenarioChanges(name, state);
  discardDraft(name);
  if(state.scenarioNotes) delete state.scenarioNotes[name];
  if(state.activeScenario === name) state.activeScenario = state.scenarios[0];
  clearScenarioModeIf(name);
  persist();
  refreshScenarioDependentViews();
  renderAssets();
}

function homeReconciliationHtml(scenario){
  var items = state.home[scenario] || [];
  var loanRow = items.find(function(i){ return i.id === "homeLoanRow"; });
  var loanMonthly = loanRow ? periodsOf(loanRow.amount, loanRow.freq).monthly : 0;
  var total = sumField(items, "monthly");
  var other = total - loanMonthly;
  return "Adds up: " + escapeAttr(loanRow ? loanRow.what : "Rent / Home Loan") + " " + fmtCurrency0.format(loanMonthly) +
    " + other recurring costs " + fmtCurrency0.format(other) + " = <b>" + fmtCurrency0.format(total) + " / mo</b> total home cost";
}

// Session-only UI preference (not persisted app data, like colPickers below) — which
// scenario cards are collapsed on the Scenarios page. Seeded per-scenario the first time
// it's rendered so comparing several scenarios at once doesn't mean scrolling past every
// purchase calculator fully expanded; the active scenario starts open, the rest start closed.
export var homeBlockCollapsed = {};

// Session-only (not persisted) — mirrors modernPropRowOpen, shared across every scenario's
// recurring-costs list (the "home:<scenario>" section prefix keeps each scenario's rows
// unique in the map, the same way "propinc:<id>"/"propexp:<id>" do for Properties).
export var modernHomeRowOpen = {};
// Every non-computed cost row gets a color, cycling the same 8-color series used everywhere
// else — shared by each row's identity dot and the card's composition bar so the two stay in
// sync (mirrors incomeGroupRowMeta/loanRowMeta).
function homeRowMeta(scenario){
  var contribIdx = 0;
  return (state.home[scenario] || []).map(function(item, idx){
    var colorIdx = null;
    if(!item.computed){ colorIdx = contribIdx % 8; contribIdx++; }
    return { item: item, idx: idx, colorIdx: colorIdx };
  });
}
function modernHomeCompBarHtml(rowMeta){
  var segs = rowMeta.filter(function(m){ return m.colorIdx != null; }).map(function(m){
    return { item: m.item, colorIdx: m.colorIdx, monthly: Math.max(0, periodsOf(m.item.amount, m.item.freq).monthly) };
  }).filter(function(x){ return x.monthly > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.monthly; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.monthly / total : 0;
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.monthly + ' 1 0%" title="' + escapeAttr(x.item.what) + ': ' + fmtCurrency0.format(x.monthly) + '/mo (' + fmtPercent1.format(pct) + ')"></div>';
  }).join("") + '</div>';
}
function modernHomeListHtml(scenario){
  return homeRowMeta(scenario).map(function(m){
    return modernPlainRowHtml(m.item, m.idx, "home:" + scenario, modernHomeRowOpen, {fieldScope:"scenario", showClass:true, primaryId:"homeLoanRow", colorIdx:m.colorIdx});
  }).join("");
}
export function renderHomeListModern(scenario, i){
  var container = document.getElementById("homeRows_" + slug(scenario) + i);
  if(container) container.innerHTML = modernHomeListHtml(scenario);
}

// v3.181.0 (item 212): one scenario, on its own page (page-scenario), being edited as a draft
// (calc/scenariodraft.js). The cards on Plan → Scenarios are the list; Edit opens this.
// editing = { name: the scenario, key: what the controls write to — its draft, or the scenario
// itself for today, which has nothing to draft (its home is in Budget) }.
export var editing = { name: null, key: null };
export function renderHomeBody(){
  var body = document.getElementById("homeBody");
  if(!body) return;
  var name = editing.name, scenario = editing.key;
  if(!name || !scenario){ body.innerHTML = ""; return; }
  var i = state.scenarios.indexOf(scenario);
  var isBaseline = state.baselineScenario === name;
  // Today, unless it's itself buying (then its loan is the calculator's, and it keeps its own rows).
  var isToday = isBaseline && !(state.home[scenario] || []).length;
  body.innerHTML = '<div class="home-block sc-edit-block" data-home-scenario="' + escapeAttr(scenario) + '">' +
    (isToday ? '<div class="home-block-body">' + todaysHomeHtml() + '</div>' :
    '<div class="home-block-body">' +
      scenarioChangesHtml(scenario) +
      // v3.189.0 (item 220): what buying or investing comes to; the calculators open on their own page.
      buyInvestSummaryHtml(scenario) +
      (!livesElsewhere(scenario, state) ? '' :
      '<div class="home-recurring-label">Recurring costs — per month</div>' +
      ((state.home[scenario] || []).length ? '<p class="income-summary-line home-recon-line">' + homeReconciliationHtml(scenario) + '</p>'
        : '<p class="ledger-note">Its rent is in the changes above. Add anything else living there costs — contents insurance, parking, utilities.</p>') +
      '<div class="m-card" id="homeCard_' + slug(scenario) + i + '">' + modernHomeCompBarHtml(homeRowMeta(scenario)) + '<div class="m-rows" id="homeRows_' + slug(scenario) + i + '">' + modernHomeListHtml(scenario) + '</div></div>' +
      '<div class="ledger-footer"><button class="btn btn-sm" data-add="home:' + escapeAttr(scenario) + '">+ Add item</button></div>') +
    '</div>') +
  '</div>';
  renderCanBuy();
  renderCalcScenario();
}
// v3.189.0 (item 220): the scenario's purchase and invest calculators, on the Calculators page when a
// scenario's page opened it — drawn here so every control that redraws them (renderHomeBody) keeps working.
export function renderCalcScenario(){ return keepUi(drawCalcScenario); }
function drawCalcScenario(){
  var el = typeof document !== "undefined" && document.getElementById("calcScenarioBody");
  if(!el) return;
  var key = calcFor.key;
  if(!key){ el.innerHTML = ""; return; }
  // CA-9: the pointer survives navigation, and the draft can go away under it (its scenario
  // deleted or renamed — discarding from the editor clears the pointer itself). Say so instead
  // of silently emptying the section, then drop the stale pointer: the next visit is just the
  // standalone tools, as it is when no scenario opened the page.
  if(!state.purchase[key]){
    el.innerHTML = calcScenarioHeadHtml() + '<p class="cq-note">That scenario\'s draft is gone — it was deleted or renamed. Open the calculators from the scenario again.</p>';
    calcFor.key = null; calcFor.name = null;
    return;
  }
  el.innerHTML = calcScenarioHeadHtml() + '<div class="cq-scenario">' + renderPurchasePanelHtml(key) +
    '<div class="calc-or-divider" aria-hidden="true"><span>or</span></div>' + renderInvestPanelHtml(key) + '</div>';
}

// Every acquisition cost gets a color, cycling the same 8-color series used everywhere else —
// shared by each row's identity dot and this list's composition bar so the two stay in sync.
function costRowMeta(cfg){
  var price = Math.max(0, Number(cfg.price) || 0);
  return (cfg.otherCosts || []).map(function(c, ci){ return { cost: c, ci: ci, colorIdx: ci % 8, amount: purchaseCostAmount(c, cfg, price) }; });
}
function modernCostCompBarHtml(rowMeta){
  var segs = rowMeta.map(function(m){ return { cost: m.cost, colorIdx: m.colorIdx, amount: Math.max(0, m.amount) }; })
    .filter(function(x){ return x.amount > 0.5; });
  if(segs.length < 2) return "";
  var total = segs.reduce(function(s, x){ return s + x.amount; }, 0);
  return '<div class="m-comp-bar" data-comp-bar>' + segs.map(function(x){
    var pct = total > 0 ? x.amount / total : 0;
    return '<div class="m-comp-seg series-color-' + x.colorIdx + '" style="flex:' + x.amount + ' 1 0%" title="' + escapeAttr(x.cost.what) + ': ' + fmtCurrency0.format(x.amount) + ' (' + fmtPercent1.format(pct) + ')"></div>';
  }).join("") + '</div>';
}
// #254: an id for a calculator field, so its label is tied to it. One scenario's panels show at a time; its place
// among the scenarios keeps two ids apart even so, and a name with spaces or quotes never reaches an id.
function calcFieldId(scenario, name){
  return "calc" + Math.max(0, Object.keys(state.purchase || {}).indexOf(scenario)) + "-" + name;
}
function calcLabel(scenario, name, text){ return '<label for="' + calcFieldId(scenario, name) + '">' + text + '</label>'; }
function calcAttrs(scenario, name, cls){ return 'id="' + calcFieldId(scenario, name) + '" class="' + cls + ' field-control"'; }
function renderPurchasePanelHtml(scenario){
  var cfg = state.purchase[scenario];
  if(!cfg) return "";
  var enabled = !!cfg.enabled;
  var body = "";
  if(enabled){
    var out = recalcPurchase(scenario);
    var stateOptions = PURCHASE_STATE_CODES.map(function(sc){
      return '<option value="' + sc + '"' + (sc === cfg.state ? " selected" : "") + '>' + sc + '</option>';
    }).join("");
    var modernCostsRows = costRowMeta(cfg).map(function(m){
      return '<div class="cc-row m-cost-row">' +
        '<span class="m-row-dot series-color-' + m.colorIdx + '" aria-hidden="true"></span>' +
        '<input type="text" class="cc-what field-control field-compact" value="' + escapeAttr(m.cost.what) + '" aria-label="Cost name" placeholder="Cost name">' +
        // Item 254: a government fee follows the state and price (titled so); typing a figure makes it yours.
        '<input type="number" step="0.01" min="0" class="cc-amount field-control field-compact" data-error-key="' + draftFieldKey(m.cost, "amount") + '" value="' + Math.round(m.amount * 100) / 100 + '" aria-label="Cost amount"' + (m.cost.fee ? ' data-cc-fee="' + escapeAttr(m.cost.fee) + '" title="Worked out from the state and price — type a figure to use your own"' : '') + '>' +
        '<button type="button" class="btn btn-danger btn-sm row-del" data-cc-del="' + m.ci + '" aria-label="Remove cost">✕</button>' +
      '</div>';
    }).join("");
    var modernCostsCompBar = modernCostCompBarHtml(costRowMeta(cfg));
    var stampDutyHtml = out.stampDuty === null
      ? '<input type="number" step="1" min="0" class="calc-manual-stampduty field-control" value="' + (Number(cfg.manualStampDuty) || 0) + '" aria-label="Stamp duty">'
      : fmtCurrency0.format(out.stampDuty);
    body =
      '<div class="calc-body">' +
        '<div class="calc-grid">' +
          '<div class="calc-field">' + calcLabel(scenario, "price", "Property price") + '<div class="calc-input-wrap"><span class="calc-currency-prefix" aria-hidden="true">$</span><input type="number" step="1000" min="0" ' + calcAttrs(scenario, "price", "calc-price") + ' value="' + cfg.price + '"></div></div>' +
          '<div class="calc-field" title="Below 20% usually means paying Lenders Mortgage Insurance (LMI) — see the settlement costs below.">' + calcLabel(scenario, "deposit", "Deposit %") + '<input type="number" step="1" min="0" max="100" ' + calcAttrs(scenario, "deposit", "calc-depositPct") + ' value="' + cfg.depositPct + '"><span class="calc-hint" data-out="deposit">' + fmtCurrency0.format(out.depositAmt) + '</span></div>' +
          '<div class="calc-field">' + calcLabel(scenario, "term", "Loan term (years)") + '<input type="number" step="1" min="1" ' + calcAttrs(scenario, "term", "calc-term") + ' value="' + cfg.termYears + '"></div>' +
          // Item 251: bought now, or in a month to come — renting until then is a change of its own.
          '<div class="calc-field" title="Leave blank to buy now. A later month: the projection owns nothing and pays nothing for it until then, and its cash leaves that year.">' + calcLabel(scenario, "buymonth", "When you buy") + '<input type="month" ' + calcAttrs(scenario, "buymonth", "calc-buy-month") + ' value="' + escapeAttr(cfg.buyMonth || "") + '"><span class="calc-hint">' + (cfg.buyMonth ? "" : "now") + '</span></div>' +
          '<div class="calc-field">' + calcLabel(scenario, "state", "State") + '<select ' + calcAttrs(scenario, "state", "calc-state") + '>' + stateOptions + '</select></div>' +
          '<div class="calc-field" title="Overrides the global Property growth % p.a. (Projections tab) for this scenario only. Leave blank to use the global rate for every scenario alike."><label for="' + calcFieldId(scenario, "growth") + '">Property growth % p.a. <span style="text-transform:none;font-weight:400">(this scenario)</span></label><input type="number" step="0.1" min="-10" max="30" ' + calcAttrs(scenario, "growth", "calc-growth-override") + ' placeholder="Global: ' + (Number(state.projection.propertyAppreciationRate) || 0) + '%" value="' + (cfg.propertyGrowthRate != null ? cfg.propertyGrowthRate : '') + '"><span class="calc-hint">' + (STATE_GROWTH_RATES[cfg.state] != null ? (cfg.state + ' long-run avg ' + STATE_GROWTH_RATES[cfg.state] + '%/yr (1980–2022) — <button type="button" class="calc-hint-link" data-use-growth="' + STATE_GROWTH_RATES[cfg.state] + '">use this</button>') : '') + '</span></div>' +
          '<div class="calc-field" title="Rate for a standard principal &amp; interest loan — get your bank/broker\'s quoted rate for an accurate comparison.">' + calcLabel(scenario, "rate", "Interest rate % p.a. (P&amp;I)") + '<input type="number" step="0.05" min="0" ' + calcAttrs(scenario, "rate", "calc-rate") + ' value="' + cfg.rate + '">' +
            // Item 249: or moved by as much as the RBA moves the cash rate.
            '<label class="calc-check-inline calc-follows" title="When the RBA moves the cash rate, both rates here move by the same amount — the rate you type is your lender\'s margin over it."><input type="checkbox" class="calc-rate-follows"' + (cfg.rateFollowsCash ? " checked" : "") + '> Moves with the RBA cash rate' + (state.cashRate && state.cashRate.rate >= 0 ? ' (' + Number(state.cashRate.rate.toFixed(2)) + '%)' : '') + '</label></div>' +
          '<div class="calc-field" title="Interest-only rate — lenders usually price this higher than P&amp;I. Get the actual IO rate quoted by your bank, don\'t assume it matches P&amp;I.">' + calcLabel(scenario, "iorate", "Interest rate % p.a. (IO)") + '<input type="number" step="0.05" min="0" ' + calcAttrs(scenario, "iorate", "calc-iorate") + ' value="' + cfg.ioRate + '"></div>' +
          '<div class="calc-field" title="Which repayment feeds your budget below and the long-term projection. Both are shown for comparison regardless of this choice.">' + calcLabel(scenario, "repayment", "Repayment type used") + '<select ' + calcAttrs(scenario, "repayment", "calc-repaymenttype") + '><option value="PI"' + (cfg.repaymentType !== "IO" ? " selected" : "") + '>Principal &amp; interest</option><option value="IO"' + (cfg.repaymentType === "IO" ? " selected" : "") + '>Interest only</option></select></div>' +
          '<div class="calc-field"><label>First home buyer <button type="button" class="calc-help" data-calc-help aria-expanded="false" aria-label="About first home buyer stamp duty savings">ⓘ</button></label><label class="calc-check-inline"><span class="switch"><input type="checkbox" class="calc-fhb"' + (cfg.firstHomeBuyer ? " checked" : "") + '><span class="switch-track"><span class="switch-thumb"></span></span></span> Yes</label><p class="calc-help-text field-help" hidden>Applies first-home-buyer stamp duty savings: full exemption below $800k (NSW) / $600k (VIC), tapering down to no discount at $1M (NSW) / $750k (VIC). No effect when State is \'Other\' — stamp duty is entered manually there.</p></div>' +
        '</div>' +
        '<div class="calc-outputs-label">At settlement — one-off</div>' +
        '<div class="calc-outputs">' +
          '<div class="calc-out"><span>Loan amount</span><b data-out="loan">' + fmtCurrency0.format(out.loanAmount) + '</b>' +
            '<small data-out="loanlmicap" style="font-weight:400;font-size:var(--fs-xs);color:var(--ink-soft)' + (out.lmiCapitalized && out.lmi > 0 ? '' : ';display:none') + '">+ ' + fmtCurrency0.format(out.lmi) + ' capitalized LMI = ' + fmtCurrency0.format(out.loanBalance) + '</small>' +
          '</div>' +
          '<div class="calc-out" title="Loan amount ÷ property price. Above 80% usually triggers Lenders Mortgage Insurance (LMI) below."><span>LVR</span><b data-out="lvr">' + fmtPercent1.format(out.lvr) + '</b></div>' +
          '<div class="calc-out"><span>Stamp duty' + (out.stampDuty === null ? " (enter manually)" : "") + '</span><b data-out="stampduty">' + stampDutyHtml + '</b></div>' +
          '<div class="calc-out" title="Lenders Mortgage Insurance — a one-off premium lenders charge when your deposit is under 20% (LVR over 80%), protecting the lender, not you. $0 below 80% LVR."><span>LMI</span><b data-out="lmi">' + fmtCurrency0.format(out.lmi) + '</b>' +
            // Item 254: an estimate by LVR and loan size, or the quote a broker or lender gave.
            '<small data-out="lmisrc" class="calc-lmi-src">' + (out.lmi > 0 ? (out.lmiEstimated ? "estimate — by LVR and loan size" : "your quote") : "") + '</small>' +
            '<label class="calc-lmi-quote-wrap">Your quote <input type="number" step="1" min="0" class="calc-lmi-quote field-control field-compact" placeholder="Estimate" value="' + (cfg.lmiQuote != null && cfg.lmiQuote !== "" ? escapeAttr(cfg.lmiQuote) : "") + '" aria-label="LMI quote from a broker or lender"></label>' +
            '<label class="calc-check-inline" data-out="lmicapwrap" style="margin-top:4px;font-size:var(--fs-xs);padding:3px 6px' + (out.lmi > 0 ? '' : ';display:none') + '"><span class="switch" style="width:26px;height:15px"><input type="checkbox" class="calc-lmi-capitalize"' + (out.lmiCapitalized ? " checked" : "") + '><span class="switch-track"><span class="switch-thumb" style="width:11px;height:11px"></span></span></span> Capitalize into loan <button type="button" class="calc-help" data-calc-help aria-expanded="false" aria-label="About capitalizing LMI into the loan">ⓘ</button></label>' +
            '<p class="calc-help-text field-help" hidden>Add the LMI premium to your loan balance instead of paying it as cash at settlement — increases your loan amount and repayments, but reduces the cash you need on hand. Most lenders default to this.</p>' +
          '</div>' +
          '<div class="calc-out"><span>Other costs</span><b data-out="othercosts">' + fmtCurrency0.format(out.otherTotal) + '</b></div>' +
          '<div class="calc-out emph" data-out="upfrontwrap" title="Deposit + stamp duty + other costs' + (out.lmiCapitalized ? " — LMI is capitalized into the loan, not paid as cash" : " + LMI") + ' — the cash you need available on settlement day."><span>Total upfront cash</span><b data-out="upfront">' + (out.price > 0 ? fmtCurrency0.format(out.upfrontCash) : "—") + '</b>' +
            // CA-8: at a $0 price the costs-only total ($3,265 of conveyancing and fees for a home
            // that costs nothing) reads as a real figure — show a dash until a price is entered.
            '<small data-out="upfrontnote"' + (out.price > 0 ? ' style="display:none"' : '') + '>Enter a price to work out the cash needed</small></div>' +
        '</div>' +
        '<div class="calc-outputs-label">Ongoing — per month · compare repayment options</div>' +
        '<div class="calc-outputs">' +
          '<div class="calc-out' + (cfg.repaymentType !== "IO" ? " emph" : "") + '" data-repayment-out="PI" title="Loan principal &amp; interest — pays down the balance over the loan term"><span>Repayment (P&amp;I)' + (cfg.repaymentType !== "IO" ? " ✓ used below" : "") + '</span><b data-out="repaymentpi">' + fmtCurrency0.format(out.repaymentMonthlyPI) + '/mo</b></div>' +
          '<div class="calc-out' + (cfg.repaymentType === "IO" ? " emph" : "") + '" data-repayment-out="IO" title="Interest only — cheaper monthly, but the loan balance never reduces. Get the actual IO rate from your bank, don\'t assume it matches the P&amp;I rate."><span>Repayment (Interest only)' + (cfg.repaymentType === "IO" ? " ✓ used below" : "") + '</span><b data-out="repaymentio">' + fmtCurrency0.format(out.repaymentMonthlyIO) + '/mo</b></div>' +
        '</div>' +
        '<div>' +
          '<div class="calc-costs-title">Other acquisition costs</div>' +
          '<div class="m-card m-cost-rows">' + modernCostsCompBar + modernCostsRows + '</div>' +
          '<button type="button" class="btn btn-sm" style="margin-top:8px" data-cc-add="1">+ Add cost</button>' +
        '</div>' +
        '<label style="display:flex;align-items:center;gap:8px;font-size:var(--fs-sm);cursor:pointer">' +
          '<span class="switch"><input type="checkbox" class="calc-sync"' + (cfg.syncRepayment ? " checked" : "") + '><span class="switch-track"><span class="switch-thumb"></span></span></span> Use this repayment as "Rent / Home Loan" below' +
        '</label>' +
        '<p class="calc-note">P&amp;I repayment is exact (standard amortisation). Interest-only repayment is simplified — modelled flat for the full loan term rather than a fixed IO period reverting to P&amp;I, and the projection assumes the balance never reduces while IO is selected. Stamp duty (NSW/VIC) and LMI are estimates based on published general scales and typical lender premiums — all rates and fees vary by lender/insurer and change over time, so confirm exact figures with your bank, broker or state revenue office before relying on them.</p>' +
      '</div>';
  }
  return (
    '<div class="calc-panel" data-error-scope="' + escapeAttr("Purchase calculator for " + scenario) + '" data-calc-scenario="' + escapeAttr(scenario) + '">' + errorSummaryLiveHtml() +
      '<label class="calc-enable"><span class="switch"><input type="checkbox" class="calc-enabled"' + (enabled ? " checked" : "") + '><span class="switch-track"><span class="switch-thumb"></span></span></span>' +
        '<span class="calc-enable-text">This is a property purchase — show the calculator<span class="calc-enable-note">Turns off "Investing instead" below — only one can be active</span></span></label>' +
      body +
    '</div>'
  );
}

function investResolvedMonthlyLabel(scenario, cfg){
  if(cfg.contributionMode === "manual") return fmtCurrency0.format(Number(cfg.monthlyContribution) || 0) + "/mo (manual)";
  // "Auto" mirrors computeNetWorthSeries()'s own definition: this scenario's actual monthly
  // cash-flow surplus today, redirected into this leg instead of the generic portfolio rate.
  // It's a today snapshot for display — the engine re-derives it fresh every projected year as
  // income/expenses change, this just previews what it currently resolves to.
  return fmtCurrency0.format(scenarioTotals(scenario).netMonthly) + "/mo today (auto — updates as income/expenses change)";
}

function renderInvestPanelHtml(scenario){
  var cfg = state.invest[scenario];
  if(!cfg) return "";
  var enabled = !!cfg.enabled;
  var body = "";
  if(enabled){
    var typeOptions = INVEST_LEG_TYPES.map(function(t){
      return '<option value="' + t.key + '"' + (t.key === cfg.assetType ? " selected" : "") + '>' + escapeAttr(t.label) + '</option>';
    }).join("");
    body =
      '<div class="calc-body">' +
        '<div class="calc-grid">' +
          '<div class="calc-field">' + calcLabel(scenario, "investin", "Invest in") + '<select ' + calcAttrs(scenario, "investin", "invest-assettype") + '>' + typeOptions + '</select></div>' +
          '<div class="calc-field">' + calcLabel(scenario, "initial", "Starting amount") + '<div class="calc-input-wrap"><span class="calc-currency-prefix" aria-hidden="true">$</span><input type="number" step="100" min="0" ' + calcAttrs(scenario, "initial", "invest-initial") + ' value="' + cfg.initialAmount + '"></div></div>' +
          '<div class="calc-field">' + calcLabel(scenario, "investgrowth", "Growth % p.a.") + '<input type="number" step="0.1" ' + calcAttrs(scenario, "investgrowth", "invest-growth") + ' value="' + (cfg.growthRatePct != null ? cfg.growthRatePct : '') + '"></div>' +
          '<div class="calc-field">' + calcLabel(scenario, "contribmode", "Monthly contribution") + '<select ' + calcAttrs(scenario, "contribmode", "invest-contribmode") + '><option value="auto"' + (cfg.contributionMode !== "manual" ? " selected" : "") + '>Auto — freed-up cash flow</option><option value="manual"' + (cfg.contributionMode === "manual" ? " selected" : "") + '>Manual amount</option></select></div>' +
          (cfg.contributionMode === "manual" ? '<div class="calc-field">' + calcLabel(scenario, "manual", "Manual amount / mo") + '<div class="calc-input-wrap"><span class="calc-currency-prefix" aria-hidden="true">$</span><input type="number" step="10" min="0" ' + calcAttrs(scenario, "manual", "invest-manual-amount") + ' value="' + cfg.monthlyContribution + '"></div></div>' : "") +
        '</div>' +
        '<p class="calc-note" data-invest-resolved>Monthly contribution used in the projection: <b>' + investResolvedMonthlyLabel(scenario, cfg) + '</b></p>' +
        '<p class="calc-note">A simple alternative to buying: your starting amount plus the monthly contribution above, compounding at the growth rate you set — no loan, stamp duty, or property math. "Auto" keeps this honestly comparable to a purchase scenario by using whatever this scenario\'s own cash flow actually frees up; switch to Manual to test a fixed contribution instead.</p>' +
      '</div>';
  }
  return (
    '<div class="calc-panel" data-invest-scenario="' + escapeAttr(scenario) + '">' +
      '<label class="calc-enable"><span class="switch"><input type="checkbox" class="invest-enabled"' + (enabled ? " checked" : "") + '><span class="switch-track"><span class="switch-thumb"></span></span></span>' +
        '<span class="calc-enable-text">Investing instead of buying — show the calculator<span class="calc-enable-note">Turns off the property purchase above — only one can be active</span></span></label>' +
      body +
    '</div>'
  );
}

export function patchInvestOutputs(panel, scenario){
  var cfg = state.invest[scenario];
  if(!cfg) return;
  var noteB = panel.querySelector("[data-invest-resolved] b");
  if(noteB) noteB.textContent = investResolvedMonthlyLabel(scenario, cfg);
}

// v3.173.0: what living in a scenario costs a month — today's home lines for one that stays put, its own
// home rows and any rent somewhere new for one that moves.
function scenarioHomeMonthly(scenario){
  var own = scenario === state.baselineScenario && (state.home[scenario] || []).length;
  if(!own && !livesElsewhere(scenario, state)) return todaysHomeMonthly();
  return sumField(state.home[scenario], "monthly") + effectiveChanges(scenario, state).filter(function(c){ return c.kind === "rent"; })
    .reduce(function(sum, c){ return sum + periodsOf(Number(c.amount) || 0, c.freq || "Weekly").monthly; }, 0);
}
export function renderHomeBodyTotalsOnly(){
  document.querySelectorAll('#homeBody .home-block').forEach(function(block){
    var scenario = block.getAttribute("data-home-scenario");
    if(!scenario) return;
    var monthly = scenarioHomeMonthly(scenario);
    var totalSpan = block.querySelector('.home-block-total');
    if(totalSpan) totalSpan.textContent = fmtCurrency0.format(monthly) + " / mo";
    var reconLine = block.querySelector('.home-recon-line');
    if(reconLine) reconLine.innerHTML = homeReconciliationHtml(scenario);
    var barWrap = block.querySelector('[id^="homeCard_"] [data-comp-bar]');
    if(barWrap) barWrap.outerHTML = modernHomeCompBarHtml(homeRowMeta(scenario));
  });
  if(editing.key) renderScenarioEditor();
}

export function patchHomeLoanRowIfSynced(scenario){
  var cfg = state.purchase[scenario];
  if(!cfg || !cfg.enabled || !cfg.syncRepayment) return;
  var arr = state.home[scenario] || [];
  var idx = arr.findIndex(function(i){ return i.id === "homeLoanRow"; });
  if(idx === -1) return;
  var item = arr[idx];
  var i = state.scenarios.indexOf(scenario); // −1 for a draft, as its rows' container is named
  var wrap = document.getElementById("homeRows_" + slug(scenario) + i);
  if(!wrap) return;
  var tr = wrap.querySelector('[data-index="' + idx + '"]');
  if(!tr) return;
  var amountInput = tr.querySelector(".f-amount");
  if(amountInput) amountInput.value = item.amount;
  var p = periodsOf(item.amount, item.freq);
  var modernAmt = tr.querySelector('[data-computed="amt"]');
  if(modernAmt) modernAmt.textContent = fmtCurrency2.format(p.monthly) + "/mo";
}

export function patchCalcOutputs(panel, scenario){
  var out = recalcPurchase(scenario);
  if(!out) return;
  var setOut = function(key, text){ var el = panel.querySelector('[data-out="' + key + '"]'); if(el) el.textContent = text; };
  setOut("loan", fmtCurrency0.format(out.loanAmount));
  setOut("lvr", fmtPercent1.format(out.lvr));
  if(out.stampDuty !== null) setOut("stampduty", fmtCurrency0.format(out.stampDuty));
  setOut("lmi", fmtCurrency0.format(out.lmi));
  setOut("othercosts", fmtCurrency0.format(out.otherTotal));
  // CA-8: at a $0 price the upfront line is a dash, not the costs-only total.
  setOut("upfront", out.price > 0 ? fmtCurrency0.format(out.upfrontCash) : "—");
  var upfrontNote = panel.querySelector('[data-out="upfrontnote"]');
  if(upfrontNote) upfrontNote.style.display = out.price > 0 ? "none" : "";
  setOut("repaymentpi", fmtCurrency0.format(out.repaymentMonthlyPI) + "/mo");
  setOut("repaymentio", fmtCurrency0.format(out.repaymentMonthlyIO) + "/mo");
  setOut("deposit", fmtCurrency0.format(out.depositAmt));
  // These three toggle visibility as LMI crosses in/out of applying (e.g. typing a price/deposit
  // that pushes LVR over 80%) — always present in the markup (see renderHomeBody) specifically so
  // this per-keystroke patch can show/hide them without a full re-render, which would drop focus
  // mid-keystroke on whichever field the user is actually typing in.
  var lmiCapWrap = panel.querySelector('[data-out="lmicapwrap"]');
  if(lmiCapWrap){
    lmiCapWrap.style.display = out.lmi > 0 ? "" : "none";
    var lmiCapInput = lmiCapWrap.querySelector(".calc-lmi-capitalize");
    if(lmiCapInput) lmiCapInput.checked = out.lmiCapitalized;
  }
  var loanLmiCap = panel.querySelector('[data-out="loanlmicap"]');
  if(loanLmiCap){
    loanLmiCap.style.display = out.lmiCapitalized && out.lmi > 0 ? "" : "none";
    loanLmiCap.textContent = "+ " + fmtCurrency0.format(out.lmi) + " capitalized LMI = " + fmtCurrency0.format(out.loanBalance);
  }
  var upfrontWrap = panel.querySelector('[data-out="upfrontwrap"]');
  if(upfrontWrap) upfrontWrap.title = "Deposit + stamp duty + other costs" + (out.lmiCapitalized ? " — LMI is capitalized into the loan, not paid as cash" : " + LMI") + " — the cash you need available on settlement day.";
  // Item 254: the government fee rows move with the price (Victoria's transfer fee is worked out from it).
  var meta = costRowMeta(state.purchase[scenario]);
  panel.querySelectorAll(".cc-amount[data-cc-fee]").forEach(function(inp){
    var row = inp.closest(".cc-row"), i = row ? Array.prototype.indexOf.call(row.parentNode.querySelectorAll(".cc-row"), row) : -1;
    if(meta[i] && document.activeElement !== inp) inp.value = Math.round(meta[i].amount * 100) / 100;
  });
  setOut("lmisrc", out.lmi > 0 ? (out.lmiEstimated ? "estimate — by LVR and loan size" : "your quote") : "");
  var barWrap = panel.querySelector(".m-cost-rows [data-comp-bar]");
  if(barWrap) barWrap.outerHTML = modernCostCompBarHtml(costRowMeta(state.purchase[scenario]));
}

export function afterCalcChange(scenario){
  // A draft being edited: only its page (Save updates the rest).
  if(editing.key && scenario === editing.key && editing.key !== editing.name){
    recalcComputedItems(); patchHomeLoanRowIfSynced(scenario); renderHomeBodyTotalsOnly(); persist();
    return;
  }
  recalcComputedItems();
  renderCanBuy();
  renderCards();
  renderCompare();
  renderDetail();
  renderHomeBodyTotalsOnly();
  renderAssets();
  persist();
}
