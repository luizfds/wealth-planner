import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, defaultState, migrateState, defaultPurchaseConfig, defaultInvestConfig } from "../src/state.js";
import { yearReviewHeroHtml, yearReviewLenderRowHtml } from "../src/components/reports.js";
import { settingsIndexRows, settingsIndexHtml } from "../src/components/settingsindex.js";
import { taxVerdictFrankingHtml } from "../src/components/income.js";
import { brokenImportRules } from "../src/calc/import-rules.js";
import { lenderCheck } from "../src/calc/compare.js";
import { recalcComputedItems } from "../src/calc/engine.js";

// V4 improvements batch 1: the Reports kept hero, the Settings index, franking beside the
// Tax refund verdict. Invented figures throughout.

// The hero is the money section's reconciliation — the same kept the figures table states.
function repWith(kept, moneyIn){
  return { subtitle: "FY25/26 · 1 July 2025 to 30 June 2026",
    sections: [{ key: "money", reconcile: { moneyIn: moneyIn, spending: { needs: 60000, wants: 15000, other: 0, total: 75000 },
      interest: { total: 26530, charged: 10000, modelled: 16000, fees: 530 }, kept: kept } }],
    rows: [{ cells: { item: "Kept", v: kept } }] };
}

test("the kept hero is the reconciliation's kept, to the cent", function(){
  var rep = repWith(89896, 191855);
  var hero = yearReviewHeroHtml(rep);
  assert.match(hero, /You kept \$89,896 in FY25\/26/);
  assert.match(hero, /47% of the \$191,855 that came in\./);
  assert.match(hero, /data-why="kept"/);
  // The figure in the hero is the figure in the figures table's Kept row.
  var shown = Number((hero.match(/\$([\d,]+)/) || [])[1].replace(/,/g, ""));
  assert.equal(shown, rep.rows[0].cells.v);
  assert.equal(shown, rep.sections[0].reconcile.kept);
  assert.doesNotMatch(hero, /NaN|Infinity|undefined/);
});

test("the kept hero keeps cents when the kept figure has them, and says overspent plainly", function(){
  assert.match(yearReviewHeroHtml(repWith(89731.31, 191852.71)), /You kept \$89,731\.31 in FY25\/26/);
  var over = yearReviewHeroHtml(repWith(-5000, 60000));
  assert.match(over, /You spent \$5,000 more than came in in FY25\/26/);
  assert.match(over, /Money in \$60,000 · \$65,000 went out\./);
});

test("the kept hero is nothing when the year has nothing logged", function(){
  assert.equal(yearReviewHeroHtml({ subtitle: "FY25/26", sections: [{ key: "money", tone: "empty" }], rows: [] }), "");
  assert.equal(yearReviewHeroHtml({ subtitle: "FY25/26", sections: [], rows: [] }), "");
});

// A household with a scenario that borrows, on the salecgt test's pattern.
function borrowingHousehold(){
  return migrateState({
    scenarios: ["Today", "Sell"], baselineScenario: "Today", activeScenario: "Today", scenarioModel: 2,
    projection: { horizonYears: 10, investReturnRate: 5, propertyAppreciationRate: 5, inflationRate: 2.5, incomeGrowthRate: 2.5, realTerms: false },
    income: [{ id: "pay", what: "Salary", person: "Alex", incomeType: "Gross", amount: 130000, freq: "Yearly" }],
    shared: [{ id: "g", what: "Groceries", amount: 1200, freq: "Monthly" }],
    properties: [{ id: "p1", what: "1 Example St", kind: "PPOR", value: 900000, purchasePrice: 500000, purchaseDate: "2016-03-01", acquisitionCosts: [], loans: [], income: [], expenses: [], history: [], ownership: {} }],
    home: { Today: [], Sell: [] },
    purchase: { Today: { enabled: false }, Sell: { enabled: true, price: 500000, depositPct: 20, rate: 6, ioRate: 6, termYears: 30, state: "VIC", repaymentType: "PI", firstHomeBuyer: false } },
    invest: { Today: { enabled: false }, Sell: { enabled: false } },
    scenarioChanges: { Sell: [] },
    purchases: [{ what: "2 Sample Rd", settlementDate: "2027-01-02", price: 720000, loanAmount: 576000 }]
  });
}

