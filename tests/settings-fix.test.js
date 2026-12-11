import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { retargetRuleCategory, clearRuleCategory, pruneRules } from "../src/calc/import-rules.js";
import { renameCategoryEverywhere, budgetLineItemsEverywhere } from "../src/components/expenses-lines.js";
import { restoreOrphanedCategories, pruneBlankCategories } from "../src/components/expenses-categories.js";
import { rulesPageHtml } from "../src/components/rules.js";
import { needsTargetPrefHtml } from "../src/components/needstarget.js";
import { KNOWN_SCREENS } from "../src/components/pageuse.js";
import { rarelyOpened } from "../src/lib/pageuse.js";

// Settings findings ST-1, ST-2, ST-4, ST-7, ST-8, ST-9, ST-10 (remaining-pages assessment).
// ST-3 (rules view / Back-button entry), ST-5 (year-basis note on entry) and ST-6 (trimmed
// rename) are behaviour at the wiring/nav layer and are verified by driving the app; the
// pure pieces underneath them are pinned here where they exist.

function seedCategories(){
  state.categories = ["Groceries", "Food", "Transport"];
  state.categoryLooks = { Groceries: { color: 2, icon: "cart" } };
  state.shared = [{ id: "e1", what: "Weekly shop", category: "Groceries", amount: 250, freq: "Weekly" }];
  state.home = { Renting: [{ id: "h1", what: "Rent", category: "Groceries", amount: 600, freq: "Weekly" }] };
  state.properties = [];
  state.importRules = [
    { id: "r1", match: "fern cafe", linkedExpenseId: null, category: "Groceries", account: "", hits: 3 },
    { id: "r2", match: "spotify", linkedExpenseId: "e1", category: "", account: "", hits: 5 }
  ];
}

test("ST-1: renaming a category retargets the import rules filing under it", function(){
  var keep = { categories: state.categories, categoryLooks: state.categoryLooks, shared: state.shared, home: state.home, properties: state.properties, importRules: state.importRules };
  try {
    seedCategories();
    renameCategoryEverywhere("Groceries", "Food shopping");
    assert.equal(state.shared[0].category, "Food shopping");
    assert.equal(state.home.Renting[0].category, "Food shopping");
    assert.equal(state.importRules[0].category, "Food shopping", "the rule follows the rename");
    assert.equal(state.importRules[1].category, "");
    assert.deepEqual(state.categoryLooks["Food shopping"], { color: 2, icon: "cart" });
  } finally { Object.assign(state, keep); }
});

test("ST-1: deleting a category clears it off rules and drops a rule left with nothing to file", function(){
  var rules = [
    { id: "r1", match: "fern cafe", linkedExpenseId: null, category: "Groceries", account: "", hits: 3 },
    { id: "r2", match: "spotify", linkedExpenseId: "e1", category: "Groceries", account: "", hits: 5 },
    { id: "r3", match: "payroll", incomeTarget: "income:x", linkedExpenseId: null, category: "", account: "", hits: 1 }
  ];
  clearRuleCategory(rules, "Groceries");
  assert.equal(rules.length, 2, "the category-only rule goes; the line rule and the income rule stay");
  assert.equal(rules[0].match, "spotify");
  assert.equal(rules[0].linkedExpenseId, "e1");
  assert.equal(rules[0].category, "");
  assert.equal(rules[1].match, "payroll");
  retargetRuleCategory(rules, "Groceries", "Food");
  assert.equal(rules[0].category, "", "retargeting a name no rule carries changes nothing");
});

test("ST-2: pruning after a line delete downgrades to the category and drops the rest — and never touches another scenario's live lines", function(){
  var keep = { shared: state.shared, home: state.home, properties: state.properties, scenarios: state.scenarios, baselineScenario: state.baselineScenario, activeScenario: state.activeScenario };
  try {
    state.scenarios = ["Renting", "Elsewhere"];
    state.baselineScenario = "Renting"; state.activeScenario = "Renting";
    state.shared = [{ id: "e1", what: "Groceries", category: "Groceries", amount: 100, freq: "Monthly" }];
    state.home = {
      Renting: [{ id: "h1", what: "Rent", amount: 600, freq: "Weekly" }],
      Elsewhere: [{ id: "h2", what: "Rent", amount: 700, freq: "Weekly" }]
    };
    state.properties = [];
    // The everywhere list is what the delete path prunes against: the other scenario's
    // rent line is live even though the current scenario never lists it.
    var liveIds = budgetLineItemsEverywhere().map(function(l){ return l.id; });
    assert.ok(liveIds.indexOf("h2") !== -1, "another scenario's line is live");
    assert.ok(liveIds.indexOf("e1") !== -1 && liveIds.indexOf("h1") !== -1);
    var rules = [
      { id: "r1", match: "grocermart", linkedExpenseId: "e1", category: "Groceries", hits: 2 },
      { id: "r2", match: "landlord", linkedExpenseId: "h2", category: "", hits: 1 },
      { id: "r3", match: "gone", linkedExpenseId: "dead", category: "", hits: 1 },
      { id: "r4", match: "gone-cat", linkedExpenseId: "dead", category: "Groceries", hits: 1 }
    ];
    // e1 deleted: r1 downgrades to its category, r3 (no category) drops, r4 downgrades.
    var pruned = pruneRules(rules, budgetLineItemsEverywhere().filter(function(l){ return l.id !== "e1"; }));
    assert.equal(pruned.find(function(r){ return r.id === "r1"; }).linkedExpenseId, null);
    assert.equal(pruned.find(function(r){ return r.id === "r1"; }).category, "Groceries");
    assert.equal(pruned.find(function(r){ return r.id === "r2"; }).linkedExpenseId, "h2", "the other scenario's rule survives");
    assert.equal(pruned.find(function(r){ return r.id === "r3"; }), undefined);
    assert.equal(pruned.find(function(r){ return r.id === "r4"; }).linkedExpenseId, null);
  } finally { Object.assign(state, keep); }
});

