import { state } from "../state.js";
import { matchRule, mergeSimilarRules } from "../calc/import-rules.js";
import { normaliseDescription } from "../calc/bank-import.js";
import { incomeTargets } from "../calc/received.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";
import { budgetLineItems } from "./expenses-lines.js";

// ---------------- Settings → Import rules (v3.60.0) ----------------
// The bank import learns a rule every time a row is confirmed ("FERN CAFE" → Coffee), and until
// now there was nowhere to see them, fix a wrong one or write one ahead of an import — a bad guess
// accepted once kept filing the same merchant to the wrong line forever. This lists every rule
// with what it does, lets each part be changed, and tests a description against the set.
export var ruleTest = { text: "" };
// v3.109.0: a year of imports learns a hundred-odd rules, and every row carries a select of every
// budget line — one unsearchable list tens of thousands of pixels tall on a phone. Find, sort and
// page it. Session-only, like the test box.
// open: which rules are opened out, by index (November 2026 — each rule is one line until it's opened).
export var ruleView = { q: "", sort: "used", shown: 25, open: {} };
export var RULES_PAGE = 25;

// Which rules to list, in what order: [{ r, i }] with i the rule's index in state.importRules (what
// every control on the row is keyed by). Matches the words, the line or income it files to, the
// category and the account. Newest is array order reversed — rules are appended as they're learnt.
export function rulesShown(rules, labelFor, view){
  view = view || ruleView;
  var q = (view.q || "").trim().toLowerCase();
  var list = (rules || []).map(function(r, i){ return { r: r, i: i }; });
  if(q) list = list.filter(function(x){
    var r = x.r;
    return [r.match, labelFor ? labelFor(r) : "", r.category, r.account, r.transferAccount].some(function(s){ return String(s || "").toLowerCase().indexOf(q) !== -1; });
  });
  if(view.sort === "az") list.sort(function(a, b){ return String(a.r.match).localeCompare(String(b.r.match)); });
  else if(view.sort === "new") list.reverse();
  else list.sort(function(a, b){ return (b.r.hits || 0) - (a.r.hits || 0) || b.i - a.i; });
  return list;
}

function optionList(values, current, blank){
  return '<option value="">' + escapeAttr(blank) + '</option>' + values.map(function(v){
    return '<option value="' + escapeAttr(v.value) + '"' + (v.value === current ? " selected" : "") + '>' + escapeAttr(v.label) + '</option>';
  }).join("") + (current && !values.some(function(v){ return v.value === current; }) ? '<option value="' + escapeAttr(current) + '" selected>' + escapeAttr(current) + ' (gone)</option>' : '');
}

// ST-3: the list's own render, here (rather than in settingswiring) so the redraw registry
// can own it as a view — settingswiring imports the redraw registry, so defining the view
// there would be a cycle. redraw.js registers defineView("rules", ["settings"], renderRules,
// ["importRules"]); showAccountsSubpage also calls it on entry, so Back, deep links and
// rules adopted by sync all show fresh data.
export function renderRules(){
  var el = document.getElementById("rulesBody");
  if(el) el.innerHTML = rulesPageHtml(budgetLineItems());
  var c = document.getElementById("rulesCount");
  if(c) c.textContent = (state.importRules || []).length + " rule" + ((state.importRules || []).length === 1 ? "" : "s");
}