test("the lender-pack row states lenderCheck's verdicts and the committed purchase", function(){
  var keep = state;
  try {
    setState(borrowingHousehold()); recalcComputedItems();
    var check = lenderCheck("Sell", "Today");
    assert.ok(check, "the scenario borrows");
    var row = yearReviewLenderRowHtml();
    assert.match(row, /Lender pack/);
    assert.ok(row.includes("Sell: a lender would likely say " + (check.ok ? "yes" : "no") + " — $" +
      Math.abs(check.surplus).toLocaleString("en-AU") + " a month " + (check.ok ? "to spare" : "short")), row);
    assert.match(row, /2 Sample Rd settles 2 Jan 2027 — included in the pack\./);
    assert.match(row, /data-report-view="lender"/);
    assert.doesNotMatch(row, /NaN|Infinity|undefined/);
  } finally { setState(keep); }
});

test("the lender-pack row is nothing with no borrowing and an empty pack", function(){
  var keep = state;
  try {
    setState(defaultState());
    assert.equal(yearReviewLenderRowHtml(), "");
  } finally { setState(keep); }
});

test("import-rules health counts rules pointing at deleted lines and categories", function(){
  var rules = [
    { match: "fern cafe", linkedExpenseId: "live", hits: 3 },
    { match: "old shop", linkedExpenseId: "gone", hits: 1 },
    { match: "old cat", category: "Gone", hits: 0 },
    { match: "pay", incomeTarget: "salary", hits: 5 }
  ];
  var h = brokenImportRules(rules, ["live"], ["Food", "Bills"]);
  assert.deepEqual(h, { total: 4, broken: 2, matches: ["old shop", "old cat"] });
  assert.deepEqual(brokenImportRules([], ["live"], []), { total: 0, broken: 0, matches: [] });
});

// A household with an Essentials share, two people, and one broken rule.
function indexHousehold(){
  var keys = ["properties", "assets", "purchase", "scenarios", "home", "invest", "income", "shared", "baselineScenario", "activeScenario", "scenarioChanges", "debts", "categories", "importRules", "needsTarget"];
  var keep = {}; keys.forEach(function(k){ keep[k] = state[k]; });
  return { keys: keys, keep: keep, apply: function(){
    state.scenarios = ["Renting"]; state.baselineScenario = "Renting"; state.activeScenario = "Renting";
    state.scenarioChanges = {}; state.debts = []; state.assets = []; state.properties = [];
    state.home = { Renting: [] };
    state.invest = { Renting: defaultInvestConfig() };
    state.purchase = { Renting: defaultPurchaseConfig(0, 20, 6, 30, "NSW", false) };
    state.income = [
      { id: "i1", what: "Alex — pay", person: "Alex", incomeType: "Gross", amount: 120000, freq: "Yearly" },
      { id: "i2", what: "Sam — pay", person: "Sam", incomeType: "Gross", amount: 80000, freq: "Yearly" }
    ];
    state.shared = [
      { id: "s1", what: "Groceries", amount: 8000, freq: "Monthly", classification: "Needs" },
      { id: "s2", what: "Dining out", amount: 400, freq: "Monthly", classification: "Wants" }
    ];
    state.categories = ["Food", "Bills"];
    state.importRules = [
      { match: "fern cafe", linkedExpenseId: "s1", hits: 3 },
      { match: "old shop", linkedExpenseId: "gone", hits: 1 }
    ];
    state.needsTarget = 50;
    recalcComputedItems();
  }, restore: function(){ keys.forEach(function(k){ state[k] = keep[k]; }); } };
}

