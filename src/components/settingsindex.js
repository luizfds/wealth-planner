// ---------------- Settings landing: an index first (V4 improvements) ----------------
//
// Settings used to land on Categories — the registry, not the settings. The index is the
// four things the page is actually opened for, each beside the figure it moves, one tap to
// where it's changed: the Essentials target with its now-figure (the same needsTargetFor
// result Preferences renders), import-rules health (calc/import-rules.js), your data (on
// this device — export and backup live in Preferences), and the people in the household.
// Categories stays a tab in the subnav; nothing is removed.
import { state } from "../state.js";
import { getTaxPeople } from "../calc/tax.js";
import { needsTargetFor, needsTargetPct } from "../calc/needstarget.js";
import { scenarioBudgetComposition, currentScenario } from "../calc/engine.js";
import { brokenImportRules } from "../calc/import-rules.js";
import { fmtCurrency0, fmtPercent1 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { keepUi } from "../lib/keepui.js";
import { getStylePref } from "../lib/style.js";
import { budgetLineItems } from "./expenses-lines.js";

function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n)); }
function pct(n){ return Math.round(n * 10) / 10 + "%"; }

// The four rows, as data: { key, title, detail, go, open?, level? } — go is the settings
// sub to open ("people" is moved to Tax → People by showAccountsSubpage); open is a fold
// to open on arrival; level "advanced" puts the row away in Simple mode (0016). Pure, so
// the reachability test reads it without a DOM.
export function settingsIndexRows(){
  var r = needsTargetFor(scenarioBudgetComposition(currentScenario()), needsTargetPct(state));
  var essentials;
  if(r.state === "noNeeds") essentials = "Nothing is marked Essential, so there is nothing to measure.";
  else if(r.state === "noIncome") essentials = "Essentials of " + money(r.needs) + "/mo at " + pct(r.target) + " would take " + money(r.required) + "/mo of take-home.";
  else {
    essentials = "Now " + fmtPercent1.format(r.share) + " of " + money(r.income) + "/mo take-home.";
    if(r.state === "met") essentials += " Within " + pct(r.target) + ".";
    else essentials += " For " + pct(r.target) + ": " + money(r.required) + "/mo take-home — " + money(r.more) + "/mo more.";
  }
  var health = brokenImportRules(state.importRules || [],
    budgetLineItems().filter(function(l){ return l.id; }).map(function(l){ return l.id; }),
    state.categories || []);
  var rules;
  if(!health.total) rules = "No rules yet — every row you confirm in a bank import teaches one.";
  else if(health.broken) rules = health.broken + (health.broken === 1 ? " rule points" : " rules point") + " at deleted lines — fix in one tap.";
  else rules = health.total + (health.total === 1 ? " rule" : " rules") + ", all filing.";
  var people = getTaxPeople();
  return [
    { key: "essentials", title: "Essentials at most " + pct(r.target), detail: essentials, go: "preferences", open: "settingsNeedsFold" },
    { key: "rules", title: "Import rules", detail: rules, go: "rules", level: "advanced" },
    { key: "data", title: "Your data", detail: "On this device — export or back up.", go: "preferences", open: "settingsSafeFold" },
    { key: "people", title: "People", detail: people.length ? people.join(" · ") : "No people yet — add a Gross income row with a Person.", go: "people" }
  ];
}

export function settingsIndexHtml(){
  // A list, not a bare stack of buttons: each row is a step with its own button, which is how the
  // smoke check tells a row's own copy ("No rules yet") from a hand-written empty state.
  return '<ul class="st-index">' + settingsStyleHtml() + settingsIndexRows().map(function(row){
    return '<li><button type="button" class="st-index-row" data-settings-go="' + escapeAttr(row.go) + '"' +
      (row.open ? ' data-settings-open="' + escapeAttr(row.open) + '"' : '') +
      (row.level ? ' data-level="' + escapeAttr(row.level) + '"' : '') + '>' +
      '<span class="st-index-text"><strong>' + escapeAttr(row.title) + '</strong><span>' + escapeAttr(row.detail) + '</span></span>' +
      '<span class="st-index-chev" aria-hidden="true">›</span></button></li>';
  }).join("") + '</ul>';
}

// ---------------- V4 styles: the Style row ----------------
//
// The first row of the index, because it's the page's look: Calm (the default —
// quiet, one number per screen) or Excalidraw (dotted paper, hand-drawn borders,
// handwriting for display type). Two buttons, not a navigation row: picking one
// applies it at once, on this device only (src/lib/style.js), and the row
// re-renders to mark the choice. Each button carries a mini wordmark in its own
// theme, so the choice is visible, not just named. Pure, like the rows above.
export var STYLE_OPTIONS = [
  { key: "calm", title: "Calm", detail: "Quiet — one number per screen, lots of air." },
  { key: "excalidraw", title: "Excalidraw", detail: "Hand-drawn — dotted paper, sketchy borders, handwriting." }
];
export function settingsStyleHtml(){
  var current = getStylePref();
  return '<li class="st-index-style"><span class="st-index-text"><strong>Style</strong>' +
    '<span>How the app looks on this device — the numbers never change.</span></span>' +
    '<span class="st-style-picks" role="group" aria-label="Style">' + STYLE_OPTIONS.map(function(opt){
      return '<button type="button" class="st-style-opt" data-style-pick="' + escapeAttr(opt.key) + '"' +
        ' aria-pressed="' + (opt.key === current ? "true" : "false") + '">' +
        '<span class="st-style-mark" aria-hidden="true">Aa</span>' +
        '<b>' + escapeAttr(opt.title) + '</b><small>' + escapeAttr(opt.detail) + '</small></button>';
    }).join("") + '</span></li>';
}

export function renderSettingsIndex(){
  var el = typeof document !== "undefined" && document.getElementById("settingsIndexBody");
  if(!el) return;
  keepUi(function(){ el.innerHTML = settingsIndexHtml(); });
}