test("ST-4: blanks added but never named are dropped when the tab is left, named ones stay", function(){
  var keep = { categories: state.categories };
  // commit() reports the save status into the header, as in activity.test.js.
  var stubbed = typeof globalThis.document === "undefined";
  if(stubbed) globalThis.document = { getElementById: function(){ return { className: "", textContent: "" }; } };
  try {
    state.categories = ["Groceries", "", "Food", "   "];
    pruneBlankCategories();
    assert.deepEqual(state.categories, ["Groceries", "Food"]);
    pruneBlankCategories();
    assert.deepEqual(state.categories, ["Groceries", "Food"], "a second prune is a no-op");
  } finally { Object.assign(state, keep); if(stubbed) delete globalThis.document; }
});

test("ST-7: undoing a category delete only restores it on lines still uncategorised", function(){
  var orphaned = [
    { what: "A", category: "" },
    { what: "B", category: "Food" },
    { what: "C", category: "   " }
  ];
  restoreOrphanedCategories(orphaned, "Groceries");
  assert.equal(orphaned[0].category, "Groceries", "still empty: restored");
  assert.equal(orphaned[1].category, "Food", "re-categorised since the delete: kept");
  assert.equal(orphaned[2].category, "Groceries", "whitespace-only counts as empty");
});

test("ST-8: the add-a-rule form offers every rule kind, not only a budget line", function(){
  var keep = { importRules: state.importRules, accounts: state.accounts, categories: state.categories };
  try {
    state.importRules = [];
    state.accounts = [{ name: "Everyday" }, { name: "Card" }];
    state.categories = ["Groceries", "Food"];
    var html = rulesPageHtml([{ id: "e1", what: "Coffee" }]);
    assert.match(html, /data-rl-new="kind"/);
    assert.match(html, /<option value="category">a category<\/option>/);
    assert.match(html, /<option value="income">money in<\/option>/);
    assert.match(html, /<option value="transfer">a transfer<\/option>/);
    assert.match(html, /data-rl-new="category"/);
    assert.match(html, /data-rl-new="income"/);
    assert.match(html, /data-rl-new="transfer"/);
    assert.match(html, /data-rl-new="direction"/);
    assert.match(html, /data-rl-new-target="category" hidden/);
  } finally { Object.assign(state, keep); }
});

test("ST-9: the Settings needs-target copy shows the worked figures, not just the field", function(){
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    var html = needsTargetPrefHtml();
    assert.match(html, /data-needs-target/);
    assert.match(html, /Essentials are \$[\d,]+\/mo, [\d.]+% of \$[\d,]+\/mo take-home\./);
  } finally { setState(keep); }
});

test("ST-10: rarely-opened screens can list Settings itself, its tabs and More", function(){
  var keys = KNOWN_SCREENS.map(function(k){ return k.key; });
  ["settings", "settings/categories", "settings/preferences", "settings/rules", "more"].forEach(function(k){
    assert.ok(keys.indexOf(k) !== -1, k + " is a known screen");
  });
  assert.equal(new Set(keys).size, keys.length, "no duplicate keys");
  var use = { views: {} };
  for(var i = 0; i < 60; i++) use.views["expenses/spending"] = (use.views["expenses/spending"] || 0) + 1;
  var rare = rarelyOpened(KNOWN_SCREENS, use, { minTotal: 50, atMost: 1 }).map(function(k){ return k.key; });
  ["settings", "settings/categories", "settings/preferences", "settings/rules", "more"].forEach(function(k){
    assert.ok(rare.indexOf(k) !== -1, k + " is rare when never opened");
  });
  var used = { views: { "settings/categories": 60, "settings/preferences": 60, "settings/rules": 60, "more": 60, "expenses/spending": 60 } };
  var rare2 = rarelyOpened(KNOWN_SCREENS, used, { minTotal: 50, atMost: 1 }).map(function(k){ return k.key; });
  assert.ok(rare2.indexOf("settings") === -1, "opening the tabs counts towards Settings itself");
  assert.ok(rare2.indexOf("settings/categories") === -1);
});