test("the Settings index lists every destination, with the figures beside them", function(){
  var h = indexHousehold();
  try {
    h.apply();
    var rows = settingsIndexRows();
    assert.deepEqual(rows.map(function(r){ return r.key; }), ["essentials", "rules", "data", "people"]);
    assert.deepEqual(rows.map(function(r){ return r.go; }), ["preferences", "rules", "preferences", "people"]);
    assert.match(rows[0].title, /Essentials at most 50%/);
    assert.match(rows[0].detail, /Now [\d.]+% of \$[\d,]+\/mo take-home\./);
    assert.match(rows[0].detail, /For 50%: \$[\d,]+\/mo take-home — \$[\d,]+\/mo more\./);
    assert.equal(rows[0].open, "settingsNeedsFold");
    assert.match(rows[1].detail, /1 rule points at deleted lines — fix in one tap\./);
    assert.equal(rows[1].level, "advanced");
    assert.match(rows[2].detail, /On this device/);
    assert.equal(rows[2].open, "settingsSafeFold");
    assert.match(rows[3].detail, /Alex · Sam/);
    var html = settingsIndexHtml();
    assert.match(html, /<ul class="st-index">/);
    assert.equal((html.match(/<li>/g) || []).length, 4, "one list row per destination, each with its own button");
    rows.forEach(function(r){ assert.ok(html.includes('data-settings-go="' + r.go + '"'), r.key + " is not a way there"); });
    assert.doesNotMatch(html, /NaN|Infinity|undefined/);
  } finally { h.restore(); }
});

test("the Settings index on an empty household says what would fill each row", function(){
  var keep = state;
  try {
    setState(defaultState());
    var rows = settingsIndexRows();
    assert.match(rows[0].detail, /Nothing is marked Essential/);
    assert.match(rows[1].detail, /No rules yet/);
    assert.match(rows[3].detail, /No people yet/);
  } finally { setState(keep); }
});