export function rulesPageHtml(lines){
  var rules = state.importRules || [];
  var lineOpts = (lines || []).filter(function(l){ return l.id && !l.computed; }).map(function(l){ return { value: l.id, label: l.what || "Budget line" }; })
    .sort(function(a, b){ return a.label.localeCompare(b.label); });
  var incomeOpts = incomeTargets().map(function(t){ return { value: t.key, label: t.label }; });
  var catOpts = (state.categories || []).map(function(c){ return { value: c, label: c }; });
  var acctOpts = (state.accounts || []).map(function(a){ return { value: a.name, label: a.name }; });
  var test = ruleTest.text.trim();
  var hit = test ? matchRule(test, rules) : null;
  var testHtml = '<div class="rl-test"><label class="cf-filter"><span>Test a bank description</span><input class="field-control" type="text" data-rl-test value="' + escapeAttr(ruleTest.text) + '" placeholder="e.g. FERN CAFE 1234 EXAMPLETON"></label>' +
    '<p class="rl-test-out">' + (!test ? "Type a line from a statement to see which rule would file it."
      : hit ? 'Matched by <b>“' + escapeAttr(hit.match) + '”</b> → ' + escapeAttr(hit.transferAccount ? "transfer with " + hit.transferAccount : hit.incomeTarget ? (incomeOpts.find(function(o){ return o.value === hit.incomeTarget; }) || { label: hit.incomeTarget }).label
        : hit.linkedExpenseId ? (lineOpts.find(function(o){ return o.value === hit.linkedExpenseId; }) || { label: "a deleted line" }).label : (hit.category || "nothing")) + '.'
      : 'No rule matches “' + escapeAttr(normaliseDescription(test)) + '” — the import would fall back to matching budget line names.') + '</p></div>';
  // ST-8: the add form used to offer only a budget line, although a category-only rule, an
  // income rule and a transfer rule are all first-class kinds the page renders and edits.
  // The kind picks which target select shows (settingswiring toggles data-rl-new-target);
  // the target selects are all rendered so the choice needs no re-render (which would lose
  // the words just typed).
  var addHtml = '<div class="rl-add"><b>Add a rule</b><div class="rl-add-grid">' +
    '<label class="cf-filter"><span>When the description has</span><input class="field-control" type="text" data-rl-new="match" placeholder="e.g. fern cafe"></label>' +
    '<label class="cf-filter"><span>File under</span><select class="field-control" data-rl-new="kind">' +
      '<option value="line">a budget line</option><option value="category">a category</option>' +
      '<option value="income">money in</option><option value="transfer">a transfer</option></select></label>' +
    '<label class="cf-filter" data-rl-new-target="line"><span>Budget line</span><select class="field-control" data-rl-new="line">' + optionList(lineOpts, "", "— pick a line —") + '</select></label>' +
    '<label class="cf-filter" data-rl-new-target="category" hidden><span>Category</span><select class="field-control" data-rl-new="category">' + optionList(catOpts, "", "— pick a category —") + '</select></label>' +
    '<label class="cf-filter" data-rl-new-target="income" hidden><span>Money in, for</span><select class="field-control" data-rl-new="income">' + optionList(incomeOpts, "", "— pick where it goes —") + '</select></label>' +
    '<label class="cf-filter" data-rl-new-target="transfer" hidden><span>Transfer account</span><select class="field-control" data-rl-new="transfer">' + optionList(acctOpts, "", "— pick an account —") + '</select></label>' +
    '<label class="cf-filter" data-rl-new-target="transfer" hidden><span>Direction</span><select class="field-control" data-rl-new="direction"><option value="debit">To (money out)</option><option value="credit">From (money in)</option></select></label>' +
    '<button type="button" class="btn btn-sm" data-rl-add>+ Add rule</button></div></div>';
  if(!rules.length){
    return testHtml + emptyStateHtml("No rules yet. Every row you confirm in a bank import teaches one, or add one here before your first import.", { beside: true }) + addHtml;
  }
  var labelFor = function(r){
    if(r.incomeTarget) return (incomeOpts.find(function(o){ return o.value === r.incomeTarget; }) || {}).label || "";
    return (lineOpts.find(function(o){ return o.value === r.linkedExpenseId; }) || {}).label || "";
  };
  var list = rulesShown(rules, labelFor);
  var shown = list.slice(0, Math.max(RULES_PAGE, ruleView.shown || RULES_PAGE));
  var toolsHtml = '<div class="rl-tools"><label class="cf-filter rl-find"><span>Find a rule</span><input class="field-control" type="search" data-rl-find value="' + escapeAttr(ruleView.q) + '" placeholder="Words, line, category or account"></label>' +
    '<label class="cf-filter"><span>Sort</span><select class="field-control" data-rl-sort>' +
      [["used", "Most used"], ["new", "Newest first"], ["az", "A–Z"]].map(function(o){ return '<option value="' + o[0] + '"' + (ruleView.sort === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") +
    '</select></label></div>';
  var moreHtml = '<p class="rl-more">' + (list.length ? 'Showing ' + shown.length + ' of ' + list.length + (ruleView.q.trim() ? ' matching' : '') + ' rule' + (list.length === 1 ? '' : 's') : 'No rule matches “' + escapeAttr(ruleView.q.trim()) + '”.') +
    (shown.length < list.length ? ' <button type="button" class="btn btn-sm btn-ghost" data-rl-more>Show ' + Math.min(RULES_PAGE, list.length - shown.length) + ' more</button>' : '') + '</p>';
  var rows = shown.map(function(x){
    var r = x.r, i = x.i;
    var income = !!r.incomeTarget;
    var transfer = !!r.transferAccount;
    // November 2026 (the Property, Tax and Settings review): one line a rule — the words, where it files, how often —
    // opening in place to every field it had, and its delete. 117 rules as forms were 17,000px on a phone.
    var to = transfer ? "transfer " + ((r.transferDirection || "debit") === "credit" ? "from " : "to ") + r.transferAccount
      : income ? (incomeOpts.find(function(o){ return o.value === r.incomeTarget; }) || { label: r.incomeTarget }).label
      : r.linkedExpenseId ? (lineOpts.find(function(o){ return o.value === r.linkedExpenseId; }) || { label: "a deleted line" }).label
      : (r.category || "nothing yet");
    var open = !!(ruleView.open && ruleView.open[i]) || hit === r;
    return '<details class="rl-item' + (hit === r ? " is-hit" : "") + '" data-rl-item="' + i + '"' + (open ? " open" : "") + '>' +
      '<summary class="rl-sum"><span class="rl-sum-text"><b>' + escapeAttr(r.match) + '</b><small>→ ' + escapeAttr(to) + (r.account ? ' · ' + escapeAttr(r.account) : '') + '</small></span>' +
        '<span class="rl-hits" title="Times this rule has been confirmed">' + (r.hits || 0) + '×</span></summary>' +
      '<div class="rl-row' + (hit === r ? " is-hit" : "") + '">' +
      '<label class="cf-filter rl-match"><span>When the description has</span><input class="field-control" type="text" data-rl-index="' + i + '" data-rl-key="match" value="' + escapeAttr(r.match) + '" aria-label="Words to match"></label>' +
      (transfer
        ? '<label class="cf-filter"><span>Transfer ' + ((r.transferDirection || "debit") === "credit" ? "from" : "to") + '</span><select class="field-control" data-rl-index="' + i + '" data-rl-key="transferAccount">' + optionList(acctOpts, r.transferAccount, "—") + '</select></label><span></span>'
        : income
        ? '<label class="cf-filter"><span>Money in, for</span><select class="field-control" data-rl-index="' + i + '" data-rl-key="incomeTarget">' + optionList(incomeOpts, r.incomeTarget, "—") + '</select></label>'
        : '<label class="cf-filter"><span>File under line</span><select class="field-control" data-rl-index="' + i + '" data-rl-key="linkedExpenseId">' + optionList(lineOpts, r.linkedExpenseId || "", "— no line —") + '</select></label>' +
          '<label class="cf-filter"><span>or category</span><select class="field-control" data-rl-index="' + i + '" data-rl-key="category"' + (r.linkedExpenseId ? " disabled" : "") + '>' + optionList(catOpts, r.category || "", "—") + '</select></label>') +
      '<label class="cf-filter"><span>Account</span><select class="field-control" data-rl-index="' + i + '" data-rl-key="account">' + optionList(acctOpts, r.account || "", "— any —") + '</select></label>' +
      '<button type="button" class="btn btn-danger btn-sm" data-rl-del="' + i + '" aria-label="Delete rule ' + escapeAttr(r.match) + '">Delete rule</button></div></details>';
  }).join("");
  // v3.110.0: rules learnt before they generalised — one per branch — offered as one per merchant.
  var merge = mergeSimilarRules(rules);
  var saved = rules.length - merge.rules.length;
  var mergeHtml = saved > 0
    ? '<div class="rl-merge"><p><b>' + saved + ' rule' + (saved === 1 ? '' : 's') + ' can go.</b> ' + merge.merges.length + ' merchant' + (merge.merges.length === 1 ? ' has' : 's have') +
      ' several rules filing to the same place — one per branch or suburb. Merged, each is one rule, and the next branch is filed too' +
      (merge.merges[0] ? ' (e.g. “' + escapeAttr(merge.merges[0].from.slice(0, 2).join("” and “")) + '” become “' + escapeAttr(merge.merges[0].into) + '”)' : '') + '.</p>' +
      '<button type="button" class="btn btn-sm btn-primary" data-rl-merge>Merge similar rules</button></div>'
    : '';
  return testHtml + mergeHtml + toolsHtml + '<div class="rl-list">' + rows + '</div>' + moreHtml + addHtml;
}

// Applies one edited field. A match is stored the way descriptions are compared (lower case, no
// punctuation); a line and a category are alternatives, so setting a line clears the category.
export function setRuleField(i, key, value){
  var r = (state.importRules || [])[i];
  if(!r) return false;
  if(key === "match"){ var m = normaliseDescription(value); if(!m) return false; r.match = m; return true; }
  if(key === "linkedExpenseId"){ r.linkedExpenseId = value || null; if(value) r.category = ""; return true; }
  if(key === "category" || key === "account" || key === "incomeTarget" || key === "transferAccount"){ r[key] = value || ""; return true; }
  return false;
}
// A rule with nothing to do (no line, category or income target) is dropped on the next load by
// migrateState — say so rather than let it vanish.
export function ruleIsEmpty(r){ return !r.linkedExpenseId && !(r.category || "").trim() && !r.incomeTarget && !r.transferAccount; }