test("franking beside the refund verdict names the credits and the holdings no return claims", function(){
  assert.equal(taxVerdictFrankingHtml({ total: 0, fundNames: [], unattributed: [] }), "");
  assert.equal(taxVerdictFrankingHtml({ total: 0, fundNames: [], unattributed: [{ name: "IVV", credit: 0 }] }), "");
  var on = taxVerdictFrankingHtml({ total: 198.90, fundNames: ["Vanguard Australian Shares ETF"], unattributed: [] });
  assert.match(on, /Franking credits \$198\.90 — not cash: grossed up into income, then off the bill\./);
  assert.match(on, /From Vanguard Australian Shares ETF\./);
  var missing = taxVerdictFrankingHtml({ total: 0, fundNames: [], unattributed: [{ name: "VAS", credit: 234.60 }, { name: "IVV", credit: 0 }] });
  assert.match(missing, /Franking credits \$0\.00 — not cash/);
  assert.match(missing, /VAS \+ IVV have no Person set, so their last twelve months' \$234\.60 in franking credits isn't on either return\./);
  var both = taxVerdictFrankingHtml({ total: 100, fundNames: [], unattributed: [{ name: "VAS", credit: 50 }] });
  assert.match(both, /Franking credits \$100\.00/);
  assert.match(both, /VAS has no Person set, so its last twelve months' \$50\.00/);
});

// ---------------- V4 improvements batch 2: Money hero and rows, Today controls, Plan hero and levers ----------------

test("Money's summary rows add up: Income is Bills, Spending and Savings, plus anything unclassed", async function(){
  const { scenarioBudgetComposition, currentScenario } = await import("../src/calc/engine.js");
  const { needsTargetFor, needsTargetPct } = await import("../src/calc/needstarget.js");
  var h = indexHousehold();
  try {
    h.apply();
    var comp = scenarioBudgetComposition(currentScenario());
    var r2 = function(n){ return Math.round(n * 100) / 100; };
    assert.equal(r2(comp.needs + comp.wants + comp.other + comp.buffer), r2(comp.income));
    // The hero's share is the Bills row over the Income row — the same figures.
    var r = needsTargetFor(comp, needsTargetPct(state));
    assert.equal(r.share, comp.needs / comp.income);
    assert.equal(r.needs, comp.needs);
    assert.equal(r.income, comp.income);
  } finally { h.restore(); }
});

// A Budget model with the demo household's November figures (3 Nov 2026).
function moneyModel(over){
  var split = { essential: { planned: 5728, spent: 556 }, lifestyle: { planned: 642, spent: 166 }, other: { planned: 0, spent: 0 },
    setAside: { planned: 517, essential: 0, lifestyle: 517 }, total: 6886, lifestyleLeft: 476 };
  var pace = { days: 30, day: 3, planned: 642, spent: 166, left: 476, daysLeft: 27, perDay: 18, byDay: [60, 120, 166], projected: 0, diff: 0, status: "early" };
  return Object.assign({ ym: "2026-11", today: "2026-11-03", lines: 27, split: split, pace: pace, inbox: [], notices: [], importReviews: [], receiptInbox: [],
    upcoming: [], pots: [], sharedCosts: new Map(), question: null, savedCosts: [],
    summary: { income: 15832.67, bills: 7938.97, spending: 1158.33, savings: 6735.37, other: 0 },
    essentials: { share: 0.5014, target: 50, state: "short", more: 45.27, cover: 0 } }, over || {});
}

test("Money's hero leads with the Essentials share and the four rows, and drops the old totals", async function(){
  const { budgetSplitHtml } = await import("../src/components/budgetsplit.js");
  var h = budgetSplitHtml(moneyModel());
  // The Essentials sentence is the headline, with its honest verdict and its Why?
  assert.match(h, /<h2 class="bh-h bh-h-hero">Essentials are <b>50.1%<\/b> of take-home<\/h2>/);
  assert.match(h, /just over your 50% target — \$45\/mo more take-home would meet it/);
  assert.match(h, /class="bh-note bh-essentials-share"[^>]*>[^<]*<button[^>]*data-why="essentials"/);
  // Pace and what's left for Lifestyle support it underneath, unchanged.
  assert.match(h, /<p class="bh-life-label">Left for Lifestyle<\/p>/);
  assert.match(h, /<b class="">\$476<\/b><span>≈ \$18 a day for 27 days/);
  assert.match(h, /Too early to say — \$166 so far/);
  // The four rows, from the same figures as the share.
  assert.match(h, /Income <small>take-home<\/small><\/span><b>\$15,833<small>\/mo<\/small>/);
  assert.match(h, /Bills <small>Essentials<\/small><\/span><b>\$7,939<small>\/mo<\/small><\/b>/);
  assert.match(h, /Spending <small>Lifestyle<\/small><\/span><b>\$1,158<small>\/mo<\/small><\/b>/);
  assert.match(h, /Savings <small>what a normal month leaves<\/small><\/span><b>\$6,735<small>\/mo<\/small><\/b>/);
  // The Income row is the way to Income now; the old totals are gone.
  assert.match(h, /data-go="expenses\/income"[^>]*aria-label="Income, \$15,833 a month take-home\. Open Income"/);
  assert.doesNotMatch(h, /Money plan|A month leaves|Money in this month/);
  assert.doesNotMatch(h, /NaN|Infinity|undefined/);
});

test("Money's hero falls back to the Lifestyle headline with nothing Essential, and says what the rows leave out", async function(){
  const { budgetSplitHtml } = await import("../src/components/budgetsplit.js");
  var noEss = budgetSplitHtml(moneyModel({ essentials: { share: null, target: 50, state: "noNeeds", more: 0, cover: 0 } }));
  assert.match(noEss, /<h2 class="bh-h">Left for Lifestyle<\/h2>/);
  assert.doesNotMatch(noEss, /Essentials are/);
  assert.doesNotMatch(noEss, /bh-life-label/);
  var other = budgetSplitHtml(moneyModel({ summary: { income: 15832.67, bills: 7938.97, spending: 1158.33, savings: 6485.37, other: 250 } }));
  assert.match(other, /The rows leave out \$250\/mo that isn't classed Essential or Lifestyle/);
  var met = budgetSplitHtml(moneyModel({ essentials: { share: 0.42, target: 50, state: "met", more: 0, cover: 0 } }));
  assert.match(met, /Essentials are <b>42%<\/b> of take-home/);
  assert.match(met, /inside your 50% target/);
});

test("Today's controls sit below the verdict: period slot, Arrange, then the queue", async function(){
  const { homeSummaryHtml } = await import("../src/components/home.js");
  const { setPeriod } = await import("../src/calc/ledger.js");
  // A past period, so the period note shows — it belongs with the controls, under the verdict.
  setPeriod(2025, "", "2026-10-14");
  try {
    var html = homeSummaryHtml("2026-10-14", { netWorth: 105000, items: [], todos: [], know: false,
      verdict: { tone: "good", headline: "You're fine until payday on 15 Oct.", detail: "x", until: "2026-10-15" },
      inbox: { count: 0, titles: [], imports: 0, receipts: 0 } });
    var verdict = html.indexOf('data-home-card="verdict"');
    var slot = html.indexOf('id="todayPeriodSlot"');
    var arrange = html.indexOf('id="homeArrangeBtn"');
    var note = html.indexOf("home-period-note");
    var needs = html.indexOf('data-home-card="needs"');
    assert.ok(verdict !== -1 && slot > verdict && arrange > slot && note > arrange && needs > note,
      "verdict, controls, note and queue are out of order");
    assert.match(html, /data-ha-open[^>]*>Arrange<\/button>/);
    assert.match(html, /always as of today/);
  } finally { setPeriod(null, ""); }
});

test("the levers live once: on the Plan hero, not in the Goals tab", async function(){
  const { goalLeversHtml } = await import("../src/components/goaleffects.js");
  const { goalsSectionHtml } = await import("../src/components/savegoals.js");
  const { addSavingsGoal } = await import("../src/calc/savegoals.js");
  var h = indexHousehold();
  var keep = { assets: state.assets, accounts: state.accounts, savingsGoals: state.savingsGoals, transactions: state.transactions };
  try {
    h.apply();
    state.assets = [{ id: "c1", what: "Pot", category: "Cash", amount: 107434, history: [] }];
    state.accounts = [{ name: "Bank One Saver", type: "savings", link: "asset:c1" }];
    state.savingsGoals = [];
    addSavingsGoal({ name: "House deposit", target: 180000, by: "2028-11-03", accounts: ["Bank One Saver"] });
    state.shared.push({ id: "sub1", what: "Streambox", category: "Subscriptions", amount: 29, freq: "Monthly", classification: "Wants" });
    state.transactions = ["2026-09-02", "2026-10-02", "2026-11-02"].map(function(d, i){
      return { id: "tx" + i, date: d, what: "Streambox", amount: 29, category: "Subscriptions", linkedExpenseId: "sub1" }; });
    // The household has levers to state — the hero's listing is not empty.
    var levers = goalLeversHtml("2026-11-03");
    assert.match(levers, /Biggest levers on House deposit/);
    assert.match(levers, /Streambox/);
    assert.match(levers, /whole monthly surplus/);
    // …and the Goals tab no longer lists them a second time.
    var goals = goalsSectionHtml("2026-11-03", 1000);
    assert.doesNotMatch(goals, /Biggest levers on|sgl-levers/);
    assert.match(goals, /House deposit/);
  } finally { h.restore(); Object.assign(state, keep); }
});

// V4 improvements batch 3: Mine / Yours / Ours on Accounts, and a real
// subscription Pause. Invented figures throughout; the demo household's are
// hand-verified against the demo ledger (held $114,118.45, owed $452,000).

test("the owner lens derives from the account, its record, then the property", async function(){
  const { accountOwnerName, ownerLensOf, accountIsJoint } = await import("../src/calc/ownerlens.js");
  var st = { accounts: [], assets: [], debts: [], properties: [{
    id: "p1", what: "1 Example St", ownership: { Alex: 50, Sam: 50 },
    loans: [{ id: "l1", what: "Example loan", balance: 100000 }]
  }] };
  // No owner anywhere → shared.
  assert.equal(ownerLensOf({ type: "everyday", link: "" }, st), "shared");
  assert.equal(accountOwnerName({ type: "everyday", link: "" }, st), null);
  // The account's own person wins over everything.
  assert.equal(ownerLensOf({ type: "savings", person: "Alex", link: "asset:a1" }, st), "Alex");
  // The Cash asset's person, when the account has none.
  st.assets = [{ id: "a1", what: "Pot", category: "Cash", person: "Sam", amount: 100 }];
  assert.equal(ownerLensOf({ type: "savings", link: "asset:a1" }, st), "Sam");
  // A loan on a 50/50 property is joint → shared; on a solely owned one, the owner.
  assert.equal(accountIsJoint({ type: "loan", link: "loan:l1" }, st), true);
  assert.equal(ownerLensOf({ type: "loan", link: "loan:l1" }, st), "shared");
  st.properties[0].ownership = { Alex: 100 };
  assert.equal(accountIsJoint({ type: "loan", link: "loan:l1" }, st), false);
  assert.equal(ownerLensOf({ type: "loan", link: "loan:l1" }, st), "Alex");
  // A name that is no longer one of the household's people falls back to shared.
  assert.equal(ownerLensOf({ type: "savings", person: "Gone" }, st, ["Alex", "Sam"]), "shared");
});

test("the demo household's lens totals agree with its group totals, to the cent", async function(){
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { accountsOverview } = await import("../src/calc/accounts.js");
  const { lensTotals } = await import("../src/calc/ownerlens.js");
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    var ov = accountsOverview({ today: "2026-12-12" });
    // Hand-verified against the demo ledger: cash held is Everyday $6,684.45 +
    // Savings $80,594 + Offset $26,840; owed is the $452,000 investment loan.
    assert.deepEqual({ held: ov.held, owed: ov.owed }, { held: 114118.45, owed: 452000 });
    assert.deepEqual(lensTotals(ov, state, "all", ["Alex", "Sam"]), { held: 114118.45, owed: 452000 });
    // Nobody owns a row in the demo — every account is shared, and nobody's is empty.
    assert.deepEqual(lensTotals(ov, state, "shared", ["Alex", "Sam"]), { held: 114118.45, owed: 452000 });
    assert.deepEqual(lensTotals(ov, state, "Alex", ["Alex", "Sam"]), { held: 0, owed: 0 });
    assert.deepEqual(lensTotals(ov, state, "Sam", ["Alex", "Sam"]), { held: 0, owed: 0 });
    // Give the Everyday account to Alex: only its $6,684.45 moves.
    state.accounts.find(function(a){ return a.name === "Everyday Account"; }).person = "Alex";
    assert.deepEqual(lensTotals(ov, state, "Alex", ["Alex", "Sam"]), { held: 6684.45, owed: 0 });
    assert.deepEqual(lensTotals(ov, state, "shared", ["Alex", "Sam"]), { held: 107434, owed: 452000 });
    assert.deepEqual(lensTotals(ov, state, "all", ["Alex", "Sam"]), { held: 114118.45, owed: 452000 });
  } finally { setState(keep); }
});

test("renaming a person moves their accounts with them", async function(){
  const { renamePersonEverywhere } = await import("../src/calc/people.js");
  var keep = state;
  try {
    setState(migrateState({ income: [
      { id: "i1", what: "Alex — pay", person: "Alex", incomeType: "Gross", amount: 120000, freq: "Yearly" },
      { id: "i2", what: "Sam — pay", person: "Sam", incomeType: "Gross", amount: 80000, freq: "Yearly" } ],
      accounts: [{ id: "a1", name: "Alex's pot", type: "savings", person: "Alex" }],
      assets: [], properties: [] }));
    var r = renamePersonEverywhere("Alex", "Alexandra");
    assert.equal(r.changed, 2); // the income row and the account
    assert.equal(state.accounts[0].person, "Alexandra");
  } finally { setState(keep); }
});

test("the Accounts page offers the lens, filters within its groups, and says when a lens is empty", async function(){
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { accountsPageHtml, accountsUi, setAccountsOwnerLens, openAccounts } = await import("../src/components/accounts.js");
  var keep = state, keepLens = accountsUi.owner;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    var html = accountsPageHtml("2026-12-12");
    assert.match(html, /Whose money/);
    assert.match(html, /<option value="Alex"[^>]*>Alex<\/option>/);
    assert.match(html, /<option value="shared"[^>]*>Shared<\/option>/);
    assert.match(html, /<span>Cash held<\/span><b>\$114,118<\/b>/);
    assert.match(html, /Everyday Account/);
    // Alex owns nothing in the demo: the lens totals are $0 and the page says so.
    setAccountsOwnerLens("Alex");
    var alex = accountsPageHtml("2026-12-12");
    assert.match(alex, /<span>Cash held · Alex<\/span><b>\$0<\/b>/);
    assert.match(alex, /Nothing under Alex yet/);
    assert.doesNotMatch(alex, /Everyday Account/);
    // Give Alex the Everyday account: the row and its $6,684.45 appear, in its group.
    state.accounts.find(function(a){ return a.name === "Everyday Account"; }).person = "Alex";
    var alex2 = accountsPageHtml("2026-12-12");
    assert.match(alex2, /Everyday Account/);
    assert.match(alex2, /<span>Cash held · Alex<\/span><b>\$6,684<\/b>/);
    assert.match(alex2, /Bank accounts/);
    assert.doesNotMatch(alex2, /Nothing under Alex yet/);
    // The owner picker is on the open card, beside Type.
    openAccounts["demo-acct-everyday"] = true;
    var open = accountsPageHtml("2026-12-12");
    assert.match(open, /<select class="acct-mgmt-owner field-control"[^>]*aria-label="Owner of Everyday Account"/);
    assert.match(open, /<option value="Alex" selected>Alex<\/option>/);
    delete openAccounts["demo-acct-everyday"];
  } finally { setAccountsOwnerLens(keepLens); setState(keep); }
});

test("pausing a subscription stops its next charge, its yearly cost and its reminders", async function(){
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { householdSubscriptions, subscriptionsYearly, cancelReminders } = await import("../src/calc/subscriptions.js");
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    var before = householdSubscriptions(state, "2026-12-12");
    var stream = before.find(function(s){ return s.key === "streambox"; });
    assert.equal(stream.next, "2027-01-06");
    assert.equal(subscriptionsYearly(before), 1180);
    // A cancel-by date inside the week earns a reminder — until the pause.
    state.subscriptionNotes = { streambox: { cancelBy: "2026-12-15" } };
    var reminded = householdSubscriptions(state, "2026-12-12");
    assert.equal(cancelReminders(reminded, "2026-12-12", 7).length, 1);
    state.subscriptionNotes.streambox.paused = true;
    var paused = householdSubscriptions(state, "2026-12-12");
    var ps = paused.find(function(s){ return s.key === "streambox"; });
    assert.equal(ps.paused, true);
    assert.equal(ps.next, null);
    assert.equal(subscriptionsYearly(paused), 832);
    assert.deepEqual(cancelReminders(paused, "2026-12-12", 7), []);
    // Resume restores it on its usual rhythm — nothing was back-charged.
    delete state.subscriptionNotes.streambox.paused;
    var resumed = householdSubscriptions(state, "2026-12-12");
    var rs = resumed.find(function(s){ return s.key === "streambox"; });
    assert.equal(rs.paused, false);
    assert.equal(rs.next, "2027-01-06");
    assert.equal(subscriptionsYearly(resumed), 1180);
  } finally { setState(keep); }
});

test("a paused subscription's line leaves the calendar, the queue and the forecast — but keeps its kind row", async function(){
  const { billsForMonth, upcomingBills } = await import("../src/calc/bills.js");
  const { forecastInputs } = await import("../src/calc/dailyforecast.js");
  var keep = state;
  try {
    setState(migrateState({
      accounts: [{ id: "a1", name: "Everyday Account", type: "everyday", link: "" }],
      shared: [{ id: "sub1", what: "Example Streaming", category: "Subscriptions", amount: 20, freq: "Monthly", account: "Everyday Account" }],
      transactions: [
        { id: "t1", date: "2026-09-06", what: "Example Streaming", amount: 20, linkedExpenseId: "sub1", account: "Everyday Account" },
        { id: "t2", date: "2026-10-06", what: "Example Streaming", amount: 20, linkedExpenseId: "sub1", account: "Everyday Account" }
      ],
      subscriptionNotes: {}
    }));
    var items = state.shared;
    var nov = billsForMonth(items, state.transactions, "2026-11", "2026-11-03", state);
    assert.deepEqual(Object.keys(nov.days).filter(function(d){ return nov.days[d].some(function(b){ return b.id === "sub1"; }); }), ["2026-11-06"]);
    assert.equal(upcomingBills(items, state.transactions, "2026-11-03", 7, state).filter(function(b){ return b.id === "sub1"; }).length, 1);
    // The 90-day forecast holds three monthly occurrences — 6 Nov, 6 Dec, 6 Jan.
    assert.equal(forecastInputs(state, state.accounts[0], "2026-11-03", 90, {}).events.filter(function(e){ return e.id === "sub1"; }).length, 3);
    // Pause it: every occurrence goes, the kind row stays.
    state.subscriptionNotes = { "line:sub1": { paused: true } };
    var nov2 = billsForMonth(items, state.transactions, "2026-11", "2026-11-03", state);
    assert.deepEqual(Object.keys(nov2.days).filter(function(d){ return nov2.days[d].some(function(b){ return b.id === "sub1"; }); }), []);
    assert.equal(nov2.kinds.filter(function(k){ return k.id === "sub1"; }).length, 1);
    assert.equal(upcomingBills(items, state.transactions, "2026-11-03", 7, state).filter(function(b){ return b.id === "sub1"; }).length, 0);
    assert.equal(forecastInputs(state, state.accounts[0], "2026-11-03", 90, {}).events.filter(function(e){ return e.id === "sub1"; }).length, 0);
  } finally { setState(keep); }
});

test("pausing a subscription drops its lever and its delay, and the effect is recomputed from the same surplus", async function(){
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { goalLeversHtml, subscriptionEffectLine } = await import("../src/components/goaleffects.js");
  const { householdSubscriptions } = await import("../src/calc/subscriptions.js");
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    var levers = goalLeversHtml("2026-12-12");
    assert.match(levers, /Streambox/);
    assert.match(levers, /data-sub-pause="streambox"/);
    assert.match(levers, /\$72,566 to go; a normal month leaves \$4,358/);
    var stream = householdSubscriptions(state, "2026-12-12").find(function(s){ return s.key === "streambox"; });
    assert.match(subscriptionEffectLine(stream, "2026-12-12"), /Delays House deposit by less than a week/);
    state.subscriptionNotes = { streambox: { paused: true } };
    var levers2 = goalLeversHtml("2026-12-12");
    assert.doesNotMatch(levers2, /Streambox/);
    assert.match(levers2, /Peak Fitness/);
    // The budget is untouched by a pause, so the surplus the effects measure
    // against is the same — only the paused delay is gone.
    assert.match(levers2, /\$72,566 to go; a normal month leaves \$4,358/);
    var paused = householdSubscriptions(state, "2026-12-12").find(function(s){ return s.key === "streambox"; });
    assert.equal(subscriptionEffectLine(paused, "2026-12-12"), "");
  } finally { setState(keep); }
});

test("the Subscriptions card shows a paused subscription as paused, with Resume", async function(){
  const m = await import("../src/components/subscriptions.js");
  const { householdSubscriptions } = await import("../src/calc/subscriptions.js");
  var t = [];
  ["2026-06-03", "2026-07-03", "2026-08-03", "2026-09-03", "2026-10-03"].forEach(function(d){ t.push({ date: d, what: "STREAMFLIX PTY LTD", amount: 16.99 }); });
  var st = { transactions: t, subscriptionNotes: {} };
  var key = householdSubscriptions(st, "2026-10-20")[0].key;
  var running = m.subscriptionsHtml("2026-10-20", st);
  assert.match(running, new RegExp("data-sub-pause=\"" + key + "\">Pause<"));
  assert.match(running, /Next 3 Nov/);
  st.subscriptionNotes = {}; st.subscriptionNotes[key] = { paused: true };
  var paused = m.subscriptionsHtml("2026-10-20", st);
  assert.match(paused, /Paused — not charging/);
  assert.match(paused, new RegExp("data-sub-pause=\"" + key + "\">Resume<"));
  assert.match(paused, /About <b>\$0<\/b> a year on 0 subscriptions/);
  assert.match(paused, /nothing is back-charged/);
  assert.doesNotMatch(paused, /undefined|NaN/);
});
